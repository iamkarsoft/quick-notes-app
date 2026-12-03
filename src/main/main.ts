import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeTheme, safeStorage, shell, type MenuItemConstructorOptions } from 'electron'
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseLibrary } from '../shared/logic.ts'
import { AUTO_BACKUP, AUTO_SYNC, type MenuItem, type Push, type Rpc, type Status } from '../shared/types.ts'
import { GhError, ghPath, ghToken, GitHub } from './github.ts'
import { Store, writeAtomic } from './store.ts'

// Tests point the app at a scratch folder and stand in for the file dialogs.
const TEST = !!process.env.QN_DATA
if (TEST) app.setPath('userData', process.env.QN_DATA!)
const DEV = !app.isPackaged && !TEST

if (!app.requestSingleInstanceLock()) app.exit(0)
let store: Store, win: BrowserWindow | null = null, settingsWin: BrowserWindow | null = null
let githubBusy = false, syncBusy = false

// ── Secrets ───────────────────────────────────────────────────────────
// The GitHub token is encrypted with the keychain and kept apart from the notes.
const secretsFile = () => join(app.getPath('userData'), 'secrets.json')
function secrets(): Record<string, string> { try { return JSON.parse(readFileSync(secretsFile(), 'utf8')) } catch { return {} } }
function secret(k: string): string {
  const v = secrets()[k]
  if (!v) return ''
  if (v.startsWith('plain:')) return TEST ? v.slice(6) : ''
  try { return safeStorage.decryptString(Buffer.from(v, 'base64')) } catch { return '' }
}
function setSecret(k: string, v: string | null) {
  const all = secrets()
  if (!v) delete all[k]
  else if (TEST) all[k] = 'plain:' + v
  else if (!safeStorage.isEncryptionAvailable()) throw new Error('The keychain is unavailable, so this cannot be stored safely')
  else all[k] = safeStorage.encryptString(v).toString('base64')
  writeAtomic(secretsFile(), JSON.stringify(all))
}

// ── Pushing to windows ────────────────────────────────────────────────
function send(p: Push) { for (const w of [win, settingsWin]) if (w && !w.isDestroyed()) w.webContents.send('push', p) }

/** The Glaze version's data folder, newest first when there are several. Looked up once, since its notes file can be large. */
let glazeFound: string | null | undefined
function glazeDir(): string | null {
  if (glazeFound !== undefined) return glazeFound
  const isQuickNotes = (d: string) => {
    try {
      const lib = JSON.parse(readFileSync(join(d, 'notes.json'), 'utf8'))
      // Other Glaze apps keep a notes.json too; Quick Notes is the one whose notes have titleExplicit.
      return Array.isArray(lib?.notes) && lib.notes.every((n: any) => typeof n?.titleExplicit === 'boolean')
    } catch { return false }
  }
  if (process.env.QN_GLAZE_DIR) return (glazeFound = isQuickNotes(process.env.QN_GLAZE_DIR) ? process.env.QN_GLAZE_DIR : null)
  const root = join(homedir(), 'Library/Application Support')
  try {
    glazeFound = readdirSync(root).filter((d) => d.startsWith('app.glaze.macos.')).map((d) => join(root, d)).filter((d) => existsSync(join(d, 'notes.json')))
      .sort((a, b) => statSync(join(b, 'notes.json')).mtimeMs - statSync(join(a, 'notes.json')).mtimeMs).find(isQuickNotes) ?? null
  } catch { glazeFound = null }
  return glazeFound
}
function status(): Status {
  const p = store.settings.sync.filePath
  let syncSize: number | null = null
  try { if (p) syncSize = statSync(p).size } catch { /* not there yet */ }
  return { dataFile: store.file, gh: !!ghPath(), glaze: glazeDir(), githubBusy, syncBusy, syncSize }
}
const pushNotes = () => send({ t: 'notes', notes: store.notes })
const pushSettings = () => send({ t: 'settings', settings: store.settings })
const pushStatus = () => send({ t: 'status', status: status() })
const settings = () => store.settings
const saveSettings = () => { store.saveSettings(); pushSettings() }

