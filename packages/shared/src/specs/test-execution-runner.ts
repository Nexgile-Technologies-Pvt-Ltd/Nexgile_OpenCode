/**
 * TST-4 step 3: what platform-api sends a project's agent runner to run one execution of a test run with the agent, and
 * what the runner hands back. The runner's side is `packages/server-core/src/handlers/rpc/spec-test-execution.ts`;
 * platform-api's is TST-4.2's agent run job.
 *
 * - `specs:runTestExecution(workspaceId, SpecTestExecutionRequest)` → `SpecTestExecutionStart`. The runner keeps one
 *   session per run for `idleMs` after its last turn (30 minutes), so the browser keeps its page and sign-ins from one
 *   execution to the next. A new session gets `prompt`, a kept one `followUp`; both are built by platform-api (the case
 *   and the setup notes inside the untrusted tags, step 7), never by the runner. One execution of a run at a time.
 * - The runner first checks that `mcp.url` answers with the token (an MCP `initialize`). When it does not, no turn runs
 *   (the agent could not record a result): the start says `toolsReachable: false` and the result is `tools_unreachable`.
 * - Before the turn the runner opens the session's browser at `environmentUrl` and starts a recording; after it, it
 *   stops the recording and takes a final screenshot. Those files are the result's `evidence`, read in parts with
 *   `specs:testExecutionEvidence` and deleted with `specs:releaseTestExecutionEvidence` (or when the run's session
 *   closes: `specs:closeTestRun`, idle, or a runner restart).
 * - `specs:cancelTestExecution(workspaceId, runId)` → `{ stopped }` stops the run's running turn (its result still
 *   comes, `canceled`, with the evidence so far).
 * - The push `specs:testExecutionFinished(workspaceId, SpecTestExecutionResult)` goes to the connection that asked only.
 *
 * Pure, browser-safe. Tokens, prompts and the agent's text are never logged by either side.
 */

/** A turn stops at this cost (US dollars) at the most. */
export const SPEC_TEST_EXECUTION_MAX_COST_USD_LIMIT = 100;
export const SPEC_TEST_EXECUTION_TIMEOUT_MS_MIN = 1_000;
export const SPEC_TEST_EXECUTION_TIMEOUT_MS_MAX = 3_600_000;
/** The longest prompt the runner accepts (characters): the instructions, the Run tests skill, the case and the notes. */
export const SPEC_TEST_EXECUTION_PROMPT_MAX_CHARS = 200_000;
/** A run's session is kept this long after its last turn by default. */
export const SPEC_TEST_EXECUTION_IDLE_MS = 30 * 60_000;
export const SPEC_TEST_EXECUTION_IDLE_MS_MIN = 1_000;
/** The agent's final text the runner hands back (characters), for a turn that recorded nothing. */
export const SPEC_TEST_EXECUTION_TEXT_MAX_CHARS = 20_000;
/** The largest part of an evidence file one `specs:testExecutionEvidence` call answers (bytes, before base64). */
export const SPEC_TEST_EXECUTION_EVIDENCE_CHUNK_MAX_BYTES = 4 * 1024 * 1024;
/** Recordings one turn hands back at most (the runner's own, and any the agent made itself). */
export const SPEC_TEST_EXECUTION_RECORDINGS_MAX = 5;
/** The longest environment address (characters). */
export const SPEC_TEST_EXECUTION_URL_MAX_CHARS = 2_048;

export type SpecTestExecutionRecordingFormat = 'webm' | 'gif';

export interface SpecTestExecutionRequest {
  runId: string;
  /** The execution this turn runs; the turn's token is bound to it (TST-4.2). */
  executionId: string;
  /** A new session's message. */
  prompt: string;
  /** A kept session's message (the case alone). */
  followUp: string;
  /** Where the test environment is: the browser opens it before the turn. */
  environmentUrl: string;
  /** The Specs MCP server and the turn's short-lived token. */
  mcp: { url: string; token: string };
  /** TST-5: the agent may also call `file_bug` for a Fail (the token binds it to the execution too). */
  fileBugs?: boolean;
  maxCostUsd: number;
  timeoutMs: number;
  /** The checkouts folder (its `.nexgile/browser.json` names the test accounts); absent when the project has none. */
  workingDirectory?: string;
  /** The recording's format; WebM when absent. */
  recording?: SpecTestExecutionRecordingFormat;
  llmConnection?: string;
  model?: string;
  /** How long the run's session is kept after this turn (tests pass a short one). */
  idleMs?: number;
}

