/**
 * The runner's named log events (RUN-01, "Observability"), written as JSON lines by RUN-12's logger
 * (`telemetry/logger.ts`): `msg` and `event` are the event's name, its values are under `fields`, and every text passes
 * `telemetry/redact.ts` first (JWTs, runner and GitHub tokens, every registered secret value, credential key names), so a
 * mistake in a caller cannot leak one.
 *
 * Every event also updates the metric its issue named (`telemetry/metrics.ts` `EVENT_METRICS`).
 *
 * Tests that install writers with `setLogWriters` get the earlier layout, `<time> <LEVEL> <event> <json of the
 * fields>`, redacted the same way, so in-process tests read an event's fields as before; the runner's real output
 * (stdout) is always JSON.
 */
import { debugFromEnv, RunnerLogger, type RunnerLogLevel } from './telemetry/logger.ts'
import { observeLogEvent } from './telemetry/metrics.ts'
import { redactText, redactValue } from './telemetry/redact.ts'

export { clearSecretValues, MIN_REDACTED_SECRET_LENGTH, registerSecretValue } from './telemetry/redact.ts'

export type RunnerLogEvent =
  | 'runner.start'
  | 'runner.config_warning'
  | 'runner.graphics_card'
  | 'runner.handshake'
  | 'runner.ready_changed'
  | 'runner.jwks_fetch'
  | 'runner.shutdown_step'
  | 'runner.platform_call'
  | 'runner.computer_asked'
  | 'runner.database_asked'
  | 'runner.goal_number_asked'
  | 'runner.platform_request'
  | 'runner.platform_skipped'
  | 'runner.credential'
  | 'runner.tool_env'
  | 'runner.uv_cache'
  | 'runner.app_folder'
  | 'runner.tool_folder'
  | 'runner.events_outbox'
  | 'runner.upgrade_refused'
  | 'runner.override_unused'
  | 'runner.trash'
  | 'runner.engine_workspace'
  | 'runner.register'
  | 'runner.heartbeat'
  | 'runner.people'
  | 'volume.claim'
  | 'volume.copy'
  | 'volume.hold'
  | 'volume.lease_wait'
  | 'data_key.fetch'
  | 'credentials.reencrypted'
  | 'credentials.locked'
  | 'credentials.protector'
  | 'secrets.fetch'
  // MCH-12: the systems of the company's network
  | 'systems.list'
  | 'systems.connection'
  // CTL-6: an answer with the sets of rules: taken, refused or not reached; and what holds from now on. Never their names
  | 'rules.answer'
  | 'rules.held'
  // CTL-14: a plugin of the organisation that does not work here, by its version's number and never by its name; and how its sources were brought in line
  | 'org_plugins.trouble'
  | 'org_plugins.align'
  | 'person_sources.rules'
  | 'person_sources.for_all'
  | 'person_sources.file'
  | 'public_code.check'
  | 'public_code.follow'
  | 'secrets.name_skipped'
  | 'secrets.env_too_large'
  | 'rpc.refused'
  | 'rpc.path_refused'
  | 'rpc.url_refused'
  | 'runner.process_limits'
  | 'runner.sandbox_bridge'
  | 'runner.disk'
  | 'runner.output_files'
  | 'runner.disk_room'
  // WEB-14: one line per large file transfer (direction, outcome, transfer id, bytes, reason; never a name or path)
  | 'runner.file_transfer' | 'runner.file_transfers_settled' | 'runner.file_transfers_settle_failed'
  | 'runner.chat_moved'
  | 'runner.chat_given'
  | 'runner.publication_made'
  | 'runner.all_work'
  | 'runner.all_work_answered'
  | 'runner.all_work_told'
  // SHW-4: the copies of shared chats, their files, and what readers write and answer; numbers and reasons, never a word of a chat
  | 'runner.shared_chats'
  | 'runner.shared_chat_file'
  | 'runner.shared_chat_said'
  | 'runner.shared_chat_answered'
  | 'runner.chat_moves_tidied'
  // CWK-5: how a film of a cloud run went to the platform (outcome, run id, round, bytes, reason; never a word of it, a name or a path)
  | 'runner.run_film'
  | 'runner.session_reaped'
  // The egress gateway (egress-gateway.ts, RUN-09): one decision line per connection, never a path or a body
  | 'egress.listening'
  | 'egress.decision'
  | 'egress.closed'
  | 'egress.relay'
  | 'egress.list'
  | 'egress.list_away'
  | 'egress.company_proxy_refused'
  | 'egress.stopping'
  | 'github.token_refresh'
  | 'github.token_refused'
  | 'cloud_sign_in.socket'
  | 'cloud_sign_in.tokens'
  | 'own_secrets.fetch'
  | 'own_secrets.files'
  | 'own_secrets.withdrawn'
  | 'git.credential_request'
  | 'git.credential_socket'
  | 'git.host_tokens'
  // PRQ-6: what sessions do in a person's name
  | 'git.api_request'
  | 'git.commits'
  | 'git.person_account'
  | 'git.person_choice'
  | 'git.signing_choice'
  | 'git.sign'
  | 'git.person_folder'
  | 'git.person_pull'
  | 'gitlab.request'
  | 'azure_devops.request'
  | 'bitbucket.request'
  | 'github.checkout'
  | 'github.submodule'
  | 'github.large_file'
  | 'github.reading'
  | 'github.release'
  | 'github.git_home_config'
  | 'github.workspace'
  // The build of an environment (environment/, MCH-3): how it ended, its number and its code, never a line of its log
  | 'environment.build'
  // A new disk that began as the copy of a build's
  | 'environment.disk'
  | 'code_index.refresh'
  | 'code_index.pack'
  | 'code_index.report'
  // The code graphs (code-graph.ts): the repository's name, never a file's path, a question or code
  | 'code_graph.ready'
  | 'code_graph.unavailable'
  | 'code_graph.build'
  | 'code_graph.reader'
  // The history of lines (code-history.ts): how it ended, seconds, commits and kilobytes, never a name or a text
  | 'code_history.answer'
  // What was merged (PAS-1): how it ended, seconds and how many, never a name or a text
  | 'code_history.merged'
  // Repository trust (trust/service.ts, RUN-05): never a file's content, only names and counts
  | 'trust.changed'
  | 'trust.files_changed'
  | 'trust.record_mismatch'
  | 'trust.reconcile'
  | 'trust.threads'
  | 'threads.far'
  // The agent's browser (browser.ts, RUN-06): never a URL path, a page's content or a secret
  | 'runner.browser'
  | 'runner.browser_no_gateway'
  | 'runner.browser_refused'
  | 'runner.browser_counters'
  | 'runner.browser_proxy_refused'
  | 'runner.browser_shutdown'
  // The Specs agent's web reader (web-reader.ts, AGT-8): how it reaches the web, and each page's kind, host, outcome,
  // reason, status and milliseconds; never a path, a query or a page's text
  | 'runner.web_reader'
  | 'runner.web_read'
  // Idle, wake and durable work (RUN-08): states, counts and ids, never a message or a title
  | 'activity.changed'
  | 'heartbeat.sent'
  | 'drain.started'
  | 'thread.auto_resumed'
  | 'schedule.missed'
  | 'schedule.late'
  | 'code_completion'
  | 'runner.features'
  | 'runner.time_zone'
  | 'runner.background_start'
  | 'runner.idle_settings'
  // RUN-12: telemetry, crashes and usage events
  | 'log.dropped'
  | 'runner.crash'
  | 'runner.unhandled_rejection'
  | 'runner.captured_error'
  | 'runner.telemetry'
  | 'runner.telemetry_export_failed'
  // Development only (telemetry/used-channels.ts): a channel's name and the code of its answer, once each
  | 'runner.channel_used'
  | 'usage.event'
  | 'usage.marks'
  // CTL-1: budgets in money (spending/): what was asked, held and recovered, by ids and counts; never a text or an amount of a person
  | 'spending'
  // OPS-04: the task durability ledger (telemetry/turn-ledger.ts): counts of cut and lost turns, never a session's content
  | 'turn_ledger.cut'
  | 'turn_ledger.lost'
  | 'turn_ledger.unwritable'
  // The Browser panel's channels (handlers.ts, RUN-14): a failed call, the page named by its host only
  | 'browser.panel_call_failed'
  // Settings > Browser (browser-settings.ts, RUN-18): test accounts by key name and project files by path in their
  // repository, results and reasons, never a value or a file's content
  | 'browser.secret_saved'
  | 'browser.project_file'
  | 'browser.test_accounts_file'
  // A test account typed by name (browser.ts, RUN-18): the account's fill name, its `secret:` key, the environment and
  // the result, never a value
  | 'browser.secret_typed'
  | 'browser.shared_sign_ins'
  // The workspace's screen (screen/, MCH-7): its start, its end and why, who took it (a member's sub), and a film's end;
  // never a program's name, a window's title, typed text or copied text
  | 'screen.started'
  | 'screen.ended'
  | 'screen.window_manager'
  | 'screen.picture'
  | 'screen.takeover'
  | 'screen.film'
  // The phones for the apps that the workspace builds (phone/, MCH-8): their start with the time it took, their end and why, who took one (a member's sub);
  // never an app's name, what is on the screen, typed text or a place on the map
  | 'phone.started'
  | 'phone.ended'
  | 'phone.program_ended'
  // A command put something else in the place of a folder of its Android tools, so they stayed as they were
  | 'phone.tools_refused'
  | 'phone.takeover'
  | 'phone.picture'
  // Docker in the workspace (containers/, MCH-5): its start with the time it took and its limits, its end and why, a host
  // that the gateway refused; never an image's name, a container's name or a command
  | 'containers.started'
  | 'containers.ended'
  | 'containers.reset'
  | 'containers.socket'
  | 'containers.certificates'
  | 'containers.use'
  // MCH-5: the system packages of the workspace (system/packages.ts)
  | 'system_packages.start'
  | 'system_packages.changed'
  | 'system_packages.again'
  | 'system_packages.reset'
  | 'containers.host_refused'
  // MCH-6: the databases beside the workspace (side-services/): their start with the time it took, why one ended, how long a file took to fill one; never a
  // name, an address or a line of the file
  | 'side_services.started'
  | 'side_services.failed'
  | 'side_services.filled'
  | 'side_services.stopped'
  // A recording that ended (browser.ts, RUN-18): its format, who stopped it, the result, its length and size, never a
  // file name or a page
  | 'browser.recording'
  // Recorded workflows (browser-workflows.ts, RUN-18): what happened, a browser's id and a step count, never a
  // workflow's name or a file
  | 'browser.workflow'
  // The sandbox for commands (RUN-16): the process hardening, the bubblewrap probe and refusals; a purpose, a reason
  // or a path class, never a command line, a path or a file's text
  | 'runner.hardened'
  | 'runner.sandbox'
  | 'sandbox.launch_refused'
  | 'runner.git_sandbox'
  | 'git.sandbox_refused'
  | 'runner.key_proxy'
  | 'key_proxy.refused'
  // The rules for messages (message-rules/, CTL-13): results and reasons, never a text, a value or a name of a rule
  | 'message_rules'
  | 'sandbox.file_tool_refused'
  // The artifact pages (artifacts.ts, RUN-15): kinds, results, times and sizes, never a name, a document or a page's content
  | 'runner.artifact_pages'
  | 'artifact.job'
  // The terminals and dev servers (terminal.ts, RUN-07): ids, kinds, exit codes, reasons and member subs, never a
  // command line, typed input or output
  | 'terminal.opened'
  | 'terminal.exited'
  | 'terminal.shared_write'
  | 'terminal.switched_off'
  | 'terminal.dev_server_host'
  | 'dev_server.start'
  // The browser's way to the dev servers (dev-server-ports.ts, RUN-17): ports, results, times, reasons and session ids,
  // never a path, a header or a request
  | 'port_router.connect'
  | 'port_router.refused'
  // Preview addresses (previews.ts, SHW-1): preview ids, ports, results, statuses and times, never a path or a header
  | 'preview.call'
  // What somebody brought along from other tools: counts of each kind, never a name (CLI-9)
  | 'setup.taken'
  | 'setup.keys_saved'
  | 'setup.commands_allowed'
  // The editor in the browser (web-editor/, layers/, SHW-6): persons' ids, results, times and sizes, never a path, a setting or an extension's name
  | 'layer.fetch'
  | 'ssh.connection'
  | 'ssh.end'
  | 'ssh.start'
  | 'web_editor.start'
  | 'web_editor.end'
  | 'web_editor.extensions'
  | 'web_editor.settings'
  | 'pty_host.started'
  | 'pty_host.exited'
  | 'pty_host.error'
  // AI providers (providers/, RUN-11; component `providers`): slugs, provider types, hosts, results and reason codes,
  // never a key, token, sign-in code, pasted address or a path
  | 'provider.setup'
  | 'provider.test'
  | 'provider.endpoint_refused'
  | 'provider.signin'
  // The turn time limit (OPS-13): the minutes and where they came from
  | 'runner.turn_time_limit'
  // The language servers and debugger (editor-services.ts, RUN-13): languages, states, reason codes, a hash of the
  // folder, debug types, results and seconds, never a path, a document's text, a program's output or a value
  | 'lsp.server_state'
  | 'debug.session'
  // Source sign-ins (sources/, WEB-16): `source.signin` (step `start` or `complete`, the source's slug, the flow id,
  // the result and a reason code, the caller's or acted-for `sub`), never a state, code, token or URL;
  // `source.folder_refused` (a local folder source outside the workspace, the caller's `sub`, never the path)
  | 'source.signin'
  | 'source.folder_refused'
  // The organisation's AI settings (providers/org-ai-settings.ts, WEB-17; component `providers`): `apply` (result,
  // `settings_version`, counts, the managed policy keys), `fetch` (a failure's status and code) and `restore` (what a
  // restart wrote again), never a key, a model list, an address or a glob; `connection_error` (a chat on a shared
  // connection failed: its slug, the error's code and whether the warning was sent; never the error's text)
  | 'org_ai_settings.apply'
  | 'org_ai_settings.fetch'
  | 'org_ai_settings.restore'
  | 'org_ai_settings.connection_error'
  // The organisation's Skills Library (library-skills.ts, SAG-03): one line per sync (result, changed, the revision's
  // first 12 characters, how many skills load, a failure's code), never a skill's name, a file or a reason's text
  | 'skills.library_sync'
  // CWK-1 (specs-connection.ts): the specs of the workspace's repositories in its chats
  | 'cowork.specs_access'
  | 'cowork.specs_switch'
  | 'runner.tasks'
  | 'cowork.turn_persons'

