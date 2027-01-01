/**
 * The runner's operator metrics (RUN-12 step 5): the catalogue, a small registry, and the readers of the process and
 * its cgroup. `operator-otel.ts` exports them over OTLP every `NEXGILE_RUNNER_OTLP_INTERVAL_MS` (cumulative sums and
 * histograms, so a lost export loses no count); `apps/cloud-runner/README.md` ("Telemetry") lists them.
 *
 * Labels are bounded and never hold a session, thread, user or repository id (cardinality and privacy):
 * - every metric names its label keys, and a value outside a key's allowed set becomes `other`;
 * - free values must look like a code (`^[a-z][a-z0-9_.-]{0,47}$`, no id shape: no UUID, no long hex or digit run);
 * - a metric keeps at most 128 label sets; later ones are counted under every label `other`.
 *
 * Order with other issues: RUN-03, RUN-04, RUN-06, RUN-08, RUN-09 and RUN-14 merged before this one; RUN-16, RUN-07, RUN-11, RUN-15, RUN-17 and RUN-13 after it. RUN-03, RUN-04
 * and RUN-09's metrics come from their log events where they are logged (`observeLogEvent`, called by `log.ts` for
 * every named event); RUN-06 and RUN-14's from `BrowserMetrics`; RUN-08's from its `runner-metrics.ts` counters. An
 * issue merged after this one adds its metrics here and to the README.
 */
import { readFileSync } from 'node:fs'
import { AGGREGATION_TEMPORALITY_CUMULATIVE, msToNanos, type OtlpMetric } from '@nexgile/shared/telemetry/otlp'

export type MetricKind = 'counter' | 'gauge' | 'histogram'

export interface MetricDef {
  kind: MetricKind
  help: string
  unit: string
  /** Label keys, each with its allowed values (`'code'`: any code-shaped value). */
  labels?: Record<string, readonly string[] | 'code'>
  buckets?: readonly number[]
}

const RESULT = ['ok', 'error', 'failed', 'retry', 'skipped', 'refused', 'unavailable', 'not_connected', 'denied', 'invalid', 'timeout'] as const
const RPC_SECONDS = [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60] as const
const TURN_SECONDS = [1, 2.5, 5, 10, 20, 30, 60, 120, 300, 600, 1800, 3600] as const
const START_SECONDS = [0.5, 1, 2, 3, 5, 10, 20, 30, 60, 120] as const
const CLONE_SECONDS = [0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600] as const
const FETCH_SECONDS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60] as const
export const BROWSER_CALL_SECONDS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30] as const
const CODE_INDEX_SECONDS = [0.1, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600] as const
const CODE_GRAPH_SECONDS = [1, 5, 15, 30, 60, 120, 300, 600, 1200, 2400, 3600] as const
/** `CODE_GRAPH_FAILURES` of `@nexgile/server-core/services/code-graph` (a test compares them). */
export const CODE_GRAPH_ERROR_CODES = [
  'memory', 'too_large', 'timeout', 'disk_full', 'not_writable', 'unsafe_folder', 'folder_in_use', 'bad_request', 'engine_error',
  'not_started', 'no_memory', 'interrupted',
] as const
const KEY_PROXY_SECONDS = [0.0001, 0.00025, 0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1] as const
const PORT_ROUTER_SECONDS = [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5] as const

export const THREAD_STATE_LABELS = ['working', 'queued', 'needs_you', 'finished', 'blocked', 'failed', 'stopped', 'resolved'] as const
export const ARTIFACT_JOB_KINDS = ['render_check', 'export', 'thumbnail'] as const
const ARTIFACT_JOB_SECONDS = [0.1, 0.25, 0.5, 1, 2, 3, 5, 10, 15, 20, 30, 60] as const
/** A language server's language as the editor metrics name it (RUN-13). */
export const EDITOR_LANGUAGES = ['typescript', 'python', 'other'] as const

/**
 * The catalogue. Durations are in seconds (`_seconds`, unit `s`, ADR 0010). A unit's Prometheus suffix is part of the
 * name (`s` → `_seconds`, `By` → `_bytes`, `1` → `_ratio`), because the backend's OTLP translation appends it otherwise:
 * a 0-or-1 state is unit `{state}` (an annotation, which adds nothing), never `1` (`runner_up` would become
 * `runner_up_ratio`, OPS-04's local stack showed it).
 */
