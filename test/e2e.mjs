// Drives the real app on its own scratch data, with a fake GitHub and a fake Glaze folder: node test/e2e.mjs
// Set QN_BIN to the packaged app's binary to test a packaged build.
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = process.env.E2E_DIR || mkdtempSync(join(tmpdir(), 'qn-e2e-')), bin = process.env.QN_BIN
mkdirSync(dir, { recursive: true })
console.log('working in', dir)
const data = join(dir, 'data'), glaze = join(dir, 'glaze'), syncFile = join(dir, 'sync.json'), exports = join(dir, 'exports'), opened = join(dir, 'open')
for (const d of [data, glaze, exports, opened]) mkdirSync(d, { recursive: true })

// ── Fake GitHub ──
const gh = { files: {}, repos: new Map([['tester/public-one', false]]), sha: 0, puts: 0 }
const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
const srv = createServer(async (req, res) => {
  const p = new URL(req.url, 'http://x').pathname, m = req.method, body = await new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b)) })
  if (req.headers.authorization !== 'Bearer gh-test-token') return json(res, 401, { message: 'Bad credentials' })
  if (p === '/user') return json(res, 200, { login: 'tester' })
  if (p === '/user/orgs') return json(res, 200, [{ login: 'acme' }])
  if (p === '/user/repos' && m === 'POST') { const b = JSON.parse(body); gh.repos.set('tester/' + b.name, b.private); return json(res, 201, { name: b.name, private: b.private }) }
  const r = p.match(/^\/repos\/([^/]+)\/([^/]+)(\/contents\/(.+))?$/)
  if (r) {
    const full = `${r[1]}/${r[2]}`
    if (!gh.repos.has(full)) return json(res, 404, { message: 'Not Found' })
    if (!r[3]) return json(res, 200, { private: gh.repos.get(full), permissions: { push: true } })
    const f = gh.files[full + '/' + r[4]]
    if (m === 'GET') return f ? json(res, 200, { sha: f.sha, content: Buffer.from(f.text).toString('base64').replace(/(.{60})/g, '$1\n'), html_url: `https://github.com/${full}/blob/main/${r[4]}` }) : json(res, 404, { message: 'Not Found' })
    if (m === 'PUT') { const b = JSON.parse(body); if (f && b.sha !== f.sha) return json(res, 409, { message: 'sha mismatch' }); gh.puts++; gh.files[full + '/' + r[4]] = { text: Buffer.from(b.content, 'base64').toString(), sha: 's' + ++gh.sha }; return json(res, 200, { content: { html_url: `https://github.com/${full}/blob/main/${r[4]}` } }) }
  }
  return json(res, 404, { message: 'Not Found' })
})
await new Promise((r) => srv.listen(0, '127.0.0.1', r))
const port = srv.address().port
writeFileSync(join(dir, 'gh'), '#!/bin/sh\necho gh-test-token\n'); chmodSync(join(dir, 'gh'), 0o755)

// ── Glaze data: a checklist with code, a pinned note without a title, and one deletion ──
const t = Date.now() - 86400000
writeFileSync(join(glaze, 'notes.json'), JSON.stringify({
  notes: [
    { id: 'g-shop', title: 'Shopping', titleExplicit: true, content: '<ul data-type="taskList"><li data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Eggs</p></div></li></ul><pre><code class="language-js">const x = 1</code></pre>', createdAt: t, updatedAt: t },
    { id: 'g-pin', title: '', titleExplicit: false, content: '<p>Pinned thought</p><p>second line</p>', createdAt: t - 5000, updatedAt: t - 5000, pinned: true },
  ],
  deleted: [{ id: 'g-old', deletedAt: t - 1000 }],
}))
writeFileSync(join(glaze, 'sync-config.json'), JSON.stringify({ syncPath: syncFile, lastSyncedAt: t, autoSyncMinutes: 15 }))
writeFileSync(join(glaze, 'github-backup.json'), JSON.stringify({ owner: 'tester', repo: 'notes-backup', lastBackupAt: t }))

const env = { ...process.env, QN_DATA: data, QN_GLAZE_DIR: glaze, QN_GITHUB_API: `http://127.0.0.1:${port}`, QN_GH: join(dir, 'gh'), QN_EXPORT_DIR: exports, QN_OPEN_DIR: opened, QN_IMPORT_FILE: join(dir, 'import.json') }
const launch = () => _electron.launch({ ...(bin ? { executablePath: bin, args: [] } : { args: ['.'] }), env })
const errors = []
const watch = (w) => { w.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`)); w.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`) }) }