// ── Two-way sync ──────────────────────────────────────────────────────
// Every Mac reads the shared file, keeps the newest edit of each note, and writes the result back.
function syncWith(path: string) {
  let raw: string | null = null
  try { raw = readFileSync(path, 'utf8') } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`The sync file could not be read: ${(e as Error).message}`) }
  let changed = false
  if (raw !== null && raw.trim()) {
    let lib
    try { lib = parseLibrary(JSON.parse(raw)) } catch { lib = null }
    // Never write over a file we do not understand: it may be half-downloaded from iCloud, or not ours.
    if (!lib) throw new Error(`${path.split('/').pop()} is not a Quick Notes sync file`)
    changed = store.merge(lib)
  }
  writeAtomic(path, store.snapshot())
  return changed
}
function syncNow() {
  const s = settings().sync
  if (!s.filePath) throw new Error('Choose a sync file in Settings first')
  syncBusy = true; pushStatus()
  try {
    if (syncWith(s.filePath)) pushNotes()
    Object.assign(s, { lastSyncedAt: Date.now(), error: null })
  } catch (e) { s.error = (e as Error).message; throw e }
  finally { syncBusy = false; saveSettings(); pushStatus() }
  return store.notes.length
}
const quietSync = () => { if (settings().sync.filePath) { try { syncNow() } catch { /* shown from sync.error */ } } }
let syncSoon: NodeJS.Timeout | null = null, autoSync: NodeJS.Timeout | null = null
function afterChange() {
  // Typing saves every moment, so wait for a pause before syncing.
  if (syncSoon) clearTimeout(syncSoon)
  syncSoon = settings().sync.filePath ? setTimeout(() => { syncSoon = null; quietSync() }, 1500) : null
}
function scheduleAutoSync() {
  if (autoSync) clearInterval(autoSync)
  const s = settings().sync
  autoSync = s.filePath && s.autoSyncMinutes ? setInterval(quietSync, s.autoSyncMinutes * 60000) : null
}
async function chooseSyncFile(w: BrowserWindow, existing: boolean) {
  if (process.env.QN_SYNC_FILE) return process.env.QN_SYNC_FILE
  const icloud = join(homedir(), 'Library/Mobile Documents/com~apple~CloudDocs'), start = existsSync(icloud) ? icloud : homedir()
  if (existing) return (await dialog.showOpenDialog(w, { title: 'Use an existing sync file', message: 'Choose the sync file your other Mac uses.', defaultPath: start, properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] })).filePaths[0]
  return (await dialog.showSaveDialog(w, { title: 'Create a sync file', message: 'Put it in iCloud Drive or Dropbox so your other Macs can reach it.', defaultPath: join(start, 'quick-notes-sync.json'), filters: [{ name: 'JSON', extensions: ['json'] }] })).filePath
}
async function startSync(w: BrowserWindow, existing: boolean) {
  const p = await chooseSyncFile(w, existing)
  if (!p) return false
  const s = settings().sync, before = s.filePath
  s.filePath = p
  try { syncNow() } catch (e) { s.filePath = before; s.error = null; saveSettings(); throw e }
  scheduleAutoSync()
  return true
}

