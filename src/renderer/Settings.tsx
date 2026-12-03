import { useEffect, useState } from 'react'
import { bytes, dateTime } from '../shared/logic.ts'
import { AUTO_BACKUP, AUTO_SYNC, type Theme } from '../shared/types.ts'
import { backupNow, boot, call, exportFile, fail, importFile, importGlaze, menu, toast, useStore } from './store.ts'
import { Icon, Toast } from './ui.tsx'

const base = (p: string) => p.split('/').pop() || p
const every = (m: number) => (m === 0 ? 'Off' : m === 60 ? 'Every hour' : m === 1440 ? 'Every day' : m > 60 ? `Every ${m / 60} hours` : `Every ${m} minutes`)
const home = (p: string) => p.replace(/^\/Users\/[^/]+/, '~')

export function Settings() {
  const { ready, settings, status } = useStore()
  useEffect(() => {
    boot()
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !(document.activeElement instanceof HTMLInputElement) && !(document.activeElement instanceof HTMLSelectElement)) call('settings.close') }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [])
  if (!ready || !settings || !status) return null
  return <div className="settings"><div className="drag"><h1>Settings</h1></div>
    <div className="scroll"><div className="sections">
      <section>
        <h2>Appearance</h2>
        <div className="card"><b className="grow">Theme</b>
          <div className="seg" role="radiogroup" aria-label="Theme">{(['system', 'light', 'dark'] as Theme[]).map((t) => <button key={t} role="radio" aria-checked={settings.theme === t} className={settings.theme === t ? 'on' : ''} onClick={() => call('theme', t).catch(fail)}>{t === 'system' ? 'Auto' : t[0].toUpperCase() + t.slice(1)}</button>)}</div></div>
      </section>

      <SyncSection />
      <GitHubSection />

      <section>
        <h2>Backup and restore</h2>
        <p className="muted">Export saves all your notes to a file. Importing one adds the notes that are not here and newer versions of the ones that are, and brings back notes deleted since. Nothing here is removed.</p>
        <div className="card"><div className="grow"><b>Backup file</b><small className="muted">A JSON file of every note, pictures included.</small></div>
          <button onClick={exportFile}>Export…</button><button onClick={importFile}>Import…</button></div>
        {status.glaze && <div className="card"><div className="grow"><b>Glaze version</b><small className="muted">Copies your notes, the sync file and the GitHub repository. GitHub has to be connected again. The Glaze app is only read.</small></div>
          <button onClick={importGlaze}>Import from Glaze</button></div>}
      </section>

      <section>
        <h2>Your data</h2>
        <div className="card"><div className="grow min"><b>Stored on this Mac</b><small className="muted mono" title={status.dataFile}>{home(status.dataFile)}</small></div>
          <button onClick={() => call('data.reveal').catch(fail)}>Show in Finder</button></div>
      </section>
    </div></div>
    <Toast />
  </div>
}

function SyncSection() {
  const { settings, status } = useStore(), s = settings!.sync
  const start = (existing: boolean) => call(existing ? 'sync.connect' : 'sync.create').then((ok) => { if (ok) toast('Synced') }, fail)
  async function more(e: React.MouseEvent) {
    const a = await menu([{ id: 'create', label: 'Create New File…' }, { id: 'connect', label: 'Use Existing File…' }, '-', { id: 'reveal', label: 'Show in Finder' }], e)
    if (a === 'create' || a === 'connect') start(a === 'connect')
    else if (a === 'reveal') call('sync.reveal').catch(fail)
  }
  return <section>
    <h2>Two-way sync</h2>
    <p className="muted">Point this Mac and another at the same file in iCloud Drive or Dropbox. Each Mac keeps the newest edit of every note, and deletions carry across. Changes sync a moment after you stop typing, and when the app opens.</p>
    {s.filePath ? <>
      <div className="card">
        <div className="grow min"><b>Syncing with</b><div className="mono" title={s.filePath}>{base(s.filePath)}</div>
          <small className={s.error ? 'warn' : 'muted'}>{s.error ? s.error : [s.lastSyncedAt ? `Last synced ${dateTime(s.lastSyncedAt)}` : 'Not synced yet', status!.syncSize != null ? bytes(status!.syncSize) : null].filter(Boolean).join(' · ')}</small></div>
        <button disabled={status!.syncBusy} onClick={() => call('sync.now').then(() => toast('Synced'), fail)}>{status!.syncBusy ? 'Syncing…' : 'Sync Now'}</button>
        <button onClick={() => call('sync.off').then(() => toast('Sync is off'), fail)}>Turn Off</button>
        <button className="tool" aria-label="More sync file options" onClick={more}><Icon n="more" /></button>
      </div>
      <div className="card"><div className="grow"><b>Sync automatically</b><small className="muted">Also syncs on a schedule, to pick up changes from your other Macs.</small></div>
        <select aria-label="Sync automatically" value={s.autoSyncMinutes} onChange={(e) => call('sync.auto', Number(e.target.value)).catch(fail)}>{AUTO_SYNC.map((m) => <option key={m} value={m}>{every(m)}</option>)}</select></div>
    </> : <div className="card"><div className="grow"><b>Not syncing</b><small className="muted">Make a new sync file, or use the one from your other Mac.</small></div>
      <button className="primary" onClick={() => start(false)}>Create New…</button><button onClick={() => start(true)}>Use Existing…</button></div>}
  </section>
}

