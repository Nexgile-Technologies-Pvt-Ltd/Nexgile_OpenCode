/**
 * The one injection point for the app's host (FND-03).
 *
 * An entry installs its host once, before the app's root component loads (`mountApp` does it):
 * the desktop app with `createDesktopHost()` (host/desktop), tests with `createTestHost()`
 * (host/test), the web app with its own. The host cannot be swapped afterwards: a second install
 * throws, so no code can replace the API, logger or crash reporter once the app runs.
 *
 * `window.electronAPI` stays the name the screens use (about 1,400 call sites): installing a host
 * sets it to `host.api` when it is not already set. The desktop preload sets it read-only through
 * `contextBridge` before any renderer code runs, so on desktop it stays as it is (and the desktop
 * host's `api` is that same object).
 */
import { useSyncExternalStore, type ComponentType } from 'react'
import type { ElectronAPI } from '../../shared/types'
import type { AppHost, HostAnswerHandoff, HostBrowserSignIns, HostCapabilities, HostChatShares, HostComputer, HostComputerEditor, HostDatabases, HostFeatureFlags, HostFeatureKey, HostFileUploads, HostMethodName, HostOrganisation, HostOwnUse, HostPreviews, HostPublishing, HostPullRequestReviewProps, HostRules, HostOwnComputers, HostSourceSignIns, HostTalk, HostTaskStarts, HostThreadMachines, HostWebEditor, WorkspaceAccess } from './types'
import type { ProviderHostKind } from '@config/provider-availability'
import type { HostDictation } from '../dictation/source'
import { callNeeds, mayUseChannel, missingRights } from '@nexgile/shared/protocol/cloud-rights'
import { setHostFilesPlatform } from '../lib/platform'

export type { AppHost, CrashReporter, FilesPlatform, FileUpload, FileUploadProblem, FileUploadRoom, FileUploadsState, HostAnswerHandoff, HostBrowserSignIns, HostCapabilities, HostCapabilityFlag, HostComputer, HostComputerEditor, HostDatabases, HostEditorPlace, HostFeatureFlags, HostFeatureKey, HostFileUploads, HostKind, HostLogger, HostMethodName, HostOrganisation, HostOwnStart, HostOwnUse, HostPreviews, HostPublishing, HostPreviewsProps, HostPullRequestReviewProps, HostRules, HostSourceSignIns, HostTalk, HostTaskRun, HostTaskStarts, HostThreadMachines, HostWebEditor, HostWorkspaceMenu, HostWorkspaceMenuItems, WorkspaceAccess, WorkspaceItem } from './types'

let installed: AppHost | null = null

/** Installs the host. Throws "App host already installed" on a second call. */
export function installAppHost(host: AppHost): void {
  if (installed) throw new Error('App host already installed')
  installed = host
  // WEB-12: paths and commands follow the host's OS, not the browser's
  setHostFilesPlatform(host.filesPlatform)
  exposeApi(host)
}

/** The installed host. Throws "App host not installed" before `installAppHost`. */
export function getAppHost(): AppHost {
  if (!installed) throw new Error('App host not installed')
  return installed
}

/** The installed host, or null before `installAppHost` (for code that may run before an entry mounts). */
export function peekAppHost(): AppHost | null {
  return installed
}

/** Why there is no workspace to show, in the host's words; undefined while the app has one, and on desktop. */
export function withoutWorkspaceText(): string | undefined {
  return installed?.workspaceMenu?.withoutWorkspace?.()
}

/**
 * Whether the installed host offers a client method, for code outside components (module
 * start-up, hooks that tests run without a host). True before a host is installed, as on desktop,
 * where every method is offered. Screens use `useHostCapabilities().isMethodAvailable`.
 */
export function hostOffersMethod(name: HostMethodName): boolean {
  return installed ? installed.capabilities.isMethodAvailable(name) : true
}