const saved = () => JSON.parse(readFileSync(join(data, 'notes.json'), 'utf8'))
const settings = () => JSON.parse(readFileSync(join(data, 'settings.json'), 'utf8'))
async function until(what, fn, ms = 6000) {
  const end = Date.now() + ms
  for (;;) {
    let v
    try { v = await fn() } catch { v = false }
    if (v) return v
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 60))
  }
}
const byTitle = (title) => saved().notes.find((n) => n.title === title)
let step = 0
const ok = (s) => console.log(`✓ ${++step}. ${s}`)

let app = await launch(), w = await app.firstWindow()
// A failed run must not leave the app running in the background.
process.on('exit', () => { try { app.process().kill() } catch { /* already gone */ } })
watch(w)
const menu = (id) => app.evaluate(({ Menu }, id) => Menu.getApplicationMenu().getMenuItemById(id).click(), id)
const pick = (id) => app.evaluate((_e, id) => { globalThis.qnPick = id }, id)
const editor = () => w.locator('.tiptap')
const entries = () => w.locator('.entry')

// 1. First launch: an empty note to type into, and the offer to import from Glaze.
await until('first note', async () => (await entries().count()) === 1)
await w.getByRole('button', { name: 'Import from Glaze' }).waitFor({ timeout: 10000 }).catch(async (e) => { await w.screenshot({ path: join(dir, 'fail.png') }); console.log(await w.evaluate(async () => JSON.stringify({ surface: document.querySelector('.surface')?.outerHTML.slice(0, 400), status: (await window.qn.call('load', [])).value?.status }))); throw e })
await w.getByRole('button', { name: 'Import from Glaze' }).click()
await until('Glaze notes', async () => (await entries().count()) === 2)
assert.match(await w.locator('.toast').textContent(), /Imported 2 new notes from Glaze, with your settings/)
assert.deepEqual(saved().notes.map((n) => n.id).sort(), ['g-pin', 'g-shop'], 'the empty first note is gone')
assert.ok(saved().deleted.some((d) => d.id === 'g-old'), 'Glaze deletions come along')
assert.deepEqual([settings().sync.filePath, settings().sync.autoSyncMinutes, settings().github.owner, settings().github.repo], [syncFile, 15, 'tester', 'notes-backup'])
await until('the sync file', () => existsSync(syncFile) && JSON.parse(readFileSync(syncFile, 'utf8')).notes.length === 2)
ok('imports notes, deletions and settings from Glaze, then syncs')

// 2. Glaze notes look right.
assert.equal(await w.locator('section[aria-label=Pinned] .entry .t').textContent(), 'Pinned thought', 'untitled notes show their first line')
await entries().filter({ hasText: 'Shopping' }).click()
await w.waitForSelector('.tiptap ul[data-type=taskList] li[data-checked=false]')
await w.waitForSelector('.tiptap pre code .hljs-keyword')
assert.equal(await w.locator('button.title').textContent(), 'Shopping')
ok('shows checklists and highlighted code from Glaze notes')

// 3. A new note saves as you type, and its first line names it in the sidebar.
await menu('new')
await until('a new note', async () => (await entries().count()) === 3)
await until('the new note focused', () => w.evaluate(() => document.activeElement?.classList.contains('tiptap')))
await w.keyboard.type('Hello world')
await until('the body saved', () => saved().notes.some((n) => n.content === '<p>Hello world</p>'))
assert.equal(await w.locator('.entry.on .t').textContent(), 'Hello world')
ok('saves typing and names the note by its first line')

// 4. A title of its own.
await w.locator('button.title').click(); await w.keyboard.type('My Plans'); await w.keyboard.press('Enter')
await until('the title saved', () => byTitle('My Plans')?.titleExplicit === true && byTitle('My Plans').content === '<p>Hello world</p>')
assert.equal(await w.locator('.entry.on .t').textContent(), 'My Plans')
ok('renames a note without touching its body')

// 5. Formatting from the Format menu.
await editor().click(); await w.keyboard.press('Meta+a'); await menu('f:bold')
await until('bold', () => byTitle('My Plans').content.includes('<strong>Hello world</strong>'))
await w.keyboard.press('Meta+ArrowDown'); await w.keyboard.press('Enter'); await menu('f:task'); await w.keyboard.type('Buy milk')
await until('a checklist', () => /data-type="taskList".*Buy milk/.test(byTitle('My Plans').content))
assert.equal(await w.getByRole('button', { name: /Checklist/ }).getAttribute('aria-pressed'), 'true')
await w.keyboard.press('Enter'); await w.keyboard.press('Enter')
ok('formats text and makes checklists')

