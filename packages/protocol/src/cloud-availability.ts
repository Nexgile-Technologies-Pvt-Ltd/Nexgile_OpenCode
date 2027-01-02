/**
 * What every RPC channel does in the cloud (RUN-10, #387): which host answers it, whether it works
 * today or which issue delivers it, the lowest workspace role that may call it, and why a channel is
 * not offered. This is the only channel-by-channel availability table of the platform plan:
 *
 * - the cloud runner enforces it on every call (`apps/cloud-runner/src/channel-guard.ts`);
 * - the web app reads it to hide or replace what is not offered (WEB-02, FND-03's capability values);
 * - platform-api's gateway refuses early with the same table (PLT-08), never with a list of its own;
 * - `docs/cloud-features.md` is generated from it (`bun run scripts/cloud-availability/render-docs.ts`);
 * - so is the help page `cloud-differences.md`, what Cloud does not do yet (`render-docs.ts --user`, OPS-09), with the
 *   words for people in `scripts/cloud-availability/user-differences.ts`.
 *
 * Every channel of `RPC_CHANNELS` has exactly one entry, written out by name (no prefix rules), so a
 * reviewer sees each decision. `packages/protocol/src/__tests__/cloud-availability.test.ts`
 * fails when a channel has no entry. To classify a new channel, start from the draft rules:
 * `bun run scripts/cloud-availability/draft.ts --missing`.
 *
 * Roles are the workspace roles of D11 from the token's `role` claim (RUN-01): `viewer` reads and
 * watches; `editor` works on the workspace's content (sessions, threads, files,
 * artifacts, pages, specs, git); `owner` changes what applies to every member (connections, settings,
 * sources and MCP servers, permissions, hooks and automations) or reaches outside the workspace.
 *
 * `rights` are what the organisation's own roles are put together from (CTL-3, `cloud-rights.ts`): a call needs the role AND these.
 *
 * Not re-exported from `@nexgile/protocol` or `@nexgile/shared/protocol`, so the desktop bundles never
 * carry the table (the desktop does not read it). Import `@nexgile/protocol/cloud-availability`
 * (`@nexgile/shared/protocol/cloud-availability` re-exports it, FND-04).
 *
 * Browser-safe: no Node imports.
 */

import type { CloudNeed } from './cloud-rights'

/** Who answers a channel in the cloud. */
export type CloudHost = 'runner' | 'web' | 'platform' | 'none'

/** The words of the plan conventions (#367), used in docs and in FND-03's capability values. */
export const CLOUD_HOST_LABEL: Readonly<Record<CloudHost, string>> = {
  runner: 'served by runner',
  web: 'served by web host',
  platform: 'served by platform-api',
  none: 'not offered',
}

/** `planned` only with host `runner`, `web` or `platform`, and always with the issue that delivers it. */
export type CloudStatus = 'available' | 'planned'

/** The workspace roles of D11, lowest first. */
export type CloudRole = 'viewer' | 'editor' | 'owner'

export const CLOUD_ROLE_ORDER: readonly CloudRole[] = ['viewer', 'editor', 'owner']

/** `invoke`: a client calls it and waits for the answer. `push`: the server sends it to clients. */
export type ChannelKind = 'invoke' | 'push'

export interface CloudChannelEntry {
  host: CloudHost
  status: CloudStatus
  /** The issue of the platform plan that delivers it (required when `planned`), for example `RUN-07`. */
  issue?: string
  /** The lowest workspace role that may call it: required for host `runner` and kind `invoke`, unless `callers` is `platform`. */
  minRole?: CloudRole
  /**
   * The rights of the organisation's own roles that it needs beside the place (CTL-3): all of these, and of an inner list one. Required where `minRole` is
   * `editor` or `owner`, `[]` where the place alone decides; what the arguments of a call add is in `cloud-rights.ts`.
   */
  rights?: readonly CloudNeed[]
  /** Only platform services (PLT-15's `PLATFORM_SERVICES`) call it, never a person's client. */
  callers?: 'platform'
  kind: ChannelKind
  /** One line: what it does in the cloud, or why it is not offered. */
  note: string
}

/**
 * The client capabilities a server-core handler may ask a connected tab for
 * (`packages/server-core/src/transport/capabilities.ts`), and what the web app answers (WEB-02 step 3).
 */
export const CLOUD_CLIENT_CAPABILITIES: Readonly<Record<string, { providedBy: 'web' | 'none'; note: string }>> = {
  'client:openExternal': { providedBy: 'web', note: 'Opens the link in a new browser tab.' },
  'client:confirmDialog': { providedBy: 'web', note: 'Shows the question in the web app and answers with the button pressed.' },
  'client:openFileDialog': {
    providedBy: 'web',
    note: 'Files only: the tab uploads the picked files to the workspace and answers with their runner paths (WEB-02 step 4).',
  },
  'client:openPath': {
    providedBy: 'web',
    note: 'A notice that names the runner file, with "Copy path" and "Download" (WEB-09): a request from the runner has no click behind it, so the tab never downloads by itself.',
  },
  'client:showItemInFolder': {
    providedBy: 'web',
    note: 'A notice that names the runner path, with "Copy path" and "Download" (WEB-09; a folder gets "Copy path" only).',
  },
  'client:browser:invoke': {
    providedBy: 'none',
    note: 'The runner drives its own browser (RUN-06); a tab never lends its browser to the agent.',
  },
}

/** Matches the issue IDs of the platform plan (#367), for example `RUN-07` or `WEB-16`. */
export const PLAN_ISSUE_ID = /^(RUN|WEB|PLT|SPC|SAG|HND|OPS|FND|DSK)-\d{2}$/

/** The entry of a channel, or undefined. Looks at the table's own keys only (`constructor` never matches). */
export function cloudChannel(channel: string, table: Readonly<Record<string, CloudChannelEntry>> = CLOUD_CHANNELS): CloudChannelEntry | undefined {
  return Object.prototype.hasOwnProperty.call(table, channel) ? table[channel] : undefined
}

/** Whether the runner answers the channel today. */
export function isAvailableOnRunner(channel: string, table: Readonly<Record<string, CloudChannelEntry>> = CLOUD_CHANNELS): boolean {
  const entry = cloudChannel(channel, table)
  return entry?.host === 'runner' && entry.status === 'available'
}

/** Whether `role` is at least `minRole` (an unknown role is below every role). */
export function roleAtLeast(role: string, minRole: CloudRole): boolean {
  return CLOUD_ROLE_ORDER.indexOf(role as CloudRole) >= CLOUD_ROLE_ORDER.indexOf(minRole)
}

// Notes repeated by many entries.
const SAME = 'As on the desktop.'
const PUSHED = 'Pushed by the runner to the workspace\'s tabs, as on the desktop.'

/**
 * One entry per channel of `RPC_CHANNELS`, grouped by namespace (the `RPC_CHANNELS` key) with a
 * comment per group. Reviewed by hand at RUN-10 (#387); every new channel needs its own decision.
 */