/**
 * Whether a saved file is on this computer, so a toast after "Save as" can offer "Show in folder".
 * In a browser a save is a download, which the browser shows itself (WEB-02). True before a host
 * is installed, as on desktop.
 */
export function hostShowsSavedFiles(): boolean {
  return installed ? installed.capabilities.localFolders : true
}

/**
 * What the host offers, for screens. The host never changes after it is installed, so this needs
 * no React state; it is a hook so screens read it where they render.
 */
export function useHostCapabilities(): HostCapabilities {
  return getAppHost().capabilities
}

const NEVER_CHANGES = () => () => {}

/** What the host says about the person, read again when it says that changed (the desktop, HND-05). */
function useOfMember<T extends string | boolean | undefined>(read: () => T): T {
  return useSyncExternalStore(peekAppHost()?.onMemberChanged ?? NEVER_CHANGES, read, read)
}

/**
 * The person's role in this workspace (WEB-05): the host's `workspaceAccess`, `'owner'` when it gives none (a
 * workspace on this computer).
 */
export function useWorkspaceAccess(): WorkspaceAccess {
  return useOfMember(() => getAppHost().workspaceAccess ?? 'owner')
}

/** Whether the person only looks at this workspace: nothing here does anything there. Read without throwing, as `useRoleAllows`. */
export const useLooksOnly = (): boolean => useOfMember(() => peekAppHost()?.workspaceAccess === 'viewer')

const ACCESS_RANK: Readonly<Record<WorkspaceAccess, number>> = { viewer: 0, editor: 1, owner: 2 }

/**
 * Whether the person may call `channel` (WEB-16, D11): RUN-10's lowest role for it, from the host, against
 * `useWorkspaceAccess()`, and the rights that it needs besides (CTL-3). Screens hide the controls that would be refused
 * (`FORBIDDEN_ROLE`); the runner still decides. `args`: the call that is meant, where its arguments decide (`callNeeds`), such as the
 * action of a card; without them the answer is whether any call of the channel is allowed. Always true for a workspace on this computer.
 */
export function useRoleAllows(channel: string, args?: readonly unknown[]): boolean {
  // Read without throwing: screens with these controls are also rendered by tests that install no host
  return useOfMember(() => hostRoleAllows(peekAppHost(), channel, args))
}

/**
 * Whether the person may change a chat: its name, status, labels, project, or put it away. "sessions:command" alone would say yes to whoever
 * may only make one of its other calls, such as a comment.
 */
export const useMayChangeChat = (): boolean => useRoleAllows('sessions:command', CHANGE_A_CHAT)
const CHANGE_A_CHAT = [undefined, { type: 'rename' }] as const

/** `useRoleAllows` for a given host (null: none installed, as on desktop). */
export function hostRoleAllows(host: Pick<AppHost, 'workspaceAccess' | 'workspaceRights' | 'minRoleOf'> | null, channel: string, args?: readonly unknown[]): boolean {
  const access = host?.workspaceAccess ?? 'owner'
  const min = host?.minRoleOf?.(channel)
  // a channel that this computer answers, or one that nobody needs anything for
  if (min === undefined) return true
  if (ACCESS_RANK[access] < ACCESS_RANK[min]) return false
  // what the organisation's own roles say about the call (CTL-3)
  const rights = host?.workspaceRights
  if (rights === undefined) return true
  return args ? missingRights(callNeeds(channel, args), rights).length === 0 : mayUseChannel(channel, rights)
}

/** `useRoleAllows` as a question, for a list of controls that each make another call. */
export function useRoleCheck(): (channel: string, args?: readonly unknown[]) => boolean {
  // the page reads its host again when the person's place or rights change (see useOfMember), and this component with it
  useOfMember(() => `${peekAppHost()?.workspaceAccess} ${peekAppHost()?.workspaceRights?.join()}`)
  return roleCheck
}
const roleCheck = (channel: string, args?: readonly unknown[]): boolean => hostRoleAllows(peekAppHost(), channel, args)