// ── GitHub ────────────────────────────────────────────────────────────
async function github(): Promise<GitHub> {
  const a = settings().github.auth
  if (a === 'gh') return new GitHub(await ghToken())
  if (a === 'token') { const t = secret('ghToken'); if (t) return new GitHub(t) }
  throw new GhError('Connect to GitHub in Settings first')
}
const REPO = /^[\w.-]{1,100}$/
async function backup() {
  if (githubBusy) throw new Error('A backup is already running')
  githubBusy = true; pushStatus()
  const g = settings().github
  try {
    const gh = await github(), login = g.login ?? (await gh.login()), owner = g.owner ?? login
    const r = await gh.write(owner, g.repo, store.snapshot(), `Quick Notes backup ${new Date().toISOString()}`)
    Object.assign(g, { login, lastBackupAt: Date.now(), lastBackupUrl: `https://github.com/${owner}/${g.repo}`, error: null })
    return { repo: `${owner}/${g.repo}`, committed: r.committed, count: store.notes.length }
  } catch (e) { g.error = (e as Error).message; throw e }
  finally { githubBusy = false; saveSettings(); pushStatus() }
}
let autoBackup: NodeJS.Timeout | null = null
function scheduleAutoBackup() {
  if (autoBackup) clearInterval(autoBackup)
  const g = settings().github
  autoBackup = g.auth && g.autoBackupMinutes ? setInterval(() => { backup().catch(() => { /* shown in Settings from github.error */ }) }, g.autoBackupMinutes * 60000) : null
}

// ── Glaze import ──────────────────────────────────────────────────────
function readJson(path: string): any { try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null } }
function importGlaze() {
  const dir = glazeDir()
  if (!dir) throw new Error('No Glaze Quick Notes data was found on this Mac')
  const lib = parseLibrary(readJson(join(dir, 'notes.json')))
  if (!lib) throw new Error('The Glaze notes file could not be read')
  const ids = new Map(store.notes.map((n) => [n.id, n.updatedAt]))
  const added = lib.notes.filter((n) => !ids.has(n.id)).length, updated = lib.notes.filter((n) => ids.has(n.id) && n.updatedAt > ids.get(n.id)!).length
  // The empty note made on first launch is only in the way once the real notes are here.
  const blank = lib.notes.length ? store.notes.filter((n) => !n.content && !n.title && n.createdAt === n.updatedAt) : []
  // Deletions come along too, so a note deleted in Glaze stays deleted on every Mac.
  store.merge(lib)
  for (const n of blank) store.delete(n.id)
  pushNotes()
  // Settings come along where this app has none of its own yet. The GitHub sign-in stays behind: Glaze keeps it where this app cannot read it.
  const s = settings(), sync = readJson(join(dir, 'sync-config.json')), gh = readJson(join(dir, 'github-backup.json'))
  let moved = false
  if (!s.sync.filePath && typeof sync?.syncPath === 'string' && sync.syncPath) {
    s.sync.filePath = sync.syncPath
    s.sync.autoSyncMinutes = (AUTO_SYNC as readonly number[]).includes(sync.autoSyncMinutes) ? sync.autoSyncMinutes : 0
    moved = true
  }
  if (!s.github.auth && !s.github.lastBackupAt && typeof gh?.repo === 'string' && REPO.test(gh.repo)) {
    s.github.repo = gh.repo
    s.github.owner = typeof gh.owner === 'string' && /^[A-Za-z0-9-]{1,39}$/.test(gh.owner) ? gh.owner : null
    moved = true
  }
  saveSettings()
  if (s.sync.filePath) quietSync()
  scheduleAutoSync(); scheduleAutoBackup(); pushStatus()
  return { added, updated, settings: moved }
}

// ── Native menus ──────────────────────────────────────────────────────
function popup(items: MenuItem[], at: { x: number; y: number } | undefined, w: BrowserWindow) {
  // Native menus cannot be clicked by the tests, so they say what to pick beforehand.
  const g = globalThis as any
  if (TEST && g.qnPick !== undefined) { g.qnLastMenu = items; const p = g.qnPick; g.qnPick = undefined; return Promise.resolve<string | null>(p) }
  return new Promise<string | null>((res) => {
    let chosen: string | null = null
    const build = (xs: MenuItem[]): MenuItemConstructorOptions[] => xs.map((x) => (x === '-' ? { type: 'separator' } : {
      label: x.label, sublabel: x.sublabel, enabled: x.enabled !== false, accelerator: x.accelerator, registerAccelerator: false,
      ...(x.checked !== undefined ? { type: 'checkbox' as const, checked: x.checked } : {}),
      ...(x.submenu ? { submenu: build(x.submenu) } : { click: () => { chosen = x.id ?? x.label } }),
    }))
    Menu.buildFromTemplate(build(items)).popup({ window: w, ...(at ? { x: Math.round(at.x), y: Math.round(at.y) } : {}), callback: () => setTimeout(() => res(chosen)) })
  })
}

