/**
 * The host contract of the shared app UI (FND-03).
 *
 * `packages/app-ui` renders the same screens in the desktop app (Electron) and, later, in a
 * browser (apps/web). What differs between those hosts is passed in once, as an `AppHost`, by the
 * entry that mounts the app (`mountApp` in `../mount.tsx`): the client API, what the host offers,
 * where logs and crash reports go, and where the workspace's files live.
 *
 * The capability flags, `filesPlatform` and `hotkeyDefaults` are the whole host contract. A new
 * flag is added here (with its desktop value) by the issue that needs it, never in a host only.
 * See packages/app-ui/README.md, "Hosts".
 */
import type { AnswerCard, CountedOnCard } from '@nexgile/shared/databases/answer'
import type { MapOffer } from '@nexgile/shared/databases'
import type { ComponentType, ReactNode } from 'react'
import type { SourceSignInCard } from '@nexgile/core/types'
import type { ElectronAPI } from '../../shared/types'
import type { SettingsSubpage } from '../../shared/settings-registry'
import type { ActionOverrides } from '../actions/registry'
import type { HostDictation } from '../dictation/source'
import type { ProviderHostKind } from '@config/provider-availability'

export type HostKind = 'desktop' | 'web' | 'test'

/**
 * A client method: `getSessions`, or a namespaced one as `buildClientApi` builds it, `threads.getWakeLink` (WEB-05:
 * the thread screens hide Copy wake link and Open trace where the host lacks them).
 */
export type HostMethodName = keyof ElectronAPI | `${keyof ElectronAPI & string}.${string}`

/** What this host offers. Screens read this instead of guessing from the runtime. */
export interface HostCapabilities {
  kind: HostKind
  localFolders: boolean        // local files by path: folder pickers, local thumbnails, show in folder, open a path
  nativeDialogs: boolean       // OS open and save dialogs
  browserPane: boolean         // the built-in browser panel
  terminal: boolean
  languageServers: boolean
  debugger: boolean
  editorExtensions: boolean    // extensions host and VS Code import
  officeAddins: boolean
  windowControls: boolean      // caption buttons, zoom, vibrancy, menus
  appUpdates: boolean          // Settings > App update controls
  osNotifications: boolean
  computerUse: boolean
  localOAuthCallback: boolean  // provider sign-ins that need a localhost callback
  localSpeechModel: boolean    // voice input's fallback: Whisper on this device, whose model comes from huggingface.co (WEB-10: not on the web)
  /**
   * Where the agent that uses an AI connection runs (WEB-06): `'desktop'` on this computer, `'cloud'` on a hosted
   * runner, which cannot reach the person's computer. The provider screens ask RUN-11's `providerAvailability` with
   * it, so on the desktop every provider stays as it was.
   */
  providerHost: ProviderHostKind
  /**
   * How the Browser panel shows a page (WEB-08): `'native'`, a real browser view the desktop's main process places over
   * the panel; `'stream'`, the pictures of a browser on the workspace's runner drawn in the page, with the person's
   * input sent back (RUN-14's live view, `LiveBrowserView`).
   */
  browserPageView: 'native' | 'stream'
  /** False for client methods this host does not implement (WEB-02 derives it for the web host). */
  isMethodAvailable(name: HostMethodName): boolean
  /** False for settings pages this host hides (SettingsSubpage from shared/settings-registry.ts:79). */
  isSettingsPageAvailable(id: SettingsSubpage): boolean
  /**
   * Where the browser shows the notifications (WEB-02): its permission now, or `unsupported` when
   * this browser shows none for the page. Settings > App says so under the switch. Absent where
   * the operating system shows them (the desktop).
   */
  notificationState?(): 'granted' | 'denied' | 'default' | 'unsupported'
}

/** The boolean flags of `HostCapabilities`, in the order above. */
export type HostCapabilityFlag = Exclude<keyof HostCapabilities, 'kind' | 'providerHost' | 'browserPageView' | 'isMethodAvailable' | 'isSettingsPageAvailable' | 'notificationState'>