/**
 * Where the agent that uses an AI connection runs (WEB-06): the host's `providerHost`, `'desktop'` before a host is
 * installed (screens rendered by tests that install none). The provider screens pass it to RUN-11's
 * `providerAvailability`, which answers available for everything on the desktop.
 */
export function useProviderHost(): ProviderHostKind {
  return peekAppHost()?.capabilities.providerHost ?? 'desktop'
}

/**
 * How the Browser panel shows a page (WEB-08): the host's `browserPageView`, `'native'` before a host is installed
 * (the desktop's real browser view). The web app's is `'stream'`: RUN-14's live view.
 */
export function useBrowserPageView(): HostCapabilities['browserPageView'] {
  return peekAppHost()?.capabilities.browserPageView ?? 'native'
}

const ALWAYS_ON: HostFeatureFlags = { useOn: () => true }
const ALWAYS_OFF: HostFeatureFlags = { useOn: () => false }
/** New parts: on in the web app only once somebody turned them on, always there on the desktop. */
export const OFF_UNTIL_SET: ReadonlySet<HostFeatureKey> = new Set(['cloud.prompt_hints', 'cloud.page_edits', 'cloud.code_completion', 'cloud.workstream_goal', 'cloud.memory_tidy', 'cloud.look_back', 'cloud.personal_secrets', 'cloud.folder_download'])

/**
 * Whether OPS-16's switch leaves `key` on for the person (WEB-08): the host's `featureFlags`, always on when it gives
 * none (the desktop) or before a host is installed. The host never changes once installed, so a screen always calls
 * the same hook. Those of `OFF_UNTIL_SET` wait for somebody to turn them on: a page of the web app that reads no switches
 * has them off.
 */
export function useFeatureOn(key: HostFeatureKey): boolean {
  const host = peekAppHost()
  const flags = host?.featureFlags ?? (OFF_UNTIL_SET.has(key) && host?.capabilities.kind === 'web' ? ALWAYS_OFF : ALWAYS_ON)
  return flags.useOn(key)
}

/** Whether `key` is on, read again now where the host reads flags (the web app); on, where it has none (the desktop). */
export function featureOnNow(key: HostFeatureKey): Promise<boolean> {
  const flags = peekAppHost()?.featureFlags
  return flags?.refresh ? flags.refresh(key) : Promise.resolve(true)
}

/** The person as the workspace's runner knows them (WEB-08, the gateway's `sub`); undefined in a workspace on this computer. */
export function useMemberId(): string | undefined {
  return useOfMember(() => peekAppHost()?.memberId)
}

const NO_HANDOFFS: readonly HostAnswerHandoff[] = Object.freeze([])
const useNoHandoffs = () => NO_HANDOFFS

/** Where the newest answer of a chat can go on (the web's Specs and Studio); nowhere on desktop. The host is set once, before the app mounts. */
export function useAnswerHandoffs(): readonly HostAnswerHandoff[] {
  const useThem = peekAppHost()?.useAnswerHandoffs ?? useNoHandoffs
  return useThem()
}

/** What draws the automatic review of a pull request under its card (PRQ-1); null on desktop. The host is set once, before the app mounts. */
export function usePullRequestReview(): ComponentType<HostPullRequestReviewProps> | null {
  return peekAppHost()?.PullRequestReview ?? null
}

/** What draws the person's own use (CTL-12); null on desktop. The host is set once, before the app mounts. */
export function ownUseOfHost(): HostOwnUse | null {
  return peekAppHost()?.ownUse ?? null
}

const useOff = () => false

/** What starts a scheduled task from outside here (AUT-1); null on desktop and while it is switched off. The host is set once, before the app mounts. */
export function useTaskStarts(): HostTaskStarts | null {
  const starts = peekAppHost()?.taskStarts
  const useOn = starts?.useOn ?? useOff
  return useOn() && starts ? starts : null
}

/**
 * Dictation in the person's language (EVR-3); null while it is switched off. `given` is of a page that has no host of the app, such as the quick chat. Who
 * gives one always gives one.
 */
