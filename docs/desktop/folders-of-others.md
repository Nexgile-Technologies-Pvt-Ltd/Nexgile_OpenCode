# A folder, a page or a server of somebody else: what it can do on your computer

A repository that you clone, an archive that you unpack, a page that an agent shows you and the server of a source come from
somebody else. This page says what the desktop app and the program for the terminal let them do. In a cloud workspace everything
runs in the workspace's own box instead ([workspaces and runners](../cloud/workspaces-and-runners.md)).

| What comes from outside | What it can do |
|---|---|
| A file with a head between two `---` (a skill, a rule, a spec) | It is read as data. A head that names a language (`---js`) is text |
| The settings of Git in the folder's `.git`, its hooks and its submodules | They start nothing until you trust the folder. Git is asked only for what starts no program of theirs, and where that is not possible the app says so |
| A program with a known name in the folder (`git.exe`, `npx.cmd`) | Windows would take it first. The app calls programs by their whole path, from your `PATH` alone |
| A link to a page of the web, or for a mail | It opens in your browser or mail program |
| A link to another program (`obsidian:`, `vscode:`) | The system's own window asks you, with the address. You can say "Don't ask again" for one kind of link until the app is closed |
| A link of a kind that starts parts of the system or connects to another computer (`file:`, `search-ms:`, `smb:` and the others in [`url-safety.ts`](../../packages/shared/src/utils/url-safety.ts)) | It is never opened, and the app says why |
| A file of the folder that is a program (`guide.command`, `report.js` on Windows, `guide.desktop`) | "Open" asks first, and offers to show it in its folder. The list for each system is in [`program-files.ts`](../../packages/shared/src/utils/program-files.ts) |
| A page that is previewed, and a creation | It runs in a frame without any right of the system: no notifications, no camera, no microphone. A link in it goes the way of every link |
| The server of a source, when you sign in to it | It names the page for the sign-in. Only a page of the web is opened |

## How it is built

- Everything that the desktop app hands to the system goes through
  [`open-outside.ts`](../../apps/electron/src/main/open-outside.ts). The question is a window of the system and not of the app, so that
  no page can answer it. `open-outside-places.test.ts` knows each place that opens an address or a file, and why it may.
- What a frame asks the system for is answered in [`frame-permissions.ts`](../../apps/electron/src/main/frame-permissions.ts).
- Git in a folder: [`own-programs.ts`](../../packages/shared/src/git/own-programs.ts). Programs by their whole path:
  [`program-on-path.ts`](../../packages/session-tools-core/src/program-on-path.ts). Both have a test that finds a new call which goes
  past them.
- The test in the real app is [`open-outside.e2e.ts`](../../apps/electron/e2e/open-outside.e2e.ts).