export interface SpecTestExecutionStart {
  /** The run's session; null when no turn runs (the tools were not reachable). */
  sessionId: string | null;
  /** The session already held the run (the turn got `followUp`). */
  continued: boolean;
  toolsReachable: boolean;
}

export type SpecTestExecutionError = 'cost_limit' | 'timeout' | 'canceled' | 'turn_failed' | 'tools_unreachable' | 'browser_unavailable';

export interface SpecTestExecutionUsage {
  inputTokens: number;
  outputTokens: number;
  /** This turn's cost (a kept session's earlier turns are not counted again). */
  costUsd: number;
  model?: string;
  toolCalls: number;
}

export type SpecTestExecutionEvidenceFormat = SpecTestExecutionRecordingFormat | 'png' | 'jpeg';

export interface SpecTestExecutionEvidence {
  /** The file's name in `specs:testExecutionEvidence` (`recording.webm`, `recording-2.gif`, `final-screenshot.png`). */
  name: string;
  kind: 'recording' | 'screenshot';
  format: SpecTestExecutionEvidenceFormat;
  contentType: string;
  bytes: number;
}

export interface SpecTestExecutionResult {
  runId: string;
  executionId: string;
  sessionId: string | null;
  kind: 'done' | 'error';
  error?: SpecTestExecutionError;
  /** `error`: a short code, never text from the model, the case or a page. */
  detail?: string;
  /** The agent's `record_test_result` succeeded in this turn. */
  recorded: boolean;
  usage: SpecTestExecutionUsage;
  /** The turn's files, in order: its recordings, then the final screenshot. */
  evidence: SpecTestExecutionEvidence[];
  /** What did not work around the turn, as short codes: `navigate_failed`, `recording_failed`, `screenshot_failed`. */
  warnings?: string[];
  /** `done`: the agent's final text, at most `SPEC_TEST_EXECUTION_TEXT_MAX_CHARS`. */
  text?: string;
}

/** `specs:testExecutionEvidence`'s question. */
export interface SpecTestExecutionEvidenceRead {
  runId: string;
  executionId: string;
  name: string;
  /** Where to start (bytes). */
  offset: number;
  /** The most bytes to answer; `SPEC_TEST_EXECUTION_EVIDENCE_CHUNK_MAX_BYTES` when absent. */
  maxBytes?: number;
}

export interface SpecTestExecutionEvidenceChunk {
  /** Base64 of the bytes from `offset`. */
  data: string;
  offset: number;
  bytes: number;
  totalBytes: number;
  /** The part reached the file's end. */
  done: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KNOWN = new Set(['runId', 'executionId', 'prompt', 'followUp', 'environmentUrl', 'mcp', 'fileBugs', 'maxCostUsd', 'timeoutMs', 'workingDirectory', 'recording', 'llmConnection', 'model', 'idleMs']);

function text(v: unknown, name: string, max: number): string {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new TypeError(`${name} must be 1 to ${max.toLocaleString('en-US')} characters`);
  return v;
}

function httpAddress(v: unknown, name: string): string {
  let url: URL;
  try {
    url = new URL(String(v));
  } catch {
    throw new TypeError(`${name} must be an http(s) address`);
  }
  if (typeof v !== 'string' || (url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || v.length > SPEC_TEST_EXECUTION_URL_MAX_CHARS) {
    throw new TypeError(`${name} must be an http(s) address`);
  }
  return v;
}

const uuid = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !UUID.test(v)) throw new TypeError(`${name} must be a UUID`);
  return v.toLowerCase();
};