export function useDictationHost(given?: HostDictation): HostDictation | null {
  const dictation = given ?? peekAppHost()?.dictation
  const useOn = dictation?.useOn ?? useOff
  return useOn() && dictation ? dictation : null
}

/** MCH-1: what draws the machine of a thread; undefined where threads have none. The host is set once, before the app mounts. */
export function threadMachinesOfHost(): HostThreadMachines | undefined {
  return peekAppHost()?.threadMachines
}

/** SHW-2: what draws **Share** beside a running app; undefined on desktop. The host is set once, before the app mounts. */
export function previewsOfHost(): HostPreviews | undefined {
  return peekAppHost()?.previews
}
const neverOffered = () => false
/** SHW-3: **Publish** for a creation of this workspace; undefined where nothing can be published: on desktop, or for this person now. */
export function usePublishing(): HostPublishing | undefined {
  const publishing = peekAppHost()?.publishing
  const useIsOffered = publishing?.useIsOffered ?? neverOffered
  return useIsOffered() ? publishing : undefined
}
/** SHW-2: whether the apps of this workspace can be shared: a setting about that is hidden elsewhere. */
export function usePreviewsOffered(): boolean {
  const useIsOffered = previewsOfHost()?.useIsOffered ?? neverOffered
  return useIsOffered()
}

/** CLI-6: what asks about a chat that goes on at the person's computer; undefined on desktop. The host is set once, before the app mounts. */
export function computerOfHost(): HostComputer | undefined {
  return peekAppHost()?.computer
}
export function useComputerOffered(): boolean {
  const useIsOffered = computerOfHost()?.useIsOffered ?? neverOffered
  return useIsOffered()
}

/** SHW-9: what asks for how long a sign-in of the browser holds for the whole organisation; undefined on desktop. The host is set once, before the app mounts. */
export function browserSignInsOfHost(): HostBrowserSignIns | undefined {
  return peekAppHost()?.browserSignIns
}
export function useMayShareSignIns(): boolean {
  const useMayShare = browserSignInsOfHost()?.useMayShare ?? neverOffered
  return useMayShare()
}

/** WIS-4: what stands beside a chat that asks a database; undefined on desktop. The host is set once, before the app mounts. */
export function databasesOfHost(): HostDatabases | undefined {
  return peekAppHost()?.databases
}
/** WIS-4: whether this person has a database to ask here. */
export function useDatabasesOffered(): boolean {
  const useIsOffered = databasesOfHost()?.useIsOffered ?? neverOffered
  return useIsOffered()
}

const noMapSearch = (): null => null
/** USE-1: finds what the company map has for typed words; null where there is no map, or nothing in it that this person may ask. */
export function useMapSearch(): ReturnType<HostDatabases['useMapSearch']> {
  const useSearch = databasesOfHost()?.useMapSearch ?? noMapSearch
  const find = useSearch()
  return useDatabasesOffered() ? find : null
}

/** SHW-4: what draws the sharing of one chat; undefined on desktop. The host is set once, before the app mounts. */
export function chatSharesOfHost(): HostChatShares | undefined {
  return peekAppHost()?.chatShares
}
/** SHW-4: whether the person may share this chat now. */
export function useChatShareOffered(chatId: string | undefined): boolean {
  const useIsOffered = chatSharesOfHost()?.useIsOffered ?? neverOffered
  return useIsOffered(chatId)
}

/** EVR-4: a talk with the agent; null where it is not offered to this person. */
export function useTalkOfHost(): HostTalk | null {
  const talk = peekAppHost()?.talk
  const useIsOffered = talk?.useIsOffered ?? neverOffered
  return useIsOffered() && talk ? talk : null
}