export const METRICS = {
  // Step 5
  runner_up: { kind: 'gauge', help: 'Always 1 while the runner process runs.', unit: '{state}' },
  runner_ready: { kind: 'gauge', help: '1 while /ready answers 200 (the engine takes connections).', unit: '{state}' },
  runner_start_seconds: { kind: 'histogram', help: 'From process start to the first ready.', unit: 's', buckets: START_SECONDS },
  runner_rpc_requests_total: { kind: 'counter', help: 'RPC requests by namespace and the code the client got (OK or an error code).', unit: '{request}', labels: { channel_group: 'code', code: 'code' } },
  runner_rpc_duration_seconds: { kind: 'histogram', help: 'RPC request duration, from arrival to the answer.', unit: 's', labels: { channel_group: 'code' }, buckets: RPC_SECONDS },
  runner_ws_clients: { kind: 'gauge', help: 'Open client connections.', unit: '{connection}' },
  runner_rpc_refused_total: { kind: 'counter', help: 'Requests the channel guard refused (RUN-10), by code.', unit: '{request}', labels: { code: 'code' } },
  // OPS-04: RUN-01's handshakes and RUN-05's trust records, from their log events (alerts "Runner handshake keys", "Trust record mismatch")
  runner_handshakes_total: { kind: 'counter', help: 'Connection handshakes by result and, for a refusal, its reason (RUN-01).', unit: '{handshake}', labels: { result: ['accepted', 'refused'], reason: ['none', 'expired', 'audience', 'issuer', 'signature', 'lifetime', 'malformed', 'runner_id', 'replay', 'jwks_unavailable', 'platform_service_unknown', 'dev_token'] } },
  runner_trust_record_mismatches_total: { kind: 'counter', help: 'Times the two trust records disagreed or one could not be read (RUN-05).', unit: '{mismatch}', labels: { reason: ['unreadable', 'mismatch'] } },
  runner_sessions_processing: { kind: 'gauge', help: 'Sessions with a turn running.', unit: '{session}' },
  // OPS-04: task durability (turn-ledger.ts)
  runner_turns_started_total: { kind: 'counter', help: 'Turns started (OPS-04 task durability).', unit: '{turn}' },
  runner_turns_lost_total: { kind: 'counter', help: 'Turns an earlier process left open that no later turn of their session ended within 24 hours.', unit: '{turn}' },
  runner_turns_total: { kind: 'counter', help: 'Finished turns by backend and outcome.', unit: '{turn}', labels: { backend: ['claude', 'pi', 'unknown'], outcome: ['ok', 'error', 'interrupted'] } },
  runner_turn_seconds: { kind: 'histogram', help: 'Turn duration, from its start to complete or interrupted.', unit: 's', labels: { backend: ['claude', 'pi', 'unknown'] }, buckets: TURN_SECONDS },
  runner_threads: { kind: 'gauge', help: 'Project threads by state.', unit: '{thread}', labels: { state: THREAD_STATE_LABELS } },
  runner_process_resident_bytes: { kind: 'gauge', help: 'Resident memory of the runner process.', unit: 'By' },
  runner_heap_used_bytes: { kind: 'gauge', help: 'JavaScript heap in use.', unit: 'By' },
  runner_event_loop_lag_seconds: { kind: 'gauge', help: 'How late a 500 ms timer fired, the largest over the last interval.', unit: 's' },
  runner_cgroup_memory_bytes: { kind: 'gauge', help: "The cgroup's memory use (memory.current).", unit: 'By' },
  runner_oom_kills_total: { kind: 'counter', help: "OOM kills in the runner's cgroup (memory.events oom_kill).", unit: '{kill}' },
  runner_disk_used_ratio: { kind: 'gauge', help: 'Used share of a volume (RUN-09 disk watcher).', unit: '1', labels: { mount: ['/data', '/tmp'] } },
  runner_log_lines_dropped_total: { kind: 'counter', help: 'Log lines dropped by the 1,000 lines a second limit.', unit: '{line}', labels: { level: ['debug', 'info', 'warn'] } },
  runner_telemetry_dropped_total: { kind: 'counter', help: 'Operator spans and metric points not exported (queue full or 3 failed attempts).', unit: '{record}', labels: { signal: ['traces', 'metrics', 'logs'] } },
  runner_unhandled_rejections_total: { kind: 'counter', help: 'Unhandled promise rejections (logged, not fatal).', unit: '{rejection}' },
  runner_usage_events_dropped_total: { kind: 'counter', help: 'usage.ai_tokens or session.turn_finished events that never reached the platform.', unit: '{event}', labels: { reason: ['rejected', 'too_large', 'outbox_full', 'expired', 'invalid'] } },
  runner_spans_sampled_out_total: { kind: 'counter', help: 'RPC spans not recorded above 10,000 a minute.', unit: '{span}' },
  runner_trace_sample_ratio: { kind: 'gauge', help: 'Share of RPC spans recorded in the last minute (1 below the limit).', unit: '1' },
  // RUN-03
  runner_github_token_refresh_total: { kind: 'counter', help: 'GitHub installation token refreshes by result.', unit: '{refresh}', labels: { result: RESULT } },
  runner_git_credential_requests_total: { kind: 'counter', help: 'Git credential helper requests by result.', unit: '{request}', labels: { result: 'code' } },
  runner_clone_total: { kind: 'counter', help: 'Repository clones by result.', unit: '{clone}', labels: { result: RESULT } },
  runner_clone_seconds: { kind: 'histogram', help: 'Repository clone duration.', unit: 's', buckets: CLONE_SECONDS },
  // RUN-19
  runner_gitlab_requests_total: { kind: 'counter', help: 'GitLab API calls by operation and result (each try counted).', unit: '{request}', labels: { op: 'code', result: ['ok', 'rate_limited', 'server_error', 'refused', 'timeout', 'unreachable'] } },
  runner_gitlab_request_seconds: { kind: 'histogram', help: 'GitLab API call duration (each try).', unit: 's', buckets: RPC_SECONDS },
  // RPO-3.3
  runner_azure_devops_requests_total: { kind: 'counter', help: 'Azure DevOps API calls by operation and result (each try counted).', unit: '{request}', labels: { op: 'code', result: ['ok', 'rate_limited', 'server_error', 'refused', 'timeout', 'unreachable'] } },
  runner_azure_devops_request_seconds: { kind: 'histogram', help: 'Azure DevOps API call duration (each try).', unit: 's', buckets: RPC_SECONDS },
  runner_bitbucket_requests_total: { kind: 'counter', help: 'Bitbucket API calls by operation and result (each try counted).', unit: '{request}', labels: { op: 'code', result: ['ok', 'rate_limited', 'server_error', 'refused', 'timeout', 'unreachable'] } },
  runner_bitbucket_request_seconds: { kind: 'histogram', help: 'Bitbucket API call duration (each try).', unit: 's', buckets: RPC_SECONDS },
  // RUN-04
  runner_volume_claim_total: { kind: 'counter', help: 'Volume claims by result.', unit: '{claim}', labels: { result: ['first_start', 'ok', 'other_workspace', 'no_identity', 'unreadable_identity', 'in_use', 'lease_taken_over', 'lease_lost', 'lease_refresh_failed'] } },
  runner_data_key_fetch_seconds: { kind: 'histogram', help: 'Time to fetch the data keys at start.', unit: 's', buckets: FETCH_SECONDS },
  runner_credentials_locked: { kind: 'gauge', help: '1 while the credential store cannot be read with the data keys.', unit: '{state}' },
  // RUN-06 (packages/browser-host BrowserMetrics)
  runner_browser_calls_total: { kind: 'counter', help: 'Browser manager calls by method and result.', unit: '{call}', labels: { method: 'code', result: ['ok', 'error'] } },
  runner_browser_call_seconds: { kind: 'histogram', help: 'Browser manager call duration.', unit: 's', labels: { method: 'code' }, buckets: BROWSER_CALL_SECONDS },
  runner_browser_crashes_total: { kind: 'counter', help: 'Chromium crashes.', unit: '{crash}' },
  runner_browser_live_sessions: { kind: 'gauge', help: 'Open browser sessions.', unit: '{session}' },
  runner_browser_refused_total: { kind: 'counter', help: 'Browser requests refused by reason.', unit: '{request}', labels: { reason: 'code' } },
  runner_browser_watchers: { kind: 'gauge', help: 'People watching a browser\'s live view (RUN-14).', unit: '{watcher}' },
  runner_browser_frames_sent_total: { kind: 'counter', help: 'Live-view frames sent (RUN-14).', unit: '{frame}' },
  runner_browser_frames_dropped_total: { kind: 'counter', help: 'Live-view frames dropped for a slow watcher (RUN-14).', unit: '{frame}' },
  runner_browser_input_total: { kind: 'counter', help: 'Live-view input calls by result (RUN-14).', unit: '{call}', labels: { result: 'code' } },
  runner_browser_takeovers_total: { kind: 'counter', help: 'Browser takeovers by reason (RUN-14).', unit: '{takeover}', labels: { reason: 'code' } },
  runner_browser_secret_types_total: { kind: 'counter', help: 'Test accounts typed by name, by result (RUN-18).', unit: '{typing}', labels: { result: ['typed', 'not_approved', 'wrong_environment', 'locked', 'unknown', 'no_value', 'not_in_cloud'] } },
  runner_browser_signin_restores_total: { kind: 'counter', help: 'Saved sign-ins handed to a new browser session, by result (RUN-18).', unit: '{restore}', labels: { result: ['restored', 'failed'] } },
  runner_browser_recordings_total: { kind: 'counter', help: 'Browser recordings that ended, by format and result (RUN-18).', unit: '{recording}', labels: { format: ['gif', 'webm'], result: ['saved', 'time_limit', 'size_limit', 'failed', 'discarded'] } },
  // RUN-08 (src/runner-metrics.ts feeds these)
  runner_busy: { kind: 'gauge', help: '1 while the runner has work that keeps it from its idle stop.', unit: '{state}' },
  runner_idle_stop_total: { kind: 'counter', help: 'Idle stops the runner made.', unit: '{stop}' },
  runner_auto_resume_total: { kind: 'counter', help: 'Threads resumed after a wake, by result.', unit: '{thread}', labels: { result: ['resumed', 'limit', 'not_started', 'refused', 'unreadable', 'held', 'counts_unreadable'] } },
  runner_tasks_start_off: { kind: 'gauge', help: "1 while OPS-16's cloud.tasks.start is off for this workspace (scheduled runs and resumes wait), from runner.features.", unit: '{state}' },
  runner_schedule_missed_total: { kind: 'counter', help: 'Scheduled runs that passed while the runner was stopped (not run late).', unit: '{run}' },
  runner_wake_seconds: { kind: 'histogram', help: 'From process start to serving after a wake.', unit: 's', buckets: START_SECONDS },
  runner_heartbeat_failures_total: { kind: 'counter', help: 'Heartbeats the platform did not answer.', unit: '{heartbeat}' },
  // RUN-09 (the egress gateway process exports these itself)
  runner_egress_decisions_total: { kind: 'counter', help: 'Egress gateway decisions.', unit: '{connection}', labels: { allowed: ['true', 'false'], reason: ['none', 'not_allowed', 'private_address', 'metadata', 'port', 'limit', 'other_port', 'unresolved', 'unauthorized', 'machine_list'] } },
  runner_egress_bytes_total: { kind: 'counter', help: 'Bytes through the egress gateway.', unit: 'By', labels: { direction: ['up', 'down'] } },
  runner_egress_open_tunnels: { kind: 'gauge', help: 'Open connections through the egress gateway.', unit: '{connection}' },
  // RUN-16 (src/index.ts, the sandbox launcher and the file tools' guard)
  runner_sandbox_launch_total: { kind: 'counter', help: 'Commands started through the sandbox launcher, by purpose and result.', unit: '{command}', labels: { purpose: ['hook', 'setup', 'mcp', 'terminal', 'lsp', 'script', 'other'], result: ['sandboxed', 'unavailable', 'error'] } },
  // RUN-21 (git-sandbox/): every `git` of the runner's processes, by how it ran
  runner_git_calls_total: { kind: 'counter', help: "Git commands the runner's own processes started, by how they ran (in the sandbox, with which network).", unit: '{command}', labels: { result: ['sandboxed', 'direct', 'refused', 'bad_request'], network: ['limited', 'blocked', 'none'] } },
  // RUN-20 (key-proxy/): every request an agent process makes to its provider through the runner's key proxy
  runner_key_proxy_requests_total: { kind: 'counter', help: "Requests through the runner's key proxy to an AI provider, by result (forwarded, or why it was refused).", unit: '{request}', labels: { result: ['forwarded', 'forwarded_anonymous', 'unknown_route', 'host_not_allowed', 'path_not_allowed', 'bad_token', 'stolen_token', 'wrong_process', 'no_key', 'credential_refused', 'upstream_error', 'budget_ended', 'message_rules', 'bad_request'] } },
  runner_key_proxy_added_seconds: { kind: 'histogram', help: 'Time the key proxy adds to a forwarded request before it leaves for the provider.', unit: 's', buckets: KEY_PROXY_SECONDS },
  // CTL-13 (message-rules/)
  runner_message_rules_seconds: { kind: 'histogram', help: 'Time it takes to look at the new texts of a request under the rules for messages, before it leaves for a model.', unit: 's', buckets: KEY_PROXY_SECONDS },
  runner_file_tool_refused_total: { kind: 'counter', help: "Agent file tool calls refused for a runner path, by the path's class.", unit: '{call}', labels: { path_class: ['proc', 'sys', 'run', 'config', 'volume', 'home'] } },
  // RUN-07 (src/terminal.ts and the pty host)
  runner_terminals: { kind: 'gauge', help: 'Terminals the runner holds (running or ended, as the 16-terminal limit counts them), by kind.', unit: '{terminal}', labels: { kind: ['shell', 'task'] } },
  runner_terminal_output_dropped_bytes_total: { kind: 'counter', help: 'Terminal output not sent to clients because it came faster than 1 MB/s (the screen kept it).', unit: 'By' },
  runner_dev_servers_started_total: { kind: 'counter', help: 'Dev-server starts (the dev_server tool, thread apps, project Run), by result.', unit: '{start}', labels: { result: ['started', 'reused', 'refused', 'error'] } },
  // RUN-17 (dev-server-ports.ts: port_router.connect, logged at debug level for every router attempt and every
  // refusal for another origin)
  runner_port_router_connects_total: { kind: 'counter', help: 'The browser\'s connections to a dev server\'s port through the port router, by result (origin: refused for another origin, the router not asked).', unit: '{connection}', labels: { result: ['ok', 'no_listener', 'timeout', 'limit', 'origin'] } },
  runner_port_router_connect_seconds: { kind: 'histogram', help: 'From asking the port router to its answer (every result but origin, which never asks it).', unit: 's', buckets: PORT_ROUTER_SECONDS },
  // SHW-1 (previews.ts: preview.call, logged at debug level for each visitor's request)
  runner_preview_calls_total: { kind: 'counter', help: 'Requests of visitors to an app behind a preview address, by kind and result (app: the app answered; cut: its answer broke off; the rest: why it did not).', unit: '{request}', labels: { kind: ['http', 'socket'], result: ['app', 'cut', 'refused', 'off', 'no_listener', 'thread_ended', 'busy', 'no_answer', 'error'] } },
  runner_pty_host_restarts_total: { kind: 'counter', help: 'Times the terminal pty host was started again after one exited.', unit: '{restart}' },
  // RUN-11 (src/providers: provider.setup, provider.signin and provider.endpoint_refused; the limiter sets the gauge)
  runner_provider_setup_total: { kind: 'counter', help: 'Connections set up or saved, by provider and result.', unit: '{setup}', labels: { provider: 'code', result: RESULT } },
  runner_signin_total: { kind: 'counter', help: 'Subscription sign-in steps, by sign-in and result (state_mismatch: a pasted address or code of another sign-in).', unit: '{step}', labels: { kind: ['claude', 'chatgpt', 'copilot'], result: 'code' } },
  runner_provider_endpoint_refused_total: { kind: 'counter', help: 'Provider addresses refused before any request, by reason.', unit: '{request}', labels: { reason: 'code' } },
  // WEB-16 (src/sources: source.signin)
  runner_source_oauth_total: { kind: 'counter', help: 'Hosted source sign-in steps, by step and result (start: recorded, joined, refused, record_failed; complete: ok or the failure).', unit: '{step}', labels: { step: ['start', 'complete'], result: 'code' } },
  runner_connection_tests_running: { kind: 'gauge', help: 'Connection tests running (at most 2).', unit: '{test}' },
  // WEB-17 (src/providers/org-ai-settings.ts: org_ai_settings.apply)
  runner_org_ai_settings_apply_total: { kind: 'counter', help: "Applies of the organisation's AI settings (shared connections and policies), by result.", unit: '{apply}', labels: { result: ['ok', 'failed'] } },
  runner_org_ai_settings_version: { kind: 'gauge', help: "The organisation's AI settings version applied (0: none changed yet).", unit: '{version}' },
  // RUN-15 (src/artifacts.ts: the artifact.job line, the sealed pages' refusals and queues)
  runner_artifact_jobs_total: { kind: 'counter', help: 'Render checks, drawn exports and posters on sealed pages, by kind and result.', unit: '{job}', labels: { kind: ARTIFACT_JOB_KINDS, result: ['ok', 'error', 'busy', 'refused', 'empty', 'dropped', 'skipped'] } },
  runner_artifact_job_seconds: { kind: 'histogram', help: 'Duration of a render check, a drawn export or a poster capture.', unit: 's', labels: { kind: ARTIFACT_JOB_KINDS }, buckets: ARTIFACT_JOB_SECONDS },
  runner_artifact_blocked_loads_total: { kind: 'counter', help: 'Requests of sealed artifact pages the seal refused (a load the page\'s own policy refuses never becomes a request).', unit: '{load}' },
  runner_artifact_queue_length: { kind: 'gauge', help: 'Render checks and exports in the sealed queue (running included), and posters waiting or running.', unit: '{job}', labels: { kind: ARTIFACT_JOB_KINDS } },
  // RUN-13 (src/editor-services.ts: lsp.server_state and debug.session; the services set the gauges)
  runner_language_servers: { kind: 'gauge', help: 'Language servers starting or running, by language.', unit: '{server}', labels: { language: EDITOR_LANGUAGES } },
  runner_lsp_restarts_total: { kind: 'counter', help: 'Language servers started again after one failed (a crash loop shows here), by language.', unit: '{restart}', labels: { language: EDITOR_LANGUAGES } },
  runner_debug_sessions_total: { kind: 'counter', help: 'Debug sessions, by type and result (stopped_unattended: paused 30 minutes with no client attached).', unit: '{session}', labels: { type: ['node', 'python'], result: ['started', 'failed', 'refused', 'ended', 'stopped_unattended'] } },
  runner_debug_sessions: { kind: 'gauge', help: 'Debug sessions that have not ended (at most 2).', unit: '{session}' },
  // SAG-07 (src/code-index.ts: code_index.refresh; the gauge reads the indexes)
  runner_code_index_build_seconds: { kind: 'histogram', help: 'A repository\'s code index built (at start, or a Rebuild index), from the job\'s start to its save.', unit: 's', buckets: CODE_INDEX_SECONDS },
  runner_code_index_refresh_seconds: { kind: 'histogram', help: 'A code index moved to a new commit (changed paths, or the whole tree after a force push or more than 1,000 changes).', unit: 's', labels: { mode: ['incremental', 'full'] }, buckets: CODE_INDEX_SECONDS },
  runner_code_index_errors_total: { kind: 'counter', help: 'Code index jobs that failed, by code (the previous index kept).', unit: '{job}', labels: { code: ['unknown_repository', 'no_checkout', 'worktree_failed', 'fetch_failed', 'commit_not_found', 'checkout_failed', 'index_failed'] } },
  runner_code_index_files: { kind: 'gauge', help: 'Files in the code indexes of the connected repositories.', unit: '{file}' },
  // src/code-graph.ts: code_graph.build; the gauge reads the graphs
  runner_code_graph_build_seconds: { kind: 'histogram', help: 'A repository\'s code graph built from nothing or updated to a new commit.', unit: 's', labels: { mode: ['full', 'update'] }, buckets: CODE_GRAPH_SECONDS },
  runner_code_graph_errors_total: { kind: 'counter', help: 'Code graph builds that failed, by code (the previous graph kept).', unit: '{build}', labels: { code: CODE_GRAPH_ERROR_CODES } },
  runner_code_graph_files: { kind: 'gauge', help: 'Files in the code graphs of the connected repositories.', unit: '{file}' },
} as const satisfies Record<string, MetricDef>