/** The request after checking each field; throws a `TypeError` naming the first bad one (never its value). */
export function checkSpecTestExecutionRequest(value: unknown): SpecTestExecutionRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('test execution request must be an object');
  const v = value as Record<string, unknown>;
  const extra = Object.keys(v).find((k) => !KNOWN.has(k));
  if (extra) throw new TypeError(`test execution request has an unknown field: ${extra.slice(0, 40)}`);
  const runId = uuid(v.runId, 'runId');
  const executionId = uuid(v.executionId, 'executionId');
  const prompt = text(v.prompt, 'prompt', SPEC_TEST_EXECUTION_PROMPT_MAX_CHARS);
  const followUp = text(v.followUp, 'followUp', SPEC_TEST_EXECUTION_PROMPT_MAX_CHARS);
  const environmentUrl = httpAddress(v.environmentUrl, 'environmentUrl');
  const m = v.mcp as Record<string, unknown> | null | undefined;
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw new TypeError('mcp must be an object');
  const extraKey = Object.keys(m).find((k) => k !== 'url' && k !== 'token');
  if (extraKey) throw new TypeError(`mcp has an unknown field: ${extraKey.slice(0, 40)}`);
  const mcpUrl = httpAddress(m.url, 'mcp.url');
  if (typeof m.token !== 'string' || !/^[\x21-\x7e]{16,512}$/.test(m.token)) throw new TypeError('mcp.token must be a token');
  if (v.fileBugs !== undefined && typeof v.fileBugs !== 'boolean') throw new TypeError('fileBugs must be true or false');
  if (typeof v.maxCostUsd !== 'number' || !Number.isFinite(v.maxCostUsd) || v.maxCostUsd <= 0 || v.maxCostUsd > SPEC_TEST_EXECUTION_MAX_COST_USD_LIMIT) {
    throw new TypeError('maxCostUsd must be above 0 and at most 100');
  }
  if (typeof v.timeoutMs !== 'number' || !Number.isInteger(v.timeoutMs) || v.timeoutMs < SPEC_TEST_EXECUTION_TIMEOUT_MS_MIN || v.timeoutMs > SPEC_TEST_EXECUTION_TIMEOUT_MS_MAX) {
    throw new TypeError('timeoutMs must be a whole number from 1,000 to 3,600,000');
  }
  if (v.workingDirectory !== undefined && (typeof v.workingDirectory !== 'string' || !v.workingDirectory.startsWith('/') || v.workingDirectory.length > 1000 || v.workingDirectory.includes('\0'))) {
    throw new TypeError('workingDirectory must be an absolute path');
  }
  if (v.recording !== undefined && v.recording !== 'webm' && v.recording !== 'gif') throw new TypeError('recording must be webm or gif');
  for (const name of ['llmConnection', 'model'] as const) {
    const s = v[name];
    if (s !== undefined && (typeof s !== 'string' || !s || s.length > 200)) throw new TypeError(`${name} must be 1 to 200 characters`);
  }
  if (v.idleMs !== undefined && (typeof v.idleMs !== 'number' || !Number.isInteger(v.idleMs) || v.idleMs < SPEC_TEST_EXECUTION_IDLE_MS_MIN || v.idleMs > SPEC_TEST_EXECUTION_IDLE_MS)) {
    throw new TypeError('idleMs must be a whole number from 1,000 to 1,800,000');
  }
  return {
    runId,
    executionId,
    prompt,
    followUp,
    environmentUrl,
    mcp: { url: mcpUrl, token: m.token },
    ...(v.fileBugs !== undefined ? { fileBugs: v.fileBugs } : {}),
    maxCostUsd: v.maxCostUsd,
    timeoutMs: v.timeoutMs,
    ...(v.workingDirectory !== undefined ? { workingDirectory: v.workingDirectory as string } : {}),
    ...(v.recording !== undefined ? { recording: v.recording as SpecTestExecutionRecordingFormat } : {}),
    ...(v.llmConnection !== undefined ? { llmConnection: v.llmConnection as string } : {}),
    ...(v.model !== undefined ? { model: v.model as string } : {}),
    ...(v.idleMs !== undefined ? { idleMs: v.idleMs as number } : {}),
  };
}

const EVIDENCE_NAME = /^(recording(-[2-9])?\.(webm|gif)|final-screenshot\.(png|jpg))$/;

