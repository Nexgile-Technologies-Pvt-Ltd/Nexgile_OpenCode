/**
 * The test agent on a project's agent runner (TST-4 steps 1, 3 and 7). platform-api's `specs-agent` service (PLT-15's
 * `callRunner`, the only caller: the cloud table marks these channels `callers: 'platform'`) runs a test run's
 * executions one turn each:
 *
 * - `specs:runTestExecution` (workspaceId, SpecTestExecutionRequest) → `{ sessionId, continued, toolsReachable }`. The
 *   turn runs in a hidden, unattended session in Explore mode (`permissionMode: 'safe'`: the browser and reads, no
 *   commands, no file edits), memory off, in the checkouts folder when the project has repositories (its
 *   `.nexgile/browser.json` names the test accounts). One session per run, kept for `idleMs` (30 minutes) after its
 *   turn, so the browser keeps its page and sign-ins from one execution to the next; one execution of a run at a time.
 *   The browser of a run starts empty, and its cookies and storage go with the run (#1743, `browser/own-storage.ts`).
 * - The Specs tools: the runner first asks `mcp.url` to `initialize` with the token (5 s). When it does not answer, no
 *   turn runs (the agent could not record a result): the start says `toolsReachable: false` and the result is
 *   `tools_unreachable`. Otherwise the run gets one source of its own, `specs-testrun-<the run id's last 12 hex digits>`,
 *   the token stored as its `source_bearer` credential, and a `permissions.json` whose `allowedMcpPatterns` name
 *   `get_test_case` and `record_test_result` (and TST-5's `file_bug` with `fileBugs`) exactly: Explore mode refuses
 *   every other write of the source, and the session's `enabledSourceSlugs` is that slug alone. A kept session's next
 *   turn stores the new token (each execution has its own).
 * - The browser (step 1): every runner starts a headless browser host (RUN-06), and Explore mode always allows
 *   `browser_tool`. Before the turn the runner opens the session's browser at `environmentUrl` and starts a recording
 *   (WebM, or GIF); the agent's own browser calls drive the same browser. After the turn it stops the recording and
 *   takes a final screenshot, and moves both (with any recording the agent made itself in the turn) out of the
 *   browser's step files into the execution's evidence folder. A runner without a browser refuses the call; a browser
 *   that cannot open (switched off, shutting down) ends the execution `browser_unavailable`.
 * - Limits: the session's cost is read every 2 seconds; at `maxCostUsd` (this turn's cost), at `timeoutMs` (counted
 *   from the call, the browser's setup included), or on `specs:cancelTestExecution`, the turn is stopped. The recording
 *   so far and the screenshot are still handed back.
 * - `specs:testExecutionFinished` (workspaceId, SpecTestExecutionResult) goes to the connection that asked only.
 *   `specs:testExecutionEvidence` reads an evidence file in parts (base64, at most 4 MiB each);
 *   `specs:releaseTestExecutionEvidence` deletes an execution's files once platform-api stored them. Files nobody
 *   released are deleted after `idleMs`, when the run closes, or at the first call after the runner restarted.
 * - `specs:closeTestRun` ends the run's session now: its turn stopped, the session, its browser and step files, the
 *   source, the credential and the run's evidence deleted. A session whose turn failed is replaced at the next call.
 * - Prompt safety (step 7): both messages are built by platform-api with the case and the setup notes inside the
 *   untrusted tags; the runner adds nothing to them. Pages the browser reads reach the agent as tool results.
 * - Test accounts (#793, ADR 0016 option (c)): before each turn the session gets the request's `testAccounts`
 *   (server-core's `setProjectTestAccounts`), replacing the last turn's: the checkouts' `.nexgile/browser.json` counts as
 *   approved only while its digest is the one a project admin approved, `secret:` values are the ones the admin set,
 *   and before that approval only accounts whose values are not secret are typed. The values stay in this process's
 *   memory for the session and go with it when it closes; never in a file, a log line, the prompt or a result.
 * - A program whose source is lost (`program`, DBR-10): the source's tools are `SPEC_PROGRAM_TOOLS`, the browser opens none of
 *   the addresses of the real system and coming to one stops the turn (`browser/real-system.ts`), and in place of the
 *   recording and the final screenshot the turn hands back the pictures and the words of its pages (`program-pages.ts`).
 *
 * Logs carry the run id, execution id, session id, outcome, duration and cost; never a prompt, a token, the agent's
 * text or an address.
 */
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { setSessionUnwatched, setSessionVerbatim } from '@nexgile/shared/agent'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import {
  checkSpecTestExecutionEvidenceRead,
  checkSpecTestExecutionRef,
  checkSpecTestExecutionRequest,
  isSpecTestExecutionRecordTool,
  SPEC_PROGRAM_PAGES_FILE,
  specProgramPictureFile,
  SPEC_TEST_EXECUTION_EVIDENCE_CHUNK_MAX_BYTES,
  SPEC_TEST_EXECUTION_IDLE_MS,
  SPEC_TEST_EXECUTION_RECORDINGS_MAX,
  SPEC_TEST_EXECUTION_TEXT_MAX_CHARS,
  specTestEvidenceContentType,
  specTestExecutionToolPatterns,
  specTestRunSourceSlug,
  type SpecProgramPages,
  type SpecTestExecutionError,
  type SpecTestExecutionEvidence,
  type SpecTestExecutionEvidenceChunk,
  type SpecTestExecutionRequest,
  type SpecTestExecutionResult,
  type SpecTestExecutionStart,
  type SpecTestExecutionUsage,
} from '@nexgile/shared/specs/test-execution-runner'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import { keepBrowserStorageToSession } from '@nexgile/server-core/browser/own-storage'
import { clearRealSystem, guardRealSystem } from '@nexgile/server-core/browser/real-system'
import { clearProjectTestAccounts, setProjectTestAccounts } from '@nexgile/server-core/browser/typed-secrets'
import type { IBrowserPaneManager } from '../browser-pane-manager-interface'
import type { HandlerDeps } from '../handler-deps'
import type { ISessionManager } from '../session-manager-interface'
import { ProgramPages, type ProgramBrowser } from './program-pages'
import { SPEC_AGENT_BUDGET_ENDED, SPEC_AGENT_MISTAKES } from '@nexgile/shared/specs/agent-chat-runner'
import { personBehind } from '../message-author'
import { specsWork } from '../../sessions/session-manager/turn-persons'
import { keepSpecAgentSessionApart, SPEC_AGENT_SESSION_NAMES, sweepSpecAgentSessions } from './spec-agent-sessions'
import { makeSpecsMcpSource, probeSpecsMcp, removeSpecsMcpSource, saveSpecsMcpToken, SPECS_MCP_PROBE_MS, sweepSpecsMcpSources, type McpProbe } from './specs-mcp-source'
import { TurnEndedAtBudget, TurnEndedAtMistakes, waitForTurnReply } from './tasks'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.specs.RUN_TEST_EXECUTION,
  RPC_CHANNELS.specs.CANCEL_TEST_EXECUTION,
  RPC_CHANNELS.specs.TEST_EXECUTION_EVIDENCE,
  RPC_CHANNELS.specs.RELEASE_TEST_EXECUTION_EVIDENCE,
  RPC_CHANNELS.specs.CLOSE_TEST_RUN,
] as const