export const CLOUD_CHANNELS: Readonly<Record<string, CloudChannelEntry>> = {
  // server (8): Server status; the runner has one engine workspace.
  'server:getWorkspaces': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'server:createWorkspace': { host: 'none', status: 'available', kind: 'invoke', note: 'RUN-03 creates the one engine workspace of a cloud workspace.' },
  'server:getStatus': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'server:getHealth': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'server:getActiveSessions': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'server:shuttingDown': { host: 'runner', status: 'available', kind: 'push', note: 'Pushed when the runner stops (idle stop, deploy).' },
  'server:statusChanged': { host: 'none', status: 'available', kind: 'push', note: 'Nothing emits it: no server sends it since remote-server workspaces were removed.' },
  'server:homeDir': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The runner\'s home folder.' },

  // sessions (35): Chats: reads for viewers, work for editors.
  'sessions:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'sessions:getUnreadSummary': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'sessions:markAllRead': { host: 'runner', status: 'available', minRole: 'editor', rights: [], kind: 'invoke', note: 'What is unread is kept once for the workspace, not per person: a viewer cannot clear it for the others, as with "Mark as read" of one chat.' },
  'sessions:unreadSummaryChanged': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'sessions:create': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'Refused with DISK_FULL while the workspace volume is full, RUN-09; a working folder is only a folder inside the checkouts folder or the temporary folder, RUN-03 (runner override).' },
  'sessions:runUtilityCompletion': { host: 'none', status: 'available', kind: 'invoke', note: 'Nexgile Assist\'s Rewrite and Translate: Nexgile Assist is a macOS desktop helper for local workspaces, and the web app has none.' },
  'sessions:delete': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'Also ends what the session\'s commands left running, RUN-09 (runner override).' },
  'sessions:getMessages': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'sessions:getMetadata': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'sessions:sendMessage': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'Starts a turn on the workspace\'s AI connection.' },
  'sessions:cancel': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'Stop; also ends what the session\'s commands left running, RUN-09 (runner override).' },
  'sessions:killShell': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'sessions:getBackgroundTaskOutput': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'sessions:stopBackgroundTask': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'sessions:respondToPermission': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.approve'], kind: 'invoke', note: SAME },
  'sessions:respondToCredential': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.approve'], kind: 'invoke', note: SAME },
  'sessions:respondToElicitation': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.approve'], kind: 'invoke', note: SAME },
  'sessions:respondToUserQuestion': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.approve'], kind: 'invoke', note: SAME },
  'sessions:command': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'Session commands; "Show in Finder" asks the tab (client:showItemInFolder), which names the runner path with "Copy path" and "Download" (WEB-09). A new working folder or extra folder is only a folder inside the checkouts folder or the temporary folder (runner override).' },
  'sessions:getPendingPlanExecution': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'sessions:getPermissionModeState': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'session:event': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'session:getModel': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'session:setModel': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'sessions:getFiles': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'sessions:getNotes': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'sessions:setNotes': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.comment']], kind: 'invoke', note: SAME },
  'sessions:watchFiles': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'sessions:unwatchFiles': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'sessions:filesChanged': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'sessions:searchContent': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'sessions:export': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Returns the export to the tab; nothing is written on the person\'s computer.' },
  'sessions:getCopy': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'A chat as Markdown or HTML, or the path of its folder: what a person who sees the chat can copy by hand. The tab saves it.' },
  'sessions:import': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'Refused with DISK_FULL while the workspace volume is full, RUN-09 (runner override).' },
  'sessions:exportRemoteTransfer': { host: 'none', status: 'available', kind: 'invoke', note: 'Sends a chat of the desktop app to another server of its person. A chat goes into a cloud workspace with `chatToCloud` (CLI-5).' },
  'sessions:importRemoteTransfer': { host: 'none', status: 'available', kind: 'invoke', note: 'Sends a chat of the desktop app to another server of its person. A chat goes into a cloud workspace with `chatToCloud` (CLI-5).' },

  // transfer (4): chats of the desktop app that go to another server of its person.
  'transfer:start': { host: 'none', status: 'available', kind: 'invoke', note: 'Parts of a large chat on its way to another server of its person. A chat goes into a cloud workspace with `chatToCloud` (CLI-5).' },
  'transfer:chunk': { host: 'none', status: 'available', kind: 'invoke', note: 'Parts of a large chat on its way to another server of its person. A chat goes into a cloud workspace with `chatToCloud` (CLI-5).' },
  'transfer:commit': { host: 'none', status: 'available', kind: 'invoke', note: 'Parts of a large chat on its way to another server of its person. A chat goes into a cloud workspace with `chatToCloud` (CLI-5).' },
  'transfer:abort': { host: 'none', status: 'available', kind: 'invoke', note: 'Parts of a large chat on its way to another server of its person. A chat goes into a cloud workspace with `chatToCloud` (CLI-5).' },

  // tasks (16): Conductor tasks and workflows.
  'tasks:validate': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'tasks:create': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'As on the desktop; a task\'s cwd is only a folder inside the checkouts folder or the temporary folder (runner override).' },
  'tasks:generate': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'As on the desktop; the folder that the plan is written in is only one inside the checkouts folder or the temporary folder (runner override).' },
  'tasks:generated': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'tasks:run': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'tasks:pause': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'tasks:resume': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'tasks:stop': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'tasks:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'tasks:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'tasks:getResults': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'tasks:listWorkflows': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'tasks:getWorkflowRun': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'tasks:startWorkflow': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'tasks:decideApproval': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.approve'], kind: 'invoke', note: SAME },
  'tasks:installRecipe': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },

  // workspaces (3): The runner's one engine workspace (RUN-03 creates it).
  'workspaces:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The runner\'s one engine workspace.' },
  'workspaces:create': { host: 'none', status: 'available', kind: 'invoke', note: 'RUN-03 creates the one engine workspace of a cloud workspace.' },
  'workspaces:checkSlug': { host: 'none', status: 'available', kind: 'invoke', note: 'RUN-03 creates the one engine workspace of a cloud workspace.' },

  // window (14): Desktop windows; the web app answers for its tab, the runner keeps the tab's workspace.
  'window:getWorkspace': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The tab\'s workspace; also starts the workspace\'s config watcher. The rest of window is the desktop\'s.' },
  'window:getMode': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Always the main window.' },
  'window:openWorkspace': { host: 'web', status: 'available', kind: 'invoke', note: 'Loads that workspace\'s page in the tab (WEB-02).' },
  'window:openSessionInNewWindow': { host: 'web', status: 'available', kind: 'invoke', note: 'Opens the session in a new browser tab (WEB-02).' },
  'window:openArtifactInBrowser': { host: 'web', status: 'available', issue: 'WEB-09', kind: 'invoke', note: 'Opens the creation in a tab of its own (<workspace page>/creation, no opener).' },
  'window:showInMainWindow': { host: 'web', status: 'available', kind: 'invoke', note: 'Focuses the tab (WEB-02); from a creation\'s tab, loads the workspace page on that route (WEB-09).' },
  'window:switchWorkspace': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Keeps the tab\'s push routing with the workspace.' },
  'window:close': { host: 'web', status: 'available', kind: 'invoke', note: 'Does nothing: the person closes the tab (WEB-02); a creation\'s tab closes itself (WEB-09).' },
  'window:closeRequested': { host: 'none', status: 'available', kind: 'push', note: 'Windows of the desktop app.' },
  'window:confirmClose': { host: 'web', status: 'available', kind: 'invoke', note: 'Does nothing: a tab closes without asking the app (WEB-02).' },
  'window:cancelClose': { host: 'web', status: 'available', kind: 'invoke', note: 'Does nothing: a tab closes without asking the app (WEB-02).' },
  'window:setTrafficLights': { host: 'web', status: 'available', kind: 'invoke', note: 'Does nothing: a tab has no window buttons (WEB-02).' },
  'window:focusState': { host: 'web', status: 'available', kind: 'push', note: 'The tab\'s own focus and visibility (WEB-01).' },
  'window:getFocusState': { host: 'web', status: 'available', kind: 'invoke', note: 'The tab\'s own focus and visibility (WEB-01).' },

  // file (16): Files by path: confined to the workspace's folders on the runner.
  'file:exists': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },
  'file:read': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },
  'file:readDataUrl': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },
  'file:readPreviewDataUrl': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },
  'file:readBinary': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },
  'file:stat': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'A file\'s size, change time and kind, which the browser checks against the read limit before reading (WEB-09). Only paths inside the workspace\'s folders or the temporary folder (runner override).' },
  'file:openDialog': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.files.change']], kind: 'invoke', note: 'Asks the tab (client:openFileDialog), which uploads the picked files and answers with their runner paths (WEB-02 step 4).' },
  'file:readAttachment': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },
  'file:readUserAttachment': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.files.change']], kind: 'invoke', note: 'Only files inside <workspace root>/.nexgile/uploads/ (runner override); today\'s handler reads any absolute path.' },
  'file:storeAttachment': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.files.change']], kind: 'invoke', note: 'Stores an attachment in the session\'s folder.' },
  'file:generateThumbnail': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Draws a thumbnail of bytes the tab sends.' },
  'file:officePreview': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },
  'file:uploadToWorkspace': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: 'Writes a file the tab picked to <workspace root>/.nexgile/uploads/<uuid>/, or to a folder of the workspace that the person chose (SHW-8), which has to be inside the workspace\'s folders (runner override), and answers its path (WEB-02 step 4); at most 70% of the message limit (larger files: file:importTransfer).' },
  'file:importTransfer': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.files.change']], kind: 'invoke', note: 'A file larger than one message: the tab put it in object storage, the runner fetches it over the internal API in 5 MiB pieces, writes it to <workspace root>/.nexgile/uploads/<transfer id>/ or, without overwriting, to a folder of the workspace that the person chose (SHW-8), which has to be inside the workspace\'s folders (runner override), checks its SHA-256 and claims the transfer (WEB-14). Asked again, it answers the same. Two transfers at a time, eight waiting.' },
  'file:exportTransfer': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'A workspace file of up to 2 GiB sent to object storage in 5 MiB parts for the tab to download (WEB-14). Only regular files inside the workspace\'s folders (runner override).' },
  'file:exportFolder': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Behind `cloud.folder_download`. A folder of the workspace sent to object storage as one .zip file, for the tab to download: at most 10,000 files and 2 GiB. Only files that `file:exportTransfer` would send (runner override); `.git`, `node_modules` and links stay out, and the answer names them.' },
  'file:transferRoom': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'How much the workspace\'s disk still takes, and the largest file, which the page says before it sends one (SHW-8).' },
  'file:grantHtmlPreviewFolder': { host: 'none', status: 'available', kind: 'invoke', note: 'A folder grant for the desktop\'s own preview scheme; in the browser an HTML preview has the files of its folder put inside the page instead (WEB-09).' },

  // fs (2): Folder search and listing, confined like file:*.
  'fs:search': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },
  'fs:listDirectory': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },

  // theme (18): The person's look is the browser's (WEB-02); workspace themes are the runner's.
  'theme:getSystemPreference': { host: 'web', status: 'available', kind: 'invoke', note: 'The browser\'s colour scheme.' },
  'theme:systemChanged': { host: 'web', status: 'available', kind: 'push', note: 'The browser\'s colour scheme.' },
  'theme:appChanged': { host: 'runner', status: 'available', kind: 'push', note: 'Pushed when the runner\'s app theme file changes.' },
  'theme:getApp': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Reads theme files in the runner\'s config and workspace folders.' },
  'theme:getPresets': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Reads theme files in the runner\'s config and workspace folders.' },
  'theme:loadPreset': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Reads theme files in the runner\'s config and workspace folders.' },
  'theme:getColorTheme': { host: 'web', status: 'available', kind: 'invoke', note: 'The person\'s colour theme is kept per browser; on a shared runner it would change everyone\'s app.' },
  'theme:setColorTheme': { host: 'web', status: 'available', kind: 'invoke', note: 'The person\'s colour theme is kept per browser; on a shared runner it would change everyone\'s app.' },
  'theme:broadcastPreferences': { host: 'web', status: 'available', kind: 'invoke', note: 'Pushes to every client; the web app keeps the person\'s theme per browser.' },
  'theme:preferencesChanged': { host: 'web', status: 'available', kind: 'push', note: 'The web app keeps the person\'s theme per browser.' },
  'theme:getWorkspaceColorTheme': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Reads theme files in the runner\'s config and workspace folders.' },
  'theme:setWorkspaceColorTheme': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'The workspace\'s theme is a setting of the shared workspace.' },
  'theme:getAllWorkspaceThemes': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Reads theme files in the runner\'s config and workspace folders.' },
  'theme:broadcastWorkspaceTheme': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'The workspace\'s theme is a setting of the shared workspace.' },
  'theme:workspaceThemeChanged': { host: 'runner', status: 'available', kind: 'push', note: 'Pushed to the workspace\'s tabs when its theme changes.' },
  'theme:setFrameTheme': { host: 'web', status: 'available', kind: 'invoke', note: 'Frames on the frames origin keep the theme the viewer gives them; a browser cannot set one frame\'s colour scheme, so it answers false (WEB-13).' },
  'theme:collectFrameFormState': { host: 'web', status: 'available', kind: 'invoke', note: 'Typed values are not kept across versions in the browser yet; it answers no state, which the viewer handles (WEB-13).' },
  'theme:restoreFrameFormState': { host: 'web', status: 'available', kind: 'invoke', note: 'Typed values are not kept across versions in the browser yet; it answers that nothing was restored (WEB-13).' },

  // system (4): The runner's own values.
  'system:versions': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The runner\'s own values.' },
  'system:homeDir': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The runner\'s own values.' },
  'system:isDebugMode': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The runner\'s own values.' },
  'system:getBrokenFiles': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Names of the workspace\'s own files that could not be read, never what is in them.' },

  // update (11): App updates are deploys in the cloud.
  'update:check': { host: 'none', status: 'available', kind: 'invoke', note: 'The web app updates with each deploy and the runner with its image (RUN-02).' },
  'update:getInfo': { host: 'web', status: 'available', kind: 'invoke', note: 'The tab answers "no update" with the web release as the version (Settings > App > About); the web app updates with each deploy (WEB-02).' },
  'update:install': { host: 'none', status: 'available', kind: 'invoke', note: 'The web app updates with each deploy and the runner with its image (RUN-02).' },
  'update:dismiss': { host: 'none', status: 'available', kind: 'invoke', note: 'The web app updates with each deploy and the runner with its image (RUN-02).' },
  'update:getDismissed': { host: 'none', status: 'available', kind: 'invoke', note: 'The web app updates with each deploy and the runner with its image (RUN-02).' },
  'update:listVersions': { host: 'none', status: 'available', kind: 'invoke', note: 'The web app updates with each deploy and the runner with its image (RUN-02).' },
  'update:installVersion': { host: 'none', status: 'available', kind: 'invoke', note: 'The web app updates with each deploy and the runner with its image (RUN-02).' },
  'update:getChannel': { host: 'none', status: 'available', kind: 'invoke', note: 'The web app updates with each deploy and the runner with its image (RUN-02).' },
  'update:setChannel': { host: 'none', status: 'available', kind: 'invoke', note: 'The web app updates with each deploy and the runner with its image (RUN-02).' },
  'update:available': { host: 'none', status: 'available', kind: 'push', note: 'The web app updates with each deploy and the runner with its image (RUN-02).' },
  'update:downloadProgress': { host: 'none', status: 'available', kind: 'push', note: 'The web app updates with each deploy and the runner with its image (RUN-02).' },

  // output (6): The runner's output channels (RUN-12).
  'output:list': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'The workspace\'s MCP server and hook output (Settings → Output), redacted as the runner\'s log lines are; it holds every member\'s activity.' },
  'output:clear': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Clears an output channel of the workspace.' },
  'output:appended': { host: 'none', status: 'available', kind: 'push', note: 'Not pushed in the cloud: a push reaches every member, and the output is the owner\'s. The Output panel lists again when opened (output:list).' },
  'output:getLogsInfo': { host: 'none', status: 'available', kind: 'invoke', note: 'The runner writes no log file: its JSON log lines go to the platform\'s log store, which operators read (RUN-12, OPS-04).' },
  'output:exportLogs': { host: 'none', status: 'available', kind: 'invoke', note: 'The runner\'s own log is the platform\'s (RUN-12, OPS-04); the workspace\'s output is in output:list.' },
  'output:openLogsFolder': { host: 'none', status: 'available', kind: 'invoke', note: 'Opens the logs folder on the computer; the cloud\'s logs are RUN-12\'s.' },

  // about (1): Licence notices.
  'about:openNotices': { host: 'web', status: 'available', issue: 'OPS-14', kind: 'invoke', note: 'Opens the web app\'s notices page, /legal/notices, in a new tab (OPS-14).' },

  // shell (3): Opening links and files goes through the tab's client capabilities.
  'shell:openUrl': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Asks the tab (client:openExternal), which opens a new browser tab.' },
  'shell:openFile': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The web app answers Open itself with a download of the file (WEB-09); the runner\'s handler asks the tab (client:openPath) for other callers. Only paths inside the workspace\'s folders or the temporary folder (runner override).' },
  'shell:showInFolder': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The web app answers it itself: the path with "Copy path" and "Download" (WEB-09); the runner\'s handler asks the tab (client:showItemInFolder) for other callers. Only paths inside the workspace\'s folders or the temporary folder (runner override).' },

  // menu (24): Desktop menus; the edit commands and a new tab are the web app's (WEB-02).
  'menu:newChat': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app\'s menus and window controls.' },
  'menu:newWindow': { host: 'web', status: 'available', kind: 'invoke', note: 'Opens the app in a new browser tab (WEB-02).' },
  'menu:openSettings': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app\'s menus and window controls.' },
  'menu:keyboardShortcuts': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app\'s menus and window controls.' },
  'menu:openOutput': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app\'s menus and window controls.' },
  'menu:toggleFocusMode': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app\'s menus and window controls.' },
  'menu:toggleSidebar': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app\'s menus and window controls.' },
  'menu:toggleSidebarPosition': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app\'s menus and window controls.' },
  'menu:toggleEditorPosition': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app\'s menus and window controls.' },
  'menu:quit': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s menus and window controls.' },
  'menu:minimize': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s menus and window controls.' },
  'menu:maximize': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s menus and window controls.' },
  'menu:getWindowState': { host: 'web', status: 'available', kind: 'invoke', note: 'The tab\'s full-screen state; a tab is never maximised (WEB-02).' },
  'menu:zoomIn': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s menus and window controls.' },
  'menu:zoomOut': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s menus and window controls.' },
  'menu:zoomReset': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s menus and window controls.' },
  'menu:toggleDevTools': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s menus and window controls.' },
  'menu:undo': { host: 'web', status: 'available', kind: 'invoke', note: 'Runs the edit command on the focused field (WEB-02).' },
  'menu:redo': { host: 'web', status: 'available', kind: 'invoke', note: 'Runs the edit command on the focused field (WEB-02).' },
  'menu:cut': { host: 'web', status: 'available', kind: 'invoke', note: 'Runs the edit command on the focused field (WEB-02).' },
  'menu:copy': { host: 'web', status: 'available', kind: 'invoke', note: 'Runs the edit command on the focused field (WEB-02).' },
  'menu:paste': { host: 'web', status: 'available', kind: 'invoke', note: 'Pastes the clipboard into the focused field when the browser allows it, or asks for Ctrl+V (WEB-02).' },
  'menu:selectAll': { host: 'web', status: 'available', kind: 'invoke', note: 'Runs the edit command on the focused field (WEB-02).' },
  'menu:openSharedArtifact': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app\'s menus and window controls.' },

  // deeplink (2): nexgilecode:// links.
  'deeplink:navigate': { host: 'web', status: 'available', kind: 'push', note: 'A nexgilecode:// link clicked in the web app navigates there; one the system opens is the desktop app\'s.' },
  'deeplink:listenerReady': { host: 'web', status: 'available', kind: 'invoke', note: 'Answers the action a new tab was opened for ("New" in a new window), once; else no waiting links (WEB-02).' },

  // docs (1): The app's docs window.
  'docs:open': { host: 'none', status: 'available', kind: 'push', note: 'Opens the app\'s docs in a desktop window.' },

  // auth (3): The desktop app's reset.
  'auth:logout': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s "Reset": deleting a workspace is WEB-04\'s and signing out WEB-03\'s.' },
  'auth:showLogoutConfirmation': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s "Reset" question.' },
  'auth:showDeleteSessionConfirmation': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Asks the tab through client:confirmDialog.' },

  // credentials (1): The runner's credential store.
  'credentials:healthCheck': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Whether the runner can read its credential store.' },

  // onboarding (8): First run, and the Claude sign-in (RUN-11).
  'onboarding:getAuthState': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Whether the workspace has an AI connection yet.' },
  'onboarding:validateMcp': { host: 'none', status: 'available', kind: 'invoke', note: 'No screen calls it; it checks an MCP server from the desktop\'s first-run flow.' },
  'onboarding:startMcpOAuth': { host: 'none', status: 'available', kind: 'invoke', note: 'No screen calls it ("Currently unused in renderer"), and it needs a local callback port.' },
  'onboarding:startClaudeOAuth': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Claude Pro or Max sign-in: the address the client opens; the person pastes the code back. Refused with NOT_OFFERED_IN_CLOUD until the terms review allows this sign-in (docs/cloud-providers.md) and while cloud.signin is off (runner override).' },
  'onboarding:exchangeClaudeCode': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Stores the tokens of the pasted code, for the client that started the sign-in. Refused as onboarding:startClaudeOAuth is (runner override).' },
  'onboarding:hasClaudeOAuthState': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Whether the caller has a Claude sign-in waiting for its code.' },
  'onboarding:clearClaudeOAuthState': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Ends the caller\'s Claude sign-in that waits for its code.' },
  'onboarding:deferSetup': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Skips the first-run setup for the workspace.' },

  // llmConnections (14): AI connections every member uses: owners change them.
  'LLM_Connection:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'LLM_Connection:listWithStatus': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'LLM_Connection:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'LLM_Connection:getApiKey': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Returns the connection\'s key, so only owners.' },
  'LLM_Connection:save': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Changes a connection every member uses; the cloud\'s address, provider and size checks run first (runner override). WEB-17 refuses an org- slug (organisation connections), and a new slug while the organisation allows only its shared connections.' },
  'LLM_Connection:delete': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Removes a connection every member uses, recorded for the audit log (runner override). WEB-17 refuses an org- slug (organisation connections; the runner removes those itself).' },
  'LLM_Connection:test': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.settings', 'cowork.threads.start']], kind: 'invoke', note: 'Sends one request with the connection; at most 2 connection tests at once per runner and 20 per person in 10 minutes (runner override).' },
  'LLM_Connection:setDefault': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'LLM_Connection:setWorkspaceDefault': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'LLM_Connection:refreshModels': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Rewrites the connection\'s model list for every member.' },
  'LLM_Connection:listProviderModels': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Asks a provider for its models with a key or address from the setup form; the cloud\'s address checks run first (runner override).' },
  'LLM_Connection:getUsage': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The provider\'s rate limits or balance for the connection.' },
  'LLM_Connection:duplicate': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Adds a connection every member can use, within the workspace\'s 100 (runner override). WEB-17 refuses an org- source or a name that would give an org- slug (organisation connections), and every copy while the organisation allows only its shared connections.' },
  'LLM_Connection:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // chatgpt (5): ChatGPT sign-in (RUN-11): the person pastes the address the sign-in ends on.
  'chatgpt:startOAuth': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'ChatGPT sign-in: the address the client opens. Refused with NOT_OFFERED_IN_CLOUD until the terms review allows this sign-in (docs/cloud-providers.md) and while cloud.signin is off (runner override).' },
  'chatgpt:completeOAuth': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Completes the sign-in of the client that started it, its state checked. Refused as chatgpt:startOAuth is (runner override).' },
  'chatgpt:completeOAuthFromUrl': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Completes the sign-in from the address the browser ended on (http://localhost:1455/auth/callback?code=…), pasted by the person: only for the client that started it, with its state checked. Refused as chatgpt:startOAuth is (runner override).' },
  'chatgpt:cancelOAuth': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Cancels the caller\'s own sign-in.' },
  'chatgpt:getAuthStatus': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Whether a ChatGPT connection holds tokens.' },
  'chatgpt:logout': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Removes the tokens of a ChatGPT connection every member uses.' },

  // copilot (5): GitHub Copilot sign-in (RUN-11): a device code, per client.
  'copilot:startOAuth': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'GitHub Copilot device sign-in: the code goes to the caller (copilot:deviceCode). Refused with NOT_OFFERED_IN_CLOUD until the terms review allows this sign-in (docs/cloud-providers.md) and while cloud.signin is off (runner override).' },
  'copilot:cancelOAuth': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Cancels the caller\'s own sign-in.' },
  'copilot:getAuthStatus': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Whether a Copilot connection holds tokens.' },
  'copilot:logout': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Removes the tokens of a Copilot connection every member uses.' },
  'copilot:deviceCode': { host: 'runner', status: 'available', kind: 'push', note: 'The device code and its address, pushed only to the client that started the sign-in.' },

  // settings (34): App settings: reads for viewers, writes for owners.
  'settings:setupLlmConnection': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Adds or changes a connection every member uses; the cloud\'s address, provider and size checks run first (runner override). WEB-17 refuses an org- slug (organisation connections), and a new slug while the organisation allows only its shared connections.' },
  'settings:testLlmConnectionSetup': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Tests the setup form\'s key and address before saving; the cloud\'s address checks run first, and at most 2 connection tests at once per runner and 20 per person in 10 minutes (runner override).' },
  'settings:getDefaultThinkingLevel': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'settings:setDefaultThinkingLevel': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'settings:getAutoCompactWindow': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'settings:setAutoCompactWindow': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'settings:getTerminalCommandTimeout': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'settings:setTerminalCommandTimeout': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'settings:getTerminalProfiles': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'settings:setDefaultTerminalProfile': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'settings:getNewSessionModelChoice': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'settings:setNewSessionModelChoice': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'settings:getModelChoice': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'settings:setModelChoice': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'settings:getSubagentModel': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'settings:setSubagentModel': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'settings:getHookModel': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'settings:setHookModel': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'settings:getCodeCompletion': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Suggestions while somebody types (`cloud.code_completion`): the settings, the model that is asked and what the caller used today.' },
  'settings:setCodeCompletion': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace (`cloud.code_completion`).' },
  'settings:getIntentDetection': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'settings:setIntentDetection': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'settings:getDelegationAutoApprovals': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'settings:setDelegationAutoApprovals': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.approve'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'settings:getAutoMode': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'settings:setAutoMode': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.approve'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'settings:getSpinnerVerbs': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'settings:setSpinnerVerbs': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'settings:getSpecDefaultWorkflow': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'settings:setSpecDefaultWorkflow': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'settings:getNetworkProxy': { host: 'none', status: 'available', kind: 'invoke', note: 'The runner\'s way out is RUN-09\'s egress gateway.' },
  'settings:setNetworkProxy': { host: 'none', status: 'available', kind: 'invoke', note: 'The runner\'s way out is RUN-09\'s egress gateway.' },
  'settings:getBrowserSitePolicy': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Settings\' allow-list and block-list of the runner\'s browser (RUN-18).' },
  'settings:setBrowserSitePolicy': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Saves the site lists of the runner\'s browser, a setting for every member of the workspace; the browser reads them on its next request (RUN-18).' },
  'settings:getMcpApprovedEnvVars': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'settings:setMcpApprovedEnvVars': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.approve'], kind: 'invoke', note: 'Changes what every member\'s sessions can reach.' },

  // pi (3): The Pi provider catalog.
  'pi:getApiKeyProviders': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'pi:getProviderBaseUrl': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'pi:getProviderModels': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },

  // dialog (3): Native dialogs become the web app's (WEB-02).
  'dialog:openFolder': { host: 'web', status: 'available', kind: 'invoke', note: 'Answers no folder: folder picks in the web app use the runner-folder browser (WEB-02).' },
  'dialog:saveTextFile': { host: 'web', status: 'available', kind: 'invoke', note: 'The tab downloads the file.' },
  'dialog:savePdfFile': { host: 'web', status: 'available', issue: 'WEB-09', kind: 'invoke', note: 'Printed on the runner (export:printHtmlToPdf, RUN-15) and downloaded by the tab; offered while the runner prints.' },

  // preferences (2): The runner's preferences file.
  'preferences:read': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'preferences:write': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'The runner\'s preferences (name, time zone) reach every member\'s sessions.' },

  // drafts (4): Message drafts.
  'drafts:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Kept on the runner for each session and member: nobody reads what another member has not sent.' },
  'drafts:set': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.comment']], kind: 'invoke', note: SAME },
  'drafts:delete': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.comment']], kind: 'invoke', note: SAME },
  'drafts:getAll': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Kept on the runner for each session and member: nobody reads what another member has not sent.' },

  // sources (10): Sources: owners add and remove them; editors sign in to one that exists (D11, WEB-16).
  'sources:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'sources:create': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Changes what every member\'s sessions can reach; a local folder only inside the workspace (runner override).' },
  'sources:delete': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Changes what every member\'s sessions can reach.' },
  'sources:startOAuth': { host: 'none', status: 'available', kind: 'invoke', note: 'Deprecated: core answers that oauth:start replaces it, and the web app signs in through oauth:start (WEB-16).' },
  'sources:saveCredentials': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.sources.use'], kind: 'invoke', note: 'Stores a token or key for a source that exists, for the workspace: every member\'s sessions use it (WEB-16).' },
  'sources:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'sources:getPermissions': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'sources:getMcpTools': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'sources:setToolPermission': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.approve'], kind: 'invoke', note: 'Changes what every member\'s sessions can reach.' },
  'sources:test': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.sources.use'], kind: 'invoke', note: 'Tests a source that exists, by the rules of the agent\'s own test, and stores the outcome in it.' },

  // oauth (6): Source OAuth with the hosted callback (WEB-16).
  'oauth:start': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.sources.use'], kind: 'invoke', note: 'The runner\'s wrapper: only the hosted callback URL, and the sign-in recorded with platform-api before the answer (runner override).' },
  'oauth:complete': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.sources.use'], kind: 'invoke', note: 'A pasted code, for the client that started the sign-in, its state checked.' },
  'oauth:cancel': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.sources.use'], kind: 'invoke', note: 'Ends the caller\'s own sign-in.' },
  'oauth:status': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.sources.use'], kind: 'invoke', note: 'Whether a sign-in is still running and how it ended.' },
  'oauth:revoke': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Removes a source\'s sign-in for every member.' },
  'oauth:completeHosted': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'The hosted callback\'s code, from platform-api\'s source-oauth service acting for the person who started the sign-in (runner only).' },

  // workspace (5): Workspace permissions, icon and settings.
  'workspace:getPermissions': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'workspace:readImage': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'workspace:writeImage': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'The workspace\'s icon.' },
  'workspaceSettings:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'workspaceSettings:update': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace; the default working folder is only a folder inside the checkouts folder or the temporary folder (runner override).' },
  'workspaceSettings:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // permissions (5): Permission defaults for every member.
  'permissions:getDefaults': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'permissions:defaultsChanged': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'permissions:setPreset': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.approve'], kind: 'invoke', note: 'Permission defaults for every member.' },
  'permissions:removeRule': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Permission defaults for every member.' },
  'permissions:workspaceChanged': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // trust (6): Repository trust (RUN-05).
  'trust:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop: the trusted checkouts.' },
  'trust:add': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.approve'], kind: 'invoke', note: 'Only a connected repository\'s checkout, recorded with who and at which commit, as cloud-workspace:trust-repository (runner override).' },
  'trust:remove': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Only a connected repository\'s checkout; its projects\' threads pause, as cloud-workspace:untrust-repository (runner override).' },
  'trust:check': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop.' },
  'trust:refusal': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'RUN-05: only a connected repository can be trusted; any other folder answers why not, and a folder inside a connected one or in a worktree of it also which repository to trust (runner override).' },
  'trust:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // skills (31): Skills: content for editors, settings and installs for owners.
  'skills:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'skills:getFiles': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'skills:delete': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'skills:openEditor': { host: 'none', status: 'available', kind: 'invoke', note: 'Opens something on the computer the app runs on.' },
  'skills:openFinder': { host: 'none', status: 'available', kind: 'invoke', note: 'Opens something on the computer the app runs on.' },
  'skills:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'skills:getSettings': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'skills:setOverride': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'skills:setListBudget': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'skills:setShellEnabled': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'skills:setSuggestionsEnabled': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'skills:create': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'skills:deleteAt': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'skills:setModes': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'skills:marketplaceSearch': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'skills:marketplaceSetGithubToken': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A token every member\'s installs use.' },
  'skills:marketplaceDetail': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'skills:marketplaceInstall': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Installs a skill for every member. Paths only inside the workspace\'s folders (runner override).' },
  'skills:marketplaceUpdate': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Updates a skill for every member. Paths only inside the workspace\'s folders (runner override).' },
  'skills:marketplaceUninstall': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Removes a skill for every member. Paths only inside the workspace\'s folders (runner override).' },
  'skills:marketplaceInstalled': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'skills:marketplaceResolveUrl': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Fetches a skill repository\'s address for an install.' },
  'skills:marketplaceScanCancel': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'skills:marketplaceScanProgress': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'skills:getPolicy': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'skills:orgSync': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'The organisation\'s skills (SAG-03 for the cloud\'s skills library).' },
  'skills:orgAdd': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'skills:orgRemove': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'skills:mcpList': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'skills:libraryCatalog': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s Install for me in Settings, Skills (SAG-03), with its own cloud sign-in; in the web app a skill\'s Skills Library page installs it for the person.' },
  'skills:libraryInstallForMe': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s Install for me in Settings, Skills (SAG-03), with its own cloud sign-in; in the web app a skill\'s Skills Library page installs it for the person.' },
  'skills:exportBundle': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SAG-03: a global, workspace or project skill as the Skills Library\'s tar (at most 10 MB), from platform-api\'s skills service acting for the person publishing. The project folder only inside the workspace\'s folders.' },
  'skills:syncLibrary': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SAG-03: loads the organisation\'s Skills Library again after a change, from platform-api\'s skills service (runner only).' },
  'skills:publishToLibrary': { host: 'web', status: 'available', kind: 'invoke', note: 'Publish to organisation (SAG-03): the web app sends the platform\'s publish route for the workspace, whose runner packs the skill (skills:exportBundle); the desktop app sends it with its own cloud sign-in.' },
  'skills:mcpDecide': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.approve'], kind: 'invoke', note: 'Approves an MCP server a skill brings, for every member.' },
  'skills:mcpChanged': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // plugins (21): Plugins: installs and settings for owners.
  'plugins:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'plugins:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'plugins:installFromFolder': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Installs a plugin for every member. Paths only inside the workspace\'s folders (runner override).' },
  'plugins:uninstall': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'plugins:setEnabled': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'plugins:updateCustomization': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'plugins:validate': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Checks a plugin folder before an install.' },
  'plugins:listInvocations': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'plugins:commandFilesChanged': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'plugins:resolveInvocation': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'plugins:commandsList': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'plugins:commandsCreate': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'plugins:commandsDelete': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'plugins:commandsSetRunSlashCommand': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'plugins:openFolder': { host: 'none', status: 'available', kind: 'invoke', note: 'Opens something on the computer the app runs on.' },
  'plugins:installFromGit': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Installs a plugin for every member.' },
  'plugins:installFromArchive': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Installs a plugin for every member.' },
  'plugins:checkUpdates': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'plugins:update': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'plugins:approveReview': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.approve'], kind: 'invoke', note: 'Approves a plugin\'s commands for every member.' },
  'plugins:listOfOrganization': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'What the organisation allows of plugins, and its list.' },
  'plugins:installFromOrganization': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Installs a plugin of the organisation\'s list for every member.' },
  'plugins:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // claudeCodeSync (6): Sync with the person's ~/.claude.
  'claudeCodeSync:getStatus': { host: 'none', status: 'available', kind: 'invoke', note: 'Runs on the machine that holds the workspace, against the person\'s ~/.claude; the runner has none.' },
  'claudeCodeSync:updateSettings': { host: 'none', status: 'available', kind: 'invoke', note: 'Runs on the machine that holds the workspace, against the person\'s ~/.claude; the runner has none.' },
  'claudeCodeSync:syncNow': { host: 'none', status: 'available', kind: 'invoke', note: 'Runs on the machine that holds the workspace, against the person\'s ~/.claude; the runner has none.' },
  'claudeCodeSync:resolveConflict': { host: 'none', status: 'available', kind: 'invoke', note: 'Runs on the machine that holds the workspace, against the person\'s ~/.claude; the runner has none.' },
  'claudeCodeSync:review': { host: 'none', status: 'available', kind: 'invoke', note: 'Runs on the machine that holds the workspace, against the person\'s ~/.claude; the runner has none.' },
  'claudeCodeSync:changed': { host: 'none', status: 'available', kind: 'push', note: 'Runs on the machine that holds the workspace, against the person\'s ~/.claude; the runner has none.' },

  // mcpConfig (23): MCP servers: owners configure them.
  'mcpConfig:openFile': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Makes the workspace\'s or a folder\'s mcp.json for the app\'s editor (WEB-09); the person\'s own (user) file is the runner\'s, refused (runner override).' },
  'mcpConfig:previewInstall': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Reads an MCP install link before an install.' },
  'mcpConfig:install': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Changes what every member\'s sessions can reach.' },
  'mcpConfig:projectList': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'mcpConfig:projectDecide': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.approve'], kind: 'invoke', note: 'Changes what every member\'s sessions can reach. Paths only inside the workspace\'s folders (runner override).' },
  'mcpConfig:projectChanged': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'mcpConfig:marketplaceInfo': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'mcpConfig:marketplaceInstall': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Installs an MCP server for every member.' },
  'mcpConfig:marketplaceInstalled': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'mcpConfig:marketplaceUpdate': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'mcpConfig:marketplaceUninstall': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'mcpConfig:serversList': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'mcpConfig:serversSetEnabled': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'mcpConfig:serversSetToolSettings': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.approve'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'mcpConfig:serversRefresh': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.sources.use', 'cowork.settings']], kind: 'invoke', note: 'Reconnects the workspace\'s MCP servers.' },
  'mcpConfig:serverStart': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.sources.use', 'cowork.settings']], kind: 'invoke', note: 'Starts a configured MCP server on the runner.' },
  'mcpConfig:serverSetEnabled': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'mcpConfig:serverDelete': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Removes an MCP server for every member.' },
  'mcpConfig:serverDetail': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'mcpConfig:serverSetToolEnabled': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'mcpConfig:serverSetToolAlwaysAllow': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.approve'], kind: 'invoke', note: 'Permission defaults for every member.' },
  'mcpConfig:serverSetTimeout': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'mcpConfig:serversChanged': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // catalog (7): MCP registries (settings of the runner).
  'catalog:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Settings of the runner.' },
  'catalog:install': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Settings of the runner.' },
  'catalog:searchMcp': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Settings of the runner.' },
  'catalog:getSettings': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Settings of the runner.' },
  'catalog:addRegistry': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Settings of the runner.' },
  'catalog:removeRegistry': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Settings of the runner.' },
  'catalog:setRegistryEnabled': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Settings of the runner.' },

  // marketplaces (5): Skill and plugin marketplaces (settings of the runner).
  'marketplaces:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Settings of the runner.' },
  'marketplaces:add': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Settings of the runner.' },
  'marketplaces:remove': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Settings of the runner.' },
  'marketplaces:setEnabled': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Settings of the runner.' },
  'marketplaces:refresh': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Settings of the runner.' },

  // specs (15): Specs.
  'specs:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'specs:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'specs:create': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'specs:delete': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'specs:openEditor': { host: 'none', status: 'available', kind: 'invoke', note: 'Opens the runner\'s spec file in a desktop editor.' },
  'specs:openFinder': { host: 'none', status: 'available', kind: 'invoke', note: 'Shows the runner\'s spec folder in a desktop file manager.' },
  'specs:approvePhase': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.approve'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'specs:reopenPhase': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.approve'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'specs:runTasks': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'specs:stopTasks': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'specs:syncFiles': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'specs:synced': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'specs:preparePropertyTests': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'specs:taskStopped': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'specs:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'specs:runAgentJob': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SAG-01: one hidden Explore turn that drafts or refines a spec document, from platform-api\'s specs-agent service on the project\'s agent workspace. Its working folder only inside the checkouts folder (runner override).' },
  'specs:cancelAgentJob': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SAG-01: stops a running agent job\'s turn, from platform-api\'s specs-agent service (runner only).' },
  'specs:agentJobFinished': { host: 'runner', status: 'available', callers: 'platform', kind: 'push', note: 'SAG-01: the agent job\'s answer, pushed only to the specs-agent connection that started it (runner only).' },
  'specs:agentChatSend': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SAG-09: one Ask the agent turn in a hidden Explore session kept for the chat, read tools only, from platform-api\'s specs-agent service on the project\'s agent workspace. Its working folder only inside the checkouts folder (runner override).' },
  'specs:agentChatCancel': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SAG-09: stops a chat\'s running turn, from platform-api\'s specs-agent service (runner only).' },
  'specs:agentChatSteer': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'AGT-9: a message the person sent while an Ask the agent answer streams, given to that turn\'s session (the engine\'s steer), from platform-api\'s specs-agent service (runner only).' },
  'specs:agentChatHelperStop': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'LIV-3: ends one helper of a running Ask the agent turn, which goes on without it, from platform-api\'s specs-agent service (runner only).' },
  'specs:agentChatLimits': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'More time and cost for a running Ask the agent turn whose agent took a skill that needs them, from platform-api\'s specs-agent service (runner only).' },
  'specs:agentChatEvent': { host: 'runner', status: 'available', callers: 'platform', kind: 'push', note: 'SAG-09: an Ask the agent turn\'s text, then its end, pushed only to the specs-agent connection that started it (runner only).' },
  'specs:runTestExecution': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'TST-4: one execution of a test run in a hidden safe session kept for the run, in its browser (recorded, a final screenshot), with the run\'s Specs source (get_test_case and record_test_result only), from platform-api\'s specs-agent service on the project\'s agent workspace. Its working folder only inside the checkouts folder (runner override).' },
  'specs:cancelTestExecution': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'TST-4: stops a test run\'s running execution, from platform-api\'s specs-agent service (runner only).' },
  'specs:testExecutionFinished': { host: 'runner', status: 'available', callers: 'platform', kind: 'push', note: 'TST-4: an execution\'s end with its evidence list, pushed only to the specs-agent connection that started it (runner only).' },
  'specs:testExecutionEvidence': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'TST-4: a part of an execution\'s recording or final screenshot, base64, for platform-api to store (runner only).' },
  'specs:releaseTestExecutionEvidence': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'TST-4: deletes an execution\'s evidence files once platform-api stored them (runner only).' },
  'specs:closeTestRun': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'TST-4: ends a test run\'s session, its browser, source and files (runner only).' },
  'specs:testAccountsFile': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: '#793: the checkouts\' .nexgile/browser.json as the test agent reads it (sites, environments, account names and where each value comes from, never a value) and the digest a project admin approves in the project\'s settings; from platform-api\'s specs-agent service only. Its working folder only inside the checkouts folder (runner override).' },
  'specs:agentWebOpen': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'AGT-8: opens one web page for the Specs agent\'s search_web and read_web_page in the runner\'s own web-reading Chromium (no sign-ins, no cookies kept, downloads refused), through the gateway\'s browse listener with ADR 0012\'s address checks; from platform-api\'s specs-agent service only (runner only).' },

  // steering (6): Steering documents.
  'steering:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'steering:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'steering:create': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'steering:save': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'steering:delete': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'steering:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // steeringDocs (1): Generated steering documents.
  'steeringDocs:generate': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },

  // customAgents (3): Agent profiles.
  'customAgents:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'customAgents:create': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'An agent profile for every member. Paths only inside the workspace\'s folders (runner override).' },
  'customAgents:setDefault': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace. Paths only inside the workspace\'s folders (runner override).' },

  // modes (14): Custom modes for every member.
  'modes:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'modes:save': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A mode every member\'s sessions can use. Paths only inside the workspace\'s folders (runner override).' },
  'modes:deleteCheck': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'modes:delete': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Moves the mode\'s files to the runner\'s trash folder (createCloudRunnerPlatform). Paths only inside the workspace\'s folders (runner override).' },
  'modes:savePrompt': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'modes:resetPromptField': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'modes:setInstructions': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'modes:export': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Returns the mode as YAML to the tab. Paths only inside the workspace\'s folders (runner override).' },
  'modes:import': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Asks the tab for the file (client:openFileDialog). Paths only inside the workspace\'s folders (runner override).' },
  'modes:systemPrompt': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'modes:rulesHasContent': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'modes:openConfig': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Makes a folder\'s modes file for the app\'s editor (WEB-09); the global one is the runner\'s, refused. Paths only inside the workspace\'s folders (runner override).' },
  'modes:openRulesFile': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Makes a folder\'s mode rules file for the app\'s editor (WEB-09); the global one is the runner\'s, refused. Paths only inside the workspace\'s folders (runner override).' },
  'modes:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // statuses (3): Session statuses.
  'statuses:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'statuses:reorder': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'statuses:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // labels (4): Session labels.
  'labels:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'labels:create': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.settings']], kind: 'invoke', note: SAME },
  'labels:delete': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.settings']], kind: 'invoke', note: SAME },
  'labels:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // views (2): Saved views.
  'views:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'views:save': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.settings']], kind: 'invoke', note: SAME },

  // toolIcons (1): Tool icons.
  'toolIcons:getMappings': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },

  // logo (1): Logos of links.
  'logo:getUrl': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },

  // notification (6): Notifications are the web app's (WEB-02, WEB-15).
  'notification:show': { host: 'web', status: 'available', kind: 'invoke', note: 'A browser notification (WEB-15 for the inbox and e-mail).' },
  'notification:navigate': { host: 'web', status: 'available', kind: 'push', note: 'Kept per browser by the web app.' },
  'notification:getEnabled': { host: 'web', status: 'available', kind: 'invoke', note: 'Kept per browser by the web app.' },
  'notification:setEnabled': { host: 'web', status: 'available', kind: 'invoke', note: 'Kept per browser by the web app.' },
  'notification:getTypes': { host: 'web', status: 'available', kind: 'invoke', note: 'Kept per browser by the web app.' },
  'notification:setTypeEnabled': { host: 'web', status: 'available', kind: 'invoke', note: 'Kept per browser by the web app.' },

  // input (13): Input and voice settings.
  'input:settingsChanged': { host: 'web', status: 'available', kind: 'push', note: 'Kept per browser by the web app: how a person types is not the workspace\'s.' },
  'input:getAutoCapitalisation': { host: 'web', status: 'available', kind: 'invoke', note: 'Kept per browser by the web app: how a person types is not the workspace\'s.' },
  'input:setAutoCapitalisation': { host: 'web', status: 'available', kind: 'invoke', note: 'Kept per browser by the web app: how a person types is not the workspace\'s.' },
  'input:getSendMessageKey': { host: 'web', status: 'available', kind: 'invoke', note: 'Kept per browser by the web app: how a person types is not the workspace\'s.' },
  'input:setSendMessageKey': { host: 'web', status: 'available', kind: 'invoke', note: 'Kept per browser by the web app: how a person types is not the workspace\'s.' },
  'input:getSpellCheck': { host: 'web', status: 'available', kind: 'invoke', note: 'Kept per browser by the web app: how a person types is not the workspace\'s.' },
  'input:setSpellCheck': { host: 'web', status: 'available', kind: 'invoke', note: 'Kept per browser by the web app: how a person types is not the workspace\'s.' },
  'input:getPromptHints': { host: 'web', status: 'available', kind: 'invoke', note: 'Kept per browser by the web app: how a person types is not the workspace\'s.' },
  'input:setPromptHints': { host: 'web', status: 'available', kind: 'invoke', note: 'Kept per browser by the web app: how a person types is not the workspace\'s.' },
  'input:getPromptSuggestions': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'input:setPromptSuggestions': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'input:getAgentReactions': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'input:setAgentReactions': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'input:getVoiceEngines': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Voice engines of the workspace\'s AI connections.' },
  'input:transcribeVoice': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.comment']], kind: 'invoke', note: 'Voice transcription on the workspace\'s AI connections.' },

  // power (2): Keeping the computer awake.
  'power:getKeepAwake': { host: 'none', status: 'available', kind: 'invoke', note: 'Keeps the computer awake; the runner\'s idle stop is RUN-08\'s.' },
  'power:setKeepAwake': { host: 'none', status: 'available', kind: 'invoke', note: 'Keeps the computer awake; the runner\'s idle stop is RUN-08\'s.' },

  // privacy (3): Crash reports and the credential protector.
  'privacy:getCrashReporting': { host: 'web', status: 'available', kind: 'invoke', note: 'The consent is kept per browser and drives the web app\'s crash reports (WEB-02).' },
  'privacy:setCrashReporting': { host: 'web', status: 'available', kind: 'invoke', note: 'The consent is kept per browser and drives the web app\'s crash reports (WEB-02).' },
  'privacy:getCredentialStorage': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Reports the cloud secret protector (nexgile-cloud); the runner answers it with its own handler (RUN-04).' },

  // sandbox (3): The command sandbox (always on in the cloud, RUN-16).
  'sandbox:getSettings': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The settings in force, with `locked: true` and the locked fields: the cloud always sandboxes commands (runner handler, RUN-16).' },
  'sandbox:setSettings': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Refuses turning the sandbox, "never run outside" or MCP servers in the sandbox off; the network and the allow-list stay within the cloud\'s limits (runner handler, RUN-16).' },
  'sandbox:getStatus': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The runner\'s bubblewrap, with `locked: true` (runner handler, RUN-16).' },

  // background (2): Running in the background.
  'background:getSettings': { host: 'none', status: 'available', kind: 'invoke', note: 'Running in the background on the computer.' },
  'background:setSettings': { host: 'none', status: 'available', kind: 'invoke', note: 'Running in the background on the computer.' },

  // keybindings (5): Key bindings are read-only in the web app (WEB-02).
  'keybindings:get': { host: 'web', status: 'available', kind: 'invoke', note: 'Read-only: the shortcuts page lists them without edit controls (WEB-02).' },
  'keybindings:update': { host: 'none', status: 'available', kind: 'invoke', note: 'Shortcuts are read-only in the web app.' },
  'keybindings:resetAll': { host: 'none', status: 'available', kind: 'invoke', note: 'Shortcuts are read-only in the web app.' },
  'keybindings:openFile': { host: 'none', status: 'available', kind: 'invoke', note: 'Shortcuts are read-only in the web app; the file is the desktop app\'s.' },
  'keybindings:changed': { host: 'web', status: 'available', kind: 'push', note: 'Never sent: shortcuts are read-only in the web app (WEB-02).' },

  // editorSettings (4): The desktop editor's settings.
  'editorSettings:get': { host: 'web', status: 'available', kind: 'invoke', note: 'The editor\'s defaults: the settings file is the desktop editor\'s (WEB-02).' },
  'editorSettings:update': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop editor\'s settings file.' },
  'editorSettings:openFile': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop editor\'s settings file.' },
  'editorSettings:changed': { host: 'none', status: 'available', kind: 'push', note: 'The desktop editor\'s settings file.' },

  // vscodeImport (4): VS Code import.
  'vscodeImport:detect': { host: 'none', status: 'available', kind: 'invoke', note: 'Imports VS Code settings from the computer.' },
  'vscodeImport:chooseFolder': { host: 'none', status: 'available', kind: 'invoke', note: 'Imports VS Code settings from the computer.' },
  'vscodeImport:preview': { host: 'none', status: 'available', kind: 'invoke', note: 'Imports VS Code settings from the computer.' },
  'vscodeImport:run': { host: 'none', status: 'available', kind: 'invoke', note: 'Imports VS Code settings from the computer.' },

  // extensions (22): VS Code extensions.
  'extensions:getState': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:search': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:install': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:installVsix': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:uninstall': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:setEnabled': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:setRegistry': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:setColorTheme': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:listVsCode': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:importVsCode': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:getLog': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:getContributions': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:readGrammar': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:getTheme': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:activate': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:executeCommand': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:provide': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:respond': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:setWorkspaceFolders': { host: 'none', status: 'available', kind: 'invoke', note: 'VS Code extensions run in the desktop app.' },
  'extensions:changed': { host: 'none', status: 'available', kind: 'push', note: 'VS Code extensions run in the desktop app.' },
  'extensions:contributionsChanged': { host: 'none', status: 'available', kind: 'push', note: 'VS Code extensions run in the desktop app.' },
  'extensions:request': { host: 'none', status: 'available', kind: 'push', note: 'VS Code extensions run in the desktop app.' },

  // appearance (2): Tool descriptions in chats.
  'appearance:getRichToolDescriptions': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'appearance:setRichToolDescriptions': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member.' },

  // tools (5): The browser tool (RUN-06) and computer use.
  'tools:getBrowserToolEnabled': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The agent\'s browser tool, on headless Chromium in the runner (RUN-06).' },
  'tools:setBrowserToolEnabled': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member: turns the agent\'s browser tool on or off in every chat of the workspace.' },
  'tools:getCodeGraphSettings': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Whether the agent looks code up in an index of each repository; the runner keeps one per connected repository.' },
  'tools:setCodeGraphEnabled': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member: turns the code graph on or off in every chat of the workspace.' },
  'tools:getComputerUseSettings': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The agents\' use of programs on the workspace\'s own screen (MCH-7): on or off, and the programs that are always allowed or blocked.' },
  'tools:setComputerUseSettings': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member: what agents may use without asking on the workspace\'s screen.' },
  'tools:getComputerUseStatus': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Whether the workspace has a screen that agents can use, and why not.' },

  // memory (12): Project memory, and the look through its notes.
  'memory:getOverview': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'memory:setSettings': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'The memory mode applies to every member\'s sessions.' },
  'memory:deleteEntry': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'memory:getProject': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'memory:updateEntry': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'memory:clearProject': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'memory:getTidy': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Behind `cloud.memory_tidy`; the desktop app has it without a switch.' },
  'memory:lookTidy': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'As above. It may ask the small model, for the person who looks.' },
  'memory:answerTidy': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'As above: joins, deletes or corrects notes, or keeps them as they are.' },
  'memory:undoTidy': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'As above.' },
  'memory:setTidy': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'As above: the weekly look, the model, and lines of an index that lead to nothing.' },
  'memory:tidyChanged': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  // WIS-6: the look back at a chat that ended
  'lookBack:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Behind `cloud.look_back` and the setting of the organisation; the desktop app has it without a switch. Only a chat of this workspace.' },
  'lookBack:make': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'As above. It may ask the small model, for the person who looks.' },
  'lookBack:answer': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings', 'cowork.files.change'], kind: 'invoke', note: 'As above: takes a proposal over, or says no to it. What it needs depends on where the proposal goes to: a file needs the right to change files, the instructions, the memory and a skill the one for the settings, and a way to ask is a person\'s own.' },
  'lookBack:undo': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings', 'cowork.files.change'], kind: 'invoke', note: 'As above: takes out what was taken over.' },
  'lookBack:getWorkstream': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As above: the proposals of the chats of a workstream together.' },
  'lookBack:getState': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As above: whether every chat is looked back at, and the person\'s own better ways to ask.' },
  'lookBack:set': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'As above: a look back at every chat that ended.' },
  'lookBack:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // caching (4): Prompt caching and the 1M context window.
  'caching:getExtendedPromptCache': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'A setting for every member.' },
  'caching:setExtendedPromptCache': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member.' },
  'caching:getEnable1MContext': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'A setting for every member.' },
  'caching:setEnable1MContext': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member.' },

  // agentIgnore (3): Files agents leave alone.
  'agentIgnore:getSettings': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'A setting for every member.' },
  'agentIgnore:setSettings': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member.' },
  'agentIgnore:saveGlobalFile': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'The runner-wide ignore file for every member.' },

  // rtk (4): Token optimisation.
  'rtk:getEnabled': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'A setting for every member.' },
  'rtk:setEnabled': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member.' },
  'rtk:getStatus': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'A setting for every member.' },
  'rtk:getGain': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'A setting for every member.' },

  // decisions (8): The decision layer.
  'decisions:getSettings': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'decisions:setSettings': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'decisions:getStatus': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'decisions:setApiKey': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A key every member\'s decisions use.' },
  'decisions:deleteApiKey': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'decisions:test': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Sends a test decision with the stored key.' },
  'decisions:probeServer': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Probes a decision server\'s address.' },
  'decisions:getUsage': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },

  // badge (4): The dock badge; the web app counts unread sessions in the tab's title (WEB-02).
  'badge:refresh': { host: 'web', status: 'available', kind: 'invoke', note: 'The unread count as a "(N) " prefix of the tab\'s title (WEB-02).' },
  'badge:setIcon': { host: 'web', status: 'available', kind: 'invoke', note: 'The unread count as a "(N) " prefix of the tab\'s title (WEB-02).' },
  'badge:draw': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app\'s dock or taskbar badge.' },
  'badge:draw-windows': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app\'s dock or taskbar badge.' },

  // releaseNotes (2): Release notes.
  'releaseNotes:get': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s release notes; the web app\'s changes are announced by OPS-09.' },
  'releaseNotes:getLatestVersion': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s release notes; the web app\'s changes are announced by OPS-09.' },

  // git (3): Git in the workspace's checkouts.
  'git:getBranch': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'git:listRepos': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'git:createWorktree': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },

  // chatContext (5): Context the composer attaches.
  // Editor (follow-up to RUN-10): only the composer uses these, and a viewer cannot send a message
  'chatContext:resolve': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.comment']], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders; `#url` fetches public addresses only (runner override).' },
  'chatContext:status': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'chatContext:suggest': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.comment']], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'chatContext:checkFiles': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'chatContext:names': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },

  // codebaseIndex (6): The hosted code index of each connected repository (SAG-07), who calls an API in its files (IMP-4), and the index as a file that platform-api keeps (WIS-1), for platform-api only.
  'codebaseIndex:status': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SAG-07: each connected repository\'s code index (state, files, commit), from platform-api\'s code-index service (runner only).' },
  'codebaseIndex:refresh': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SAG-07: moves a repository\'s code index to a pushed commit of its default branch, or rebuilds it, from platform-api\'s code-index service (runner only).' },
  'codebaseIndex:search': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SAG-07: searches a repository\'s code index for agent jobs, from platform-api\'s code-index service (runner only).' },
  'codebaseIndex:apiCalls': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'IMP-4: who calls the routes of an API in a repository\'s files, as names, files and lines, from platform-api\'s code-index service (runner only).' },
  'codebaseIndex:pack': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'WIS-1: makes a repository\'s code index, or its code graph, into one file for platform-api\'s code-index service, and says how far that is (runner only).' },
  'codebaseIndex:packRead': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'WIS-1: a piece of that file, for platform-api\'s code-index service (runner only).' },

  // codeGraph (6): What uses a piece of code or data (DBR-4), what a change reaches (IMP-1), tables that look like settings (DBR-2), where feature flags are read (DBR-5), code that is probably never used (DBR-8) and the batch jobs with their files (DBR-6), for platform-api only.
  'codeGraph:uses': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'DBR-4: what uses a table, a routine or a program, from the repository\'s code graph as names, files and lines, from platform-api\'s code-index service (runner only).' },
  'codeGraph:reach': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'IMP-1: what a change to some code, tables or files reaches, for the impact report of a spec, from the repository\'s code graph as names, files and lines, from platform-api\'s code-index service (runner only).' },
  'codeGraph:settingTables': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'DBR-2: the tables that look like settings, from the repository\'s code graph as names, files and lines, from platform-api\'s code-index service (runner only).' },
  'codeGraph:unused': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'DBR-8: code that is probably never used, from the repository\'s code graph and files as names, files and lines, from platform-api\'s code-index service (runner only).' },
  'codeGraph:flagReads': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'DBR-5: where the code reads feature flags, from the repository\'s code graph and files as names, files and lines, from platform-api\'s code-index service (runner only).' },
  'codeGraph:jobs': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'DBR-6: the batch jobs of the code with the data files they read and write, from the repository\'s code graph as names, files and lines, from platform-api\'s code-index service (runner only).' },

  // security (1): What a repository holds before an agent searches it for weaknesses (SCN-2), for platform-api only.
  'security:surveyRepository': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SCN-2: where data comes into a repository, its dangerous places and what changed, as paths, line numbers and names, for the search for weaknesses, from platform-api\'s specs-agent service (runner only).' },
  'security:readCode': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SCN-2: files of the commit that is searched for weaknesses, so that what an agent says of a line is held against the code, from platform-api\'s specs-agent service (runner only).' },

  // codeReading (4): The repositories an agent opens on demand (RPO-5.1), for platform-api only.
  'codeReading:open': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'RPO-5.1: clones and indexes one of the project\'s repositories for a chat or a job of the Specs agent, from platform-api\'s specs-agent service (runner only).' },
  'codeReading:status': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'RPO-5.1: which repositories the Specs agent has open, keeps on disk or can open, from platform-api\'s specs-agent service (runner only).' },
  'codeReading:search': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'RPO-5.2: finds words in the kept index of every one of the project\'s repositories, open or not, from platform-api\'s specs-agent service (runner only).' },
  'codeReading:again': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'HLP-4: fetches one of the project\'s repositories once more after it could not be read, from platform-api\'s specs-agent service (runner only).' },

  // environmentBuild (3): The build of an environment on a machine without people (MCH-3), for platform-api only.
  'environmentBuild:start': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'MCH-3: starts the build of an environment on the machine that was made for it, from platform-api\'s environments service (runner only).' },
  'environmentBuild:status': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'MCH-3: how far the build is, with the next lines of its log, from platform-api\'s environments service (runner only).' },
  'environmentBuild:stop': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'MCH-3: ends a running build, from platform-api\'s environments service (runner only).' },

  // codeRelease (4): The code of a project's releases beside its default branches (RPO-10), for platform-api only.
  'codeRelease:open': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'RPO-10: checks the code of one of the project\'s releases out for a chat of the Specs agent, read only, from platform-api\'s specs-agent service (runner only).' },
  'codeRelease:status': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'RPO-10: which releases the workspace has the code of, and how far one is, from platform-api\'s specs-agent service (runner only).' },
  'codeRelease:search': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'RPO-10: finds words in the index of a release that a chat has open, from platform-api\'s specs-agent service (runner only).' },
  'codeRelease:compare': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'RPO-10: which files differ between two releases, and how, from platform-api\'s specs-agent service (runner only).' },

  // codeHistory (2): Which commits changed some lines (DBR-3.2), and what was merged (PAS-1), for platform-api only.
  'codeHistory:lines': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'DBR-3.2: which commits changed some lines of a repository, with their texts and the lines before and after, from platform-api\'s specs-agent service (runner only).' },
  'codeHistory:merged': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'PAS-1: what was merged into the default branch of a repository, the newest first and some at a time, with its texts and the paths of its files, from platform-api\'s specs-agent service (runner only).' },

  // machine (5): The machine of a thread (MCH-1, MCH-2), for platform-api only.
  'machine:hold': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'MCH-1: stops the programs of the workspace for the moment in which its volume is copied for a thread, from platform-api\'s thread-machines service (runner only).' },
  'machine:release': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'MCH-1: lets the programs of the workspace go on, from platform-api\'s thread-machines service (runner only).' },
  'machine:load': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'MCH-1: how much of the processors, the memory and the disk of a thread\'s machine is in use, for its card, from platform-api\'s thread-machines service (runner only).' },
  'machine:thread': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'MCH-2: what a workspace asks of the machine of one of its threads (its chat, its files, its terminal), with the person and their role as the platform read them, from platform-api\'s thread-machines service (runner only).' },
  'machine:home': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'MCH-2: what the machine of a thread tells its workspace (its steps, its questions, its report), from platform-api\'s thread-machines service (runner only).' },
  // previews (5): The apps that preview addresses lead to (SHW-1, SHW-2), for platform-api only.
  'previews:describe': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SHW-1: which app of the workspace answers on a port, and whose it is, from platform-api\'s previews service (runner only).' },
  'previews:apps': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SHW-2: every app that answers in the workspace, for the list to share one from, from platform-api\'s previews service (runner only).' },
  'previews:start': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SHW-2: starts a shared app again as it was started before, when a visitor came and it does not run, from platform-api\'s previews service (runner only).' },
  'previews:comment': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SHW-2: gives what a visitor of a shared app wrote to the chat of the app, as a message from outside, from platform-api\'s previews service (runner only).' },
  'previews:link': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SHW-2: puts the address of a shared app into the text of its thread\'s pull request and into its report, or takes it out, from platform-api\'s previews service (runner only).' },
  // webEditor (3): A person's editor in the browser (SHW-6), for platform-api only.
  'webEditor:open': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SHW-6: starts the editor in the browser of one person, or opens a file in the one that runs, from platform-api\'s web-editor service (runner token).' },
  'webEditor:state': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SHW-6: how the editor of one person is: its start, its memory, its extensions, from platform-api\'s web-editor service (runner token).' },
  'webEditor:close': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SHW-6: ends the editor of one person, from platform-api\'s web-editor service (runner token).' },

  // sharedChats (4): one chat shared alone (SHW-4), for platform-api only. With `say` and `answer` the token names the one chat (one-chat.ts).
  'sharedChats:follow': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SHW-4: what is shared of this workspace has changed, from platform-api\'s shared-chats service; the runner asks for the list then.' },
  'sharedChats:look': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SHW-4: what would leave the workspace if a chat were shared, for the person who is about to share it, from platform-api\'s shared-chats service, which checked their rights.' },
  'sharedChats:say': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SHW-4: a message of somebody with whom one chat was shared for writing, in their name, from platform-api\'s shared-chats service. The agent then works with the rights of that person for this one chat.' },
  'sharedChats:answer': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SHW-4: the answer of such a person to a question of the agent, from platform-api\'s shared-chats service. Commands, plans and everything else that asks for an approval are decided in the workspace only.' },

  // allWork (7): the list of all work (CLI-8). A person's answer and message reach the runner for platform-api only; the others are the desktop app's own.
  'allWork:answer': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'CLI-8: a person answers a chat or a thread from the list of all work, in words or whether it may do what it asked; from platform-api\'s all-work service, which checked their rights. What is asked each time is answered in the chat only.' },
  'allWork:tell': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'EVR-4: a person who talks with the agent gives one of these chats or threads a message; from platform-api\'s all-work service, which checked their rights. The same message again is one.' },
  'allWork:list': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app joins the chats of its computer with those of the cloud workspaces (CLI-8), with its own cloud sign-in; the web app reads the same list from platform-api (`allWork.list`).' },
  'allWork:find': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app joins the chats of its computer with those of the cloud workspaces (CLI-8), with its own cloud sign-in; the web app reads the same list from platform-api (`allWork.list`).' },
  'allWork:reply': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app joins the chats of its computer with those of the cloud workspaces (CLI-8), with its own cloud sign-in; the web app reads the same list from platform-api (`allWork.list`).' },
  'allWork:again': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app joins the chats of its computer with those of the cloud workspaces (CLI-8), with its own cloud sign-in; the web app reads the same list from platform-api (`allWork.list`).' },
  'allWork:changed': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app joins the chats of its computer with those of the cloud workspaces (CLI-8), with its own cloud sign-in; the web app reads the same list from platform-api (`allWork.list`).' },
  // terminalProgram (5): the program for the terminal (CLI-1), which works with the engine of its own computer.
  'terminalProgram:shell': { host: 'none', status: 'available', kind: 'invoke', note: 'The program for the terminal gives the engine of its computer the environment of the shell it runs in (CLI-1). A cloud workspace has no shell of a person: its commands have the environment of the workspace.' },
  'terminalProgram:handOver': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app takes the place of the engine that the program for the terminal started on the same computer (CLI-1).' },
  'terminalProgram:folderParts': { host: 'none', status: 'available', kind: 'invoke', note: 'The program for the terminal asks which hooks and MCP servers a folder of its computer brings, and which of them the person allowed (CLI-1).' },
  'terminalProgram:cloudThreads': { host: 'none', status: 'available', kind: 'invoke', note: 'The program for the terminal starts and follows threads in the cloud (CLI-2) with the sign-in of its computer; the web app asks the API itself.' },
  'terminalProgram:cloudMap': { host: 'none', status: 'available', kind: 'invoke', note: 'The program for the terminal asks the company map (USE-2) with the sign-in of its computer; the web app asks the API itself (`companyMap.ask`).' },
  // chatMoves (6): Chats that move here from a person's computer (CLI-5) and to it (CLI-6), for platform-api only.
  'chatMoves:prepare': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'CLI-5: which commits and sources of a chat that a person wants to move here the workspace has already, from platform-api\'s chat-moves service (runner only).' },
  'chatMoves:take': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'CLI-5: makes the chat, its folder and its changes from what the person sent, once for each move, from platform-api\'s chat-moves service (runner only).' },
  'chatMoves:drop': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'CLI-5: takes away what a move that did not end has made, from platform-api\'s chat-moves service (runner only).' },
  'chatMoves:look': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'CLI-6: what a chat of the workspace holds and which commits it builds on, for a computer that wants it, from platform-api\'s chat-moves service (runner only).' },
  'chatMoves:give': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'CLI-6: makes the file with which a chat goes to a person\'s computer and stores it, from platform-api\'s chat-moves service (runner only).' },
  'chatMoves:gone': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'CLI-6: writes into the chat that it is on a person\'s computer now, from platform-api\'s chat-moves service (runner only).' },

  // publications (2): The page of a creation that a person publishes (SHW-3), for platform-api only.
  'publications:make': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SHW-3: draws the page of a creation that a person wants to publish and looks for keys and personal data in it, for platform-api\'s publications service (runner only).' },
  'publications:piece': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'SHW-3: a piece of a page that was drawn, which the platform then keeps, for platform-api\'s publications service (runner only).' },

  // workbench (11): The editor and explorer, confined like file:*.
  'workbench:readTextFile': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },
  'workbench:writeTextFile': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },
  'workbench:watchFiles': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'A path outside the workspace\'s folders and the temporary folder is left out, the others are watched (runner override).' },
  'workbench:filesChanged': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'workbench:readDirectory': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },
  'workbench:explorerStatus': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },
  'workbench:watchFolders': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'A path outside the workspace\'s folders and the temporary folder is left out, the others are watched (runner override).' },
  'workbench:foldersChanged': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'workbench:listFiles': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },
  'workbench:searchText': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },
  'workbench:replaceText': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'Only paths inside the workspace\'s folders or the temporary folder; the runner\'s home and config folders are refused (runner override).' },
  'workbench:completeCode': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change', 'cowork.threads.start'], kind: 'invoke', note: 'Asks a small model of the workspace\'s AI connection what could come next at the cursor (`cloud.code_completion`); it writes nothing. A hidden file is never sent, and the use counts for the caller. Only paths inside the workspace\'s folders (runner override).' },

  // sourceControl (16): Source control in the workspace's checkouts (credentials from RUN-03).
  'sourceControl:status': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'sourceControl:init': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'sourceControl:stage': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'sourceControl:unstage': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'sourceControl:discard': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'sourceControl:fileDiff': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'sourceControl:commit': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'sourceControl:branches': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'sourceControl:createBranch': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'sourceControl:switchBranch': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'sourceControl:fetch': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'sourceControl:pull': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'sourceControl:push': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'Pushes with the workspace\'s Git credentials (RUN-03). Paths only inside the workspace\'s folders (runner override).' },
  'sourceControl:sync': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'sourceControl:stop': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'sourceControl:generateCommitMessage': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },

  // prWatch (9): Pull request watching.
  'prWatch:subscribe': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'As on the desktop. A branch on a connection to GitLab, Azure DevOps or Bitbucket shows its merge request or pull request, read with the host\'s API (RUN-19, RPO-3.3, RPO-4).' },
  'prWatch:unsubscribe': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'prWatch:refresh': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'prWatch:getDetails': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. None for a request on GitLab, Azure DevOps or Bitbucket: its details are on the thread\'s card (RUN-19, RPO-3.3, RPO-4).' },
  'prWatch:bind': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'As on the desktop. A request on GitLab, Azure DevOps or Bitbucket is refused: it is watched from its branch only (RUN-19, RPO-3.3, RPO-4).' },
  'prWatch:unbind': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'prWatch:setAutoMerge': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.merge'], kind: 'invoke', note: 'As on the desktop. Refused for a request on GitLab, Azure DevOps or Bitbucket: Merge when ready on the thread\'s card merges it (RUN-19, RPO-3.3, RPO-4).' },
  'prWatch:setAutoFix': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'prWatch:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // gitbash (3): Git Bash on Windows.
  'gitbash:check': { host: 'none', status: 'available', kind: 'invoke', note: 'Git Bash on Windows.' },
  'gitbash:browse': { host: 'none', status: 'available', kind: 'invoke', note: 'Git Bash on Windows.' },
  'gitbash:setPath': { host: 'none', status: 'available', kind: 'invoke', note: 'Git Bash on Windows.' },

  // browserPane (41): The runner's browser: live view and the panel's controls (RUN-14; the agent's browser tool runs in the session, RUN-06), sign-ins and recordings RUN-18.
  'browser-pane:create': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'A manual browser in the runner (the panel\'s +); a viewer is refused.' },
  'browser-pane:destroy': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Closes a runner browser; while a member has it, only they or the workspace\'s owner.' },
  'browser-pane:close-session': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'The session bar\'s Close (the agent\'s next call starts the browser again and is told so); while a member has it, only they or the workspace\'s owner.' },
  'browser-pane:takeover': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Take over, Give back, Done, Skip, Pause, Step, Resume: the member who has the browser is named; the owner may take it from them (D11).' },
  'browser-pane:answer-page-card': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'A page\'s dialog, file chooser, print or field card, answered as on the desktop; files only from the session folder or the workspace.' },
  'browser-pane:sign-in': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.sign_ins'], kind: 'invoke', note: 'The sign-in bar\'s Save, Not now and Forget: a test environment\'s cookies and site storage kept 30 days in the runner\'s credential store for the whole workspace, never for production; not while another member has the browser. RUN-18.' },
  'browser-pane:diagnostics': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The page\'s console and network issues. Hidden from the others while a member signs in (after the agent asked them to).' },
  'browser-pane:clear-diagnostics': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Clears the page\'s console and network issues; not while another member has the browser.' },
  'browser-pane:steps': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The agent\'s steps in the browser. Hidden from the others while a member signs in (after the agent asked them to).' },
  'browser-pane:open-step-artifact': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Gives a step\'s file as a path in the workspace for the web app to open (WEB-09), never an app. Hidden from the others while a member signs in (after the agent asked them to).' },
  'browser-pane:record': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'The panel\'s Record and Stop: a GIF of the runner\'s browser, made from the live view\'s frames by a hidden recorder page with no network, paused while a member has the browser, at most 10 minutes or 200 MB; kept with the session\'s step files and deleted with the session; not while another member has the browser. RUN-18.' },
  'browser-pane:pick-element': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Select an element: the caller\'s next click in the live view picks it; not while another member has the browser.' },
  'browser-pane:cancel-pick': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Ends the element pick; not while another member has the browser.' },
  'browser-pane:element-at': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'The element at a point of the live view. Hidden from the others while a member signs in (after the agent asked them to).' },
  'browser-pane:look-at-element': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Changes by hand (`cloud.page_edits`): the values, words and place in the code of an element that was changed. Not while another member has the browser. SHW-5.' },
  'browser-pane:page-edits': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'The changes by hand of a browser (`cloud.page_edits`), kept in the chat\'s folder. Hidden from the others while a member signs in (after the agent asked them to). SHW-5.' },
  'browser-pane:edit-page': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Shows the changes by hand on the page, and only there (`cloud.page_edits`); a list that somebody else changed meanwhile is refused with theirs. Not while another member has the browser. SHW-5.' },
  'browser-pane:edit-pictures': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'The page without and with the changes by hand, for the message to the agent (`cloud.page_edits`). Not while another member has the browser. SHW-5.' },
  'browser-pane:capture-for-annotate': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'A screenshot of the page to annotate. Hidden from the others while a member signs in (after the agent asked them to).' },
  'browser-pane:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Every browser of the runner (one workspace per runner).' },
  'browser-pane:navigate': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Through the runner\'s network rules. Only from the member who has the browser (Take over first), or who opened this manual one while nobody has it.' },
  'browser-pane:go-back': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Only from the member who has the browser (Take over first), or who opened this manual one while nobody has it.' },
  'browser-pane:go-forward': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Only from the member who has the browser (Take over first), or who opened this manual one while nobody has it.' },
  'browser-pane:reload': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Only from the member who has the browser (Take over first), or who opened this manual one while nobody has it.' },
  'browser-pane:stop': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Only from the member who has the browser (Take over first), or who opened this manual one while nobody has it.' },
  'browser-pane:focus': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Does nothing: the runner\'s browser has no window to bring forward.' },
  'browser-pane:dock': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Does nothing: the web app shows the live view (browser-pane:watch) instead of a native view.' },
  'browser-pane:undock': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Does nothing: the web app shows the live view (browser-pane:watch) instead of a native view.' },
  'browser-pane:snapshot': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'The page\'s accessibility snapshot. Hidden from the others while a member signs in (after the agent asked them to).' },
  'browser-pane:click': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Only from the member who has the browser (Take over first), or who opened this manual one while nobody has it.' },
  'browser-pane:fill': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Only from the member who has the browser (Take over first), or who opened this manual one while nobody has it.' },
  'browser-pane:select': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Only from the member who has the browser (Take over first), or who opened this manual one while nobody has it.' },
  'browser-pane:screenshot': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'A screenshot of the page. Hidden from the others while a member signs in (after the agent asked them to).' },
  'browser-pane:evaluate': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Only from the member who has the browser (Take over first), or who opened this manual one while nobody has it.' },
  'browser-pane:scroll': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Only from the member who has the browser (Take over first), or who opened this manual one while nobody has it.' },
  'browser-pane:watch': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'JPEG frames of a runner browser to the caller\'s client, one after each frame-ack (packages/browser-host/README.md, "Live view").' },
  'browser-pane:unwatch': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Stops the caller\'s frames of a browser.' },
  'browser-pane:frame-ack': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Asks for the next frame of a watched browser.' },
  'browser-pane:input': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Mouse, wheel, keys and text from the member who has the browser (or opened a manual one), in batches of up to 50.' },
  'browser-pane:set-view-size': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'The page\'s size, 320 x 240 to 1920 x 1200; while a member has the browser, only they may.' },
  'browser-empty-state:launch': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'An http(s) link opens a new runner browser on it; anything else is not handled.' },
  'browser-pane:state-changed': { host: 'runner', status: 'available', kind: 'push', note: 'To every client of the runner: URL, title, who has the browser and the open page card.' },
  'browser-pane:removed': { host: 'runner', status: 'available', kind: 'push', note: 'To every client of the runner: a browser closed.' },
  'browser-pane:interacted': { host: 'runner', status: 'available', kind: 'push', note: 'To every client of the runner: a member used a browser.' },
  'browser-pane:frame': { host: 'runner', status: 'available', kind: 'push', note: 'To the one client that watches: a JPEG frame of a runner browser.' },

  // screen (13): The workspace's screen for programs that are no web page (MCH-7), behind the switch cloud.desktop_screen. Each call's last argument is the chat beside which it is looked at: of a thread on a machine of its own (MCH-2) it goes there.
  'screen:state': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Whether the workspace has a screen, whether it runs, its size, the programs on it and who drives it.' },
  'screen:start': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Starts the screen; a program that opens a window starts it as well.' },
  'screen:stop': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Ends the screen and the programs on it; not while another member has it.' },
  'screen:takeover': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Take over and Give back: the member who has the screen is named, and the agent waits; the owner may take it from them.' },
  'screen:set-size': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'One of four sizes, 1280 x 800 to 1920 x 1080; not while another member has the screen.' },
  'screen:copy': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'The text that was copied or marked last on the screen, for the caller\'s own clipboard; not while another member has the screen.' },
  'screen:watch': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'JPEG frames of the screen to the caller\'s client, one after each frame-ack, as with a browser.' },
  'screen:unwatch': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Stops the caller\'s frames of the screen.' },
  'screen:frame-ack': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Asks for the next frame of the screen.' },
  'screen:input': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Mouse, wheel, keys and text from the member who has the screen, in batches of up to 50.' },
  'screen:state-changed': { host: 'runner', status: 'available', kind: 'push', note: 'To every client of the runner: the screen started, ended, changed its size, or changed hands.' },
  'screen:thread-state-changed': { host: 'runner', status: 'available', kind: 'push', note: 'To every client of the runner: the same of the screen of a thread\'s own machine, with the chats of that thread; asleep when its machine sleeps.' },
  'screen:frame': { host: 'runner', status: 'available', kind: 'push', note: 'To the one client that watches: a JPEG frame of the screen.' },
  // phone (11): The phones of the workspace for the apps that it builds (MCH-8), behind the switch cloud.phone_emulator.
  'phone:state': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Whether the workspace can have phones and why not, which run, and what each shows, has and is held by.' },
  'phone:start': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Starts a phone with one of two Android versions; the first time, the Android tools are fetched. At most two at once, and only while enough memory is free.' },
  'phone:stop': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Ends a phone; what is installed on it is there again at its next start. Not while another member has it.' },
  'phone:takeover': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Take over and Give back: the member who has the phone is named, and the agent waits; the owner may take it from them.' },
  'phone:do': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Turn, back, home, the open apps, the network, dark theme, the language or a place on the map; not while another member has the phone.' },
  'phone:watch': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'JPEG frames of a phone to the caller\'s client, one after each frame-ack, as with a browser.' },
  'phone:unwatch': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Stops the caller\'s frames of a phone.' },
  'phone:frame-ack': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Asks for the next frame of a phone.' },
  'phone:input': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Touches, the wheel, keys and text from the member who has the phone, in batches of up to 50.' },
  'phone:state-changed': { host: 'runner', status: 'available', kind: 'push', note: 'To every client of the runner: a phone started, ended, was set otherwise, or changed hands.' },
  'phone:frame': { host: 'runner', status: 'available', kind: 'push', note: 'To the one client that watches: a JPEG frame of a phone.' },
  // containers (7): Docker and the system packages of the workspace (MCH-5), behind the switch cloud.containers.
  'containers:state': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Whether the workspace has Docker, whether it runs, what it uses of its limits, and which system packages were added.' },
  'containers:set-on': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'The switch of this workspace; off ends Docker and its containers. The organisation\'s own switch stands above it.' },
  'containers:reset': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'Deletes all images, containers and volumes of the workspace.' },
  'containers:add-packages': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'Installs system packages for every command of the workspace, as `apt-get install` does there.' },
  'containers:remove-packages': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'Removes system packages that were added.' },
  'containers:reset-packages': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'Takes all system packages that were added away: the system is the image\'s again.' },
  'containers:state-changed': { host: 'runner', status: 'available', kind: 'push', note: 'To every client of the runner: Docker started, ended or uses more, or the system packages changed.' },

  // side-services (5): PostgreSQL, MySQL and Redis beside the workspace (MCH-6), behind the switch cloud.side_services.
  'side-services:state': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Which databases the workspace has, whether they run, what they take of its disk and what filled them. No password.' },
  'side-services:set': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'Turns one on or off, or changes its version, its port, the file that fills it and the variables that name it. The organisation is told who did it.' },
  'side-services:empty': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'Deletes everything in one, of all threads, and fills it again.' },
  'side-services:log': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'The last lines that one printed. A line may quote a statement of the workspace.' },
  'side-services:state-changed': { host: 'runner', status: 'available', kind: 'push', note: 'To every client of the runner: a database started, ended, was filled or changed.' },

  // browserCookies (2): Cookies of browser profiles on the person's computer.
  'browser-cookies:list-sources': { host: 'none', status: 'available', kind: 'invoke', note: 'Browser profiles and the Chrome of the person\'s computer.' },
  'browser-cookies:import': { host: 'none', status: 'available', kind: 'invoke', note: 'Browser profiles and the Chrome of the person\'s computer.' },

  // chromeBrowser (4): The person's own Chrome.
  'chrome-browser:get-status': { host: 'none', status: 'available', kind: 'invoke', note: 'Browser profiles and the Chrome of the person\'s computer.' },
  'chrome-browser:set-agent-browser': { host: 'none', status: 'available', kind: 'invoke', note: 'Browser profiles and the Chrome of the person\'s computer.' },
  'chrome-browser:reset-code': { host: 'none', status: 'available', kind: 'invoke', note: 'Browser profiles and the Chrome of the person\'s computer.' },
  'chrome-browser:show-extension-folder': { host: 'none', status: 'available', kind: 'invoke', note: 'Browser profiles and the Chrome of the person\'s computer.' },

  // browserSettings (15): Settings > Browser on the runner (RUN-18): viewer reads, editor changes, owner approves a project file (D11).
  'browser-settings:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The runner\'s browser settings (RUN-18).' },
  'browser-settings:set': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'The runner\'s browser settings, pushed to every member; the person\'s Chrome is not in the cloud (RUN-18).' },
  'browser-settings:changed': { host: 'runner', status: 'available', kind: 'push', note: 'The runner\'s browser settings, to every client after a change (RUN-18).' },
  'browser-settings:check-browser': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The built-in headless Chromium and its version; there is no Chrome to connect in the cloud (RUN-18).' },
  'browser-settings:get-project-file': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The project\'s .nexgile/browser.json and its approval: a connected repository\'s file (the workspace\'s folder holds the checkouts), which RUN-05 must trust before the owner approves it (RUN-18).' },
  'browser-settings:approve-project-file': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.approve'], kind: 'invoke', note: 'Only the workspace\'s owner approves a project\'s site list, which opens its sites for every member (D11); sends browser_project_file.approved, RUN-18 (runner override).' },
  'browser-settings:revoke-project-file': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Takes the approval back; sends browser_project_file.revoked, RUN-18 (runner override).' },
  'browser-settings:create-project-file': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'Writes the .nexgile/browser.json template in the project\'s folder (RUN-18).' },
  'browser-settings:open-project-file': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'Answers { path }, the project file on the runner, for the web app to open (WEB-09); no desktop editor in the cloud (RUN-18).' },
  'browser-settings:get-saved-secrets': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Which test accounts have a value saved: key names only (RUN-18).' },
  'browser-settings:set-secret': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.sign_ins'], kind: 'invoke', note: 'Saves a test account\'s value in the credential store (credentials.enc): a key of at most 100 letters, digits, ., - and _, a value of at most 4 KiB, at most 200 accounts; sends browser_secret.set, RUN-18 (runner override).' },
  'browser-settings:delete-secret': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.sign_ins'], kind: 'invoke', note: 'Deletes a test account\'s value; sends browser_secret.deleted, RUN-18 (runner override).' },
  'browser-settings:list-sign-ins': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The workspace\'s saved sign-ins of test environments, shared by its members (RUN-18).' },
  'browser-settings:forget-sign-in': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.sign_ins'], kind: 'invoke', note: 'Forgets one saved sign-in (RUN-18).' },
  'browser-settings:forget-all-sign-ins': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.sign_ins'], kind: 'invoke', note: 'Forgets every saved sign-in of the project (RUN-18).' },

  // browserWorkflow (5): Recorded browser workflows (RUN-18): one recorder per member, on the runner's browsers.
  'browser-workflow:start': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Records the member\'s clicks, typing and choices in a runner browser (its own isolated world of the page; passwords never recorded); checked as Record is, so not while another member has the browser; a recording in another browser stops first (RUN-18).' },
  'browser-workflow:stop': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Stops the member\'s own recording and answers its steps (RUN-18).' },
  'browser-workflow:status': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The member\'s own recording: a viewer, who cannot start one, gets an empty one (RUN-18).' },
  'browser-workflow:save': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Saves the steps as a skill of the runner\'s workspace (RUN-18).' },
  'browser-workflow:save-test': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Saves the steps as a journey test in the chat\'s folder (e2e/<name>.spec.ts), which run_journeys reruns in the runner (RUN-18).' },

  // terminal (11): Each session's shell and the dev servers the agent starts, in the runner's sandbox (RUN-07).
  'terminal:open': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'Starts the session\'s shell (bash in bubblewrap with process limits, in the session\'s folder) or attaches to it, with the screen so far; its output then goes to the caller\'s client. Refused while OPS-16 switches cloud.terminal off.' },
  'terminal:write': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'Types into a terminal: at most 64 KiB a call; a member\'s writes into another member\'s terminal are logged (who, never the input).' },
  'terminal:resize': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'Resizes a terminal\'s PTY.' },
  'terminal:restart': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'Ends a terminal\'s process and starts it again (a new shell, or the same dev server); attaches the caller. Refused while cloud.terminal is off.' },
  'terminal:close': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'Ends a terminal\'s process and removes it.' },
  'terminal:getOutput': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'A terminal\'s recent output as text (the runner keeps it in memory only).' },
  'terminal:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'A session\'s terminals: its shell, then its dev servers.' },
  'terminal:stop': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'Stops a terminal\'s process and keeps its last screen.' },
  'terminal:listChanged': { host: 'runner', status: 'available', kind: 'push', note: 'To every client: a session\'s terminals were added, removed, started or ended.' },
  'terminal:data': { host: 'runner', status: 'available', kind: 'push', note: 'Only to the clients that opened or restarted the terminal: its output, at most 1 MB a second (beyond that a notice, the screen keeps everything).' },
  'terminal:exit': { host: 'runner', status: 'available', kind: 'push', note: 'Only to the clients that opened or restarted the terminal: its process ended, with the exit code.' },

  // debug (13): The debugger (RUN-13).
  'debug:log': { host: 'web', status: 'available', kind: 'invoke', note: 'Renderer log lines stay in the browser\'s console; the runner\'s logs are RUN-12\'s.' },
  'debug:start': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'Starts a Node or Python program under the debugger, in the sandbox (bubblewrap, process limits, no workspace secrets); program, folder and breakpoint files must be inside the workspace. At most 2 sessions at once; its state and output then go to the caller\'s client.' },
  'debug:stop': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'Ends a debug session and its program.' },
  'debug:restart': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'Starts a debug session again with its configuration; attaches the caller.' },
  'debug:command': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'Continue, pause and the steps.' },
  'debug:setBreakpoints': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'A file\'s breakpoints (the file must be inside the workspace).' },
  'debug:getState': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'A session\'s state; attaches the caller to its pushes.' },
  'debug:scopes': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'A paused frame\'s scopes.' },
  'debug:variables': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'The variables of a scope or value.' },
  'debug:evaluate': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'Evaluates an expression in the paused program (it runs code).' },
  'debug:launchConfigs': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.terminal'], kind: 'invoke', note: 'A folder\'s .vscode/launch.json configurations; ${env:NAME} leaves out what commands never get (runner variables, AI keys, GitHub tokens) and the workspace\'s secrets.' },
  'debug:state': { host: 'runner', status: 'available', kind: 'push', note: 'Only to the clients that started, restarted or asked for the session: its state.' },
  'debug:output': { host: 'runner', status: 'available', kind: 'push', note: 'Only to the clients that started, restarted or asked for the session: the program\'s output, at most 1 MiB a second (then one [output truncated] line).' },

  // lsp (8): Language servers (RUN-13).
  'lsp:didOpen': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: 'Opens a document and starts the folder\'s language server in the sandbox (the image\'s TypeScript and Python servers; a repository\'s own TypeScript only once trusted). Root and file must be inside the workspace; at most 5 MiB.' },
  'lsp:didChange': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'An open document\'s new text (at most 5 MiB; root and file inside the workspace).' },
  'lsp:didClose': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: 'Closes a document; a server stops 10 minutes after its folder\'s last document closes.' },
  'lsp:getState': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'A folder\'s language servers and diagnostics (the folder must be inside the workspace).' },
  'lsp:ask': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: 'Asks the servers of an open document for a definition, the uses, a rename, the formatted text or a hover. Places outside the workspace are left out; a rename that would change a file there is refused. It changes no file.' },
  'lsp:didSave': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'Tells a folder\'s servers which files the editor wrote (inside the workspace).' },
  'lsp:diagnostics': { host: 'runner', status: 'available', kind: 'push', note: 'Only to the clients with a document of the folder open: its files\' diagnostics.' },
  'lsp:status': { host: 'runner', status: 'available', kind: 'push', note: 'Only to the clients with a document of the folder open: its servers\' states.' },

  // automations (17): Automations and schedules: owners configure them.
  'automations:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'automations:test': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Runs the automation once while editing it.' },
  'automations:setEnabled': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'automations:duplicate': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'automations:delete': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'automations:getHistory': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'automations:getLastExecuted': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'automations:replay': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'Runs a past execution again.' },
  'automations:createSchedule': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'automations:updateSchedule': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'automations:runScheduleNow': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'Runs a scheduled task now; its schedule stays put.' },
  'automations:startTasks': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'AUT-1: runs of tasks that something from outside started (a message to a task\'s address), each once, from platform-api\'s task-starts service acting for the owner of the workspace who allowed it.' },
  'automations:checkStarts': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'AUT-4: a script of the workspace says whether something that came in starts a run of a task, in the sandbox, ten seconds, without the network unless whoever manages the workspace allowed it. From platform-api\'s task-starts service.' },
  'automations:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'automations:getLimits': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'AUT-5: what a task may use at most, and what it used in this hour, today and in this month.' },
  'automations:setLimits': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'AUT-5: the limits of a task. An editor starts a task by hand, within them.' },
  'automations:raiseLimits': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'AUT-5: "Raise for today", until midnight in the workspace\'s time zone, or the end of it.' },
  'automations:limitsChanged': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // hooks (14): Hooks run commands: owners configure them.
  'hooks:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'hooks:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'hooks:save': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.terminal'], kind: 'invoke', note: 'Hooks run commands for every member\'s sessions. Paths only inside the workspace\'s folders (runner override).' },
  'hooks:delete': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'hooks:setEnabled': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace. Paths only inside the workspace\'s folders (runner override).' },
  'hooks:run': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.terminal'], kind: 'invoke', note: 'Runs a hook\'s command on the runner. Paths only inside the workspace\'s folders (runner override).' },
  'hooks:getTrust': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'hooks:approve': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.approve', 'cowork.terminal'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'hooks:never': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'hooks:revoke': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'hooks:setSettings': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'hooks:openFile': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Makes a folder\'s hooks.json for the app\'s editor (WEB-09); the global one is the runner\'s, refused. Paths only inside the workspace\'s folders (runner override).' },
  'hooks:retryMigration': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.terminal'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'hooks:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // resources (2): Export and import of the workspace's resources.
  'resources:export': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Exports the workspace\'s settings and resources.' },
  'resources:import': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Imports settings and resources for every member.' },

  // review (2): Reviewing a turn's changes.
  'review:getTurn': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'review:apply': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: SAME },

  // projects (27): Projects: content for editors, environment and secrets for owners.
  'projects:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'projects:getOne': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'projects:create': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.settings']], kind: 'invoke', note: 'As on the desktop; a project\'s folder is only a folder inside the checkouts folder or the temporary folder (runner override).' },
  'projects:update': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.settings']], kind: 'invoke', note: 'As on the desktop; a project\'s folder is only a folder inside the checkouts folder or the temporary folder (runner override).' },
  'projects:delete': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Deletes a project and, if asked, its artifacts.' },
  'projects:archive': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.settings']], kind: 'invoke', note: SAME },
  'projects:unarchive': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.settings']], kind: 'invoke', note: SAME },
  'projects:listAssets': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'projects:uploadAsset': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'projects:deleteAsset': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'projects:addUrl': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'projects:removeUrl': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'projects:checkFolder': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'projects:saveEnvironment': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Environment variables of the project\'s commands.' },
  'projects:setSecret': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A project secret every member\'s commands get.' },
  'projects:deleteSecret': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'projects:run': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.terminal', 'cowork.browser.use']], kind: 'invoke', note: 'Runs the project\'s run command on the runner.' },
  'projects:runStatus': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'projects:stopRun': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.terminal', 'cowork.browser.use']], kind: 'invoke', note: SAME },
  'projects:libraryList': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'projects:libraryAddFiles': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'projects:libraryAddFolder': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'projects:libraryReplace': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'projects:libraryRemove': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'projects:libraryRestoreVersion': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'projects:getUsage': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'projects:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // threads (65): Project threads and the coordinator.
  'threads:getSettings': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'threads:setSettings': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'threads:settingsChanged': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'threads:getProject': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'threads:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'threads:getSummaries': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'threads:checkGitHubCli': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'threads:sendMessage': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:openProject': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'threads:stopThread': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:setThreadMarks': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:markRead': { host: 'runner', status: 'available', minRole: 'editor', rights: [], kind: 'invoke', note: 'What is unread is kept once for the workspace, not per person: a viewer who opens a thread leaves it unread for the others.' },
  'threads:resolveThread': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:reopenThread': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:updateFromBase': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:retrySetup': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:startAnyway': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:updateProjectSettings': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Thread settings of a project for every member.' },
  'threads:getSettingsInfo': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'threads:restartCoordinator': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:stopCoordinator': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:savePastedFile': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.files.change']], kind: 'invoke', note: SAME },
  'threads:measureWorktrees': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'threads:setDoneWhen': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:cardAction': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:getThreadSteps': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'threads:rewindThread': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:undoRewind': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:runApp': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Runs the thread\'s app (the project\'s run command) in a sandbox of the runner, on a port no other dev server of the workspace uses; the agent\'s browser reaches it at localhost on that port (RUN-17).' },
  'threads:stopApp': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.browser.use'], kind: 'invoke', note: 'Stops the thread\'s app in its sandbox.' },
  'threads:getApps': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The thread\'s app and its port, whether it runs and answers in its sandbox.' },
  'threads:openTrace': { host: 'none', status: 'available', kind: 'invoke', note: 'Opens Playwright\'s trace viewer on the computer.' },
  'threads:recordingPreview': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'threads:getThreadStep': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'threads:sendToThread': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:setThreadProfile': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:setThreadMachine': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'Only here: the desktop app has no machines for threads.' },
  'threads:answerMemoryNote': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'Only here: the desktop app has no machines for threads.' },
  'threads:getGoal': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Only here: the desktop app has no goals that are a number (`cloud.workstream_goal`).' },
  'threads:setGoal': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'Only here, as above. A command that measures also needs the terminal right, a source the right to use sources.' },
  'threads:actOnGoal': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'Only here, as above: Pause, Resume, End, Measure now and Count from now.' },
  'threads:tryGoal': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'Only here, as above: measures once and keeps nothing. Needs what setting it needs.' },
  'threads:findGoalNumbers': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'Only here, as above: the numbers of the company map that can measure a goal (`cloud.company_map`), as far as this person may ask for them.' },
  'threads:runInsights': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:useInsightsChange': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:rememberInsights': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:prAction': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:setPrSwitch': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:stackAction': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'A stack of pull requests (PRQ-10, `cloud.stacked_prs`): Merge stack from below needs the right to merge; the other actions need the right to start work.' },
  'threads:getPrJobLog': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The lines around the failure of a failed job that a pull request card names, read from the Git host with the workspace\'s connection, secrets hidden (PRQ-8).' },
  'threads:getPrText': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The description of a pull request on a card, read from the Git host with the workspace\'s connection, and the template that it follows (PRQ-11).' },
  'threads:getWakeLink': { host: 'none', status: 'available', kind: 'invoke', note: 'A nexgilecode:// wake link only the desktop app opens, for scripts on the person\'s computer; a hosted wake address is not planned.' },
  'threads:answerBudget': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.approve'], kind: 'invoke', note: SAME },
  'threads:answerAsk': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.approve'], kind: 'invoke', note: SAME },
  'threads:answerFolderRequest': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.approve'], kind: 'invoke', note: SAME },
  'threads:resumeThreads': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:setViewing': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'threads:editMessage': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:deleteMessage': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:toggleReaction': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.comment']], kind: 'invoke', note: SAME },
  'threads:retryCoordinator': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:askSideQuestion': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:stopSideQuestion': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:getSideQuestions': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'threads:clearSideQuestions': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:getThreadChanges': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'threads:applyToFolder': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: SAME },
  'threads:moveBackToFolder': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: SAME },
  'threads:getMoveTargets': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'threads:moveChatToThread': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:setPaused': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:continueChat': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:compareThreads': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'threads:keepAttempt': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'threads:startWorkItemThread': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'HND-02: a work item\'s thread (Run in cloud), from platform-api\'s handoff service acting for the person who asked. Its folder only inside the checkouts folder (runner override).' },
  'threads:getWait': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'EVR-1: what a thread waits for (the question and the answers it suggests), for the message on a person\'s phone; the platform keeps none of it.' },
  'threads:answerWait': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'EVR-1: one of the answers that the question suggests, which a person pressed in the message on their phone; nothing when the thread waits for something else by then.' },
  'threads:startOutsideThread': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'DOR-1: a thread that a person starts from outside the app (API, chat program, comment, terminal), from platform-api\'s cowork-doors service acting for them. Its folder only inside the checkouts folder (runner override).' },
  'threads:sendToOutsideThread': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'DOR-1: a later message from outside the app for such a thread, from the same service.' },
  'threads:readOutsideThread': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'DOR-2: the chat of such a thread in pages, or the files that it changed, for whoever follows it outside the app. Only reads, and never wakes a workspace.' },
  'threads:answerOutsideAsk': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'DOR-4: the answer to what such a thread asks to approve, which a person pressed in a chat program, from platform-api\'s cowork-chat service acting for them. Only what the chat showed whole; never a merge.' },
  'threads:outsideWorkstream': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'AUT-8: a workstream that lives in a channel of a chat program: where it lives, what a person writes or presses there, from platform-api\'s cowork-workstreams service acting for them.' },

  // pages (20): Pages (posters drawn on the runner's sealed pages, RUN-15).
  'pages:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'pages:getOne': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'pages:create': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'pages:update': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'pages:delete': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'pages:getContent': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'pages:setContent': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'pages:getData': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'pages:listGrants': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'pages:issueGrant': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Grants a page\'s actions for every member.' },
  'pages:revokeGrant': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: SAME },
  'pages:createLease': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Shows a page. Its actions are calls of their own and need an editor.' },
  'pages:releaseLease': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'pages:executeAction': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'pages:cancelAction': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'pages:exportHtml': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'pages:publishClaudeArtifact': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Publishes outside the workspace.' },
  'pages:getThumbnail': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The poster the runner draws on its sealed pages (RUN-15), as the desktop\'s.' },
  'pages:regenerateThumbnail': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: 'Queues a poster, drawn on the runner\'s sealed pages (RUN-15).' },
  'pages:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // artifacts (42): Artifacts (the render check, drawn exports and posters on the runner's sealed pages, RUN-15).
  'artifacts:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'artifacts:listForProject': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'artifacts:threadTitles': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'artifacts:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'artifacts:getVersion': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'artifacts:getPage': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'artifacts:checkPicture': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Pictures of earlier render checks.' },
  'artifacts:runCheck': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: 'The render check on the runner\'s sealed pages (RUN-15), as on desktop.' },
  'artifacts:listVersions': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'artifacts:create': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'artifacts:update': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'artifacts:restoreVersion': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'artifacts:askToChange': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: SAME },
  'artifacts:addComment': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.comment'], kind: 'invoke', note: SAME },
  'artifacts:sendComments': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start', 'cowork.comment'], kind: 'invoke', note: SAME },
  'artifacts:deleteComment': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.comment'], kind: 'invoke', note: SAME },
  'artifacts:setWatched': { host: 'runner', status: 'available', minRole: 'editor', rights: [], kind: 'invoke', note: SAME },
  'artifacts:capabilityCall': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'A page\'s capability calls (rows, downloads, AI), asked of the person per artifact (ART-45). For a viewer a page only reads: a call that changes something or asks the AI model answers `read_only`.' },
  'artifacts:setCapabilityGrant': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.approve'], kind: 'invoke', note: 'A page\'s capabilities for every member.' },
  'artifacts:getPolicy': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'artifacts:setSettings': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'A setting for every member of the workspace.' },
  'artifacts:rename': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'artifacts:pin': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'artifacts:duplicate': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'artifacts:delete': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'artifacts:getDraft': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'artifacts:saveDraft': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'artifacts:discardDraft': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'artifacts:mergeDraft': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'artifacts:exportXlsx': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'artifacts:export': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: 'XLSX, DOCX and text formats are built on the runner; PDF, PNG, drawn SVG and PPTX are drawn on its sealed pages (RUN-15). Paths only inside the workspace\'s folders (runner override).' },
  'artifacts:copy': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Text, and a PNG drawn on the runner\'s sealed pages (RUN-15).' },
  'artifacts:importOfficeFile': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'artifacts:share': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'artifacts:importShared': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'artifacts:openSharedFile': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: 'Asks the tab for the file (client:openFileDialog), which uploads it.' },
  'artifacts:publishClaude': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Publishes outside the workspace.' },
  'artifacts:saveFromChat': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.files.change', 'cowork.threads.start']], kind: 'invoke', note: SAME },
  'artifacts:changed': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },
  'artifacts:getThumbnail': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The poster the runner draws on its sealed pages (RUN-15), as the desktop\'s.' },
  'artifacts:getData': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: SAME },
  'artifacts:thumbnailChanged': { host: 'runner', status: 'available', kind: 'push', note: PUSHED },

  // managedSettings (3): The organisation's AI settings, read only (WEB-17).
  'managedSettings:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Read only; the organisation\'s AI settings (WEB-17).' },
  'managedSettings:refresh': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Read only; the organisation\'s AI settings (WEB-17).' },
  'managedSettings:changed': { host: 'runner', status: 'available', kind: 'push', note: 'Read only; the organisation\'s AI settings (WEB-17).' },

  // telemetry (4): The customer's own OpenTelemetry export (RUN-12).
  'telemetry:getOtelSettings': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The customer\'s own OpenTelemetry export; the endpoint must be on the workspace\'s egress allow-list (RUN-09). Never the operator\'s telemetry (RUN-12).' },
  'telemetry:setOtelSettings': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Decides where every member\'s session activity is sent.' },
  'telemetry:getOtelStatus': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The customer\'s own OpenTelemetry export.' },
  'telemetry:sendOtelTest': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Sends a test event to the configured endpoint; one outside the allow-list shows the gateway\'s refusal.' },

  // designSystem (3): Design systems.
  'designSystem:get': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },
  'designSystem:saveAsDefault': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'The default design system for every member. Paths only inside the workspace\'s folders (runner override).' },
  'designSystem:edit': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'As on the desktop. Paths only inside the workspace\'s folders (runner override).' },

  // office (8): Office add-ins.
  'office:getState': { host: 'none', status: 'available', kind: 'invoke', note: 'Office add-ins connect to the desktop app on the computer.' },
  'office:setSettings': { host: 'none', status: 'available', kind: 'invoke', note: 'Office add-ins connect to the desktop app on the computer.' },
  'office:newPairingCode': { host: 'none', status: 'available', kind: 'invoke', note: 'Office add-ins connect to the desktop app on the computer.' },
  'office:trustCertificate': { host: 'none', status: 'available', kind: 'invoke', note: 'Office add-ins connect to the desktop app on the computer.' },
  'office:installAddins': { host: 'none', status: 'available', kind: 'invoke', note: 'Office add-ins connect to the desktop app on the computer.' },
  'office:showManifest': { host: 'none', status: 'available', kind: 'invoke', note: 'Office add-ins connect to the desktop app on the computer.' },
  'office:disconnectDocument': { host: 'none', status: 'available', kind: 'invoke', note: 'Office add-ins connect to the desktop app on the computer.' },
  'office:revokeAll': { host: 'none', status: 'available', kind: 'invoke', note: 'Office add-ins connect to the desktop app on the computer.' },

  // audit (2): The audit log (PLT-10).
  'audit:export': { host: 'platform', status: 'planned', issue: 'PLT-10', kind: 'invoke', note: 'The cloud\'s audit log is platform-api\'s.' },
  'audit:verify': { host: 'platform', status: 'planned', issue: 'PLT-10', kind: 'invoke', note: 'The cloud\'s audit log is platform-api\'s.' },

  // feedback (2): In-app feedback.
  'feedback:submit': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s feedback form; the web app\'s support links are OPS-09\'s.' },
  'feedback:getStatus': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s feedback form; the web app\'s support links are OPS-09\'s.' },

  // account (5): The Nexgile account (platform-api).
  'account:getStatus': { host: 'platform', status: 'planned', issue: 'WEB-03', kind: 'invoke', note: 'The Nexgile account is the cloud sign-in: platform-api (PLT-03) through the web app\'s screens.' },
  'account:startSignIn': { host: 'platform', status: 'planned', issue: 'WEB-03', kind: 'invoke', note: 'The Nexgile account is the cloud sign-in: platform-api (PLT-03) through the web app\'s screens.' },
  'account:cancelSignIn': { host: 'platform', status: 'planned', issue: 'WEB-03', kind: 'invoke', note: 'The Nexgile account is the cloud sign-in: platform-api (PLT-03) through the web app\'s screens.' },
  'account:signOut': { host: 'platform', status: 'planned', issue: 'WEB-03', kind: 'invoke', note: 'The Nexgile account is the cloud sign-in: platform-api (PLT-03) through the web app\'s screens.' },
  'account:checkLicense': { host: 'platform', status: 'planned', issue: 'WEB-03', kind: 'invoke', note: 'The Nexgile account is the cloud sign-in: platform-api (PLT-03) through the web app\'s screens.' },

  // coworkSpecs (4): the specs of the workspace's repositories in its chats (CWK-1).
  'coworkSpecs:getStatus': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'As on the desktop, for whoever asks: the spec projects of the workspace\'s repositories that this person can open.' },
  'coworkSpecs:setEnabled': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'As on the desktop: the switch of this workspace. An organisation has one of its own (Settings > AI).' },
  'coworkSpecs:find': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.threads.start'], kind: 'invoke', note: 'As on the desktop, with the rights of whoever asks.' },
  'coworkSpecs:changed': { host: 'runner', status: 'available', kind: 'push', note: 'As on the desktop; it says only that the status has to be asked again.' },

  // cloudSpecs (7): Nexgile Cloud's sign-in on the desktop (HND-03).
  'cloudSpecs:getStatus': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s own sign-in to Nexgile Cloud (HND-03): the browser on this computer and its credential store; the web app is already signed in.' },
  'cloudSpecs:signIn': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s own sign-in to Nexgile Cloud (HND-03): the browser on this computer and its credential store; the web app is already signed in.' },
  'cloudSpecs:cancelSignIn': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s own sign-in to Nexgile Cloud (HND-03): the browser on this computer and its credential store; the web app is already signed in.' },
  'cloudSpecs:signOut': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s own sign-in to Nexgile Cloud (HND-03): the browser on this computer and its credential store; the web app is already signed in.' },
  'cloudSpecs:signOutAccount': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s own sign-in to Nexgile Cloud (HND-03): the browser on this computer and its credential store; the web app is already signed in.' },
  'cloudSpecs:setAddress': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s own sign-in to Nexgile Cloud (HND-03): the browser on this computer and its credential store; the web app is already signed in.' },
  'cloudSpecs:changed': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app\'s own sign-in to Nexgile Cloud (HND-03): the browser on this computer and its credential store; the web app is already signed in.' },

  // cloudAccount (6): the cloud workspaces the desktop may open (HND-05).
  'cloudAccount:listWorkspaces': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s list of the cloud workspaces it can open (HND-05), read with its own cloud sign-in; the web app lists them itself.' },
  'cloudAccount:signIn': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s own sign-in to Nexgile Cloud before it opens a cloud workspace (HND-05); the web app is already signed in.' },
  'cloudAccount:signInWithCode': { host: 'none', status: 'available', kind: 'invoke', note: 'The sign-in to Nexgile Cloud of a computer without a browser (CLI-1): the person types its code at /oauth/device; the web app is already signed in.' },
  'cloudAccount:waitForCode': { host: 'none', status: 'available', kind: 'invoke', note: 'How the sign-in with a code of this computer stands (CLI-1); the web app is already signed in.' },
  'cloudAccount:openTunnel': { host: 'none', status: 'available', kind: 'invoke', note: 'The nexgile program of a computer reaches a cloud workspace with SSH, or one of its ports, as the person who is signed in there (CLI-4); a page of the browser cannot do SSH.' },
  'cloudAccount:companyMap': { host: 'none', status: 'available', kind: 'invoke', note: 'The chats of a computer ask the company map (USE-2) with its own cloud sign-in, and keep nothing of an answer; the web app asks the API itself (`companyMap.ask`).' },
  'cloudAccount:addWorkspace': { host: 'none', status: 'available', kind: 'invoke', note: 'Adds a cloud workspace to the desktop app\'s own workspace list (HND-05); the web app lists the organisation\'s workspaces itself.' },
  'cloudAccount:getGatewayToken': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s token for its connection to a cloud workspace (HND-05); the web app connects with its session.' },

  // setupImport (5): what a person set up in other tools, taken over (CLI-9).
  'setupImport:look': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'What the repository, or a home folder that the caller sends without its keys, has of other tools; it writes, runs and opens nothing. Paths only inside the workspace\'s folders (runner override).' },
  'setupImport:take': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'Settings for every member; the kinds of what is taken add their rights (`cloud-rights.ts`), and hooks, sources and commands arrive switched off. Paths only inside the workspace\'s folders (runner override).' },
  'setupImport:setKeys': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings'], kind: 'invoke', note: 'The keys of a source that was taken over go into the credential store; no answer holds one. Paths only inside the workspace\'s folders (runner override).' },
  'setupImport:letRun': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.terminal'], kind: 'invoke', note: 'The commands inside a command or a skill that was taken over may run, as the owner read them; each still asks as before. Paths only inside the workspace\'s folders (runner override).' },
  'setupImport:collectHome': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app picks up the setup of its computer for a cloud workspace that is open in it; in the web app a person picks the folders.' },

  // localFolders (8): folders of the own computer for chats in the cloud (CLI-7).
  'localFolders:getState': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app lets the chats of its person in the cloud use folders of the computer (CLI-7), and asks there. A workspace has the other end: the tools of a chat.' },
  'localFolders:getCalls': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app lets the chats of its person in the cloud use folders of the computer (CLI-7), and asks there. A workspace has the other end: the tools of a chat.' },
  'localFolders:getPlaces': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app lets the chats of its person in the cloud use folders of the computer (CLI-7), and asks there. A workspace has the other end: the tools of a chat.' },
  'localFolders:look': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app lets the chats of its person in the cloud use folders of the computer (CLI-7), and asks there. A workspace has the other end: the tools of a chat.' },
  'localFolders:share': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app lets the chats of its person in the cloud use folders of the computer (CLI-7), and asks there. A workspace has the other end: the tools of a chat.' },
  'localFolders:stop': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app lets the chats of its person in the cloud use folders of the computer (CLI-7), and asks there. A workspace has the other end: the tools of a chat.' },
  'localFolders:answer': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app lets the chats of its person in the cloud use folders of the computer (CLI-7), and asks there. A workspace has the other end: the tools of a chat.' },
  'localFolders:changed': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app lets the chats of its person in the cloud use folders of the computer (CLI-7), and asks there. A workspace has the other end: the tools of a chat.' },

  // chatToCloud (7): a chat of the desktop app goes on in the cloud (CLI-5).
  'chatToCloud:getOverview': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app sends a chat of its computer into a cloud workspace (CLI-5), with its own cloud sign-in; a chat of the web app is in the cloud already.' },
  'chatToCloud:look': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app sends a chat of its computer into a cloud workspace (CLI-5), with its own cloud sign-in; a chat of the web app is in the cloud already.' },
  'chatToCloud:getTargets': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app sends a chat of its computer into a cloud workspace (CLI-5), with its own cloud sign-in; a chat of the web app is in the cloud already.' },
  'chatToCloud:send': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app sends a chat of its computer into a cloud workspace (CLI-5), with its own cloud sign-in; a chat of the web app is in the cloud already.' },
  'chatToCloud:goOn': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app sends a chat of its computer into a cloud workspace (CLI-5), with its own cloud sign-in; a chat of the web app is in the cloud already.' },
  'chatToCloud:stop': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app sends a chat of its computer into a cloud workspace (CLI-5), with its own cloud sign-in; a chat of the web app is in the cloud already.' },
  'chatToCloud:changed': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app sends a chat of its computer into a cloud workspace (CLI-5), with its own cloud sign-in; a chat of the web app is in the cloud already.' },

  // chatToComputer (8): a chat of the cloud comes to a person's computer (CLI-6).
  'chatToComputer:getOverview': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app brings a chat of a cloud workspace to its computer (CLI-6), with its own cloud sign-in; the web app opens the desktop app for it.' },
  'chatToComputer:look': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app brings a chat of a cloud workspace to its computer (CLI-6), with its own cloud sign-in; the web app opens the desktop app for it.' },
  'chatToComputer:folder': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app brings a chat of a cloud workspace to its computer (CLI-6), with its own cloud sign-in; the web app opens the desktop app for it.' },
  'chatToComputer:bring': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app brings a chat of a cloud workspace to its computer (CLI-6), with its own cloud sign-in; the web app opens the desktop app for it.' },
  'chatToComputer:goOn': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app brings a chat of a cloud workspace to its computer (CLI-6), with its own cloud sign-in; the web app opens the desktop app for it.' },
  'chatToComputer:stopStep': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app brings a chat of a cloud workspace to its computer (CLI-6), with its own cloud sign-in; the web app opens the desktop app for it.' },
  'chatToComputer:stop': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app brings a chat of a cloud workspace to its computer (CLI-6), with its own cloud sign-in; the web app opens the desktop app for it.' },
  'chatToComputer:changed': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app brings a chat of a cloud workspace to its computer (CLI-6), with its own cloud sign-in; the web app opens the desktop app for it.' },

  // workItems (8): Work items on the desktop (HND-03).
  'workItems:list': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s Work items view (HND-03): runs items in this computer\'s projects; the web app has its own work item pages (SPC-10).' },
  'workItems:get': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s Work items view (HND-03): runs items in this computer\'s projects; the web app has its own work item pages (SPC-10).' },
  'workItems:setStatus': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s Work items view (HND-03): runs items in this computer\'s projects; the web app has its own work item pages (SPC-10).' },
  'workItems:startThread': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s Work items view (HND-03): runs items in this computer\'s projects; the web app has its own work item pages (SPC-10).' },
  'workItems:startSpecTask': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s Work items view (HND-03): runs items in this computer\'s projects; the web app has its own work item pages (SPC-10).' },
  'workItems:localTargets': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s Work items view (HND-03): runs items in this computer\'s projects; the web app has its own work item pages (SPC-10).' },
  'workItems:retry': { host: 'none', status: 'available', kind: 'invoke', note: 'The desktop app\'s Work items view (HND-03): runs items in this computer\'s projects; the web app has its own work item pages (SPC-10).' },
  'workItems:changed': { host: 'none', status: 'available', kind: 'push', note: 'The desktop app\'s Work items view (HND-03): runs items in this computer\'s projects; the web app has its own work item pages (SPC-10).' },

  // cloudWorkspace (9): The cloud workspace's connected repositories (RUN-03), their trust (RUN-05), its AI provider policy (RUN-11), its egress check and its source list (WEB-16).
  'cloud-workspace:get-status': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Runner only: each connected repository\'s checkout state, its trust and when the GitHub token expires.' },
  'cloud-workspace:sync-repositories': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.files.change'], kind: 'invoke', note: 'Runner only: clones new connected repositories and fetches the others; one sync at a time.' },
  'cloud-workspace:status-changed': { host: 'runner', status: 'available', kind: 'push', note: 'Runner only: the status above, pushed after each clone, fetch, trust change or change of the connected list.' },
  'cloud-workspace:get-trust-summary': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Runner only: what trusting a checkout would load, read and never run, and what changed since it was trusted.' },
  'cloud-workspace:trust-repository': { host: 'runner', status: 'available', minRole: 'owner', rights: ['cowork.settings', 'cowork.approve'], kind: 'invoke', note: 'Runner only: trusts a checkout at the HEAD the caller reviewed, with an audit event; the workspace owner (D11).' },
  'cloud-workspace:untrust-repository': { host: 'runner', status: 'available', minRole: 'editor', rights: ['cowork.settings'], kind: 'invoke', note: 'Runner only: stops trusting a checkout and pauses its projects\' threads, with an audit event.' },
  'cloud-workspace:get-provider-policy': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Runner only: the sign-ins offered now (none while cloud.signin is off) and the organisation\'s AI settings as the runner applied them (WEB-17: whether workspace connections are allowed, the org- slugs, the version; never a key).' },
  'cloud-workspace:check-egress': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Runner only: which of up to 20 hosts the workspace\'s egress allow-list lets through, with the gateway\'s own matcher (WEB-16).' },
  'cloud-workspace:list-sources': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Runner only: the workspace\'s sources by slug, name, type, enabled and connection state; never a URL, header or credential (WEB-16, SAG-04).' },

  // export (1): Files the runner draws for a client (RUN-15).
  'export:printHtmlToPdf': { host: 'runner', status: 'available', minRole: 'editor', rights: [['cowork.threads.start', 'cowork.files.change']], kind: 'invoke', note: 'Runner only: prints the caller\'s HTML (at most 2 MiB) to PDF on a sealed page with no network, as the desktop\'s "Save as PDF"; the PDF comes back in the answer.' },
}