/** `specs:testExecutionEvidence`'s question after checking it; throws a `TypeError` naming the first bad field. */
export function checkSpecTestExecutionEvidenceRead(value: unknown): SpecTestExecutionEvidenceRead {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('evidence read must be an object');
  const v = value as Record<string, unknown>;
  const extra = Object.keys(v).find((k) => !['runId', 'executionId', 'name', 'offset', 'maxBytes'].includes(k));
  if (extra) throw new TypeError(`evidence read has an unknown field: ${extra.slice(0, 40)}`);
  const runId = uuid(v.runId, 'runId');
  const executionId = uuid(v.executionId, 'executionId');
  if (typeof v.name !== 'string' || !EVIDENCE_NAME.test(v.name)) throw new TypeError('name must be an evidence file name');
  if (typeof v.offset !== 'number' || !Number.isSafeInteger(v.offset) || v.offset < 0) throw new TypeError('offset must be a whole number of at least 0');
  if (v.maxBytes !== undefined && (typeof v.maxBytes !== 'number' || !Number.isInteger(v.maxBytes) || v.maxBytes < 1 || v.maxBytes > SPEC_TEST_EXECUTION_EVIDENCE_CHUNK_MAX_BYTES)) {
    throw new TypeError('maxBytes must be a whole number from 1 to 4,194,304');
  }
  return { runId, executionId, name: v.name, offset: v.offset, ...(v.maxBytes !== undefined ? { maxBytes: v.maxBytes as number } : {}) };
}

/** `specs:releaseTestExecutionEvidence`'s question: which execution's files to delete. */
export function checkSpecTestExecutionRef(value: unknown): { runId: string; executionId: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('execution must be an object');
  const v = value as Record<string, unknown>;
  const extra = Object.keys(v).find((k) => k !== 'runId' && k !== 'executionId');
  if (extra) throw new TypeError(`execution has an unknown field: ${extra.slice(0, 40)}`);
  return { runId: uuid(v.runId, 'runId'), executionId: uuid(v.executionId, 'executionId') };
}

/** The value of a `specs:testExecutionFinished` push: `(workspaceId, result)` from a runner, or the result itself; null when it is not one. */
export function specTestExecutionResultOf(value: unknown): SpecTestExecutionResult | null {
  const v = Array.isArray(value) ? value[value.length - 1] : value;
  if (!v || typeof v !== 'object') return null;
  const r = v as Partial<SpecTestExecutionResult>;
  if (typeof r.runId !== 'string' || typeof r.executionId !== 'string' || typeof r.recorded !== 'boolean') return null;
  if (r.kind !== 'done' && r.kind !== 'error') return null;
  if (!Array.isArray(r.evidence) || !r.usage || typeof r.usage !== 'object') return null;
  return r as SpecTestExecutionResult;
}

/**
 * The source a run's session reads the Specs MCP server through, one per run: the id's last 12 hex digits (a UUIDv7's
 * random part).
 */
export function specTestRunSourceSlug(runId: string): string {
  if (!UUID.test(runId)) throw new TypeError('runId must be a UUID');
  return `specs-testrun-${runId.slice(-12).toLowerCase()}`;
}

/** The tool that records the execution's result (TST-4 step 2), the turn's only write unless `fileBugs`. */
export const SPEC_TEST_EXECUTION_RECORD_TOOL = 'record_test_result';

/**
 * The MCP tools a run's session may call, as `permissions.json` `allowedMcpPatterns` of its source (scoped by the app
 * to `mcp__<slug>__`), by exact name: the case (`get_test_case`) and `record_test_result`; TST-5's `file_bug` too when
 * the request asks for it. No other read tool: the turn needs the case alone, and every page the browser reads is
 * untrusted (step 7).
 */
export function specTestExecutionToolPatterns(options: { fileBugs?: boolean } = {}): string[] {
  return ['get_test_case', SPEC_TEST_EXECUTION_RECORD_TOOL, ...(options.fileBugs ? ['file_bug'] : [])].map((name) => `(?<=__)${name}$`);
}

/** True for the run's `record_test_result` as the session names it (`mcp__<slug>__record_test_result`). */
export function isSpecTestExecutionRecordTool(toolName: unknown, slug: string): boolean {
  return toolName === `mcp__${slug}__${SPEC_TEST_EXECUTION_RECORD_TOOL}`;
}

/** The content type of an evidence file's format. */
export function specTestEvidenceContentType(format: SpecTestExecutionEvidenceFormat): string {
  return format === 'webm' ? 'video/webm' : format === 'gif' ? 'image/gif' : format === 'png' ? 'image/png' : 'image/jpeg';
}