export type LogLevel = RunnerLogLevel

type Writer = (line: string) => void

/** Context for lines written before the configuration is read (the runner sets the checked values right after). */
export function logContextFromEnv(env: Record<string, string | undefined>) {
  return {
    env: env.NEXGILE_ENV?.trim() || 'unknown',
    version: env.NEXGILE_VERSION?.trim() || '0.0.0-dev',
    workspace_id: env.NEXGILE_WORKSPACE_ID?.trim().toLowerCase() || null,
    runner_id: env.NEXGILE_RUNNER_ID?.trim().toLowerCase() || null,
  }
}

let logger = new RunnerLogger({ context: logContextFromEnv(process.env), debug: debugFromEnv(process.env) })

/** The process's logger (index.ts sets its context, metrics hook and trace context). */
export function runnerLogger(): RunnerLogger {
  return logger
}

/** Tests: use another logger (a capturing one); returns a function that puts the previous one back. */
export function setRunnerLogger(next: RunnerLogger): () => void {
  const previous = logger
  logger = next
  return () => { logger = previous }
}

let writers: Partial<Record<LogLevel, Writer>> = {}

/** Tests capture the lines of these levels in the earlier text layout; other levels still go to the logger. */
export function setLogWriters(next: Partial<Record<LogLevel, Writer>>): () => void {
  const previous = writers
  writers = { ...writers, ...next }
  return () => { writers = previous }
}