/** How often the running session's cost is read. */
export const TEST_EXECUTION_COST_POLL_MS = 2_000
/** How long one browser step around the turn (open, address, recording, screenshot) may take. */
export const TEST_EXECUTION_BROWSER_STEP_MS = 30_000
/** Where the evidence of each execution waits for platform-api: the runner's own folder, never the project's. */
export const TEST_EXECUTION_EVIDENCE_ROOT = join(CONFIG_DIR, 'specs', 'test-evidence')
/** Extra time `waitForTurnReply` gives a turn after `timeoutMs` (the turn's own timer stops it first). */
const WAIT_GRACE_MS = 10_000
const SOURCE_PREFIX = 'specs-testrun-'
const TAG = 'SPECS_TEST_EXECUTION'

type RunSessions = Pick<ISessionManager, 'createSession' | 'sendMessage' | 'cancelProcessing' | 'deleteSession' | 'getSessions' | 'getSessionSnapshot' | 'onSessionComplete' | 'onSessionActivity' | 'setWork'>
/** What the runner asks of the browser host (`@nexgile/browser-host`'s manager on the cloud runner). */
export type TestExecutionBrowser = Pick<IBrowserPaneManager, 'createForSessionAsync' | 'navigate' | 'screenshot' | 'browserRecordingAsync' | 'destroyForSession'> & Partial<ProgramBrowser>

export interface SpecTestExecutionHandlerOptions {
  /** Cost read interval; tests pass a short one. */
  pollMs?: number
  now?: () => number
  probe?: McpProbe
  /** The browser host; `deps.browserPaneManager` when absent. */
  browser?: TestExecutionBrowser | null
  evidenceRoot?: string
  browserStepMs?: number
}

type StopReason = Exclude<SpecTestExecutionError, 'turn_failed' | 'tools_unreachable' | 'browser_unavailable'>

interface RunningExecution {
  executionId: string
  start: SpecTestExecutionStart
  stop(reason: StopReason): Promise<void>
}

interface KeptRun {
  runId: string
  workspaceRoot: string
  sessionId: string
  slug: string
  fileBugs: boolean
  program: boolean
  idle: ReturnType<typeof setTimeout> | null
  running: RunningExecution | null
  /** `specs:closeTestRun` came while a turn ran: close once it ends. */
  closing: boolean
}

interface HeldEvidence {
  runId: string
  executionId: string
  dir: string
  files: Map<string, { path: string; item: SpecTestExecutionEvidence }>
  expiry: ReturnType<typeof setTimeout>
}