export type MetricName = keyof typeof METRICS

export const MAX_SERIES_PER_METRIC = 128
const CODE_SHAPED = /^[A-Za-z][A-Za-z0-9_.-]{0,47}$/
const ID_SHAPED = /[0-9a-f]{8}-[0-9a-f]{4}-|[0-9a-f]{16,}|\d{6,}|[/@\s]/i

/** A label value as it may be exported: allowed, or `other`. */
export function labelValue(def: MetricDef, key: string, raw: unknown): string {
  const allowed = def.labels?.[key]
  const value = typeof raw === 'string' ? raw : typeof raw === 'boolean' || typeof raw === 'number' ? String(raw) : ''
  if (!allowed) return 'other'
  if (allowed === 'code') return CODE_SHAPED.test(value) && !ID_SHAPED.test(value) ? value : 'other'
  return (allowed as readonly string[]).includes(value) ? value : 'other'
}

interface HistogramState {
  count: number
  sum: number
  buckets: number[]
  min: number
  max: number
}

interface Series {
  labels: Record<string, string>
  value: number
  histogram?: HistogramState
}

type GaugeSource = () => number | null | Array<{ labels?: Record<string, unknown>; value: number | null }>

export class MetricsRegistry {
  private readonly series = new Map<MetricName, Map<string, Series>>()
  private readonly gaugeSources = new Map<MetricName, GaugeSource>()
  private readonly beforeCollect: Array<() => void> = []
  private readonly startMs: number

