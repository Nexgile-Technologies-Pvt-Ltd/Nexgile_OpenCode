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
 * - `testAccounts` (#793, ADR 0016 option (c)): the digest of the project's `.nexgile/browser.json` a project admin
 *   approved in the project's settings, and the `secret:<key>` values they set there. The runner treats the checkout's
 *   file as approved only when its digest is that one (`computeBrowserProjectDigest`, the desktop's check); before
 *   that it offers only the accounts whose values are not secret (`seed`, `generate`, a plain user name). The values are
 *   typed by the browser only: never in the prompt, a result, a log line or a recording. Sent only when the project has
 *   an approval or a value, so a runner of an earlier release (which refuses the field) is reached only by a project
 *   that set test accounts up.
 * - `program` (DBR-10, docs/specs/lost-programs.md): the turn goes through a program whose source is lost, and records its
 *   screens with the four tools of `SPEC_PROGRAM_TOOLS` in place of the case's two. There is no recording and no final
 *   screenshot. The evidence is a picture of the page at every `record_screen` and `record_try` that was taken
 *   (`shot-<name>.png`, named by `programPictureName`), and `pages.json`: the words of the pages that the browser showed, so
 *   that the platform can tell what the agent named and no page says. The browser opens none of the `blocked` addresses, and
 *   coming to one stops the turn (`production_address`). A runner of an earlier release refuses the field.
 *
 * Pure, browser-safe. Tokens, prompts, test account values and the agent's text are never logged by either side.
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
/** A test account's key (`secret:<key>` in `.nexgile/browser.json`), as the cloud keeps them (RUN-18's limits). */
export const SPEC_TEST_ACCOUNT_KEY_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
/** A test account's value: at most this many bytes of UTF-8 (RUN-18's limit). */
export const SPEC_TEST_ACCOUNT_VALUE_MAX_BYTES = 4 * 1024;
/** Test account values one project keeps at most (RUN-18's limit per workspace). */
export const SPEC_TEST_ACCOUNTS_MAX = 200;
/** The digest a project admin approved: the sha256 (hex) of the parsed file, as `computeBrowserProjectDigest` makes it. */
export const SPEC_TEST_ACCOUNT_DIGEST_PATTERN = /^[0-9a-f]{64}$/;

/** #793: the project's test accounts for one turn, as a project admin set them up in the project's settings. */
export interface SpecTestAccounts {
  /** The file's digest a project admin approved; absent when nobody approved one. */
  approvedDigest?: string;
  /** The `secret:<key>` values, by key; for the browser only. */
  secrets?: Record<string, string>;
}

/** DBR-10: a turn that goes through a program whose source is lost. */
export interface SpecProgramTurn {
  /** Addresses of the real system, as `markedAddress` (`@nexgile/spec-model/program-screens`) reads them. */
  blocked: string[];
}

/** The tools of such a turn: what is known already, a screen, a value that was tried, and a question or a thing to look at. */
export const SPEC_PROGRAM_TOOLS = ['read_program', 'record_screen', 'record_try', 'note_program'] as const;
export const SPEC_PROGRAM_LIMITS = {
  blocked: 3_000,
  blockedChars: SPEC_TEST_EXECUTION_URL_MAX_CHARS,
  /** Pictures of one turn; a screen or a try beyond them has none. */
  pictures: 300,
  /** The words of the pages of one turn, and of one page (characters). */
  pagesChars: 3_000_000,
  pageChars: 100_000,
} as const;
/** The words of the pages of a turn: `SpecProgramPages` as JSON. */
export const SPEC_PROGRAM_PAGES_FILE = 'pages.json';
export interface SpecProgramPages {
  pages: string[];
}
/** The picture that belongs to a `programPictureName`. */
export const specProgramPictureFile = (name: string, format: 'png' | 'jpeg' = 'png'): string => `shot-${name}.${format === 'jpeg' ? 'jpg' : 'png'}`;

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
  /** #793: the approved digest of `.nexgile/browser.json` and the `secret:` values; absent when the project set none. */
  testAccounts?: SpecTestAccounts;
  /** DBR-10: the turn goes through a program whose source is lost; absent for an execution of a test run. */
  program?: SpecProgramTurn;
}

export interface SpecTestExecutionStart {
  /** The run's session; null when no turn runs (the tools were not reachable). */
  sessionId: string | null;
  /** The session already held the run (the turn got `followUp`). */
  continued: boolean;
  toolsReachable: boolean;
}

export type SpecTestExecutionError = 'cost_limit' | 'timeout' | 'canceled' | 'turn_failed' | 'tools_unreachable' | 'browser_unavailable' | 'production_address';

export interface SpecTestExecutionUsage {
  inputTokens: number;
  outputTokens: number;
  /** This turn's cost (a kept session's earlier turns are not counted again). */
  costUsd: number;
  model?: string;
  toolCalls: number;
}

export type SpecTestExecutionEvidenceFormat = SpecTestExecutionRecordingFormat | 'png' | 'jpeg' | 'json';

export interface SpecTestExecutionEvidence {
  /** The file's name in `specs:testExecutionEvidence` (`recording.webm`, `recording-2.gif`, `final-screenshot.png`). */
  name: string;
  kind: 'recording' | 'screenshot' | 'pages';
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
  /** The turn's files, in order: its recordings, then the final screenshot; of a `program` its pictures, then its pages. */
  evidence: SpecTestExecutionEvidence[];
  /** What did not work around the turn, as short codes: `navigate_failed`, `recording_failed`, `screenshot_failed`. */
  warnings?: string[];
  /** `done`: the agent's final text, at most `SPEC_TEST_EXECUTION_TEXT_MAX_CHARS`. */
  text?: string;
}

/** `specs:testAccountsFile(workspaceId, SpecTestAccountsFileRequest)` (#793): the folder the test agent works in. */
export interface SpecTestAccountsFileRequest {
  /** The checkouts folder, as `SpecTestExecutionRequest.workingDirectory` names it. */
  workingDirectory: string;
}

/** Where an account field's value comes from (`invalid`: the file's entry is not a valid ref). */
export const SPEC_TEST_ACCOUNT_SOURCES = ['secret', 'env', 'op', 'vault', 'seed', 'generate', 'literal', 'invalid'] as const;
export type SpecTestAccountSource = (typeof SPEC_TEST_ACCOUNT_SOURCES)[number];
export const SPEC_TEST_ACCOUNT_FIELDS = ['email', 'username', 'password', 'authenticator'] as const;
export const SPEC_TEST_ENVIRONMENT_KINDS = ['local', 'dev', 'staging', 'preview', 'production'] as const;

/** One account field as the file names it: where its value comes from and the name the agent types, never a value. */
export interface SpecTestAccountsFileField {
  field: (typeof SPEC_TEST_ACCOUNT_FIELDS)[number];
  source: SpecTestAccountSource;
  /** The ref as written (`secret:staging-admin`, a plain email or user name); null for an entry that is not valid, which may be a value written by mistake. */
  ref: string | null;
  fillName: string;
}

/** The most `specs:testAccountsFile` answers of each list, and the longest text of each. */
export const SPEC_TEST_ACCOUNTS_FILE_LIMITS = {
  messages: 50,
  messageChars: 500,
  sites: 200,
  siteChars: 300,
  environments: 50,
  accounts: 100,
  refChars: 512,
  commands: 50,
  commandChars: 2_048,
  pathChars: 500,
} as const;

/** `specs:testAccountsFile`'s answer: what the test agent's `.nexgile/browser.json` allows, as a project admin approves it. */
export interface SpecTestAccountsFile {
  /** The connected repository the file is in (`owner/name`), or null when it is not in one. */
  repository: string | null;
  /** The file's path in its repository (or in the checkouts folder). */
  path: string;
  exists: boolean;
  /** The sha256 an approval is bound to (`computeBrowserProjectDigest`); absent when the file allows nothing or is not valid. */
  digest?: string;
  errors: string[];
  warnings: string[];
  sites: string[];
  block: string[];
  environments: Array<{
    name: string;
    kind: (typeof SPEC_TEST_ENVIRONMENT_KINDS)[number];
    url?: string;
    sites: string[];
    accounts: Array<{ name: string; fields: SpecTestAccountsFileField[] }>;
    /** The environment signs in to the site itself (basic auth or a client certificate). */
    siteSignIn: boolean;
  }>;
  /** The start, seed and reset commands and vault commands the file names (shown before an approval; the cloud runs none of them for a test run). */
  commands: string[];
}

interface DescribedFile {
  exists: boolean;
  digest?: string;
  errors: string[];
  warnings: string[];
  sites: string[];
  block: string[];
  environments: Array<{ name: string; kind: string; url?: string; sites: string[]; accounts: Array<{ name: string; fields: Array<{ field: string; ref: string; source: string; fillName: string }> }>; siteSignIn: boolean }>;
  commands: string[];
}

const clip = (list: readonly string[], max: number, chars: number): string[] => list.slice(0, max).map((s) => (s.length > chars ? `${s.slice(0, chars - 1)}…` : s));

/** The answer from a described file (`describeBrowserProjectFile`) and where it is, within the limits. */
export function specTestAccountsFileOf(file: DescribedFile, where: { repository?: string | null; path: string }): SpecTestAccountsFile {
  const L = SPEC_TEST_ACCOUNTS_FILE_LIMITS;
  const kinds: readonly string[] = SPEC_TEST_ENVIRONMENT_KINDS;
  const fields: readonly string[] = SPEC_TEST_ACCOUNT_FIELDS;
  const sources: readonly string[] = SPEC_TEST_ACCOUNT_SOURCES;
  return {
    repository: where.repository ?? null,
    path: clip([where.path], 1, L.pathChars)[0]!,
    exists: file.exists,
    ...(file.digest && SPEC_TEST_ACCOUNT_DIGEST_PATTERN.test(file.digest) ? { digest: file.digest } : {}),
    errors: clip(file.errors, L.messages, L.messageChars),
    warnings: clip(file.warnings, L.messages, L.messageChars),
    sites: clip(file.sites, L.sites, L.siteChars),
    block: clip(file.block, L.sites, L.siteChars),
    environments: file.environments.slice(0, L.environments).filter((e) => kinds.includes(e.kind)).map((e) => ({
      name: e.name,
      kind: e.kind as (typeof SPEC_TEST_ENVIRONMENT_KINDS)[number],
      ...(e.url ? { url: clip([e.url], 1, L.siteChars)[0]! } : {}),
      sites: clip(e.sites, L.sites, L.siteChars),
      accounts: e.accounts.slice(0, L.accounts).map((a) => ({
        name: a.name,
        fields: a.fields.filter((f) => fields.includes(f.field) && sources.includes(f.source)).map((f) => ({
          field: f.field as SpecTestAccountsFileField['field'],
          source: f.source as SpecTestAccountSource,
          // an entry that is not a valid ref may be a password written by mistake: never echoed
          ref: f.source === 'invalid' ? null : clip([f.ref], 1, L.refChars)[0]!,
          fillName: f.fillName,
        })),
      })),
      siteSignIn: e.siteSignIn,
    })),
    commands: clip(file.commands, L.commands, L.commandChars),
  };
}

/** `specs:testAccountsFile`'s question after checking it. */
export function checkSpecTestAccountsFileRequest(value: unknown): SpecTestAccountsFileRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('test accounts file request must be an object');
  const v = value as Record<string, unknown>;
  const extra = Object.keys(v).find((k) => k !== 'workingDirectory');
  if (extra) throw new TypeError(`test accounts file request has an unknown field: ${extra.slice(0, 40)}`);
  if (typeof v.workingDirectory !== 'string' || !v.workingDirectory.startsWith('/') || v.workingDirectory.length > 1000 || v.workingDirectory.includes('\0')) {
    throw new TypeError('workingDirectory must be an absolute path');
  }
  return { workingDirectory: v.workingDirectory };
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
const KNOWN = new Set(['runId', 'executionId', 'prompt', 'followUp', 'environmentUrl', 'mcp', 'fileBugs', 'maxCostUsd', 'timeoutMs', 'workingDirectory', 'recording', 'llmConnection', 'model', 'program', 'idleMs', 'testAccounts']);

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

const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length;

/** `testAccounts` after checking it; throws a `TypeError` naming the first bad field (never a value, nor a key that breaks the rule). */
export function checkSpecTestAccounts(value: unknown): SpecTestAccounts {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('testAccounts must be an object');
  const v = value as Record<string, unknown>;
  const extra = Object.keys(v).find((k) => k !== 'approvedDigest' && k !== 'secrets');
  if (extra) throw new TypeError(`testAccounts has an unknown field: ${extra.slice(0, 40)}`);
  if (v.approvedDigest !== undefined && (typeof v.approvedDigest !== 'string' || !SPEC_TEST_ACCOUNT_DIGEST_PATTERN.test(v.approvedDigest))) {
    throw new TypeError('testAccounts.approvedDigest must be a sha256 digest in lower-case hex');
  }
  let secrets: Record<string, string> | undefined;
  if (v.secrets !== undefined) {
    const s = v.secrets as Record<string, unknown> | null;
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw new TypeError('testAccounts.secrets must be an object');
    const keys = Object.keys(s);
    if (keys.length > SPEC_TEST_ACCOUNTS_MAX) throw new TypeError(`testAccounts.secrets holds at most ${SPEC_TEST_ACCOUNTS_MAX} values`);
    secrets = Object.create(null) as Record<string, string>;
    for (const key of keys) {
      if (!SPEC_TEST_ACCOUNT_KEY_PATTERN.test(key)) throw new TypeError('testAccounts.secrets has a key that is not 1 to 100 letters, digits, ., - or _');
      const item = s[key];
      if (typeof item !== 'string' || !item || utf8Bytes(item) > SPEC_TEST_ACCOUNT_VALUE_MAX_BYTES) throw new TypeError(`testAccounts.secrets.${key} must be 1 to 4,096 bytes`);
      secrets[key] = item;
    }
  }
  return {
    ...(v.approvedDigest !== undefined ? { approvedDigest: v.approvedDigest as string } : {}),
    ...(secrets ? { secrets } : {}),
  };
}

function checkProgramTurn(value: unknown): SpecProgramTurn {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('program must be an object');
  const v = value as Record<string, unknown>;
  const extra = Object.keys(v).find((k) => k !== 'blocked');
  if (extra) throw new TypeError(`program has an unknown field: ${extra.slice(0, 40)}`);
  const L = SPEC_PROGRAM_LIMITS;
  if (!Array.isArray(v.blocked) || v.blocked.length > L.blocked || !v.blocked.every((b) => typeof b === 'string' && b.trim() !== '' && b.length <= L.blockedChars)) {
    throw new TypeError(`program.blocked must be at most ${L.blocked.toLocaleString('en-US')} addresses`);
  }
  return { blocked: v.blocked as string[] };
}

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
  const testAccounts = v.testAccounts !== undefined ? checkSpecTestAccounts(v.testAccounts) : undefined;
  const program = v.program !== undefined ? checkProgramTurn(v.program) : undefined;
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
    ...(testAccounts ? { testAccounts } : {}),
    ...(program ? { program } : {}),
  };
}