/** Runs whose session this runner keeps, by run id (one registration per server). */
let keptRuns: ReadonlyMap<string, KeptRun> | null = null
let heldEvidence: ReadonlyMap<string, HeldEvidence> | null = null

/** RUN-08 and tests: runs whose session is kept now, how many run a turn, and executions whose files wait. */
export function specTestExecutionSessions(): { kept: number; running: number; evidence: number } {
  const all = [...(keptRuns?.values() ?? [])]
  return { kept: all.length, running: all.filter((r) => r.running).length, evidence: heldEvidence?.size ?? 0 }
}

/** A short code for a failed turn, never the error's text (which may quote the model, a page or a provider). */
function failureDetail(err: unknown): string {
  if (err instanceof TurnEndedAtBudget) return SPEC_AGENT_BUDGET_ENDED
  if (err instanceof TurnEndedAtMistakes) return SPEC_AGENT_MISTAKES
  const message = err instanceof Error ? err.message : ''
  if (/stalled/i.test(message)) return 'turn_stalled'
  if (/timed out/i.test(message)) return 'turn_timeout'
  if (/stopped/i.test(message)) return 'turn_stopped'
  return 'turn_error'
}

const errName = (err: unknown) => (err instanceof Error ? err.name : 'error')

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('browser step timed out')), ms)
    timer.unref?.()
    promise.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (err: unknown) => { clearTimeout(timer); reject(err) },
    )
  })
}

/** Moves a file (a copy and a delete across devices). */
function moveFile(from: string, to: string): void {
  try {
    renameSync(from, to)
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'EXDEV') throw err
    copyFileSync(from, to)
    unlinkSync(from)
  }
}

const RECORDING_FILE = /\.(webm|gif)$/i
const evidenceKey = (runId: string, executionId: string) => `${runId}/${executionId}`