function GitHubSection() {
  const { settings, status } = useStore(), g = settings!.github
  const [token, setToken] = useState(''), [useToken, setUseToken] = useState(false), [repo, setRepo] = useState(g.repo), [owners, setOwners] = useState<string[] | null>(null), [busy, setBusy] = useState(false)
  useEffect(() => setRepo(g.repo), [g.repo])
  useEffect(() => { setOwners(null); if (g.auth) call('gh.owners').then(setOwners, () => setOwners(null)) }, [g.auth, g.login])
  const connect = (how: 'gh' | 'token') => { setBusy(true); call('gh.connect', how, token).then((l) => { toast(`Connected as @${l}`); setToken('') }, fail).finally(() => setBusy(false)) }
  const saveRepo = () => { if (repo.trim() !== g.repo) call('gh.set', { repo }).catch((e) => { setRepo(g.repo); fail(e) }) }
  const owner = g.owner ?? g.login ?? '', list = [...new Set([...(owners ?? [g.login ?? '']), owner].filter(Boolean))]
  return <section>
    <h2>GitHub backup</h2>
    <p className="muted">Saves <code>quick-notes-backup.json</code> to a private repository, which is made for you if it does not exist. Public repositories are refused. Nothing is committed when nothing changed.</p>
    {g.auth ? <>
      <div className="card"><Icon n="github" /><div className="grow"><b>@{g.login}</b><small className="muted">{g.auth === 'gh' ? 'Signed in through the GitHub CLI' : 'Signed in with a token, kept in your keychain'}</small></div>
        <button onClick={() => call('gh.disconnect').catch(fail)}>Disconnect</button></div>
      <div className="card col">
        <div className="row"><label className="stack grow">Store under<select value={owner} onChange={(e) => call('gh.set', { owner: e.target.value }).catch(fail)}>
          {list.map((o) => <option key={o} value={o}>{o === g.login ? `${o} (personal)` : o}</option>)}</select></label>
          <label className="stack grow">Repository<input value={repo} onChange={(e) => setRepo(e.target.value)} onBlur={saveRepo} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} spellCheck={false} /></label></div>
        <div className="row"><small className={`grow ${g.error ? 'warn' : 'muted'}`}>{g.error ? g.error : g.lastBackupAt ? `Last backed up ${dateTime(g.lastBackupAt)}` : 'Not backed up yet'}
          {g.lastBackupUrl && !g.error && <> · <button className="link" onClick={() => call('open', g.lastBackupUrl!).catch(fail)}>Open repository</button></>}</small>
          <button className="primary" disabled={status!.githubBusy || !repo.trim()} onClick={async () => { if (repo.trim() !== g.repo) { try { await call('gh.set', { repo }) } catch (e) { return fail(e) } } backupNow() }}>{status!.githubBusy ? 'Backing Up…' : 'Back Up Now'}</button></div>
      </div>
      <div className="card"><div className="grow"><b>Back up automatically</b><small className="muted">While Quick Notes is running.</small></div>
        <select aria-label="Back up automatically" value={g.autoBackupMinutes} onChange={(e) => call('gh.set', { autoBackupMinutes: Number(e.target.value) }).catch(fail)}>{AUTO_BACKUP.map((m) => <option key={m} value={m}>{every(m)}</option>)}</select></div>
    </> : <div className="card col">
      {g.owner || g.repo !== 'quick-notes-backup' ? <small className="muted">Will back up to <b>{g.owner ? `${g.owner}/` : ''}{g.repo}</b> once connected.</small> : null}
      {status!.gh && !useToken ? <div className="row"><div className="grow"><b>Not connected</b><small className="muted">Uses the account you signed in to with <code>gh auth login</code>.</small></div>
        <button className="primary" disabled={busy} onClick={() => connect('gh')}>Connect with GitHub CLI</button></div>
        : <div className="row"><label className="stack grow">Fine-grained token with Contents: read and write (and Administration to create the repository)<input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="github_pat_…" /></label>
          <button className="primary end" disabled={busy || !token.trim()} onClick={() => connect('token')}>Connect</button></div>}
      {status!.gh && <button className="link start" onClick={() => setUseToken(!useToken)}>{useToken ? 'Use the GitHub CLI instead' : 'Use a token instead'}</button>}
    </div>}
  </section>
}
