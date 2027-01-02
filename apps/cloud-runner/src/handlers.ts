/**
 * The runner's RPC handlers, registered in one place for the runner itself (`index.ts`) and for the
 * tests that check them against the cloud table (`channel-coverage.test.ts`, `namespace-smoke.test.ts`):
 * server-core's handlers, the Browser panel's and the live view's on the runner's browser host (RUN-14),
 * the terminal's (RUN-07), the language servers' and debugger's (RUN-13), Settings > Browser's and recorded
 * workflows' (RUN-18), the large file transfers (WEB-14), the source sign-ins, egress check and source list (WEB-16)
 * and, in development and tests, the test handlers,
 * all through the channel guard with the runner's overrides (RUN-10).
 *
 * Load it only after the runner's config folder is set (it loads the engine).
 */
import type { HandlerDeps, IBrowserLiveViewHost, IBrowserPanelHost, IContainersHost, IPhonesHost, IScreenHost, ISideServicesHost } from '@nexgile/server-core/handlers'
import { cleanupRpcClientResources, registerCoreRpcHandlers } from '@nexgile/server-core/handlers/rpc'
import { registerCodeCompletionHandlers } from '@nexgile/server-core/handlers/rpc/code-completion'
import { registerCodeGraphHandlers, type CodeUsesSource } from '@nexgile/server-core/handlers/rpc/code-graph'
import { registerCodeHistoryHandlers, type CodeHistorySource } from '@nexgile/server-core/handlers/rpc/code-history'
import type { CodePackSource } from '@nexgile/server-core/services/code-index'
import { registerCodebaseIndexHandlers, type CodebaseIndexes } from '@nexgile/server-core/handlers/rpc/codebase-index'
import { registerCodeReadingHandlers, type CodeReading } from '@nexgile/server-core/handlers/rpc/code-reading'
import { registerCodeReleaseHandlers, type CodeReleases } from '@nexgile/server-core/handlers/rpc/code-releases'
import { registerSpecAgentWebHandlers, type SpecAgentWebReader } from '@nexgile/server-core/handlers/rpc/spec-agent-web'
import { registerBrowserLiveViewHandlers, registerBrowserPaneHandlers, type BrowserPaneHandlerLog } from '@nexgile/server-core/handlers/rpc/browser-pane'
import { registerContainersHandlers } from '@nexgile/server-core/handlers/rpc/containers'
import { registerSideServicesHandlers } from '@nexgile/server-core/handlers/rpc/side-services'
import { registerPhoneHandlers } from '@nexgile/server-core/handlers/rpc/phone'
import { registerScreenHandlers } from '@nexgile/server-core/handlers/rpc/screen'
import type { CodeCompletion } from '@nexgile/server-core/services/code-completion'
import type { RpcServer } from '@nexgile/server-core/transport'
import { getCredentialManager } from '@nexgile/shared/credentials'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { createChannelGuard, type ChannelGuard, type ChannelGuardOptions, type ChannelTable } from './channel-guard.ts'
import { logEvent } from './log.ts'
import { redactText } from './telemetry/redact.ts'
import { registerCloudWorkspaceHandlers } from './github/cloud-workspace.ts'
import { registerTrustHandlers } from './trust/channels.ts'
import { registerSandboxHandlers } from './handlers/sandbox.ts'
import { registerArtifactHandlers } from './artifacts.ts'
import { noMachine } from './containers/none.ts'
import { noSideServices } from './side-services/none.ts'
import { noPhones } from './phone/none.ts'
import { noScreen } from './screen/none.ts'
import { registerUnavailableTerminalHandlers, type RunnerTerminals } from './terminal.ts'
import { registerUnavailableEditorHandlers, type RunnerEditorServices } from './editor-services.ts'
import { runnerOverrides } from './overrides.ts'
import { registerProviderPolicyHandler, type ProviderChannelOptions } from './providers/channels.ts'
import { registerFileTransferHandlers, type FileTransfers } from './file-transfers.ts'
import { isFeatureDisabled, PAGE_EDITS_FEATURE } from './disabled-features.ts'
import { registerRunnerBrowserSettingsHandlers, type BrowserSettingsOverrideOptions } from './browser-settings.ts'
import { registerRunnerBrowserWorkflowHandlers, type RunnerWorkflowPageHost } from './browser-workflows.ts'
import { registerTestHandlers, TEST_CHANNEL_ENTRIES } from './test-handlers.ts'
import { registerTestAccountsFileHandler } from './test-accounts-file.ts'
import { registerMachineLoad, type MachineLoadReader } from './machine-load.ts'
import { registerThreadLineHandlers, type ThreadLineOptions } from './thread-machine.ts'
import { registerMachineHandlers, type VolumeHold } from './volume-hold.ts'
import { registerPreviewHandlers, type RunnerPreviews } from './previews.ts'
import type { WebEditors } from './web-editor/editors.ts'
import { registerWebEditorHandlers } from './web-editor/handlers.ts'
import { registerAllWorkHandlers } from './all-work-handlers.ts'
import { registerChatMoveHandlers } from './chat-moves.ts'
import { registerPublicationHandlers } from './publications.ts'
import { registerSharedChatHandlers } from './shared-chats/handlers.ts'
import { registerSourceHandlers } from './sources/channels.ts'
import { registerEnvironmentBuildHandlers, type EnvironmentBuilds } from './environment/channels.ts'
import { SignInStarters } from './sources/oauth-start-guard.ts'
import type { SourceSignInRecordRequest } from '@nexgile/platform-client/internal'

