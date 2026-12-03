# Quick Notes

A Mac app for jotting things down fast, laid out like Apple Notes: your notes in a sidebar grouped by date, and a rich-text editor beside it. Notes can hold checklists, code with syntax highlighting, tables, links and pictures, and you can preview any note as Markdown.

Your notes stay on your Mac. Nothing leaves it unless you turn something on: a sync file you choose, or a private GitHub repository.

Built with Electron, React and Tiptap. It started as a rebuild of a Glaze app, and it still reads that app's notes and writes the same sync format.

## Features

- **Rich text that saves as you type.**
  - Headings, bold, italic, underline, strikethrough, inline code, lists, quotes, links and code blocks, from the Format menu (Aa) or the keyboard.
  - Checklists, including nested ones.
- **Pictures.** Paste or drop an image into a note. Large ones are scaled down, and they are kept inside the note, so they travel with sync and backups.
- **Code.** Code blocks are highlighted, and hovering over code shows a copy button.
- **Markdown.**
  - Paste Markdown and it turns into real formatting.
  - Preview (⇧⌘P) shows the note rendered as Markdown, tables included. Checkboxes can still be ticked there.
- **Titles.** Click the title to name a note. Until you do, the sidebar shows its first line.
- **Sidebar like Notes.** Pinned notes first, then Today, Yesterday, Previous 7 Days, Previous 30 Days, earlier months and years.
- **Find things.**
  - Search the sidebar with ⌘F.
  - Jump to any note, or run an action, with ⌘P.
- **Share a note.**
  - **Copy Note** puts it on the clipboard as rich text, with Markdown for apps that only take text.
  - **Open in Browser** shows it as a web page.
- **Sync and backup.**
  - Two-way sync between Macs through a file in iCloud Drive or Dropbox.
  - Backups to a private GitHub repository.
  - Export and import.
  - Daily local copies.

## Requirements

- macOS 13 or newer (Apple silicon or Intel)
- Node.js 22.6 or newer, to build

## Install

There are no prebuilt downloads yet, so you build it yourself:

```sh
git clone <this repository>
cd quick-notes-app
npm install
npm run install-app      # builds the app and puts it in /Applications
```

To try it without installing, run `npm start`.

## Using it

Press ⌘N and start typing. There is no Save button: notes save a moment after you stop typing, and before the app quits.

- **Pin a note.** Right-click it in the sidebar, or use the ⋯ menu.
- **Delete a note.** Do the same, then click Undo in the message that appears if you change your mind.
- **Rename a note.** Click its title. Enter keeps the new title and Escape cancels. An empty title goes back to showing the first line.
- **Hide the title or the sidebar.** Use ⇧⌘T for the title and ⌃⌘S for the sidebar.
- **Open a link.** ⌘-click it.

### Shortcuts

| | |
| --- | --- |
| ⌘N | New note |
| ⌘P | Go to a note, or run an action |
| ⌘F | Search |
| ⇧⌘P | Preview or edit |
| ⇧⌘T | Show or hide the title |
| ⌃⌘S | Show or hide the sidebar |
| ⌘B, ⌘I, ⌘U | Bold, italic, underline |
| ⇧⌘X | Strikethrough |
| ⌘E | Inline code |
| ⇧⌘L | Checklist |
| ⌘K | Link |
| ⌘, | Settings |

## Settings

- **Two-way sync.**
  - Create a sync file in iCloud Drive or Dropbox, or choose the one your other Mac uses. Each Mac keeps the newest edit of every note, and deletions carry across.
  - Syncs when the app opens, a moment after you stop typing, on a schedule you choose, when you click Sync Now, and when you quit.
  - A file that isn't a Quick Notes sync file is never written over.
- **GitHub backup.** Connect through the [`gh` CLI](https://cli.github.com/) or with a fine-grained token.
  - Back Up Now writes `quick-notes-backup.json` to a private repository under your account or one of your organizations. The repository is created if needed.
  - It can also back up on a schedule. Nothing is committed when nothing changed.
  - Public repositories are refused.
- **Backup and restore.**
  - Export saves every note, pictures included, to a JSON file.
  - Import adds the notes that are missing and newer versions of the ones you have, and brings back notes deleted since. It never removes anything.

## Privacy

- **Your notes.** Everything is in `~/Library/Application Support/Quick Notes/`:
  - The notes are in `notes.json` and the settings in `settings.json`.
  - 14 daily copies are kept in `backups/`.
- **Tokens.** A GitHub token is encrypted with the macOS keychain and kept in `secrets.json`, separate from the notes. With the GitHub CLI, no token is stored at all.
- **What it sends, and only when you use it:**
  - **GitHub:** your notes, to a private repository.

## Coming from the Glaze app

On first launch, the sidebar offers **Import from Glaze**. It is also in Settings > Backup and restore.

- **What it brings over.**
  - Every note, with its title, pin and dates, plus the record of deleted notes.
  - Your sync file and its schedule, and your GitHub repository.
- **What changes in Glaze.** Nothing. The Glaze app's notes are only read, and running the import again adds only what is new.
- **What to set up again.** GitHub, because the Glaze app's sign-in cannot be read by another app.
- **Sharing the sync file.** Both apps can use the same sync file at the same time. Sync is two-way in both, so each picks up the other's changes.

## Development

```sh
npm start              # build and run
npm run typecheck      # TypeScript
npm test               # unit tests
npm run package        # build the app into dist/
npm run install-app    # package, then install or update /Applications/Quick Notes.app
```

The end-to-end test runs the real app against fakes: a GitHub server, Glaze data and a sync file. It never touches your notes:

```sh
npm run e2e
# To test a packaged build: QN_BIN="dist/Quick Notes-darwin-arm64/Quick Notes.app/Contents/MacOS/Quick Notes" node test/e2e.mjs
```

### Layout

| Folder | What's in it |
| --- | --- |
| `src/main` | The Electron main process: storage, sync, GitHub, Glaze import, menus |
| `src/renderer` | The React interface (state in zustand) and the Tiptap editor, for the main window and Settings |
| `src/renderer/lib` | Markdown preview, code highlighting, pictures and note text |
| `src/shared` | Types, sync merging and date grouping, used by both sides |
| `test` | Unit tests and the end-to-end test |