  constructor(private readonly now: () => number = Date.now) {
    this.startMs = now()
  }

  private seriesFor(name: MetricName, rawLabels: Record<string, unknown> = {}): Series {
    const def: MetricDef = METRICS[name]
    const labels: Record<string, string> = {}
    for (const key of Object.keys(def.labels ?? {})) labels[key] = labelValue(def, key, rawLabels[key])
    let byKey = this.series.get(name)
    if (!byKey) {
      byKey = new Map()
      this.series.set(name, byKey)
    }
    let key = JSON.stringify(labels)
    let found = byKey.get(key)
    if (!found && byKey.size >= MAX_SERIES_PER_METRIC) {
      for (const k of Object.keys(labels)) labels[k] = 'other'
      key = JSON.stringify(labels)
      found = byKey.get(key)
    }
    if (!found) {
      found = { labels, value: 0 }
      if (def.kind === 'histogram') found.histogram = { count: 0, sum: 0, buckets: new Array((def.buckets?.length ?? 0) + 1).fill(0), min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY }
      byKey.set(key, found)
    }
    return found
  }

  /** Add to a counter (a negative or non-finite amount is ignored). */
  inc(name: MetricName, labels?: Record<string, unknown>, amount = 1): void {
    if (METRICS[name]?.kind !== 'counter' || !Number.isFinite(amount) || amount <= 0) return
    this.seriesFor(name, labels).value += amount
  }