// 6. Markdown pasted as text becomes formatting.
await w.evaluate(() => { const dt = new DataTransfer(); dt.setData('text/plain', '## Agenda\n\n- one\n- two'); document.querySelector('.tiptap').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) })
await until('pasted Markdown', () => /<h2>Agenda<\/h2><ul><li><p>one<\/p><\/li>/.test(byTitle('My Plans').content))
ok('turns pasted Markdown into headings and lists')

// 7. A pasted picture is kept inside the note.
await w.evaluate(async () => {
  const c = document.createElement('canvas'); c.width = c.height = 20; const x = c.getContext('2d'); x.fillStyle = 'red'; x.fillRect(0, 0, 20, 20)
  const blob = await new Promise((r) => c.toBlob(r, 'image/png')), dt = new DataTransfer(); dt.items.add(new File([blob], 'dot.png', { type: 'image/png' }))
  document.querySelector('.tiptap').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
})
await until('the picture', () => /<img src="data:image\/png;base64,[^"]+" alt="dot.png">/.test(byTitle('My Plans').content))
ok('keeps pasted pictures inside the note')

// 8. Links.
await editor().click(); await w.keyboard.press('Meta+ArrowDown'); await w.keyboard.press('Enter'); await w.keyboard.type('docs'); await w.keyboard.press('Shift+Meta+ArrowLeft')
// The browser moves the selection and the editor picks it up a moment later; a person is never that quick.
await until('the word selected', () => w.evaluate(() => getSelection().toString() === 'docs'))
await w.waitForTimeout(150)
await menu('f:link')
const linkBox = w.getByRole('dialog', { name: 'Add Link' })
await linkBox.getByLabel('Link address').fill('example.com'); await linkBox.getByLabel('Link address').press('Enter')
await until('the link', () => /<a [^>]*href="https:\/\/example\.com"[^>]*>docs<\/a>/.test(byTitle('My Plans').content))
ok('adds links, with https:// filled in')

// 9. Undo reaches the editor's own history.
const inEditor = () => until('the cursor back in the note', () => w.evaluate(() => document.activeElement?.classList.contains('tiptap')))
await inEditor()
await w.keyboard.press('Meta+ArrowDown'); await w.keyboard.type(' ZZZ')
await until('typed', () => byTitle('My Plans').content.includes('ZZZ'))
await menu('undo')
await until('undone', () => !byTitle('My Plans').content.includes('ZZZ'))
ok('Edit › Undo undoes typing in the note')

// 10. Ticking a box in the preview saves it.
await menu('preview')
await w.waitForSelector('.preview')
assert.match(await w.locator('.preview').innerHTML(), /<h2[^>]*>Agenda<\/h2>/)
await w.locator('.preview input[type=checkbox]').first().click()
await until('ticked', () => byTitle('My Plans').content.includes('data-checked="true"'))
await menu('preview')
await w.waitForSelector('.tiptap')
ok('previews as Markdown and ticks boxes there')

// 11. Pinning from the sidebar's menu.
await pick('pin'); await entries().filter({ hasText: 'My Plans' }).click({ button: 'right' })
await until('pinned', async () => (await w.locator('section[aria-label=Pinned] .entry').count()) === 2)
assert.equal(byTitle('My Plans').pinned, true)
ok('pins from the right-click menu')

// 12. Search.
await w.fill('#search', 'milk')
await until('search', async () => (await entries().count()) === 1)
assert.equal(await entries().first().locator('.t').textContent(), 'My Plans')
await w.fill('#search', '')
ok('searches note text')

// 13. ⌘P.
await menu('palette'); await w.keyboard.type('Shopping'); await w.keyboard.press('Enter')
await until('switched', async () => (await w.locator('button.title').textContent()) === 'Shopping')
ok('switches notes from the palette')

// 14. Delete, then Undo.
const before = await entries().count()
await menu('delete')
await until('deleted', async () => (await entries().count()) === before - 1)
assert.ok(saved().deleted.some((d) => d.id === 'g-shop'))
await w.getByRole('button', { name: 'Undo' }).click()
await until('back', async () => (await entries().count()) === before)
assert.ok(!saved().deleted.some((d) => d.id === 'g-shop'))
assert.equal(await w.locator('button.title').textContent(), 'Shopping')
ok('deletes with Undo')

// 15. Two-way sync: an edit from another Mac shows up in the open note.
await until('synced after the edits', () => { const r = JSON.parse(readFileSync(syncFile, 'utf8')); return r.notes.some((n) => n.title === 'My Plans') && r.notes.some((n) => n.id === 'g-shop') })
const remote = JSON.parse(readFileSync(syncFile, 'utf8'))
Object.assign(remote.notes.find((n) => n.id === 'g-shop'), { content: '<p>Changed elsewhere</p>', updatedAt: Date.now() + 1000 })
remote.notes.push({ id: 'r-1', title: 'From the laptop', titleExplicit: true, content: '<p>remote</p>', createdAt: Date.now(), updatedAt: Date.now() })
writeFileSync(syncFile, JSON.stringify(remote))
await menu('sync')
await until('the remote edit', async () => (await editor().textContent()) === 'Changed elsewhere')
await until('the remote note', async () => (await entries().filter({ hasText: 'From the laptop' }).count()) === 1)
ok('syncs both ways, updating the open note')