/** The cloud table, plus the test handlers' entries when they are registered. */
export function runnerChannelTable(testHandlers: boolean): ChannelTable {
  return testHandlers ? { ...CLOUD_CHANNELS, ...TEST_CHANNEL_ENTRIES } : CLOUD_CHANNELS
}

export function createRunnerGuard(testHandlers: boolean, options: Pick<ChannelGuardOptions, 'waitsFor' | 'route' | 'onPush' | 'onAnswer'> = {}): ChannelGuard {
  return createChannelGuard(runnerChannelTable(testHandlers), options)
}

type ServerHandlerContext = Parameters<typeof registerCoreRpcHandlers>[2]

/** The runner's browser host as its panel channels use it (`HeadlessBrowserPaneManager`, RUN-06, RUN-14 and RUN-18). */
export type RunnerBrowserPanelHost = IBrowserPanelHost & IBrowserLiveViewHost & RunnerWorkflowPageHost

export interface RunnerHandlerOptions {
  testHandlers: boolean
  workspaceRoot?: string
  /** RUN-14: the browser host whose Browser panel and live view channels the runner serves. */
  browser: RunnerBrowserPanelHost
  /** MCH-7: the workspace's screen; without one its state is `off` and every other call says so. */
  screen?: IScreenHost | null
  /** MCH-8: the workspace's phones; as with the screen. */
  phones?: IPhonesHost | null
  /** MCH-5: the workspace's Docker and system packages; without a sandbox for the commands there is neither. */
  machine?: IContainersHost | null
  /** MCH-6: the databases beside the workspace; without a sandbox for the commands there are none. */
  sideServices?: ISideServicesHost | null
  /** Where a panel call's failure is written (default: the runner's log, URLs without query or path). */
  browserLog?: BrowserPaneHandlerLog
  /** RUN-07: the runner's terminals; without them each terminal channel answers `CAPABILITY_UNAVAILABLE`. */
  terminals?: Pick<RunnerTerminals, 'register'> | null
  /** RUN-13: the language servers and debugger; without them each `lsp` and `debug` channel answers `CAPABILITY_UNAVAILABLE`. */
  editorServices?: Pick<RunnerEditorServices, 'register'> | null
  /** SHW-7: suggestions while somebody types in the code editor. */
  codeCompletion: CodeCompletion
  /** RUN-11: the provider channels' dev endpoint hosts and where their events go. */
  providers?: ProviderChannelOptions
  /** WEB-14: large files through object storage; without them both channels answer `CAPABILITY_UNAVAILABLE`. */
  fileTransfers?: FileTransfers | null
  /**
   * SAG-07: the connected repositories' code indexes, for platform-api's code-index service; without them (no GitHub
   * access) the status is empty and every refresh or search is `unknown_repository`.
   */
  codeIndex?: CodebaseIndexes | null
  /** WIS-1: those indexes as files that platform-api keeps; without them every one is `unknown_repository`. */
  codePacks?: CodePackSource | null
  /** DBR-4: what uses a piece of code or data, from the same repositories' code graphs, for the same service. */
  codeUses?: CodeUsesSource | null
  /** RPO-5.1: the repositories a Specs agent opens on demand; without them every opening is `unknown_repository`. */
  codeReading?: CodeReading | null
  /** RPO-10: the code of a project's releases; without them (no GitHub access) every opening is `unknown_repository`. */
  codeReleases?: CodeReleases | null
  /** DBR-3.2: which commits changed some lines, from the same repositories' clones, for the same service. */
  codeHistory?: CodeHistorySource | null
  /**
   * AGT-8: a Specs agent workspace's web reader (`web-reader.ts`), for platform-api's `specs-agent` service; without
   * one (any other workspace, or no gateway) every `specs:agentWebOpen` answers `failed` / `no_browser`.
   */
  webReader?: SpecAgentWebReader | null
  /** MCH-1: lets the workspace stand still while its volume is copied for a thread; without one the copy is refused. */
  volumeHold?: VolumeHold | null
  /** MCH-2: threads on machines of their own; without it this runner knows no such thread, and is not the machine of one. */
  threadLine?: ThreadLineOptions | null
  /** MCH-3: the build of an environment, in a workspace that was made for one; any other answers `not_a_build`. */
  environmentBuilds?: EnvironmentBuilds | null
  /** What of the machine is in use (`machine-load.ts`). */
  machineLoad?: MachineLoadReader | null
  /** RUN-18: the browser's Chromium version for Settings > Browser's "check browser", without starting it. */
  chromiumVersion?: () => string | null
  /** RUN-18: where the test account and project file events go, and the checkouts their paths are read against. */
  browserSettings?: BrowserSettingsOverrideOptions
  /**
   * WEB-16: records a source sign-in with platform-api (`POST /internal/v1/runner/source-sign-ins`); without it (no
   * platform) `oauth:start` refuses every start, since only platform-api's hosted callback can finish one.
   */
  recordSignIn?: ((body: SourceSignInRecordRequest) => Promise<void>) | null
  /** SHW-1: the apps behind preview addresses. */
  previews?: Pick<RunnerPreviews, 'describe' | 'running' | 'start' | 'comment' | 'link'> | null
  /** SHW-6: the editors in the browser, one for each person; without them every call says so. */
  webEditors?: Pick<WebEditors, 'open' | 'state' | 'close'> | null
  /** CLI-5: takes the chats that people move here; without it (no platform) every call says so. */
  chatMoves?: Parameters<typeof registerChatMoveHandlers>[1]
  /** SHW-3: pages of creations that people publish. */
  publications?: Parameters<typeof registerPublicationHandlers>[1]
  /** CLI-8: takes what people answer in the list of all work; without it (no platform) every call says so. */
  workTeller?: Parameters<typeof registerAllWorkHandlers>[1]
  /** SHW-4: chats that are shared alone; without it (no platform) every call says so. */
  sharedChats?: Parameters<typeof registerSharedChatHandlers>[1]
  /** WEB-16: the hosted callback (default `NEXGILE_SOURCE_OAUTH_CALLBACK_URL`); tests pass their own. */
  sourceOAuthCallbackUrl?: () => string | null
}