  /** Set a counter to a total kept elsewhere (the kernel's OOM kill count), never lower than before. */
  setTotal(name: MetricName, labels: Record<string, unknown> | undefined, total: number): void {
    if (METRICS[name]?.kind !== 'counter' || !Number.isFinite(total)) return
    const s = this.seriesFor(name, labels)
    if (total > s.value) s.value = total
  }

  set(name: MetricName, labels: Record<string, unknown> | undefined, value: number): void {
    if (METRICS[name]?.kind !== 'gauge' || !Number.isFinite(value)) return
    this.seriesFor(name, labels).value = value
  }

  observe(name: MetricName, labels: Record<string, unknown> | undefined, value: number): void {
    const def: MetricDef | undefined = METRICS[name]
    if (def?.kind !== 'histogram' || !Number.isFinite(value) || value < 0) return
    const h = this.seriesFor(name, labels).histogram!
    const bounds = def.buckets ?? []
    let index = bounds.findIndex(bound => value <= bound)
    if (index === -1) index = bounds.length
    h.buckets[index]!++
    h.count++
    h.sum += value
    h.min = Math.min(h.min, value)
    h.max = Math.max(h.max, value)
  }

  /** Replace a histogram with totals kept elsewhere (the browser's), bucket i counting values in (b[i-1], b[i]]. */
  setHistogram(name: MetricName, labels: Record<string, unknown> | undefined, totals: { count: number; sum: number; buckets: number[] }): void {
    const def: MetricDef | undefined = METRICS[name]
    if (def?.kind !== 'histogram' || totals.buckets.length !== (def.buckets?.length ?? 0) + 1) return
    const h = this.seriesFor(name, labels).histogram!
    h.count = totals.count
    h.sum = totals.sum
    h.buckets = [...totals.buckets]
  }