// 16. Copy Note puts Markdown on the clipboard (and rich text beside it).
await menu('copy-note')
await until('copied', () => app.evaluate(({ clipboard }) => clipboard.readText()).then((s) => s === 'Changed elsewhere'))
ok('copies the note')

// 17. Open in Browser writes a page of its own.
await menu('browser')
const page = await until('the page', () => readdirSync(opened).find((f) => f === 'Shopping.html'))
assert.match(readFileSync(join(opened, page), 'utf8'), /<!DOCTYPE html>[\s\S]*<title>Shopping<\/title>[\s\S]*Changed elsewhere/)
ok('opens the note as a web page')

// 18. Export, then import brings back a deleted note.
await menu('export')
const exported = await until('the export', () => readdirSync(exports).find((f) => /^quick-notes-\d{4}-\d\d-\d\d\.json$/.test(f)))
copyFileSync(join(exports, exported), join(dir, 'import.json'))
await pick('delete'); await entries().filter({ hasText: 'From the laptop' }).click({ button: 'right' })
await until('deleted', async () => (await entries().filter({ hasText: 'From the laptop' }).count()) === 0)
await menu('import')
await until('imported', async () => (await entries().filter({ hasText: 'From the laptop' }).count()) === 1)
assert.match(await w.locator('.toast').textContent(), /Imported 1 new note/)
ok('exports, and importing brings back what was deleted')

// 19. GitHub backup from Settings.
await w.evaluate(() => window.qn.call('settings.open', []))
const sw = await until('the Settings window', () => app.windows().find((x) => x.url().endsWith('#settings')))
watch(sw)
await sw.getByRole('button', { name: 'Connect with GitHub CLI' }).click()
await sw.getByText('@tester', { exact: true }).waitFor()
await sw.getByRole('button', { name: 'Back Up Now' }).click()
await sw.getByText(/Last backed up/).waitFor()
const file = gh.files['tester/notes-backup/quick-notes-backup.json']
assert.ok(gh.repos.get('tester/notes-backup') === true && JSON.parse(file.text).notes.some((n) => n.title === 'My Plans'), 'made a private repository with the notes')
await sw.getByRole('button', { name: 'Back Up Now' }).click()
await sw.getByText('tester/notes-backup is already up to date').waitFor()
assert.equal(gh.puts, 1, 'nothing committed when nothing changed')
await sw.getByLabel('Repository').fill('public-one'); await sw.getByLabel('Repository').press('Enter')
await sw.getByRole('button', { name: 'Back Up Now' }).click()
await sw.getByText(/is public\. Quick Notes only saves to private repositories/).first().waitFor()
ok('backs up to a private GitHub repository only')

// 20. Theme.
await sw.getByRole('radio', { name: 'Dark' }).click()
await until('dark', () => settings().theme === 'dark')
assert.equal(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'dark')
ok('changes the theme')

// 21. Quitting right after typing keeps what was typed.
await entries().filter({ hasText: 'My Plans' }).click()
await editor().click(); await w.keyboard.press('Meta+ArrowDown'); await w.keyboard.type(' Last words')
await Promise.all([app.waitForEvent('close'), app.evaluate(({ app }) => { setTimeout(() => app.quit(), 0) })])
assert.ok(byTitle('My Plans').content.includes('Last words'), 'saved on the way out')
assert.ok(JSON.parse(readFileSync(syncFile, 'utf8')).notes.find((n) => n.title === 'My Plans').content.includes('Last words'), 'and synced on the way out')
ok('saves and syncs when quitting mid-typing')

// 22. Everything is there after a restart, with the same note open.
app = await launch(); w = await app.firstWindow(); watch(w)
await until('notes', async () => (await w.locator('.entry').count()) === 4)
assert.equal(await w.locator('button.title').textContent(), 'My Plans')
assert.ok(existsSync(join(data, 'backups')), 'a daily copy is kept')
assert.ok(!existsSync(join(data, 'secrets.json')) || !readFileSync(join(data, 'secrets.json'), 'utf8').includes('gh-test-token'), 'the CLI token is never stored')
await app.close()
ok('keeps everything across a restart')

srv.close()
assert.deepEqual(errors, [], 'no errors in the windows')
console.log('E2E OK')