export function registerRunnerHandlers(
  guard: ChannelGuard,
  server: RpcServer,
  deps: HandlerDeps,
  serverCtx: ServerHandlerContext,
  options: RunnerHandlerOptions,
): void {
  // WEB-16: who started each live source sign-in, shared by oauth:start's wrapper and oauth:completeHosted
  const starters = new SignInStarters()
  const guarded = guard.wrap(server, runnerOverrides(deps, {
    ...(options.workspaceRoot ? { workspaceRoot: options.workspaceRoot } : {}),
    ...(options.providers ? { providers: options.providers } : {}),
    ...(options.browserSettings ? { browserSettings: options.browserSettings } : {}),
    sources: {
      starters,
      recordSignIn: options.recordSignIn ?? null,
      ...(options.sourceOAuthCallbackUrl ? { callbackUrl: options.sourceOAuthCallbackUrl } : {}),
    },
  }))
  registerCoreRpcHandlers(guarded, deps, serverCtx)
  registerRunnerOwnHandlers(guarded)
  // WEB-16: oauth:completeHosted (platform-api's source-oauth service only), cloud-workspace:check-egress and
  // cloud-workspace:list-sources
  registerSourceHandlers(guarded, deps, { starters, workspaceRoot: options.workspaceRoot ?? null })
  // RUN-18: Settings > Browser (settings, project file, test accounts, saved sign-ins) and the site lists' save,
  // with the limits and audit events of `browserSettingsOverrides`
  registerRunnerBrowserSettingsHandlers(guarded, {
    ...(options.chromiumVersion ? { chromiumVersion: options.chromiumVersion } : {}),
    ...(options.browserSettings?.checkouts ? { checkouts: options.browserSettings.checkouts } : {}),
    signInsForgotten: which => options.browser.signInsForgotten?.(which),
  })
  // RUN-14: the Browser panel (no windows: dock, undock and focus do nothing) and the live view, on the
  // same guard as every other channel (input and set-view-size need editor; the rest as the table says)
  registerBrowserPaneHandlers(guarded, options.browser, { log: options.browserLog ?? BROWSER_PANEL_LOG, isPageEditsOn: () => !isFeatureDisabled(PAGE_EDITS_FEATURE) })
  registerBrowserLiveViewHandlers(guarded, options.browser)
  // MCH-7: the workspace's screen, on the same guard (its state and picture need viewer, the rest editor)
  registerScreenHandlers(guarded, options.screen ?? noScreen())
  // MCH-8: its phones, in the same way
  registerPhoneHandlers(guarded, options.phones ?? noPhones())
  // MCH-5: Docker and the system packages, on the same guard (their state needs viewer, the rest editor)
  registerContainersHandlers(guarded, options.machine ?? noMachine())
  // MCH-6: the databases beside the workspace, on the same guard (their state needs viewer, the rest editor)
  registerSideServicesHandlers(guarded, options.sideServices ?? noSideServices())
  // RUN-18: recorded workflows, one recorder per member, on the same browsers (start, stop and the saves need editor)
  registerRunnerBrowserWorkflowHandlers(guarded, options.browser, deps)
  // RUN-07: the terminal channels on the same guard (list, getOutput and the pushes need viewer; the rest editor),
  // output only to the clients attached to a terminal
  if (options.terminals) options.terminals.register(guarded)
  else registerUnavailableTerminalHandlers(guarded)
  // RUN-13: the language servers and debugger on the same guard (lsp:getState needs viewer; the other lsp and every
  // debug channel editor), their pushes only to the clients attached, every path inside the workspace
  if (options.editorServices) options.editorServices.register(guarded)
  else registerUnavailableEditorHandlers(guarded)
  // SHW-7: the suggestions of the code editor (asking needs editor, their settings owner), every path confined by the override above
  registerCodeCompletionHandlers(guarded, options.codeCompletion)
  // WEB-14: file:importTransfer (editor) and file:exportTransfer (viewer, its path confined by the override above)
  registerFileTransferHandlers(guarded, deps, options.fileTransfers ?? null)
  // SAG-07: codebaseIndex:status, refresh and search (platform-api's code-index service only)
  registerCodebaseIndexHandlers(guarded, options.codeIndex ?? null, options.codePacks ?? null)
  // DBR-4: codeGraph:uses, IMP-1: codeGraph:reach, DBR-2: codeGraph:settingTables, DBR-5: codeGraph:flagReads, DBR-8: codeGraph:unused, DBR-6: codeGraph:jobs (the same service)
  registerCodeGraphHandlers(guarded, options.codeUses ?? null)
  // RPO-5.1: codeReading:open and status (platform-api's specs-agent service only)
  registerCodeReadingHandlers(guarded, options.codeReading ?? null)
  // RPO-10: codeRelease:open, status, search and compare (the same service)
  registerCodeReleaseHandlers(guarded, options.codeReleases ?? null)
  // DBR-3.2: codeHistory:lines (the same service)
  registerCodeHistoryHandlers(guarded, options.codeHistory ?? null)
  // AGT-8: specs:agentWebOpen (platform-api's specs-agent service only), a page for the Specs agent's web tools
  registerSpecAgentWebHandlers(guarded, options.webReader ?? null)
  // MCH-3: environmentBuild:start, status and stop (platform-api's environments service only)
  registerEnvironmentBuildHandlers(guarded, options.environmentBuilds ?? null)
  // #793: specs:testAccountsFile (platform-api's specs-agent service only), the test agent's .nexgile/browser.json for
  // the project's Test accounts settings, read against the same checkouts as Settings > Browser
  registerTestAccountsFileHandler(guarded, options.browserSettings?.checkouts ? { checkouts: options.browserSettings.checkouts } : {})
  // MCH-1: machine:hold, machine:release and machine:load (platform-api's thread-machines service only)
  registerMachineHandlers(guarded, options.volumeHold ?? null)
  registerMachineLoad(guarded, options.machineLoad ?? null)
  // MCH-2: machine:home and machine:thread (the same service)
  registerThreadLineHandlers(guarded, options.threadLine ?? { home: null, guest: null })
  // SHW-1, SHW-2: previews:describe, apps, start, comment and link (platform-api's previews service only)
  registerPreviewHandlers(guarded, options.previews ?? null)
  // SHW-6: webEditor:open, state and close (platform-api's web-editor service only)
  registerWebEditorHandlers(guarded, options.webEditors ?? null)
  // CLI-5, CLI-6: chatMoves:prepare, take, drop, look, give and gone (platform-api's chat-moves service only)
  registerChatMoveHandlers(guarded, options.chatMoves ?? null)
  // SHW-3: publications:make and piece (platform-api's publications service only)
  registerPublicationHandlers(guarded, options.publications ?? null)
  // CLI-8, EVR-4: allWork:answer and tell (platform-api's all-work service only)
  registerAllWorkHandlers(guarded, options.workTeller ?? null)
  // SHW-4: sharedChats:follow, look, say and answer (platform-api's shared-chats service only)
  registerSharedChatHandlers(guarded, options.sharedChats ?? null)
  if (options.testHandlers) registerTestHandlers(guarded)
  // An override whose channel core no longer registers protects nothing: say so at start.
  for (const channel of guard.unusedOverrides()) logEvent('runner.override_unused', { channel }, 'error')
}

