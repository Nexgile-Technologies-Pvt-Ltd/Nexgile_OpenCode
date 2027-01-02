/**
 * The host the shared app is mounted with (FND-03's `AppHost`): the web host's client API and capabilities, the web
 * logger and crash reporter, and what the workspace page knows about the workspace: WEB-04's workspace menu and the
 * person's role (WEB-05 step 5, D11), which screens read with `useWorkspaceAccess()`, and the top bar's right end
 * (WEB-15's notification bell). With a role, each channel's lowest role comes from RUN-10's table (`minRoleOf`), so
 * screens hide what the role cannot do (`useRoleAllows`, WEB-16), and the hosted sign-in's redirect URI
 * (`sourceCallbackUrl`) is shown to people who bring their own Google client. In development builds the local stack's
 * model addresses (`devEndpointHosts`) pass the AI connection form's address check (WEB-06). The person's platform
 * user id (`memberId`, the runner's `sub` for them) tells the Browser panel whether they have a cloud browser, and the
 * organisation's OPS-16 switches (`featureFlags`) turn the terminal and the browser off for now (WEB-08).
 * The shortcuts the browser keeps for itself have web defaults (`hotkeyDefaults`, WEB-12). A skill page publishes to
 * the workspace's organisation's Skills Library (`libraryOrganisation`, SAG-03) when the person may publish there. The
 * newest answer of a chat can go on in Specs or Studio (`useAnswerHandoffs`). A card of a pull request shows what the
 * automatic review found (`PullRequestReview`, PRQ-1). The page of a scheduled task has its address and what came in (`taskStarts`,
 * AUT-1).
 */
import type { ComponentType } from 'react'
import { channelMinRole } from '@/host/channel-roles'
import type { AppHost, HostFeatureFlags, HostOrganisation, HostWorkspaceMenu, WorkspaceAccess } from '@/host/types'
import type { Workspace } from '@nexgile/platform-client'
import type { WebHost } from './create-web-host'
import { webCrashReporter, webLogger } from './shell-host'
import { SOURCE_CALLBACK_PATH } from './source-oauth'
import { devEndpointHosts } from './dev-endpoint-hosts'
import { WEB_HOTKEY_DEFAULTS } from './hotkey-defaults'

export interface SharedAppHostExtras {
  workspaceMenu?: HostWorkspaceMenu
  workspaceAccess?: WorkspaceAccess
  /** What the organisation's own roles let the person do there (CTL-3, `myRights`); unset: all that the role allows. */
  workspaceRights?: readonly string[]
  /** The signed-in person's platform user id: the gateway's `sub` for them (WEB-08). */
  memberId?: string
  /** The top bar's right end (WEB-15's notification bell). */
  topBarEnd?: ComponentType
  /** The organisation's switches for the terminal and the browser (WEB-08, `hostFeatureFlags`). */
  featureFlags?: HostFeatureFlags
  /** The page's origin, for the hosted sign-in's redirect URI (default: `location.origin`). */
  origin?: string
  /** The local stack's model addresses the AI connection form accepts (default: the build's, `dev-endpoint-hosts.ts`). */
  devEndpointHosts?: readonly string[]
  /** The organisation a skill page publishes to (SAG-03): the workspace's, when the person may publish there. */
  libraryOrganisation?: HostOrganisation
  /** What the automatic review says of a pull request (`cloud/review/PullRequestReview.tsx`, PRQ-1). */
  PullRequestReview?: AppHost['PullRequestReview']
  /** Where an answer can go on: Specs and Studio (`cloud/agents/answer-handoffs.ts`). */
  useAnswerHandoffs?: AppHost['useAnswerHandoffs']
  /** What starts a scheduled task from outside (AUT-1, `cloud/tasks/host-task-starts.tsx`). */
  taskStarts?: AppHost['taskStarts']
  /** CTL-12: the person's own use, beside the box and the costs. */
  ownUse?: AppHost['ownUse']
  dictation?: AppHost['dictation']
  /** MCH-1: the machines of its threads */
  threadMachines?: AppHost['threadMachines']
  /** SHW-2: sharing its apps */
  previews?: AppHost['previews']
  /** SHW-3: publishing its creations (`cloud/published/host-publishing.ts`) */
  publishing?: AppHost['publishing']
  /** CLI-6: its chats go on at the person's computer (`cloud/chat-moves/host-computer.tsx`). */
  computer?: AppHost['computer']
  /** SHW-9: a sign-in of its browser holds for the whole organisation (`cloud/browser-sign-ins/host.tsx`). */
  browserSignIns?: AppHost['browserSignIns']
  /** SHW-6: the editor in the browser (`cloud/web-editor/`). */
  webEditor?: AppHost['webEditor']
  /** CLI-4: the editor on the person's own computer (`cloud/tunnels/`). */
  computerEditor?: AppHost['computerEditor']
  /** CTL-7: signing in to its sources with an account of one's own (`cloud/source-sign-ins/host-source-sign-ins.tsx`). */
  sourceSignIns?: AppHost['sourceSignIns']
  /** WIS-4: the databases that its chats ask (`cloud/data/host-databases.tsx`). */
  databases?: AppHost['databases']
  /** USE-2: what its chats asked the company map on a computer, before they came here (`cloud/data/host-company-map.tsx`). */
  companyMap?: AppHost['companyMap']
  /** SHW-4: sharing one of its chats (`cloud/shared/host-chat-shares.tsx`). */
  chatShares?: AppHost['chatShares']
  /** CTL-6: the rules that hold in it, and what makes them so (`rule-sets/host-rules.tsx`). */
  rules?: AppHost['rules']
  /** CLI-7: its person's own computers (`cloud/computers/host-computers.tsx`). */
  ownComputers?: AppHost['ownComputers']
  /** CLI-8: the way to the list of all work (`cloud/all-work/waiting.ts`). */
  allWork?: AppHost['allWork']
  overviews?: AppHost['overviews']
  /** EVR-4: a talk with the agent about one of its chats (`talk/host.ts`). */
  talk?: AppHost['talk']
}