export function registerSpecTestExecutionHandlers(server: RpcServer, deps: HandlerDeps, options: SpecTestExecutionHandlerOptions = {}): void {
  const log = deps.platform.logger
  const sessions = deps.sessionManager as RunSessions
  const browser: TestExecutionBrowser | null = options.browser !== undefined ? options.browser : (deps.browserPaneManager ?? null)
  const pollMs = options.pollMs ?? TEST_EXECUTION_COST_POLL_MS
  const now = options.now ?? Date.now
  const probe = options.probe ?? probeSpecsMcp
  const evidenceRoot = options.evidenceRoot ?? TEST_EXECUTION_EVIDENCE_ROOT
  const stepMs = options.browserStepMs ?? TEST_EXECUTION_BROWSER_STEP_MS
  const runs = new Map<string, KeptRun>()
  keptRuns = runs
  const evidence = new Map<string, HeldEvidence>()
  heldEvidence = evidence
  /** Turns being set up (the probe, the source, the session), by run id. */
  const starting = new Map<string, { executionId: string; promise: Promise<SpecTestExecutionStart> }>()
  /** Runs canceled (or closed) while their turn was set up: no turn runs for them. */
  const canceledWhileStarting = new Set<string>()
  /** Workspace folders whose leftover run sources were removed; the evidence folder is swept once per process. */
  const swept = new Set<string>()
  let evidenceSwept = false

  // ── the run's source and session ─────────────────────────────────────────

  const removeSource = (root: string, slug: string) => removeSpecsMcpSource(root, slug, log, TAG)

  async function sweep(root: string, engineWorkspaceId: string): Promise<void> {
    if (!evidenceSwept) {
      evidenceSwept = true
      // a runner that stopped left its unreleased files: nobody can read them now
      try {
        for (const entry of existsSync(evidenceRoot) ? readdirSync(evidenceRoot, { withFileTypes: true }) : []) {
          if (entry.isDirectory() && ![...evidence.values()].some((e) => e.runId === entry.name)) rmSync(join(evidenceRoot, entry.name), { recursive: true, force: true })
        }
      } catch (err) {
        log.warn(`${TAG}: leftover evidence not removed: ${errName(err)}`)
      }
    }
    if (swept.has(root)) return
    swept.add(root)
    const inUse = (name: string) => [...runs.values()].some((r) => r.slug === name) || [...starting.keys()].some((id) => specTestRunSourceSlug(id) === name)
    const kept = (sessionId: string) => [...runs.values()].some((r) => r.sessionId === sessionId)
    await sweepSpecAgentSessions(sessions, engineWorkspaceId, [SPEC_AGENT_SESSION_NAMES.testRun, SPEC_AGENT_SESSION_NAMES.program], kept, log, TAG)
    await sweepSpecsMcpSources(root, SOURCE_PREFIX, inUse, log, TAG)
  }

  const makeSource = (root: string, slug: string, mcp: { url: string; token: string }, of: { fileBugs: boolean; program: boolean }) =>
    makeSpecsMcpSource(root, slug, mcp, { name: of.program ? 'Specs (Program without source)' : 'Specs (Run tests)', icon: '🧪', patterns: specTestExecutionToolPatterns(of) }, now(), log, TAG)

  /** Deletes an execution's evidence folder (released, expired, replaced, or its run closed). */
  function dropEvidence(key: string): boolean {
    const held = evidence.get(key)
    if (!held) return false
    clearTimeout(held.expiry)
    evidence.delete(key)
    try {
      rmSync(held.dir, { recursive: true, force: true })
      const runDir = dirname(held.dir)
      if (existsSync(runDir) && readdirSync(runDir).length === 0) rmSync(runDir, { recursive: true, force: true })
    } catch (err) {
      log.warn(`${TAG}: run ${held.runId} execution ${held.executionId} evidence not removed: ${errName(err)}`)
    }
    return true
  }

  function dropRunEvidence(runId: string): void {
    for (const held of [...evidence.values()]) if (held.runId === runId) dropEvidence(evidenceKey(held.runId, held.executionId))
    rmSync(join(evidenceRoot, runId), { recursive: true, force: true })
  }

  /** Removes a kept run's session, its browser, its source and, unless the session is only replaced, its evidence. */
  async function close(kept: KeptRun, why: 'idle' | 'failed' | 'replaced' | 'closed'): Promise<void> {
    if (kept.idle) clearTimeout(kept.idle)
    kept.idle = null
    if (runs.get(kept.runId) === kept) runs.delete(kept.runId)
    // #793: the test account values the platform sent go with the session
    clearProjectTestAccounts(kept.sessionId)
    clearRealSystem(kept.sessionId)
    setSessionUnwatched(kept.sessionId, false)
    setSessionVerbatim(kept.sessionId, false)
    keepBrowserStorageToSession(kept.sessionId, false)
    try {
      // the browser, its recordings and its step files (screenshots of pages, traces) go with the session
      browser?.destroyForSession(kept.sessionId)
    } catch (err) {
      log.warn(`${TAG}: run ${kept.runId} browser not closed: ${errName(err)}`)
    }
    try {
      await sessions.deleteSession(kept.sessionId)
    } catch (err) {
      log.warn(`${TAG}: run ${kept.runId} session ${kept.sessionId} not deleted: ${errName(err)}`)
    }
    keepSpecAgentSessionApart(kept.sessionId, false)
    try {
      await removeSource(kept.workspaceRoot, kept.slug)
    } catch (err) {
      log.warn(`${TAG}: run ${kept.runId} source not removed: ${errName(err)}`)
    }
    if (why === 'idle' || why === 'closed') dropRunEvidence(kept.runId)
    log.info(`${TAG}: run ${kept.runId} session ${kept.sessionId} closed (${why})`)
  }

  function keepIdle(kept: KeptRun, idleMs: number): void {
    if (kept.idle) clearTimeout(kept.idle)
    kept.idle = setTimeout(() => {
      if (kept.running) return
      void close(kept, 'idle')
    }, idleMs)
    kept.idle.unref?.()
  }

  // ── a turn ────────────────────────────────────────────────────────────────

  server.handle(RPC_CHANNELS.specs.RUN_TEST_EXECUTION, async (ctx, workspaceId: string, raw: unknown): Promise<SpecTestExecutionStart> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const req = checkSpecTestExecutionRequest(raw)
    if (!browser) throw new Error('This runner has no browser, so it cannot run a test execution.')
    const running = runs.get(req.runId)?.running
    if (running) {
      // platform-api delivers at least once: the same execution again is the same turn
      if (running.executionId === req.executionId) return running.start
      throw new Error('An execution of this run is still running.')
    }
    const pending = starting.get(req.runId)
    if (pending) {
      if (pending.executionId === req.executionId) return pending.promise
      throw new Error('An execution of this run is still running.')
    }
    if (req.workingDirectory && !(existsSync(req.workingDirectory) && statSync(req.workingDirectory).isDirectory())) {
      throw new Error('The run\'s working directory does not exist on this runner.')
    }
    canceledWhileStarting.delete(req.runId)
    const promise = startTurn(ctx.clientId, workspace.id, workspace.rootPath, workspaceId, req, browser, personBehind(ctx.principal))
    starting.set(req.runId, { executionId: req.executionId, promise })
    try {
      return await promise
    } finally {
      starting.delete(req.runId)
      canceledWhileStarting.delete(req.runId)
    }
  })

  function pushResult(clientId: string, workspaceId: string, result: SpecTestExecutionResult): void {
    try {
      pushTyped(server, RPC_CHANNELS.specs.TEST_EXECUTION_FINISHED, { to: 'client', clientId }, workspaceId, result)
    } catch (err) {
      log.warn(`${TAG}: run ${result.runId} execution ${result.executionId} result not delivered: ${errName(err)}`)
    }
  }

  const noUsage = (): SpecTestExecutionUsage => ({ inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 0 })

  async function startTurn(clientId: string, engineWorkspaceId: string, root: string, workspaceId: string, req: SpecTestExecutionRequest, browserHost: TestExecutionBrowser, askedBy: string | undefined): Promise<SpecTestExecutionStart> {
    await sweep(root, engineWorkspaceId)
    const reachable = await probe(req.mcp, SPECS_MCP_PROBE_MS)
    const canceled = () => new Error('The test execution was canceled before it started.')
    if (canceledWhileStarting.has(req.runId)) throw canceled()
    if (!reachable) {
      log.info(`${TAG}: run ${req.runId} execution ${req.executionId} not started: the Specs tools did not answer`)
      // after the answer to this call: platform-api waits for the result either way
      setTimeout(() => pushResult(clientId, workspaceId, {
        runId: req.runId, executionId: req.executionId, sessionId: null, kind: 'error', error: 'tools_unreachable', recorded: false, usage: noUsage(), evidence: [],
      }), 0)
      return { sessionId: null, continued: false, toolsReachable: false }
    }

    const fileBugs = req.fileBugs === true
    const program = req.program !== undefined
    let kept = runs.get(req.runId)
    let continued = false
    if (kept && kept.workspaceRoot === root && kept.fileBugs === fileBugs && kept.program === program) {
      if (kept.idle) clearTimeout(kept.idle)
      kept.idle = null
      // this execution's token replaces the last one's (revoked when that turn ended); the MCP connection reconnects
      await saveSpecsMcpToken(root, kept.slug, req.mcp.token)
      continued = true
    } else {
      if (kept) await close(kept, 'replaced')
      const slug = specTestRunSourceSlug(req.runId)
      await makeSource(root, slug, req.mcp, { fileBugs, program })
      let session: { id: string }
      try {
        session = await sessions.createSession(
          engineWorkspaceId,
          {
            name: `${program ? SPEC_AGENT_SESSION_NAMES.program : SPEC_AGENT_SESSION_NAMES.testRun}${req.runId}`,
            hidden: true,
            unattended: true,
            permissionMode: 'safe',
            enabledSourceSlugs: [slug],
            memoryEnabled: false,
            workingDirectory: req.workingDirectory ?? 'none',
            ...(req.llmConnection ? { llmConnection: req.llmConnection } : {}),
            ...(req.model ? { model: req.model } : {}),
          },
          { emitCreatedEvent: false },
        )
      } catch (err) {
        await removeSource(root, slug).catch(() => {})
        throw err
      }
      // nobody watches the turn: the app's own question tools are not offered
      setSessionUnwatched(session.id, true)
      // what other people asked and read on this machine is not this run's to read
      keepSpecAgentSessionApart(session.id, true)
      // AGT-4: the platform writes every message: its `[file:…]` markers reach the model as written
      setSessionVerbatim(session.id, true)
      // #1743: no sign-in and no basket of an earlier run, and none of this one for a later run
      keepBrowserStorageToSession(session.id, true)
      kept = { runId: req.runId, workspaceRoot: root, sessionId: session.id, slug, fileBugs, program, idle: null, running: null, closing: false }
      runs.set(req.runId, kept)
    }
    if (canceledWhileStarting.has(req.runId)) {
      keepIdle(kept, req.idleMs ?? SPEC_TEST_EXECUTION_IDLE_MS)
      throw canceled()
    }
    // #793: this turn's approval and values (a project admin may have approved, changed or removed them since the last)
    setProjectTestAccounts(kept.sessionId, req.testAccounts)
    sessions.setWork?.(kept.sessionId, specsWork(askedBy))
    return runTurn(clientId, engineWorkspaceId, workspaceId, kept, req, continued, browserHost)
  }

  function runTurn(
    clientId: string,
    engineWorkspaceId: string,
    workspaceId: string,
    kept: KeptRun,
    req: SpecTestExecutionRequest,
    continued: boolean,
    browserHost: TestExecutionBrowser,
  ): SpecTestExecutionStart {
    const { sessionId } = kept
    const start: SpecTestExecutionStart = { sessionId, continued, toolsReachable: true }
    const message = continued ? req.followUp : req.prompt
    const before = sessions.getSessionSnapshot(sessionId)?.tokenUsage
    const base = { inputTokens: before?.inputTokens ?? 0, outputTokens: before?.outputTokens ?? 0, costUsd: before?.costUsd ?? 0 }
    const costNow = () => Math.max(0, (sessions.getSessionSnapshot(sessionId)?.tokenUsage?.costUsd ?? 0) - base.costUsd)
    const started = now()
    const key = evidenceKey(req.runId, req.executionId)
    const idleMs = req.idleMs ?? SPEC_TEST_EXECUTION_IDLE_MS

    let toolCalls = 0
    let recorded = false
    let pages: ProgramPages | null = null
    const offActivity = sessions.onSessionActivity(sessionId, (event) => {
      const e = (event ?? {}) as { type?: string; parentToolUseId?: unknown; toolName?: unknown; isError?: unknown }
      if (e.type === 'tool_start') toolCalls++
      else if (e.type === 'tool_result' && !e.parentToolUseId && isSpecTestExecutionRecordTool(e.toolName, kept.slug) && e.isError !== true) recorded = true
      pages?.on(event)
    })

    let stopReason: StopReason | null = null
    let turnStarted = false
    const stop = async (reason: StopReason) => {
      if (stopReason) return
      stopReason = reason
      // before the turn started there is nothing to stop: the turn is not sent
      if (!turnStarted) return
      try {
        await sessions.cancelProcessing(sessionId, true)
      } catch (err) {
        log.warn(`${TAG}: run ${req.runId} could not stop session ${sessionId}: ${errName(err)}`)
      }
    }
    kept.running = { executionId: req.executionId, start, stop }
    if (req.program) guardRealSystem(sessionId, req.program.blocked, () => void stop('production_address'))
    log.info(`${TAG}: run ${req.runId} execution ${req.executionId} started in session ${sessionId} (${continued ? 'kept session' : 'new session'})`)

    const poll = setInterval(() => {
      if (costNow() >= req.maxCostUsd) void stop('cost_limit')
    }, pollMs)
    const deadline = setTimeout(() => void stop('timeout'), req.timeoutMs)

    void (async () => {
      const warnings: string[] = []
      let browserId: string | null = null
      let browserFailed = false
      let recording = false
      // the files of this execution: an earlier hand-back of the same execution is replaced
      dropEvidence(key)
      const dir = join(evidenceRoot, req.runId, req.executionId)
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dir, { recursive: true })
      // files the browser saves from now on are this turn's (a second of slack for coarse file times)
      const filesSince = Date.now() - 1_000

      // ── the browser, before the turn ──
      try {
        browserId = await withTimeout(browserHost.createForSessionAsync(sessionId, { workspaceId: engineWorkspaceId }), stepMs)
      } catch (err) {
        browserFailed = true
        log.warn(`${TAG}: run ${req.runId} execution ${req.executionId} browser did not open: ${errName(err)}`)
      }
      if (browserId && !stopReason) {
        try {
          await withTimeout(browserHost.navigate(browserId, req.environmentUrl), stepMs)
        } catch {
          // the agent sees the page as it is (an error page, a blocked host) and records Blocked with the reason
          warnings.push('navigate_failed')
        }
      }
      if (browserId && req.program) {
        const { evaluate, pageCardsAsync } = browserHost
        if (evaluate && pageCardsAsync) {
          pages = new ProgramPages({ evaluate: evaluate.bind(browserHost), pageCardsAsync: pageCardsAsync.bind(browserHost), screenshot: browserHost.screenshot.bind(browserHost) }, sessionId, browserId, kept.slug)
          pages.read()
        }
      } else if (browserId && !stopReason) {
        try {
          await withTimeout(browserHost.browserRecordingAsync(sessionId, undefined, { op: 'start', format: req.recording ?? 'webm', name: 'test-execution' }), stepMs)
          recording = true
        } catch {
          warnings.push('recording_failed')
        }
      }

      // ── the turn ──
      let reply: string | undefined
      let failure: unknown
      if (!browserFailed && !stopReason) {
        turnStarted = true
        try {
          reply = await waitForTurnReply(sessions, sessionId, () => sessions.sendMessage(sessionId, message), {
            idleMs: req.timeoutMs + WAIT_GRACE_MS,
            maxMs: req.timeoutMs + WAIT_GRACE_MS,
            mayGoOn: () => !stopReason,
          })
        } catch (err) {
          failure = err
        }
      }
      clearInterval(poll)
      clearTimeout(deadline)
      offActivity()

      // ── the evidence, after the turn ──
      let recordingPath: string | null = null
      if (recording) {
        try {
          const stopped = await withTimeout(browserHost.browserRecordingAsync(sessionId, undefined, { op: 'stop' }), stepMs)
          if (stopped.artifact?.kind === 'recording') recordingPath = stopped.artifact.path
        } catch {
          warnings.push('recording_failed')
        }
      }
      let shot: Awaited<ReturnType<TestExecutionBrowser['screenshot']>> | null = null
      if (browserId && !req.program) {
        try {
          shot = await withTimeout(browserHost.screenshot(browserId, { name: 'final-screenshot', format: 'png' }), stepMs)
        } catch {
          warnings.push('screenshot_failed')
        }
      }
      const files = new Map<string, { path: string; item: SpecTestExecutionEvidence }>()
      try {
        if (pages) await collectPages(dir, pages, files)
        else collectEvidence(dir, filesSince, recordingPath, shot, files)
      } catch (err) {
        warnings.push('evidence_failed')
        log.warn(`${TAG}: run ${req.runId} execution ${req.executionId} evidence not collected: ${errName(err)}`)
      }
      if (files.size > 0) {
        const expiry = setTimeout(() => dropEvidence(key), idleMs)
        expiry.unref?.()
        evidence.set(key, { runId: req.runId, executionId: req.executionId, dir, files, expiry })
      } else {
        rmSync(dir, { recursive: true, force: true })
      }

      // ── the result ──
      const snapshot = sessions.getSessionSnapshot(sessionId)
      const t = snapshot?.tokenUsage
      const model = snapshot?.model ?? req.model
      const usage: SpecTestExecutionUsage = {
        inputTokens: Math.max(0, (t?.inputTokens ?? 0) - base.inputTokens),
        outputTokens: Math.max(0, (t?.outputTokens ?? 0) - base.outputTokens),
        costUsd: costNow(),
        ...(model ? { model } : {}),
        toolCalls,
      }
      if (!stopReason && !browserFailed && usage.costUsd >= req.maxCostUsd) stopReason = 'cost_limit'
      const reason = stopReason as StopReason | null
      const common = { runId: req.runId, executionId: req.executionId, sessionId, recorded, usage, evidence: [...files.values()].map((f) => f.item), ...(warnings.length > 0 ? { warnings } : {}) }
      let failed = false
      let result: SpecTestExecutionResult
      if (browserFailed) {
        failed = true
        result = { ...common, kind: 'error', error: 'browser_unavailable' }
      } else if (reason) {
        result = { ...common, kind: 'error', error: reason }
      } else if (reply === undefined || failure !== undefined) {
        failed = true
        result = { ...common, kind: 'error', error: 'turn_failed', detail: failureDetail(failure) }
      } else {
        result = { ...common, kind: 'done', text: reply.slice(0, SPEC_TEST_EXECUTION_TEXT_MAX_CHARS) }
      }
      kept.running = null
      pushResult(clientId, workspaceId, result)
      log.info(
        `${TAG}: run ${req.runId} execution ${req.executionId} ${result.kind === 'done' ? 'ended' : `ended ${result.error}`} after ${Math.round((now() - started) / 1000)} s, cost ${usage.costUsd.toFixed(4)} USD, ${toolCalls} tool calls, ${recorded ? 'result recorded' : 'no result recorded'}, ${files.size} evidence files${warnings.length > 0 ? ` (${warnings.join(', ')})` : ''}`,
      )
      if (kept.closing) await close(kept, 'closed')
      // a session whose turn or browser broke is not used again (its files stay until released); any other is kept
      else if (failed) await close(kept, 'failed')
      else keepIdle(kept, idleMs)
    })()

    return start
  }

  /**
   * Moves the turn's recordings and final screenshot into `dir`. The browser keeps a session's step files in
   * `<artifacts>/<session>/recordings` and `…/screenshots` (browser-host's `stepArtifactDir`): the stopped recording's
   * own folder, or the named screenshot's sibling, is where the agent's own recordings of the turn are too.
   */
  function collectEvidence(
    dir: string,
    since: number,
    recordingPath: string | null,
    shot: Awaited<ReturnType<TestExecutionBrowser['screenshot']>> | null,
    files: Map<string, { path: string; item: SpecTestExecutionEvidence }>,
  ): void {
    const savedShot = shot?.savedPaths?.[0] ?? null
    const recordingsDir = recordingPath ? dirname(recordingPath) : savedShot ? join(dirname(dirname(savedShot)), 'recordings') : null
    const found = new Set<string>(recordingPath && existsSync(recordingPath) ? [recordingPath] : [])
    if (recordingsDir && existsSync(recordingsDir)) {
      for (const name of readdirSync(recordingsDir)) {
        const path = join(recordingsDir, name)
        if (!RECORDING_FILE.test(name)) continue
        const stat = statSync(path, { throwIfNoEntry: false })
        if (stat?.isFile() && stat.mtimeMs >= since) found.add(path)
      }
    }
    const ordered = [...found].sort((a, b) => (a === recordingPath ? -1 : b === recordingPath ? 1 : statSync(a).mtimeMs - statSync(b).mtimeMs))
    ordered.forEach((path, i) => {
      const sidecar = `${path}.json`
      if (i >= SPEC_TEST_EXECUTION_RECORDINGS_MAX) {
        // more than the turn hands back: not kept with the session's step files either
        rmSync(path, { force: true })
        rmSync(sidecar, { force: true })
        return
      }
      const format = /\.gif$/i.test(path) ? 'gif' : 'webm'
      const name = `recording${i === 0 ? '' : `-${i + 1}`}.${format}`
      const target = join(dir, name)
      moveFile(path, target)
      // the chapters and captions file stays out: only the recording is evidence
      rmSync(sidecar, { force: true })
      files.set(name, { path: target, item: { name, kind: 'recording', format, contentType: specTestEvidenceContentType(format), bytes: statSync(target).size } })
    })
    if (shot) {
      const format = shot.imageFormat === 'jpeg' ? 'jpeg' : 'png'
      const name = `final-screenshot.${format === 'jpeg' ? 'jpg' : 'png'}`
      const target = join(dir, name)
      if (savedShot && existsSync(savedShot)) moveFile(savedShot, target)
      else writeFileSync(target, shot.imageBuffer)
      for (const extra of shot.savedPaths?.slice(1) ?? []) rmSync(extra, { force: true })
      files.set(name, { path: target, item: { name, kind: 'screenshot', format, contentType: specTestEvidenceContentType(format), bytes: statSync(target).size } })
    }
  }

  /** The pictures of a program's screens and tries, and the words of its pages, as files of the evidence. */
  async function collectPages(dir: string, of: ProgramPages, files: Map<string, { path: string; item: SpecTestExecutionEvidence }>): Promise<void> {
    const { pages, pictures } = await of.done()
    const add = (name: string, kind: SpecTestExecutionEvidence['kind'], format: SpecTestExecutionEvidence['format'], data: Buffer) => {
      const path = join(dir, name)
      writeFileSync(path, data)
      files.set(name, { path, item: { name, kind, format, contentType: specTestEvidenceContentType(format), bytes: data.length } })
    }
    for (const p of pictures) add(specProgramPictureFile(p.name, p.format), 'screenshot', p.format, p.buffer)
    add(SPEC_PROGRAM_PAGES_FILE, 'pages', 'json', Buffer.from(JSON.stringify({ pages } satisfies SpecProgramPages)))
  }

  // ── stop, evidence, release, close ─────────────────────────────────────────

  const runIdOf = (value: unknown): string => {
    if (typeof value !== 'string' || value.length > 100) throw new TypeError('runId must be a string')
    return value.toLowerCase()
  }

  server.handle(RPC_CHANNELS.specs.CANCEL_TEST_EXECUTION, async (_ctx, workspaceId: string, runId: unknown): Promise<{ stopped: boolean }> => {
    if (!getWorkspaceByNameOrId(workspaceId)) throw new Error(`Workspace not found: ${workspaceId}`)
    const id = runIdOf(runId)
    const running = runs.get(id)?.running
    if (running) {
      await running.stop('canceled')
      log.info(`${TAG}: run ${id} execution ${running.executionId} canceled`)
      return { stopped: true }
    }
    if (starting.has(id)) {
      canceledWhileStarting.add(id)
      log.info(`${TAG}: run ${id} canceled before its execution started`)
      return { stopped: true }
    }
    return { stopped: false }
  })

  server.handle(RPC_CHANNELS.specs.TEST_EXECUTION_EVIDENCE, async (_ctx, workspaceId: string, raw: unknown): Promise<SpecTestExecutionEvidenceChunk> => {
    if (!getWorkspaceByNameOrId(workspaceId)) throw new Error(`Workspace not found: ${workspaceId}`)
    const read = checkSpecTestExecutionEvidenceRead(raw)
    const file = evidence.get(evidenceKey(read.runId, read.executionId))?.files.get(read.name)
    if (!file) throw new Error('This evidence file is not kept on this runner.')
    const totalBytes = statSync(file.path).size
    if (read.offset > totalBytes) throw new RangeError('offset is past the end of the file')
    const want = Math.min(read.maxBytes ?? SPEC_TEST_EXECUTION_EVIDENCE_CHUNK_MAX_BYTES, totalBytes - read.offset)
    const buffer = Buffer.alloc(want)
    let bytes = 0
    if (want > 0) {
      const fd = openSync(file.path, 'r')
      try {
        while (bytes < want) {
          const n = readSync(fd, buffer, bytes, want - bytes, read.offset + bytes)
          if (n === 0) break
          bytes += n
        }
      } finally {
        closeSync(fd)
      }
    }
    return { data: buffer.subarray(0, bytes).toString('base64'), offset: read.offset, bytes, totalBytes, done: read.offset + bytes >= totalBytes }
  })

  server.handle(RPC_CHANNELS.specs.RELEASE_TEST_EXECUTION_EVIDENCE, async (_ctx, workspaceId: string, raw: unknown): Promise<{ released: boolean }> => {
    if (!getWorkspaceByNameOrId(workspaceId)) throw new Error(`Workspace not found: ${workspaceId}`)
    const ref = checkSpecTestExecutionRef(raw)
    const released = dropEvidence(evidenceKey(ref.runId, ref.executionId))
    if (released) log.info(`${TAG}: run ${ref.runId} execution ${ref.executionId} evidence released`)
    return { released }
  })

  server.handle(RPC_CHANNELS.specs.CLOSE_TEST_RUN, async (_ctx, workspaceId: string, runId: unknown): Promise<{ closed: boolean }> => {
    if (!getWorkspaceByNameOrId(workspaceId)) throw new Error(`Workspace not found: ${workspaceId}`)
    const id = runIdOf(runId)
    const hadEvidence = [...evidence.values()].some((e) => e.runId === id)
    if (starting.has(id)) canceledWhileStarting.add(id)
    const kept = runs.get(id)
    if (kept?.running) {
      // the turn ends canceled and its result still comes; the session closes right after it
      kept.closing = true
      await kept.running.stop('canceled')
      dropRunEvidence(id)
      return { closed: true }
    }
    if (kept) await close(kept, 'closed')
    else dropRunEvidence(id)
    return { closed: !!kept || hadEvidence || starting.has(id) }
  })
}