  /** A gauge read at each collection (null or a non-finite value: the gauge is left out, never 0 or NaN). */
  gauge(name: MetricName, source: GaugeSource): void {
    if (METRICS[name]?.kind === 'gauge') this.gaugeSources.set(name, source)
  }

  /** Run `read` before each collection (a total kept elsewhere, copied in with `setTotal`). */
  onCollect(read: () => void): void {
    this.beforeCollect.push(read)
  }

  private sampleGauges(): void {
    for (const read of this.beforeCollect) {
      try {
        read()
      } catch {
        // one reader never costs the others
      }
    }
    for (const [name, source] of this.gaugeSources) {
      let read: ReturnType<GaugeSource>
      try {
        read = source()
      } catch {
        read = null
      }
      const byKey = this.series.get(name)
      byKey?.clear()
      if (read === null) continue
      for (const point of typeof read === 'number' ? [{ value: read }] : read) {
        if (point.value === null || !Number.isFinite(point.value)) continue
        this.set(name, point.labels, point.value)
      }
    }
  }

  /** Everything as OTLP metrics: counters as cumulative monotonic sums, histograms cumulative, gauges now. */
  collect(): OtlpMetric[] {
    this.sampleGauges()
    const nowMs = this.now()
    const start = msToNanos(this.startMs)
    const time = msToNanos(Math.max(nowMs, this.startMs + 1))
    const out: OtlpMetric[] = []
    for (const [name, byKey] of this.series) {
      if (byKey.size === 0) continue
      const def: MetricDef = METRICS[name]
      const points = [...byKey.values()]
      if (def.kind === 'counter') {
        out.push({ kind: 'sum', name, description: def.help, unit: def.unit, temporality: AGGREGATION_TEMPORALITY_CUMULATIVE, monotonic: true, points: points.map(s => ({ attributes: s.labels, startTimeUnixNano: start, timeUnixNano: time, value: s.value })) })
      } else if (def.kind === 'gauge') {
        out.push({ kind: 'gauge', name, description: def.help, unit: def.unit, points: points.map(s => ({ attributes: s.labels, timeUnixNano: time, value: s.value })) })
      } else {
        out.push({
          kind: 'histogram', name, description: def.help, unit: def.unit, temporality: AGGREGATION_TEMPORALITY_CUMULATIVE,
          points: points.map(s => ({
            attributes: s.labels, startTimeUnixNano: start, timeUnixNano: time,
            count: s.histogram!.count, sum: s.histogram!.sum, bucketCounts: [...s.histogram!.buckets], explicitBounds: [...(def.buckets ?? [])],
            ...(s.histogram!.count > 0 ? { min: s.histogram!.min, max: s.histogram!.max } : {}),
          })),
        })
      }
    }
    return out
  }

