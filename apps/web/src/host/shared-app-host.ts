/**
 * The host the shared app is mounted with (FND-03's `AppHost`): the web host's client API and capabilities, the web
 * logger and crash reporter, and what the workspace page knows about the workspace: WEB-04's workspace menu and the
 * person's role (WEB-05 step 5, D11), which screens read with `useWorkspaceAccess()`, and the top bar's right end
 * (WEB-15's notification bell). With a role, each channel's lowest role comes from RUN-10's table (`minRoleOf`), so
 * screens hide what the role cannot do (`useRoleAllows`, WEB-16), and the hosted sign-in's redirect URI
 * (`sourceCallbackUrl`) is shown to people who bring their own Google client.
 */
import type { ComponentType } from 'react'
import type { AppHost, HostWorkspaceMenu, WorkspaceAccess } from '@/host/types'
import type { Workspace } from '@nexgile/platform-client'
import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'
import type { WebHost } from './create-web-host'
import { webCrashReporter, webLogger } from './shell-host'
import { SOURCE_CALLBACK_PATH } from './source-oauth'

export interface SharedAppHostExtras {
  workspaceMenu?: HostWorkspaceMenu
  workspaceAccess?: WorkspaceAccess
  /** The top bar's right end (WEB-15's notification bell). */
  topBarEnd?: ComponentType
  /** The page's origin, for the hosted sign-in's redirect URI (default: `location.origin`). */
  origin?: string
}

export function sharedAppHost(host: Pick<WebHost, 'api' | 'capabilities'>, extras: SharedAppHostExtras = {}): AppHost {
  return {
    api: host.api,
    capabilities: host.capabilities,
    logger: webLogger,
    crash: webCrashReporter,
    filesPlatform: 'posix',
    ...(extras.workspaceMenu ? { workspaceMenu: extras.workspaceMenu } : {}),
    ...(extras.workspaceAccess ? { workspaceAccess: extras.workspaceAccess, minRoleOf: channelMinRole, ...callbackOf(extras.origin) } : {}),
    ...(extras.topBarEnd ? { topBarEnd: extras.topBarEnd } : {}),
  }
}

/** The hosted sign-in's redirect URI (WEB-16 step 10), which a person's own Google client must list. */
function callbackOf(origin = typeof location === 'undefined' ? undefined : location.origin): Pick<AppHost, 'sourceCallbackUrl'> {
  return origin ? { sourceCallbackUrl: origin + SOURCE_CALLBACK_PATH } : {}
}

/** The lowest workspace role RUN-10's table gives a channel; undefined for a channel it does not limit. */
export function channelMinRole(channel: string): WorkspaceAccess | undefined {
  return cloudChannel(channel)?.minRole
}

/** The role the shared app gets for `workspaces.get`'s `myAccess`; `manage` and anything else never reach the app. */
export function workspaceAccessOf(access: Workspace['myAccess'] | undefined): WorkspaceAccess | undefined {
  return access === 'owner' || access === 'editor' || access === 'viewer' ? access : undefined
}

/**
 * Whether the role the shared app runs with is out of date (WEB-05 step 5): the platform's answer after a reconnect
 * names another one. Never before the app ran (`mounted` null), nor while the page has no answer yet (`known` false).
 */
export function roleChanged(mounted: WorkspaceAccess | undefined | null, now: WorkspaceAccess | undefined, known: boolean): boolean {
  return mounted !== null && known && now !== mounted
}