const EVIDENCE_NAME = /^(recording(-[2-9])?\.(webm|gif)|final-screenshot\.(png|jpg)|shot-[0-9a-f]{32}\.(png|jpg)|pages\.json)$/;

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
 * untrusted (step 7). A turn that goes through a program (`program`) has its own four in their place.
 */
export function specTestExecutionToolPatterns(options: { fileBugs?: boolean; program?: boolean } = {}): string[] {
  const names = options.program ? SPEC_PROGRAM_TOOLS : ['get_test_case', SPEC_TEST_EXECUTION_RECORD_TOOL, ...(options.fileBugs ? ['file_bug'] : [])];
  return names.map((name) => `(?<=__)${name}$`);
}

/** True for the run's `record_test_result` as the session names it (`mcp__<slug>__record_test_result`). */
export function isSpecTestExecutionRecordTool(toolName: unknown, slug: string): boolean {
  return toolName === `mcp__${slug}__${SPEC_TEST_EXECUTION_RECORD_TOOL}`;
}

/** The content type of an evidence file's format. */
export function specTestEvidenceContentType(format: SpecTestExecutionEvidenceFormat): string {
  return format === 'webm' ? 'video/webm' : format === 'gif' ? 'image/gif' : format === 'png' ? 'image/png' : format === 'json' ? 'application/json' : 'image/jpeg';
}
