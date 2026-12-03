/** A note. The body is the editor's HTML, the same format the Glaze version stores. */
export interface Note {
  id: string
  title: string
  /** True once the title was typed in; an empty title shows the first line of the note instead. */
  titleExplicit: boolean
  content: string
  createdAt: number
  updatedAt: number
  pinned?: boolean
  /** Fields written by other versions are kept as they are. */
  [other: string]: unknown
}

/** Kept after a delete so other Macs remove the note too. */
export interface DeletedNote { id: string; deletedAt: number }

/** What notes.json, the sync file and backups hold. */
export interface Library { notes: Note[]; deleted: DeletedNote[] }

export const AUTO_SYNC = [0, 5, 15, 30, 60] as const
export const AUTO_BACKUP = [0, 15, 30, 60, 180, 1440] as const
export type Theme = 'system' | 'light' | 'dark'

export interface Settings {
  theme: Theme
  sync: { filePath: string | null; autoSyncMinutes: number; lastSyncedAt: number | null; error: string | null }
  github: { auth: 'gh' | 'token' | null; login: string | null; owner: string | null; repo: string; autoBackupMinutes: number; lastBackupAt: number | null; lastBackupUrl: string | null; error: string | null }
}

export interface Status {
  /** Where notes.json lives. */
  dataFile: string
  /** Whether the GitHub CLI is installed. */
  gh: boolean
  /** The Glaze version's data folder, when there is one to import from. */
  glaze: string | null
  githubBusy: boolean
  syncBusy: boolean
  /** Size of the sync file in bytes. */
  syncSize: number | null
}

export type MenuItem = '-' | { id?: string; label: string; sublabel?: string; enabled?: boolean; checked?: boolean; accelerator?: string; submenu?: MenuItem[] }

export interface NotePatch { title?: string; titleExplicit?: boolean; content?: string }
export interface MergeCount { added: number; updated: number }

export interface Rpc {
  load(): { notes: Note[]; settings: Settings; status: Status }
  'note.create'(): Note
  'note.save'(id: string, patch: NotePatch): Note
  'note.pin'(id: string, pinned: boolean): Note
  'note.delete'(id: string): void
  'note.restore'(id: string): Note
  'note.browser'(title: string, html: string): void
  'sync.create'(): boolean
  'sync.connect'(): boolean
  'sync.now'(): number
  'sync.off'(): void
  'sync.auto'(minutes: number): void
  'sync.reveal'(): void
  export(): string | null
  import(): MergeCount | null
  'glaze.import'(): MergeCount & { settings: boolean }
  'gh.connect'(how: 'gh' | 'token', token?: string): string
  'gh.disconnect'(): void
  'gh.owners'(): string[]
  'gh.set'(x: { owner?: string; repo?: string; autoBackupMinutes?: number }): void
  'gh.backup'(): { repo: string; committed: boolean; count: number }
  theme(t: Theme): void
  copy(text: string, html?: string): void
  open(url: string): void
  menu(items: MenuItem[], at?: { x: number; y: number }): string | null
  'settings.open'(): void
  'settings.close'(): void
  'data.reveal'(): void
  /** The main window has saved everything, so the app can quit. */
  'quit.ready'(): void
}

export type Push =
  | { t: 'notes'; notes: Note[] }
  | { t: 'settings'; settings: Settings }
  | { t: 'status'; status: Status }
  | { t: 'toast'; text: string; bad?: boolean }
  | { t: 'menu'; a: string }
  /** Save anything typed but not saved yet, then say so with quit.ready. */
  | { t: 'flush' }