export function redact(value: string): string {
  return redactText(value)
}

/** Components named otherwise than their events' first part (RUN-11's `provider.*` events are `providers`). */
const COMPONENT_NAMES: Readonly<Record<string, string>> = { provider: 'providers', org_ai_settings: 'providers' }

/** The event's component: its name's first part (`volume.claim` → `volume`). */
const componentOf = (event: string) => {
  const prefix = event.slice(0, Math.max(0, event.indexOf('.'))) || 'runner'
  return COMPONENT_NAMES[prefix] ?? prefix
}

type EventListener = (event: RunnerLogEvent, fields: Record<string, unknown>, level: LogLevel) => void
const eventListeners = new Set<EventListener>()

/** Hears every named event (the operator tracer makes spans of some). Returns a function that stops it. */
export function onLogEvent(listener: EventListener): () => void {
  eventListeners.add(listener)
  return () => { eventListeners.delete(listener) }
}

export function logEvent(event: RunnerLogEvent, fields: Record<string, unknown> = {}, level: LogLevel = 'info'): void {
  // The metric an earlier issue named for this event (RUN-12 step 5: counted where the event is logged)
  observeLogEvent(event, fields)
  for (const listener of eventListeners) {
    try {
      listener(event, fields, level)
    } catch {
      // a listener never stops a line
    }
  }
  const writer = writers[level]
  if (writer) {
    const body = JSON.stringify(redactValue(fields)) ?? '{}'
    writer(`${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${event} ${body}`)
    return
  }
  logger.log({ level, msg: event, event, component: componentOf(event), fields })
}