  /** Tests: the value (or histogram count) of one series. */
  value(name: MetricName, labels: Record<string, unknown> = {}): number | undefined {
    const def: MetricDef | undefined = METRICS[name]
    if (!def) return undefined
    const want: Record<string, string> = {}
    for (const key of Object.keys(def.labels ?? {})) want[key] = labelValue(def, key, labels[key])
    const s = this.series.get(name)?.get(JSON.stringify(want))
    return s ? (s.histogram ? s.histogram.count : s.value) : undefined
  }
}

// ---------------------------------------------------------------------------
// Named log events → metrics (the issues merged before RUN-12 log these; RUN-12 counts them where they are logged)

type EventMetrics = (m: MetricsRegistry, fields: Record<string, unknown>) => void

export const EVENT_METRICS: Partial<Record<string, EventMetrics>> = {
  'rpc.refused': (m, f) => m.inc('runner_rpc_refused_total', { code: f.code }),
  'runner.handshake': (m, f) => m.inc('runner_handshakes_total', { result: f.result === 'accepted' ? 'accepted' : 'refused', reason: f.result === 'accepted' ? 'none' : f.reason }),
  'runner.features': (m, f) => m.set('runner_tasks_start_off', undefined, Array.isArray(f.disabled) && f.disabled.includes('cloud.tasks.start') ? 1 : 0),
  'trust.record_mismatch': (m, f) => m.inc('runner_trust_record_mismatches_total', { reason: f.reason === 'unreadable' ? 'unreadable' : 'mismatch' }),
  'github.token_refresh': (m, f) => m.inc('runner_github_token_refresh_total', { result: f.result }),
  'git.credential_request': (m, f) => m.inc('runner_git_credential_requests_total', { result: f.result }),
  'gitlab.request': (m, f) => {
    m.inc('runner_gitlab_requests_total', { op: f.op, result: f.result })
    if (typeof f.seconds === 'number') m.observe('runner_gitlab_request_seconds', undefined, f.seconds)
  },
  'azure_devops.request': (m, f) => {
    m.inc('runner_azure_devops_requests_total', { op: f.op, result: f.result })
    if (typeof f.seconds === 'number') m.observe('runner_azure_devops_request_seconds', undefined, f.seconds)
  },
  'bitbucket.request': (m, f) => {
    m.inc('runner_bitbucket_requests_total', { op: f.op, result: f.result })
    if (typeof f.seconds === 'number') m.observe('runner_bitbucket_request_seconds', undefined, f.seconds)
  },
  'github.checkout': (m, f) => {
    if (f.action !== 'clone') return
    m.inc('runner_clone_total', { result: f.result })
    if (typeof f.seconds === 'number') m.observe('runner_clone_seconds', undefined, f.seconds)
  },
  'volume.claim': (m, f) => m.inc('runner_volume_claim_total', { result: f.result }),
  'data_key.fetch': (m, f) => {
    if (f.result === 'ok' && typeof f.ms === 'number') m.observe('runner_data_key_fetch_seconds', undefined, f.ms / 1000)
  },
  'credentials.locked': (m, f) => m.set('runner_credentials_locked', undefined, f.reason === 'unlocked' ? 0 : 1),
  'credentials.protector': m => m.set('runner_credentials_locked', undefined, 0),
  'egress.decision': (m, f) => {
    m.inc('runner_egress_decisions_total', { allowed: f.allowed === true ? 'true' : 'false', reason: f.allowed === true ? 'none' : f.reason })
  },
  'dev_server.start': (m, f) => m.inc('runner_dev_servers_started_total', { result: f.result }),
  'port_router.connect': (m, f) => {
    m.inc('runner_port_router_connects_total', { result: f.result })
    if (typeof f.ms === 'number') m.observe('runner_port_router_connect_seconds', undefined, f.ms / 1000)
  },
  'preview.call': (m, f) => m.inc('runner_preview_calls_total', { kind: f.kind, result: f.result }),
  'pty_host.started': (m, f) => {
    if (typeof f.restarts === 'number' && f.restarts > 0) m.inc('runner_pty_host_restarts_total')
  },
  'provider.setup': (m, f) => m.inc('runner_provider_setup_total', { provider: f.provider, result: f.result }),
  'provider.signin': (m, f) => m.inc('runner_signin_total', { kind: f.kind, result: f.result }),
  'source.signin': (m, f) => m.inc('runner_source_oauth_total', { step: f.step, result: f.result }),
  'provider.endpoint_refused': (m, f) => m.inc('runner_provider_endpoint_refused_total', { reason: f.reason }),
  'org_ai_settings.apply': (m, f) => {
    m.inc('runner_org_ai_settings_apply_total', { result: f.result })
    if (f.result === 'ok' && typeof f.settings_version === 'number') m.set('runner_org_ai_settings_version', undefined, f.settings_version)
  },
  'org_ai_settings.restore': (m, f) => {
    if (typeof f.settings_version === 'number') m.set('runner_org_ai_settings_version', undefined, f.settings_version)
  },
  'code_index.refresh': (m, f) => {
    if (f.result === 'error') {
      m.inc('runner_code_index_errors_total', { code: f.code })
      return
    }
    if (typeof f.seconds !== 'number') return
    if (f.mode === 'build' || f.mode === 'rebuild') m.observe('runner_code_index_build_seconds', undefined, f.seconds)
    else if (f.mode === 'incremental' || f.mode === 'full') m.observe('runner_code_index_refresh_seconds', { mode: f.mode }, f.seconds)
  },
  'code_graph.build': (m, f) => {
    if (f.result === 'failed') m.inc('runner_code_graph_errors_total', { code: f.code })
    else if (f.result === 'ok' && typeof f.seconds === 'number') m.observe('runner_code_graph_build_seconds', { mode: f.mode }, f.seconds)
  },
  'artifact.job': (m, f) => {
    m.inc('runner_artifact_jobs_total', { kind: f.kind, result: f.result })
    if (typeof f.seconds === 'number') m.observe('runner_artifact_job_seconds', { kind: f.kind }, f.seconds)
  },
  'lsp.server_state': (m, f) => {
    if (f.restart === true) m.inc('runner_lsp_restarts_total', { language: f.language })
  },
  'debug.session': (m, f) => m.inc('runner_debug_sessions_total', { type: f.type, result: f.result }),
  'egress.closed': (m, f) => {
    if (typeof f.bytesUp === 'number') m.inc('runner_egress_bytes_total', { direction: 'up' }, f.bytesUp)
    if (typeof f.bytesDown === 'number') m.inc('runner_egress_bytes_total', { direction: 'down' }, f.bytesDown)
  },
}