/**
 * What the runner drops when a client disconnects (bootstrap's `cleanupClientResources`): core's per-client
 * state, and the client's watches of every browser (RUN-14: removed from each watch list; a holder's
 * take-over is not ended at once, it ends after 10 minutes without input), and of the screen (MCH-7) and the phones (MCH-8).
 */
export function runnerClientCleanup(...views: Pick<IBrowserLiveViewHost, 'releaseClient'>[]): (clientId: string) => void {
  return (clientId) => {
    cleanupRpcClientResources(clientId)
    for (const view of views) view.releaseClient(clientId)
  }
}

/** A URL in a log line: its scheme and host only (`https://example.com/a?b` → `https://example.com`). */
export function urlsForLog(text: string): string {
  return text.replace(/\b(https?:\/\/[^\s/?#'"<>]+)[^\s'"<>]*/gi, '$1')
}

/** A panel call that failed (`[browser-pane] navigate failed for <id>:` and the error), without a page's path or query. */
export const BROWSER_PANEL_LOG: BrowserPaneHandlerLog = {
  error: (message, ...rest) => {
    const error = rest.find(value => value instanceof Error) as Error | undefined
    const detail = error ? error.message : rest.length > 0 ? String(rest[0]) : ''
    logEvent('browser.panel_call_failed', { what: urlsForLog(message).slice(0, 200), error: urlsForLog(detail.split('\n')[0] ?? '').slice(0, 300) }, 'warn')
  },
}

/**
 * Channels core does not handle (the desktop answers them in its main process) that the runner answers
 * itself: `privacy:getCredentialStorage` reports the cloud secret protector (RUN-04), so Settings shows
 * "Nexgile Cloud" (`{ mode: 'os-keychain', store: 'nexgile-cloud' }`); the `cloudWorkspace` channels report and
 * sync the connected repositories' checkouts (RUN-03) and trust them (RUN-05); `output:list` and `output:clear` serve
 * the workspace's MCP and hook output, every line redacted as the runner's own (RUN-12); the `sandbox` channels report
 * the sandbox settings as locked and refuse turning it off (RUN-16); `cloud-workspace:get-provider-policy` reports the
 * sign-ins offered now (RUN-11).
 */
export function registerRunnerOwnHandlers(server: RpcServer): void {
  server.handle(RPC_CHANNELS.privacy.GET_CREDENTIAL_STORAGE, () => getCredentialManager().getProtectionStatus())
  registerOutputHandlers(server)
  registerCloudWorkspaceHandlers(server)
  registerTrustHandlers(server)
  registerSandboxHandlers(server)
  // RUN-11: cloud-workspace:get-provider-policy (the sign-ins offered now)
  registerProviderPolicyHandler(server)
  // RUN-15: export:printHtmlToPdf on the runner's sealed pages (CAPABILITY_UNAVAILABLE until index.ts sets them)
  registerArtifactHandlers(server)
}

/** The Output panel's MCP and hook channels (`@nexgile/shared/output-logs`), as the desktop's main process serves them. */
export function registerOutputHandlers(server: RpcServer): void {
  server.handle(RPC_CHANNELS.output.LIST, async (_ctx, channel: unknown, options?: { afterSeq?: number; limit?: number }) => {
    const { getOutputLogStore, isOutputLogChannel } = await import('@nexgile/shared/output-logs')
    if (!isOutputLogChannel(channel)) throw new Error(`Unknown output channel: ${String(channel)}`)
    const entries = getOutputLogStore().list(channel, {
      ...(typeof options?.afterSeq === 'number' ? { afterSeq: options.afterSeq } : {}),
      limit: typeof options?.limit === 'number' ? Math.min(Math.max(1, options.limit), 5000) : 2000,
    })
    // An MCP server's stderr can quote a key: the same redaction as the runner's log lines
    return entries.map(entry => ({ ...entry, source: redactText(entry.source), message: redactText(entry.message) }))
  })
  server.handle(RPC_CHANNELS.output.CLEAR, async (_ctx, channel: unknown) => {
    const { getOutputLogStore, isOutputLogChannel } = await import('@nexgile/shared/output-logs')
    if (!isOutputLogChannel(channel)) throw new Error(`Unknown output channel: ${String(channel)}`)
    getOutputLogStore().clear(channel)
  })
}