/** Written out, so that the app does not load the reader of guides for it (`../guides/guides.ts`); `starts-guide.test.tsx` holds the two together. */
export const GOAL_GUIDE = '/guides/automations#a-goal-for-a-workstream'

export function sharedAppHost(host: Pick<WebHost, 'api' | 'capabilities' | 'uploads'>, extras: SharedAppHostExtras = {}): AppHost {
  const endpointHosts = extras.devEndpointHosts ?? devEndpointHosts()
  return {
    api: host.api,
    capabilities: host.capabilities,
    logger: webLogger,
    crash: webCrashReporter,
    filesPlatform: 'posix',
    // WEB-12: keys the browser keeps for itself move to others
    hotkeyDefaults: WEB_HOTKEY_DEFAULTS,
    ...(extras.workspaceMenu ? { workspaceMenu: extras.workspaceMenu } : {}),
    ...(extras.workspaceAccess ? { workspaceAccess: extras.workspaceAccess, ...(extras.workspaceRights && { workspaceRights: extras.workspaceRights }), minRoleOf: channelMinRole, ...callbackOf(extras.origin) } : {}),
    ...(extras.memberId ? { memberId: extras.memberId } : {}),
    ...(extras.topBarEnd ? { topBarEnd: extras.topBarEnd } : {}),
    ...(extras.featureFlags ? { featureFlags: extras.featureFlags } : {}),
    ...(extras.libraryOrganisation ? { libraryOrganisation: extras.libraryOrganisation } : {}),
    ...(extras.PullRequestReview ? { PullRequestReview: extras.PullRequestReview } : {}),
    ...(extras.useAnswerHandoffs ? { useAnswerHandoffs: extras.useAnswerHandoffs } : {}),
    ...(extras.taskStarts ? { taskStarts: extras.taskStarts } : {}),
    goalGuide: GOAL_GUIDE,
    ...(extras.ownUse ? { ownUse: extras.ownUse } : {}),
    ...(extras.dictation ? { dictation: extras.dictation } : {}),
    ...(extras.threadMachines ? { threadMachines: extras.threadMachines } : {}),
    ...(extras.previews ? { previews: extras.previews } : {}),
    ...(extras.publishing ? { publishing: extras.publishing } : {}),
    ...(extras.computer ? { computer: extras.computer } : {}),
    ...(extras.browserSignIns ? { browserSignIns: extras.browserSignIns } : {}),
    ...(extras.webEditor ? { webEditor: extras.webEditor } : {}),
    ...(extras.computerEditor ? { computerEditor: extras.computerEditor } : {}),
    ...(host.uploads ? { fileUploads: host.uploads } : {}),
    ...(extras.sourceSignIns ? { sourceSignIns: extras.sourceSignIns } : {}),
    ...(extras.databases ? { databases: extras.databases } : {}),
    ...(extras.companyMap ? { companyMap: extras.companyMap } : {}),
    ...(extras.chatShares ? { chatShares: extras.chatShares } : {}),
    ...(extras.rules ? { rules: extras.rules } : {}),
    ...(extras.ownComputers ? { ownComputers: extras.ownComputers } : {}),
    ...(extras.allWork ? { allWork: extras.allWork } : {}),
    ...(extras.overviews ? { overviews: extras.overviews } : {}),
    ...(extras.talk ? { talk: extras.talk } : {}),
    // Development builds only: the fake model's addresses pass the AI connection form's address check (WEB-06)
    ...(endpointHosts.length > 0 ? { devEndpointHosts: endpointHosts } : {}),
  }
}

/** The hosted sign-in's redirect URI (WEB-16 step 10), which a person's own Google client must list. */
function callbackOf(origin = typeof location === 'undefined' ? undefined : location.origin): Pick<AppHost, 'sourceCallbackUrl'> {
  return origin ? { sourceCallbackUrl: origin + SOURCE_CALLBACK_PATH } : {}
}

export { channelMinRole }

/** The role the shared app gets for `workspaces.get`'s `myAccess`; `manage` and anything else never reach the app. */
export function workspaceAccessOf(access: Workspace['myAccess'] | undefined): WorkspaceAccess | undefined {
  return access === 'owner' || access === 'editor' || access === 'viewer' ? access : undefined
}

/** What the shared app knows of the person's rights, in one text to compare: the role, and what their own roles leave of it. */
export const standingKey = (workspace: Pick<Workspace, 'myAccess' | 'myRights'> | null | undefined): string => [workspaceAccessOf(workspace?.myAccess) ?? '', ...(workspace?.myRights ? ['only', ...workspace.myRights] : [])].join(' ')

/**
 * Whether the role or the rights the shared app runs with (`standingKey`) are out of date (WEB-05 step 5): the platform's answer after a
 * reconnect names others. Never before the app ran (`mounted` null), nor while the page has no answer yet (`known` false).
 */
export function roleChanged(mounted: string | null, now: string, known: boolean): boolean {
  return mounted !== null && known && now !== mounted
}