// ── RPC ───────────────────────────────────────────────────────────────
const need = (cond: unknown, msg: string) => { if (!cond) throw new Error(msg) }
const fileName = (title: string) => title.replace(/[^\p{L}\p{N} _-]/gu, '').trim().replace(/\s+/g, '-').slice(0, 80) || 'note'
const handlers: { [K in keyof Rpc]: (this: { w: BrowserWindow }, ...a: Parameters<Rpc[K]>) => ReturnType<Rpc[K]> | Promise<ReturnType<Rpc[K]>> } = {
  load: () => ({ notes: store.notes, settings: store.settings, status: status() }),
  'note.create': () => store.create(),
  'note.save': (id, p) => store.save(String(id), p ?? {}),
  'note.pin': (id, pinned) => store.pin(String(id), !!pinned),
  'note.delete': (id) => store.delete(String(id)),
  'note.restore': (id) => store.restore(String(id)),
  'note.browser': async (title, html) => {
    // A page of its own, opened in the default browser.
    const dir = process.env.QN_OPEN_DIR ?? mkdtempSync(join(tmpdir(), 'quick-notes-')), p = join(dir, `${fileName(String(title))}.html`)
    writeAtomic(p, String(html))
    if (process.env.QN_OPEN_DIR) return
    const err = await shell.openPath(p)
    need(!err, `The note could not be opened: ${err}`)
  },
  'sync.create': async function () { return startSync(this.w, false) },
  'sync.connect': async function () { return startSync(this.w, true) },
  'sync.now': () => syncNow(),
  'sync.off': () => { Object.assign(settings().sync, { filePath: null, lastSyncedAt: null, error: null }); saveSettings(); scheduleAutoSync(); pushStatus() },
  'sync.auto': (m) => { need((AUTO_SYNC as readonly number[]).includes(m), 'That interval is not one of the choices'); settings().sync.autoSyncMinutes = m; saveSettings(); scheduleAutoSync() },
  'sync.reveal': () => { const p = settings().sync.filePath; need(p, 'There is no sync file'); shell.showItemInFolder(p!) },
  export: async function () {
    const d = new Date(), name = `quick-notes-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`
    const p = process.env.QN_EXPORT_DIR ? join(process.env.QN_EXPORT_DIR, name) : (await dialog.showSaveDialog(this.w, { title: 'Export notes', defaultPath: join(app.getPath('downloads'), name), filters: [{ name: 'JSON', extensions: ['json'] }] })).filePath
    if (!p) return null
    writeAtomic(p, store.snapshot())
    return p
  },
  import: async function () {
    const p = process.env.QN_IMPORT_FILE ?? (await dialog.showOpenDialog(this.w, { title: 'Import a backup', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] })).filePaths[0]
    if (!p) return null
    const lib = parseLibrary(readJson(p))
    need(lib, 'That file is not a Quick Notes backup')
    const r = store.importNotes(lib!.notes)
    if (r.added || r.updated) pushNotes()
    return r
  },
  'glaze.import': () => importGlaze(),
  'gh.connect': async (how, token) => {
    const t = how === 'gh' ? await ghToken() : (token ?? '').trim()
    need(t, 'Paste a token first')
    const login = await new GitHub(t).login(), g = settings().github
    setSecret('ghToken', how === 'token' ? t : null)
    // Another account cannot see the old owner's repository, so start that part over.
    if (g.login && g.login !== login) Object.assign(g, { owner: null, lastBackupAt: null, lastBackupUrl: null })
    Object.assign(g, { auth: how, login, error: null })
    saveSettings(); scheduleAutoBackup()
    return login
  },
  'gh.disconnect': () => { setSecret('ghToken', null); Object.assign(settings().github, { auth: null, login: null, error: null }); saveSettings(); scheduleAutoBackup() },
  'gh.owners': async () => (await github()).owners(),
  'gh.set': (x) => {
    const g = settings().github
    if (x.repo !== undefined) {
      const r = x.repo.trim()
      need(REPO.test(r) && r !== '.' && r !== '..', 'Repository names can use letters, numbers, dots, dashes and underscores')
      if (r !== g.repo) Object.assign(g, { repo: r, lastBackupAt: null, lastBackupUrl: null, error: null })
    }
    if (x.owner !== undefined) {
      const o = x.owner && x.owner !== g.login ? x.owner : null
      need(o === null || /^[A-Za-z0-9-]{1,39}$/.test(o), 'That is not a GitHub account name')
      if (o !== g.owner) Object.assign(g, { owner: o, lastBackupAt: null, lastBackupUrl: null, error: null })
    }
    if (x.autoBackupMinutes !== undefined) { need((AUTO_BACKUP as readonly number[]).includes(x.autoBackupMinutes), 'That interval is not one of the choices'); g.autoBackupMinutes = x.autoBackupMinutes }
    saveSettings(); scheduleAutoBackup()
  },
  'gh.backup': () => backup(),
  theme: (t) => { settings().theme = t; nativeTheme.themeSource = t; saveSettings() },
  copy: (text, html) => clipboard.write([new ClipboardItem({ 'text/plain': String(text), ...(html ? { 'text/html': String(html) } : {}) })]),
  open: async (url) => { need(/^https:\/\//i.test(url), 'Only web links can be opened'); await shell.openExternal(url) },
  menu: function (items, at) { return popup(items, at, this.w) },
  'settings.open': () => openSettings(),
  'settings.close': () => settingsWin?.close(),
  'data.reveal': () => shell.showItemInFolder(store.file),
  'quit.ready': () => { if (quitting && !flushed) { flushed = true; app.quit() } },
}
ipcMain.handle('rpc', async (e, m: keyof Rpc, args: unknown[]) => {
  const w = BrowserWindow.fromWebContents(e.sender)
  if (!w || (w !== win && w !== settingsWin) || !Object.hasOwn(handlers, m)) return { ok: false, error: 'Not allowed' }
  try { return { ok: true, value: await (handlers[m] as any).apply({ w }, args) } }
  catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) } }
})