export interface HostLogger {
  scope(name: string): Pick<Console, 'debug' | 'info' | 'warn' | 'error'>
  debug(...args: unknown[]): void
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

export interface CrashReporter {
  /** Called once before the first render. Must not throw. */
  init(options: { beforeSend: (event: unknown) => unknown | null }): void
  captureException(error: unknown, context?: { tags?: Record<string, string>; extra?: Record<string, unknown> }): void
}

/** The OS where the workspace's files live and commands run (paths, separators, hook commands). */
export type FilesPlatform = 'posix' | 'win32'

/**
 * One workspace in a host's workspace menu (WEB-04 step 6): `state` is the state's words, shown as text; choosing it
 * loads `href` (a full page load).
 */
export interface WorkspaceItem {
  id: string
  name: string
  state: string
  current: boolean
  href: string
}

/**
 * A host's own workspace menu (WEB-04 step 6). When a host gives one, the workspace switchers list its items, "All
 * workspaces" (`allHref`) and, when `newHref` is set, "New workspace", each a full page load; they show no "Add
 * workspace" or "Remove workspace". The desktop gives none, so its switchers are unchanged.
 */
export interface HostWorkspaceMenuItems {
  items: WorkspaceItem[]
  allHref: string
  newHref: string | null
  /** The person's account page (WEB-05); not shown when absent. */
  accountHref?: string | null
  /** Signs the person out (WEB-05); not shown when absent. */
  signOut?: (() => void) | null
  /**
   * Gives the workspace the page shows a new name, in Settings > Workspace: its name is the host's, not the engine's.
   * Rejects with words for the person. Absent when the person may not rename it.
   */
  rename?: ((name: string) => Promise<void>) | null
}

export interface HostWorkspaceMenu {
  /** Separate each member's cloud workspaces even when two runners use the same internal workspace ID. */
  sessionScope?: string
  /** When another product owns the tab, leave its URL and shortcuts alone. */
  visibility?: {
    isActive(): boolean
    subscribe(notify: () => void): () => void
    rememberLocation(): void
  }
  /** A first prompt while the web host's personal workspace is asleep. */
  Composer?: ComponentType
  /** Load the host composer in parallel with AppRoot after the host has been installed. */
  preloadComposer?(): void
  /** Private chats available while the execution host is disconnected. */
  ChatHistory?: ComponentType
  /** The first transcript is ready, or the user needs to configure a provider first. */
  onSessionShown?(sessionId: string | null): void
  focusComposer?(): void
  /**
   * Set only while the app runs without a workspace (the web host's Cowork before the first message, or for a person
   * who has none): one sentence for the person that says why, shown in place of every page a workspace would fill.
   */
  withoutWorkspace?(): string
  /** A React hook: the items now, kept current while the switcher shows. */
  useItems(): HostWorkspaceMenuItems
}

/**
 * The person's role in the workspace the app shows (WEB-05 step 5, D11). A viewer sees the same screens read only;
 * the runner refuses a viewer's changes (RUN-10) whatever a screen sends.
 */
export type WorkspaceAccess = 'owner' | 'editor' | 'viewer'

/**
 * The switches that the shared screens follow. OPS-16's kill switches (WEB-08): the workspace's terminal and its browser,
 * on until somebody turns them off. `cloud.prompt_hints` (EVR-6), `cloud.page_edits`
 * (SHW-5), `cloud.code_completion` (SHW-7), `cloud.workstream_goal` (AUT-7), `cloud.memory_tidy` (WIS-7), `cloud.look_back` (WIS-6), `cloud.personal_secrets` (CTL-8) and `cloud.folder_download` (LST) are off
 * until somebody turns them on.
 */
export type HostFeatureKey = 'cloud.terminal' | 'cloud.browser_tool' | 'cloud.prompt_hints' | 'cloud.page_edits' | 'cloud.code_completion' | 'cloud.workstream_goal' | 'cloud.memory_tidy' | 'cloud.look_back' | 'cloud.personal_secrets' | 'cloud.folder_download'

/**
 * Which of OPS-16's switches are on for the person (WEB-08). The platform's refusal (`FEATURE_DISABLED`) and the
 * runner are the real control; the screens use this to show "turned off for now" instead of dead buttons and errors.
 */
export interface HostFeatureFlags {
  /** A React hook: whether `key` is on now, kept current while the screen shows (the web reads its flags every 60 s). */
  useOn(key: HostFeatureKey): boolean
  /**
   * Reads the flags again now and answers whether `key` is on; `useOn` follows the new answer. For a change the runner
   * acted on before the next read (it ended the browser's pages), so the screen says the feature is off instead of
   * closing.
   */
  refresh?(key: HostFeatureKey): Promise<boolean>
}

/** An organisation as the host names it (SAG-03's Skills Library). */
export interface HostOrganisation {
  id: string
  name: string
}

export interface HostPullRequestReviewProps {
  /** Its address at the code host. */
  url: string
  /** It can still change: not merged and not closed. */
  isOpen: boolean
}

/** What the costs that stand somewhere are of: a chat, a thread or a project (its slug). */
export type HostCostOf = { sessionId: string } | { threadId: string; /** The chat that the thread has now. */ sessionId?: string } | { runnerProjectId: string }

/** CTL-12: what the person used of their budget in money, in the window of a cloud workspace. */
export interface HostOwnUse {
  /**
   * The small sign at a box where one writes; it draws nothing before the warning of a budget. `work`: what the box starts, a chat or the work of a
   * project (its chat and its threads). `isWorking`: an answer is being written.
   */
  Sign: ComponentType<{ work: 'chat' | 'thread'; isCompact?: boolean; isWorking?: boolean }>
  /** Beside the cost of a chat, a thread or a project: the part of it that counts for the person's own budget. */
  Part: ComponentType<{ of: HostCostOf; /** What stands beside it: when that changes, the part is read again. */ cost?: number; className?: string }>
  /**
   * CTL-2: in a chat that waits for money, the button to ask for more of that budget, or what became of it; it draws nothing where nobody could give any.
   * `onGiven`: there is more now, so the chat need not wait until its workspace hears of it.
   */
  Ask: ComponentType<{ end: { scope: string; work: string; period: string }; onGiven?(): void }>
}

/** Where an answer of a chat can go on: another part of the product takes its text (the web host's Specs and Studio). */
export interface HostAnswerHandoff {
  id: string
  label: string
  Icon: ComponentType<{ 'aria-hidden'?: boolean | 'true' | 'false' }>
  run(text: string): void
}

/** Where a run of a scheduled task is: a thread of its project, or a chat. */
export interface HostTaskRun {
  projectSlug: string | null
  threadId: string | null
  sessionId: string | null
}

/**
 * What starts a scheduled task from outside (AUT-1, docs/cloud/start-a-task.md): the platform's part of a task's page. The page gives
 * each part its place and opens a run; what stands in the parts is the host's.
 */
/** AUT-2: a start that is a setting of the task itself: its times, or an event of GitHub. */
export interface HostOwnStart {
  type: 'schedule' | 'once' | 'github_event'
  /** What it is, in words: "Every Monday at 08:00", "Europe/Berlin". */
  details: readonly string[]
}

export interface HostTaskStarts {
  /** A React hook: whether the person has it here now. Without it the page is as it always was. */
  useOn(): boolean
  /** A React hook: how many messages of a task the platform skipped by itself while a limit held it back (AUT-5), how many wait there, and whether anything out there can start it; null while that is not known. */
  useOutside(taskId: string): { skipped: number; waiting: number; canStart: boolean } | null
  /**
   * **When …**: everything that starts the task in one list, with a search for another one (AUT-2). `own`: the task's own settings, which the page changes:
   * `onOwn` opens their form, null for who may not. `hasGitHub`: whether the task can be started by an event of GitHub, which needs a project with a folder.
   */
  When: ComponentType<{ taskId: string; own: readonly HostOwnStart[]; onOwn: ((type: HostOwnStart['type']) => void) | null; hasGitHub: boolean }>
  /** Below **When**: the address that starts the task. */
  Address: ComponentType<{ taskId: string }>
  /** Below that: what looks at everything that comes in before it starts a run (AUT-4). */
  Check: ComponentType<{ taskId: string }>
  /** Beside it: what came in, and what became of it. */
  CameIn: ComponentType<{ taskId: string; onOpenRun(run: HostTaskRun): void }>
}

/** The screen of a thread's own machine beside its chat (MCH-7): whether it is shown, and the press that shows or hides it. */
export interface HostThreadScreen {
  isShown: boolean
  toggle(): void
}

/**
 * MCH-1: the machine that a thread has for itself, drawn by the host that knows the machines (a cloud workspace on the web). Each draws nothing for a
 * thread that works where its workspace does.
 */
export interface HostThreadMachines {
  /** Above the thread's chat: its size, what of it is in use, how soon it was ready, what it cost, or why it waits. `screen`: it has a screen, which stands beside the chat. */
  Card: ComponentType<{ threadId: string; screen?: HostThreadScreen }>
  /** At the end of the thread's pane: what becomes of the machine and its disk when the thread is over. */
  End: ComponentType<{ threadId: string }>
}

/**
 * SHW-2: **Share** beside an app that runs in this workspace, so that others open it in their own browser. Its part draws nothing where nobody may share
 * and nothing is shared.
 */
export interface HostPreviewsProps {
  /** The app's port; null when none is on the screen, and the person picks one of those that run. */
  port: number | null
  /** The chat whose app it is. */
  sessionId?: string
  /** It is a thread's app, so that its pull request can name the address. */
  isThread?: boolean
  /** `icon`: in a row of icon buttons. */
  look: 'icon' | 'words'
}
export interface HostPreviews {
  /** Whether apps can be shared here now: what is about sharing alone is hidden otherwise. */
  useIsOffered(): boolean
  Share: ComponentType<HostPreviewsProps>
}

/** SHW-3: **Publish** in the menus of a creation of this workspace: it gets an address that others open while the workspace sleeps. */
export interface HostPublishing {
  /** A React hook: whether the person may publish the creations of this workspace now. */
  useIsOffered(): boolean
  /** The page on which they say for whom, and look at what is in it. */
  open(creationId: string): void
}

/** SHW-4: **Share** for one chat of this workspace, with people of the organisation who have no place in it. Only the platform knows them, so the host draws it. */
export interface HostChatShares {
  /** A React hook: whether the person may share this chat now, or end what is shared of it. Without a chat: no. */
  useIsOffered(chatId: string | undefined): boolean
  /** With whom, and what leaves the workspace. `isWorking`: the chat's agent works, so there are new steps at any moment. */
  Panel: ComponentType<{ chatId: string; isWorking: boolean }>
  /** Who reads it now; nothing while nobody does. */
  Reading: ComponentType<{ chatId: string }>
}

/**
 * CLI-6: **Go on on my computer** for a chat of this workspace. A browser cannot bring a chat by itself: the host's question opens the desktop app with a link,
 * and says what to do without one.
 */
export interface HostComputer {
  /** Whether it is turned on for the workspace's organisation. */
  useIsOffered(): boolean
  Question: ComponentType<{ sessionId: string; onClose(): void }>
}

/**
 * SHW-9: a sign-in of the browser for the whole organisation. The browser of the workspace makes an offer of it (`browser-pane:sign-in` with `share`); here the
 * person says for how long, and shares it as themselves.
 */
export interface HostBrowserSignIns {
  /** Whether this person may: Owners and Admins, where it is turned on. */
  useMayShare(): boolean
  Question: ComponentType<{ offerId: string; onClose(isShared: boolean): void }>
}

/**
 * SHW-6: the editor that developers know, which runs in this workspace. The host shows it beside the app; the app only says what to open there.
 */
export interface HostEditorPlace {
  /** The folder that it shows: a chat's or a thread's. Without one: the project of the file, or what was open last. */
  folder?: string
  file?: string
  line?: number
  column?: number
}
export interface HostWebEditor {
  /** Whether this person may open it here now. */
  useIsOffered(): boolean
  /** Whether it stands beside the app now, so that both are on the page. */
  useIsBeside(): boolean
  open(place?: HostEditorPlace): void
}

/** CLI-4: the same in the editor on the person's own computer, which reaches the workspace with SSH. The host says what is needed for it. */
export interface HostComputerEditor {
  useIsOffered(): boolean
  open(place?: HostEditorPlace): void
}

/**
 * CTL-7: sources that people sign in to with their own account (docs/cloud/personal-sign-ins.md). Who does, and how, only the platform knows, so the
 * host draws it.
 */
export interface HostSourceSignIns {
  /** In a chat that waits for the person: the button with which they sign in, its `children` beside it, and below them what became of it. */
  SignIn: ComponentType<{ card: SourceSignInCard; onSignedIn(): void; children: ReactNode }>
  /** On the page of a source: whose sign-in is used, the person's own, and for administrators all the others. Draws nothing where nobody has
   *  one. `onChanged`: what the source has for this person is not what it was. `onWhose`: whose sign-in is used, null while that is not known. */
  OfSource: ComponentType<{ slug: string; name: string; onChanged(): void; onWhose(mode: 'all' | 'own' | 'both' | null): void }>
}

/**
 * CLI-7: the person's own computers whose folders their chats in the cloud may use (docs/desktop/share-a-folder.md), in the list of a chat's sources. Which there
 * are only the platform knows, so the host draws them. On desktop a chat has the folders of the computer anyway.
 */
export interface HostOwnComputers {
  /** Rows below the sources; draws nothing where there is no computer. `isTouch`: the rows of a phone. `onLeave`: the list closes, since a row leads away. */
  Rows: ComponentType<{ isTouch: boolean; onLeave(): void }>
}

/**
 * WIS-4: the databases of the organisation that this person can ask in a chat (docs/cloud/data-connections.md), beside the chat. Only the platform knows which there
 * are, what is hidden and what was asked, so the host draws it.
 */
export interface HostDatabases {
  /** Whether there is one to ask, read anew. */
  look(): Promise<boolean>
  /** The same, as it is known. */
  useIsOffered(): boolean
  /** `isWorking`: the chat's agent works, so there can be a new question at any moment. */
  Panel: ComponentType<{
    sessionId: string | undefined
    isWorking: boolean
    /** ACR-3: the answer over several sources whose way somebody asked for, and how often. Null: nobody did, so the panel shows the last one. */
    worked: { id: string; turn: number } | null
  }>
  /**
   * WIS-5: what can be done with an answer in a chat, in its card: keep it as a page, ask it by the clock, ask it again. `onKept` makes a creation of the page in this
   * workspace, and is not there for somebody who cannot make one. `chat`: where the answer stands.
   */
  AnswerActions: ComponentType<{ card: AnswerCard; /** The one that the chat keeps: the card before it was asked again. */ first: AnswerCard; onCard(card: AnswerCard): void; chat: string | null; onKept: ((page: { id: string; title: string }) => Promise<void>) | null }>
  /** USE-1: draws what an entry of the company map said when a number was worked out with it (`at`), and who approved it. Null: there is no map to read here. */
  useMapEntry(): ComponentType<{ entry: CountedOnCard; at: string | null }> | null
  /** USE-1: finds the numbers and things of the company map for what somebody types after `@`, only those that they may ask about. Null: there is no map to ask here. */
  useMapSearch(): ((words: string) => Promise<readonly MapOffer[]>) | null
  /** WIS-5: a page that somebody kept, which asks the database with the rights of whoever reads it. */
  KeptPage: ComponentType<{ pageId: string; title: string }>
}

/**
 * USE-2 (docs/desktop/company-map.md): a question to the company map that a chat on a computer asked. The chat keeps which question it was and nothing of its answer. The desktop app has the answer in its
 * memory for a while; whoever opens the chat later, or in the web app, asks it again there.
 */
export interface HostCompanyMap {
  Asked: ComponentType<{ id: string; organisation: string }>
  /** A row of the settings of this computer's account at Nexgile Cloud: the way to the map, or the sign-in that it needs. Draws nothing where there is none. */
  SettingsRow?: ComponentType
}

/**
 * CTL-6: the rules that hold in this workspace for the person who looks, and which set of rules or whether the organisation makes them so (docs/cloud/rule-sets.md).
 * Only the platform knows who is in which group and has which set, so the host draws the list.
 */
export interface HostRules {
  useIsOffered(): boolean
  List: ComponentType
}

/**
 * CLI-8: the list of all chats and threads of the person, where the host has a page for it (docs/cloud/all-work.md). It asks the platform, which
 * knows them without opening a workspace. Not set on desktop, which joins those of the computer with them and has the page itself.
 */
export interface HostAllWork {
  /** How many wait for the person; null: there is no such list here. */
  useWaiting(): number | null
  /** `goesToNext`: to the next one that waits. */
  open(goesToNext: boolean): void
}

/**
 * LST-6: the host's pages that go over all workspaces of the organisation, such as its pull requests and the wikis of its repositories. The side bar and the menu of a
 * phone lead to them under one name. Not set on desktop, which has none.
 */
export interface HostOverviews {
  /** A React hook: what is on in the organisation now, for this person. None: the side bar says nothing of them. */
  useItems(): ReadonlyArray<{ id: string; title: string; Icon: ComponentType; open(): void }>
}

/** EVR-4: a talk with the agent by voice (docs/cloud/talk-with-the-agent.md), where the host has a page for it. */
export interface HostTalk {
  /** Whether this person may talk here now. */
  useIsOffered(): boolean
  /** Goes to the page, where the talk begins at once. It is about this chat or thread. */
  open(about: { kind: 'chat' | 'thread'; id: string }): void
}

/** How far a file is on its way into the workspace (SHW-8). */
export interface FileUpload {
  id: string
  name: string
  /** The folder that it is added to. */
  folder: string
  size: number
  /** `waits`: for a place in the line, or for the person; `checking`: the storage looks at it; `importing`: the workspace takes it. */
  step: 'waits' | 'hashing' | 'sending' | 'checking' | 'importing' | 'done'
  /** While hashing and sending. */
  percent: number
  /** Bytes that have arrived. */
  sent: number
  /** The part that is on its way, of all; 0: it does not go in parts. */
  part: number
  parts: number
  isPaused: boolean
  isLineGone: boolean
  /** After a cut: how long nothing got through, and which parts went a second time. */
  note: { seconds: number; again: readonly number[] } | null
  /** This browser has no copy of it: the person chooses it again. */
  needsFile: boolean
  problem: FileUploadProblem | null
  /** Its path, once it is there: another name than its own when that one was taken. */
  addedAs: string | null
  /** Another tab of this browser sends it. */
  isInOtherTab: boolean
}

export interface FileUploadProblem {
  reason: string
  canRetry: boolean
  limitBytes?: number
  /** The limit is the organisation's own. */
  isOrgLimit?: boolean
  freeBytes?: number
  reference?: string
  /** What the person reads. */
  words?: string
}

/** What is said before a file is sent. */
export interface FileUploadRoom {
  /** The largest file here. */
  maxBytes: number
  /** The largest file wherever the organisation chose none. */
  mostBytes: number
  isOrgLimit: boolean
  /** What the workspace's disk still takes; null when that is not known. */
  freeBytes: number | null
}

export interface FileUploadsState {
  /** False until it is known, and in a workspace of a version that puts no files into folders. */
  canAdd: boolean
  room: FileUploadRoom | null
  uploads: readonly FileUpload[]
}

export interface HostFileUploads {
  subscribe(listener: () => void): () => void
  /** The same object until something changes. */
  state(): FileUploadsState
  /** Asks the workspace how much room there is. */
  refreshRoom(): Promise<void>
  add(folder: string, files: readonly File[]): void
  pause(id: string): void
  goOn(id: string): void
  /** Takes it off the list; what was sent of it goes. */
  remove(id: string): void
  retry(id: string): void
  /** The same file again, for one that `needsFile`. */
  choose(id: string, file: File): void
}

export interface AppHost {
  api: ElectronAPI
  capabilities: HostCapabilities
  logger: HostLogger
  crash: CrashReporter
  filesPlatform: FilesPlatform
  /** Host default shortcuts: read after the person's overrides and before each action's defaultHotkey (WEB-12). */
  hotkeyDefaults?: ActionOverrides
  /** The host's workspace menu (WEB-04); not set on desktop, whose switchers list its local workspaces. */
  workspaceMenu?: HostWorkspaceMenu
  /**
   * The person's role in this workspace (WEB-05), which also says that several people share it. On desktop it is set
   * while the window shows a cloud workspace (HND-05); not set for a local one, which screens read as `'owner'`
   * (`useWorkspaceAccess`).
   */
  workspaceAccess?: WorkspaceAccess
  /**
   * CTL-3: what the person may do in this workspace by the roles that their organisation put together itself (`CLOUD_RIGHTS`). Not set where
   * `workspaceAccess` alone decides, as for everybody with one of the built-in roles.
   */
  workspaceRights?: readonly string[]
  /**
   * The person as the workspace's runner knows them (WEB-08): the gateway's `sub`, the platform user id. The Browser
   * panel compares it with the member who has a cloud browser (RUN-14's `takeover.holder.sub`). On desktop it is set
   * while the window shows a cloud workspace (HND-05).
   */
  memberId?: string
  /**
   * Called when `workspaceAccess`, `workspaceRights` or `memberId` changed: the desktop's window goes from one workspace to another
   * without a new page. Not set where they never change (the web app).
   */
  onMemberChanged?: (callback: () => void) => () => void
  /** Drawn at the top bar's right end, also in the compact layout (WEB-15: the web's notification bell); not set on desktop. */
  topBarEnd?: ComponentType
  /**
   * The lowest role that may call a channel (RUN-10's table, WEB-16), so a screen hides what the person's role cannot
   * do (`useRoleAllows`); undefined: any role.
   */
  minRoleOf?: (channel: string) => WorkspaceAccess | undefined
  /**
   * The address the platform's hosted source sign-in sends the provider back to (WEB-16), which a person's own OAuth
   * client must list as its redirect URI. Not set on desktop, whose sign-in uses a callback server on the computer.
   */
  sourceCallbackUrl?: string
  /** OPS-16's switches for the terminal and the browser (WEB-08); not set on desktop, where both are always on. */
  featureFlags?: HostFeatureFlags
  /**
   * The organisation whose Skills Library a skill page publishes to (SAG-03): a cloud workspace's own organisation, set
   * by the web host while the person may publish there. Not set on desktop, whose skill page lists the organisations
   * of the signed-in cloud account instead.
   */
  libraryOrganisation?: HostOrganisation
  /**
   * What the automatic review says of a pull request (PRQ-1), under each card that shows one. It draws nothing for a pull request that nobody reviews. Not
   * set on desktop: the review belongs to an organisation in the cloud.
   */
  PullRequestReview?: ComponentType<HostPullRequestReviewProps>
  /** A React hook: where the newest answer can go on, for this person now. Not set on desktop, which has no such place in its window. */
  useAnswerHandoffs?: () => readonly HostAnswerHandoff[]
  /** What starts a scheduled task from outside (AUT-1). Not set on desktop: nobody can send a message to a computer from outside. */
  taskStarts?: HostTaskStarts
  /** Where the guide says how the goal of a workstream works (AUT-7). Not set on desktop, which has no such goals. */
  goalGuide?: string
  /** CTL-12: the person's own use beside the box and the costs. Not set on desktop, where nobody but the person pays. */
  ownUse?: HostOwnUse
  /** EVR-3: dictation in the person's language, everywhere one writes. Not set: the microphone of the message box as it was. */
  dictation?: HostDictation
  /** MCH-1: the machines of threads. Not set on desktop, whose threads work on the computer. */
  threadMachines?: HostThreadMachines
  /** SHW-2: sharing the apps that run here. Not set on desktop, whose apps run on the person's own computer. */
  previews?: HostPreviews
  /** SHW-3: publishing its creations at an address. Not set on desktop, whose creations are files of the person's own computer. */
  publishing?: HostPublishing
  /** CLI-6: a chat goes on at the person's computer. Not set on desktop, which brings it itself. */
  computer?: HostComputer
  /** SHW-9: the browser's sign-ins for the whole organisation. Not set on desktop, whose sign-ins stay in the keychain of the computer. */
  browserSignIns?: HostBrowserSignIns
  /** SHW-6: the editor in the browser. Not set on desktop, whose person has their own editor beside the app. */
  webEditor?: HostWebEditor
  /** CLI-4: the editor on the person's own computer, which reaches the workspace with SSH. Not set on desktop, whose files are on that computer. */
  computerEditor?: HostComputerEditor
  /** SHW-8: adding files from the person's computer to the folders of the workspace. Not set on desktop, whose folders are the computer's own. */
  fileUploads?: HostFileUploads
  /** CTL-7: signing in to a source with an account of one's own. Not set on desktop, where the card of a chat opens the account in the browser. */
  sourceSignIns?: HostSourceSignIns
  /** WIS-4: the databases that a chat asks, beside it. Not set on desktop, whose chats ask databases with their sources. */
  databases?: HostDatabases
  /** USE-2: the answers of the company map that a chat does not keep. */
  companyMap?: HostCompanyMap
  /** SHW-4: sharing one of its chats. Not set on desktop, and not for a personal space, where there is nobody to share with. */
  chatShares?: HostChatShares
  /** CTL-6: the rules that hold here, on the page Permissions. Not set on desktop, whose workspaces have no organisation. */
  rules?: HostRules
  /** CLI-7: the person's own computers in the list of a chat's sources. Not set on desktop. */
  ownComputers?: HostOwnComputers
  /** CLI-8: the list of all work. Not set on desktop, which has its own. */
  allWork?: HostAllWork
  /** LST-6: the pages that go over all workspaces. Not set on desktop. */
  overviews?: HostOverviews
  /** EVR-4: a talk with the agent, by voice. Not set on desktop. */
  talk?: HostTalk
  /**
   * The local stack's model addresses the provider form accepts although they are local or private (WEB-06): exact
   * `host:port` entries for `checkCloudEndpointUrl`'s `allowHosts`. Set by the web host in development builds only;
   * never on desktop.
   */
  devEndpointHosts?: readonly string[]
}