/** SHW-6: the editor in the browser; null where it is not offered to this person. The host is set once, before the app mounts. */
export function useWebEditor(): HostWebEditor | null {
  const webEditor = peekAppHost()?.webEditor
  const useIsOffered = webEditor?.useIsOffered ?? neverOffered
  return useIsOffered() && webEditor ? webEditor : null
}
/** CLI-4: the editor on the person's own computer; null where this person cannot reach the workspace with it. */
export function useComputerEditor(): HostComputerEditor | null {
  const computerEditor = peekAppHost()?.computerEditor
  const useIsOffered = computerEditor?.useIsOffered ?? neverOffered
  return useIsOffered() && computerEditor ? computerEditor : null
}

/** SHW-8: adding files from the person's computer to the workspace's folders; undefined on desktop. The host is set once, before the app mounts. */
export function fileUploadsOfHost(): HostFileUploads | undefined {
  return peekAppHost()?.fileUploads
}

/** SHW-6: whether the host shows the editor beside the app now, which leaves the app less room. */
export function useHostPaneIsBeside(): boolean {
  const useIsBeside = peekAppHost()?.webEditor?.useIsBeside ?? neverOffered
  return useIsBeside()
}

/** CTL-6: the list of the rules that hold in this workspace; undefined on desktop and with the switch off. The host is set once, before the app mounts. */
export function useRulesOfHost(): HostRules | undefined {
  const rules = peekAppHost()?.rules
  const useIsOffered = rules?.useIsOffered ?? neverOffered
  return useIsOffered() ? rules : undefined
}

/** CTL-7: what draws a person's own sign-in at a source; undefined on desktop. The host is set once, before the app mounts. */
export function sourceSignInsOfHost(): HostSourceSignIns | undefined {
  return peekAppHost()?.sourceSignIns
}

/** The organisation a skill page publishes to on this host (SAG-03); undefined on desktop. */
export function useLibraryOrganisation(): HostOrganisation | undefined {
  return peekAppHost()?.libraryOrganisation
}

const NO_HOSTS: readonly string[] = Object.freeze([])

/** The local stack's model addresses the provider form accepts (WEB-06, development builds of the web app only). */
export function useDevEndpointHosts(): readonly string[] {
  return peekAppHost()?.devEndpointHosts ?? NO_HOSTS
}

/**
 * The person's role in this workspace, or `'owner'` before a host is installed: `useWorkspaceAccess` for screens that
 * tests also render without a host (Settings > AI, the provider form, WEB-06).
 */
export function useWorkspaceAccessOrOwner(): WorkspaceAccess {
  return useOfMember(() => peekAppHost()?.workspaceAccess ?? 'owner')
}

/**
 * Whether the app shows a workspace that several people share (the cloud, WEB-05): a source's sign-in then serves
 * every member, which the sign-in controls say (WEB-16). False for a workspace on this computer.
 */
export function useSharedWorkspace(): boolean {
  return useOfMember(() => peekAppHost()?.workspaceAccess !== undefined)
}

/** Only for tests: forget the installed host so the next test can install its own. */
export function resetAppHostForTests(): void {
  installed = null
  setHostFilesPlatform(undefined)
}

function exposeApi(host: AppHost): void {
  if (typeof window === 'undefined') return
  const target = window as unknown as Record<string, unknown>
  const descriptor = Object.getOwnPropertyDescriptor(target, 'electronAPI')
  if (!descriptor) {
    target.electronAPI = host.api
    return
  }
  const current = 'value' in descriptor ? descriptor.value : descriptor.get?.call(target)
  if (current === host.api) return
  if (current === undefined && (descriptor.writable || descriptor.set)) {
    target.electronAPI = host.api
    return
  }
  // Already set (the desktop preload's read-only property, or an entry that set its own first):
  // keep it. The screens use window.electronAPI, so it must be the host's API.
  host.logger.warn('[app-host] window.electronAPI was already set to another client API; keeping it')
}

/** CLI-7: what draws the person's own computers in the list of a chat's sources; undefined on desktop. The host is set once, before the app mounts. */
export function ownComputersOfHost(): HostOwnComputers | undefined {
  return peekAppHost()?.ownComputers
}