// ── Windows ───────────────────────────────────────────────────────────
const prefs = { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true }
function guard(w: BrowserWindow) {
  // Links never open inside the app.
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' } })
  w.webContents.on('will-navigate', (e, url) => { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url) })
}
function show() {
  if (!win || win.isDestroyed()) {
    win = new BrowserWindow({ width: 1000, height: 700, minWidth: 720, minHeight: 460, show: false, title: 'Quick Notes', titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 18 }, vibrancy: 'sidebar', visualEffectState: 'followWindow', backgroundColor: '#00000000', webPreferences: prefs })
    guard(win)
    win.on('close', (e) => { if (!quitting) { e.preventDefault(); win!.hide() } })
    win.once('ready-to-show', () => win!.show())
    win.loadFile(join(__dirname, 'index.html'))
    return
  }
  if (win.isMinimized()) win.restore()
  win.show(); win.focus()
}
function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return }
  settingsWin = new BrowserWindow({ width: 580, height: 680, minWidth: 480, minHeight: 400, show: false, title: 'Settings', titleBarStyle: 'hiddenInset', fullscreenable: false, backgroundColor: '#00000000', vibrancy: 'window', webPreferences: prefs })
  guard(settingsWin)
  settingsWin.once('ready-to-show', () => settingsWin!.show())
  settingsWin.on('closed', () => { settingsWin = null })
  settingsWin.loadFile(join(__dirname, 'index.html'), { hash: 'settings' })
}

