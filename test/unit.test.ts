import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { groupNotes, mergeLibraries, parseLibrary, relative, rowDate } from '../src/shared/logic.ts'
import type { Note } from '../src/shared/types.ts'
import { cleanSettings, Store } from '../src/main/store.ts'

const note = (id: string, updatedAt: number, extra: Partial<Note> = {}): Note => ({ id, title: '', titleExplicit: false, content: `<p>${id}</p>`, createdAt: 1, updatedAt, ...extra })
const scratch = () => mkdtempSync(join(tmpdir(), 'qn-unit-'))

test('files from the Glaze version and others are read, anything else is refused', () => {
  const lib = parseLibrary({ notes: [note('a', 5, { extra: 'kept', pinned: true }), { id: 'bad' }, null], deleted: [{ id: 'x', deletedAt: 3 }, { id: 'y' }] })!
  assert.equal(lib.notes.length, 1)
  assert.equal(lib.notes[0].extra, 'kept', 'fields from other versions stay')
  assert.equal(lib.notes[0].pinned, true)
  assert.deepEqual(lib.deleted, [{ id: 'x', deletedAt: 3 }])
  assert.deepEqual(parseLibrary({ notes: [] }), { notes: [], deleted: [] }, 'a file without deletions is fine')
  for (const bad of [null, [], { entries: [] }, { notes: 'x' }, 'notes']) assert.equal(parseLibrary(bad), null)
})

test('sync keeps the newest edit, and deletions win unless the note was edited afterwards', () => {
  const local = { notes: [note('a', 10, { content: 'mine' }), note('b', 10), note('c', 50)], deleted: [{ id: 'gone', deletedAt: 20 }] }
  const remote = { notes: [note('a', 20, { content: 'theirs' }), note('b', 5, { content: 'older' }), note('gone', 10), note('new', 30)], deleted: [{ id: 'b', deletedAt: 15 }, { id: 'c', deletedAt: 40 }] }
  const m = mergeLibraries(local, remote)
  assert.deepEqual(m.notes.map((n) => n.id), ['c', 'new', 'a'], 'newest first')
  assert.equal(m.notes.find((n) => n.id === 'a')!.content, 'theirs')
  assert.deepEqual(m.deleted.map((d) => d.id).sort(), ['b', 'gone'], 'c was edited after its delete, so it lives and loses the delete')
  assert.deepEqual(mergeLibraries(m, m), m, 'merging twice changes nothing')
})

test('the sidebar groups, like Notes', () => {
  const now = new Date(2026, 10, 30, 15), at = (d: number, h = 12) => new Date(2026, 10, 30 - d, h).getTime()
  const g = groupNotes([note('today', at(0)), note('pin', at(40), { pinned: true }), note('y', at(1)), note('week', at(5)), note('month', at(20)), note('sept', new Date(2026, 8, 3).getTime()), note('old', new Date(2025, 0, 1).getTime())], now)
  assert.deepEqual(g.map((x) => x.title), ['Pinned', 'Today', 'Yesterday', 'Previous 7 Days', 'Previous 30 Days', new Date(2026, 8, 1).toLocaleDateString(undefined, { month: 'long' }), '2025'])
  assert.equal(rowDate(at(1), now), 'Yesterday')
  assert.equal(relative(Date.now() - 5 * 60000), '5m ago')
})

test('the store: titles, pins, deleting and bringing back', () => {
  const dir = scratch(), s = new Store(dir)
  let changes = 0
  s.onChange = () => changes++
  const a = s.create()
  assert.equal(s.save(a.id, { content: '<p>hello</p>' }).content, '<p>hello</p>')
  assert.equal(s.save(a.id, { title: '  Plans ', titleExplicit: true }).title, 'Plans')
  assert.equal(s.note(a.id).content, '<p>hello</p>', 'a title change leaves the body alone')
  assert.equal(s.save(a.id, { content: '<p>more</p>' }).title, 'Plans', 'a body change leaves the title alone')
  assert.deepEqual([s.save(a.id, { title: '  ', titleExplicit: true }).title, s.note(a.id).titleExplicit], ['', false], 'an empty title clears it')
  const before = s.note(a.id).updatedAt
  s.pin(a.id, true)
  assert.equal(s.note(a.id).updatedAt, before, 'pinning is not an edit')
  s.delete(a.id)
  assert.equal(s.notes.length, 0); assert.deepEqual(s.deleted.map((d) => d.id), [a.id])
  const back = s.restore(a.id)
  assert.ok(back.updatedAt >= s.deleted.reduce((m, d) => Math.max(m, d.deletedAt), 0))
  assert.deepEqual([s.notes.length, s.deleted.length], [1, 0])
  assert.throws(() => s.restore(a.id), /no longer/)
  assert.throws(() => s.save('nope', {}), /gone/)
  assert.ok(changes >= 7)
  const again = new Store(dir); again.load()
  assert.deepEqual([again.notes[0].pinned, again.notes[0].content], [true, '<p>more</p>'])
  again.backup()
  assert.equal(readdirSync(join(dir, 'backups')).length, 1)
})

test('merging and importing', () => {
  const s = new Store(scratch())
  s.notes = [note('a', 10), note('b', 10)]
  assert.equal(s.merge({ notes: [note('a', 10)], deleted: [] }), false, 'nothing new')
  assert.equal(s.merge({ notes: [note('a', 20, { content: 'new' })], deleted: [{ id: 'b', deletedAt: 30 }] }), true)
  assert.deepEqual(s.notes.map((n) => n.id), ['a'])
  // A backup brings back a note deleted since, and it stays back after the next sync.
  const r = s.importNotes([note('b', 10), note('a', 5), note('c', 1)])
  assert.deepEqual(r, { added: 2, updated: 0 })
  assert.ok(!s.deleted.some((d) => d.id === 'b'))
  assert.ok(s.notes.find((n) => n.id === 'b')!.updatedAt > 30)
  s.merge({ notes: [], deleted: [{ id: 'b', deletedAt: 30 }] })
  assert.ok(s.notes.some((n) => n.id === 'b'), 'the old delete does not win again')
})

test('an unreadable notes file is set aside, not written over', () => {
  const dir = scratch(), s = new Store(dir)
  writeFileSync(join(dir, 'notes.json'), '{ broken')
  assert.throws(() => s.load(), /set aside/)
  assert.ok(readdirSync(dir).some((f) => f.startsWith('notes.json.unreadable-')))
  assert.ok(!existsSync(join(dir, 'notes.json')))
})

test('settings are cleaned up', () => {
  const s = cleanSettings({ theme: 'neon', sync: { filePath: '/x.json', autoSyncMinutes: 7 }, github: { auth: 'oauth', repo: '', autoBackupMinutes: 60 } })
  assert.deepEqual([s.theme, s.sync.filePath, s.sync.autoSyncMinutes, s.github.auth, s.github.repo, s.github.autoBackupMinutes], ['system', '/x.json', 0, null, 'quick-notes-backup', 60])
  const dir = scratch(), st = new Store(dir)
  st.settings.sync.autoSyncMinutes = 15; st.saveSettings()
  assert.equal(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).sync.autoSyncMinutes, 15)
})