let processRegistry: MetricsRegistry | null = null

/** The process's registry (index.ts and the egress gateway set it; null until then, and tests set their own). */
export function setMetricsRegistry(registry: MetricsRegistry | null): void {
  processRegistry = registry
}

export function metricsRegistry(): MetricsRegistry | null {
  return processRegistry
}

/** `log.ts` calls this for every named event. Never throws. */
export function observeLogEvent(event: string, fields: Record<string, unknown>): void {
  const registry = processRegistry
  const handler = EVENT_METRICS[event]
  if (!registry || !handler) return
  try {
    handler(registry, fields)
  } catch {
    // a metric never stops a log line
  }
}

// ---------------------------------------------------------------------------
// The process and its cgroup

export const CGROUP_ROOT = '/sys/fs/cgroup'

/** A cgroup v2 file as a number: null when missing (cgroup v1 host), unreadable, `max` or not a number. */
export function readCgroupNumber(file: string, read: (path: string) => string = p => readFileSync(p, 'utf8')): number | null {
  try {
    const text = read(file).trim()
    if (!/^\d+$/.test(text)) return null
    const value = Number(text)
    return Number.isSafeInteger(value) ? value : null
  } catch {
    return null
  }
}

/** `oom_kill` of `memory.events`, or null. */
export function readOomKills(file: string, read: (path: string) => string = p => readFileSync(p, 'utf8')): number | null {
  try {
    const match = /^oom_kill\s+(\d+)\s*$/m.exec(read(file))
    return match ? Number(match[1]) : null
  } catch {
    return null
  }
}

/**
 * The event loop's lag: a 500 ms timer's lateness, the largest since the last read. `stop` clears the timer (it never
 * keeps the process alive).
 */
export function startEventLoopLag(intervalMs = 500, now: () => number = () => performance.now()): { read(): number; stop(): void } {
  let expected = now() + intervalMs
  let worst = 0
  const timer = setInterval(() => {
    const t = now()
    worst = Math.max(worst, Math.max(0, t - expected))
    expected = t + intervalMs
  }, intervalMs)
  ;(timer as { unref?: () => void }).unref?.()
  return {
    read() {
      const value = worst / 1000
      worst = 0
      return value
    },
    stop: () => clearInterval(timer),
  }
}

export interface ProcessMetricsOptions {
  cgroupRoot?: string
  read?: (path: string) => string
  memoryUsage?: () => { rss: number; heapUsed: number }
}

/** The gauges every runner has: up, memory, cgroup memory and OOM kills. Returns a function that stops the lag timer. */
export function registerProcessMetrics(registry: MetricsRegistry, options: ProcessMetricsOptions = {}): () => void {
  const root = options.cgroupRoot ?? CGROUP_ROOT
  const memory = options.memoryUsage ?? (() => process.memoryUsage())
  const lag = startEventLoopLag()
  registry.gauge('runner_up', () => 1)
  registry.gauge('runner_process_resident_bytes', () => memory().rss)
  registry.gauge('runner_heap_used_bytes', () => memory().heapUsed)
  registry.gauge('runner_event_loop_lag_seconds', () => lag.read())
  registry.gauge('runner_cgroup_memory_bytes', () => readCgroupNumber(`${root}/memory.current`, options.read))
  // A counter the kernel keeps, copied in before each collection
  registry.onCollect(() => {
    const kills = readOomKills(`${root}/memory.events`, options.read)
    if (kills !== null) registry.setTotal('runner_oom_kills_total', undefined, kills)
  })
  return () => lag.stop()
}

/** The RPC namespace of a channel (`sessions:sendMessage` → `sessions`), `other` when it is not one the runner knows. */
export function channelGroupOf(channel: string, known: ReadonlySet<string>): string {
  const colon = channel.indexOf(':')
  const namespace = colon > 0 ? channel.slice(0, colon) : channel
  return known.has(namespace) ? namespace : 'other'
}

/** The namespaces of a channel table (at most 96 are exported; the rest count as `other`). */
export function channelGroups(channels: Iterable<string>, max = 96): Set<string> {
  const out = new Set<string>()
  for (const channel of channels) {
    const colon = channel.indexOf(':')
    const namespace = colon > 0 ? channel.slice(0, colon) : channel
    if (out.size >= max) break
    if (CODE_SHAPED.test(namespace)) out.add(namespace)
  }
  return out
}