// Quitting waits a moment for the main window to save what was just typed.
let quitting = false, flushed = false
app.on('before-quit', (e) => {
  quitting = true
  if (!flushed && win && !win.isDestroyed()) {
    e.preventDefault()
    win.webContents.send('push', { t: 'flush' } satisfies Push)
    setTimeout(() => { if (!flushed) { flushed = true; app.quit() } }, 1500)
    return
  }
  // A sync that was waiting for typing to pause runs now, so the other Macs get the last edit.
  if (syncSoon) { clearTimeout(syncSoon); syncSoon = null; quietSync() }
})
app.on('second-instance', () => show())
app.on('activate', () => show())
app.on('window-all-closed', () => { /* stays running, like other Mac apps */ })

function buildMenu() {
  const menu = (a: string) => () => { if (!win || win.isDestroyed() || !win.isVisible()) show(); win?.webContents.send('push', { t: 'menu', a } satisfies Push) }
  const item = (id: string, label: string, accelerator?: string): MenuItemConstructorOptions => ({ id, label, accelerator, click: menu(id) })
  const t: MenuItemConstructorOptions[] = [
    { label: app.name, submenu: [{ role: 'about' }, { type: 'separator' }, { label: 'Settings…', accelerator: 'Command+,', click: () => openSettings() }, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
    { label: 'File', submenu: [item('new', 'New Note', 'Command+N'), item('palette', 'Go to Note…', 'Command+P'), { type: 'separator' }, item('copy-note', 'Copy Note'), item('browser', 'Open in Browser'), { type: 'separator' }, item('sync', 'Sync Now'), item('github', 'Back Up to GitHub'), { type: 'separator' }, item('import', 'Import…'), item('export', 'Export…'), { type: 'separator' }, item('delete', 'Delete Note'), { role: 'close' }] },
    // Undo goes to the editor's own history, which the standard menu item cannot reach.
    { label: 'Edit', submenu: [item('undo', 'Undo', 'Command+Z'), item('redo', 'Redo', 'Shift+Command+Z'), { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'selectAll' }, { type: 'separator' }, item('find', 'Find…', 'Command+F')] },
    { label: 'Format', submenu: [item('f:h1', 'Title'), item('f:h2', 'Heading'), item('f:h3', 'Subheading'), item('f:p', 'Body'), { type: 'separator' }, item('f:bold', 'Bold', 'Command+B'), item('f:italic', 'Italic', 'Command+I'), item('f:underline', 'Underline', 'Command+U'), item('f:strike', 'Strikethrough', 'Shift+Command+X'), item('f:code', 'Code', 'Command+E'), { type: 'separator' }, item('f:task', 'Checklist', 'Shift+Command+L'), item('f:bullet', 'Bulleted List'), item('f:ordered', 'Numbered List'), item('f:quote', 'Block Quote'), item('f:codeblock', 'Code Block'), { type: 'separator' }, item('f:link', 'Link…', 'Command+K')] },
    { label: 'View', submenu: [item('preview', 'Preview', 'Shift+Command+P'), item('title', 'Show or Hide Title', 'Shift+Command+T'), item('sidebar', 'Show or Hide Sidebar', 'Control+Command+S'), ...(DEV ? [{ type: 'separator' as const }, { role: 'reload' as const }, { role: 'toggleDevTools' as const }] : []), { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(t))
}

app.whenReady().then(() => {
  store = new Store(app.getPath('userData'))
  try { store.load() } catch (e) { dialog.showErrorBox('Quick Notes', (e as Error).message) }
  try { store.backup() } catch { /* a missed daily copy is not worth stopping for */ }
  store.onChange = afterChange
  nativeTheme.themeSource = store.settings.theme
  buildMenu()
  scheduleAutoSync(); scheduleAutoBackup()
  show()
  // Pick up what other Macs wrote while this one was closed.
  setTimeout(quietSync, TEST ? 0 : 1000)
})
