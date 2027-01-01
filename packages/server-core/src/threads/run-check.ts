/**
 * CWK-3: runs the second agent that checks a cloud run's change (`@nexgile/shared/threads/run-check` has its questions, the reading
 * of its answers and its words). `RunStepsKeeper` says when, and what follows from it.
 *
 * - It is no agent with tools of its own: `lookThenAnswer` asks a model, and the only calls it knows are grep, glob and read in the
 *   checkout (`verifierGrep`, `verifierGlob`, `verifierRead`), which open no secret and nothing outside. There is no call that writes.
 * - What it is given comes from what the platform sent when the run began (`run-files.ts`, kept outside the checkout) or, for a spec that
 *   is in the repository, from the commit that the branch started from. A document that the builder changed in its checkout is not used.
 * - The builder's notes (`.nexgile/work/`, `.nexgile/run/`) are neither in the change nor open to its tools.
 * - Each part of a long change is read by a checker of its own. A checker without a usable answer is asked once more, on the builder's
 *   model; a part that still has none counts as not read.
 */
import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { relative, sep } from 'node:path'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { getAgentIgnoreChecker } from '@nexgile/shared/ignore'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import {
  checkParts, isBuildersNote, linesToTheChecker, mergeRunFindings, parseRunFindings, runCheckQuestion, RUN_CHECK_SYSTEM,
  type CheckParts, type RunCheckResult, type RunClaim, type RunFinding,
} from '@nexgile/shared/threads/run-check'
import type { RunModel } from '@nexgile/shared/threads/run-models'
import { folderChanges, lookThenAnswer, reviewTimeoutMs, type ThreadCheckAsk } from './verify'

export type { RunCheckResult }

/** Which model a check asks: another than the builder's where the connection has one, the builder's own, or the one that the run names (CWK-7). */
export type CheckModel = 'other' | 'own' | RunModel
/** Asks a model for a check; `onCost` hears what the request cost, and of which model. */
export type RunCheckAsk = (request: Parameters<ThreadCheckAsk>[0] & { model: CheckModel; onCost: (usd: number, model?: string) => void }) => Promise<string>

/** What the check of a run knows of what is wanted. */
export interface RunCheckWanted {
  /** `item.md` of the run. */
  item: string
  criteria: readonly string[]
  documents: ReadonlyArray<{ name: string; text: string }>
}

export interface RunCheckRequest {
  ask: RunCheckAsk
  /** The first one to ask, and the one after it where that has no verdict. Absent: another than the builder's, then the builder's. */
  models?: readonly [CheckModel, CheckModel]
  folder: string
  /** The branch the work started from. */
  base: string
  wanted: RunCheckWanted
  /** What people wrote after the run began, oldest first. */
  said?: readonly string[]
  claims?: readonly RunClaim[]
  /** What the check may still cost (USD); undefined: no limit is known. Asked before each request. */
  room: () => number | undefined
  signal?: AbortSignal
  /** The time one part may take (tests). */
  timeoutMs?: number
}

function git(folder: string, args: readonly string[]): Promise<string | null> {
  return new Promise(done => {
    execFile(programOnPath('git'), ['-c', 'core.quotePath=false', ...args], { cwd: folder, maxBuffer: 16 * 1024 * 1024, timeout: 20_000 }, (error, stdout) => done(error ? null : stdout))
  })
}

/** Replies in a row that are neither a look nor a verdict: a model is told once what is wrong with its answer, and then the other one is asked. */
const UNUSABLE_MAX = 2

const SPEC_DOCUMENTS = ['requirements.md', 'bugfix.md', 'design.md'] as const

/**
 * The documents of a run's check: the item, the requirement and the design as they were sent, and those of a spec that the repository
 * has as they were where the branch began.
 */
export async function wantedOf(files: ReadonlyArray<{ path: string; text: string }>, criteria: readonly string[], checkout: { folder: string; base: string }): Promise<RunCheckWanted> {
  const item = files.find(file => file.path === 'item.md')?.text ?? ''
  const documents = files.filter(file => (SPEC_DOCUMENTS as readonly string[]).includes(file.path)).map(file => ({ name: file.path, text: file.text }))
  const named = [...new Set([...item.matchAll(/`([\w.@~+-]+(?:\/[\w.@~+-]+)*\/(requirements|bugfix|design)\.md)`/g)].map(found => found[1]!))].filter(path => !path.split('/').includes('..'))
  if (documents.length === 0 && named.length) {
    const from = (await git(checkout.folder, ['merge-base', 'HEAD', checkout.base]))?.trim()
    for (const path of from ? named.slice(0, 6) : []) {
      const text = await git(checkout.folder, ['show', `${from}:${path}`])
      if (text?.trim()) documents.push({ name: path, text })
    }
  }
  return { item, criteria, documents }
}

/** Asks one checker for one part: twice at most. */
async function checkPart(request: RunCheckRequest, part: CheckParts['parts'][number] & { n: number; of: number }, files: Awaited<ReturnType<typeof folderChanges>> & object): Promise<RunFinding[] | 'budget' | 'stopped' | { note: string }> {
  const { folder, wanted, room, signal } = request
  const question = runCheckQuestion({
    item: wanted.item, criteria: wanted.criteria, documents: wanted.documents,
    ...(request.said?.length ? { said: request.said } : {}), ...(request.claims?.length ? { claims: request.claims } : {}),
    files: files.files, part,
  })
  const ignored = ignoredIn(folder)
  let note = 'the check reached no verdict'
  for (const model of request.models ?? (['other', 'own'] as const)) {
    const start = room()
    if (start !== undefined && start <= 0) return 'budget'
    let spent = 0
    const result = await lookThenAnswer({
      ask: ({ onText, ...rest }) => request.ask({ ...rest, onText, model, onCost: usd => { spent += usd } }),
      system: RUN_CHECK_SYSTEM,
      question,
      tools: { projectRoot: folder, changed: part.files, isIgnored: ignored },
      accept: value => parseRunFindings(value.findings, wanted.criteria.length),
      timeoutMs: request.timeoutMs ?? reviewTimeoutMs(files.files.filter(file => part.files.includes(file.path))),
      ...(signal ? { signal } : {}),
      // Its answer has to fit too: from four fifths on it may look at nothing more
      mustAnswer: () => start !== undefined && spent >= start * 0.8,
      mayAsk: () => start === undefined || spent < start,
      unusableMax: UNUSABLE_MAX,
    })
    if (signal?.aborted) return 'stopped'
    if (result.ok) return result.value
    note = `the check ${result.why}`
    const left = room()
    if (left !== undefined && left <= 0) return 'budget'
  }
  return { note }
}

/** Files the checker's tools do not open: what the project hides from agents, and the notes that the builder keeps of its work. */
function ignoredIn(folder: string): (absolutePath: string) => boolean {
  let hidden: (path: string) => boolean = () => false
  try {
    const checker = getAgentIgnoreChecker({ projectRoot: folder })
    hidden = path => checker.check(path) !== null
  } catch {
    // No rules can be read: nothing is hidden, as for every other check
  }
  let root = folder
  try {
    root = realpathSync(folder)
  } catch {
    // Gone: the tools find nothing there
  }
  return path => isBuildersNote(`${relative(root, path).split(sep).join('/')}/`) || hidden(path)
}

/** Checks a run's change as it is now. Never throws. */
export async function runCheckOfChange(request: RunCheckRequest): Promise<RunCheckResult> {
  try {
    const changes = await folderChanges(request.folder, request.base)
    const files = changes?.files.filter(file => !isBuildersNote(file.path)) ?? []
    if (!changes || files.length === 0) return { state: 'not_checked', why: 'unreadable', note: 'the change holds no file' }
    const { parts, files: all, notRead } = checkParts(changes.diff)
    if (parts.length === 0) return { state: 'not_checked', why: 'unreadable', note: 'the change holds nothing that can be read' }
    const found: RunFinding[][] = []
    const unread = new Set(notRead.filter(file => file.why === 'too_long').map(file => file.path))
    const readAll = new Set<string>()
    let why: 'budget' | 'no_answer' | undefined
    let note = ''
    for (const [i, part] of parts.entries()) {
      const answer = why === 'budget' ? 'budget' : await checkPart(request, { ...part, n: i + 1, of: parts.length }, { ...changes, files })
      if (answer === 'stopped') return { state: 'not_checked', why: 'stopped', note: 'the run was stopped' }
      if (Array.isArray(answer)) {
        found.push(answer)
        for (const path of part.files) readAll.add(path)
        continue
      }
      why = answer === 'budget' ? 'budget' : why ?? 'no_answer'
      if (typeof answer === 'object') note = answer.note
      for (const path of part.files) unread.add(path)
    }
    if (found.length === 0) return { state: 'not_checked', why: why ?? 'no_answer', note: note || 'the budget for checks is used up' }
    // Told by the app itself, so a checker that obeyed such a line does not hide it
    const spoken = linesToTheChecker(changes.diff).filter(line => !found.flat().some(finding => finding.file === line.file && Math.abs((finding.line ?? 0) - (line.line ?? 0)) <= 2))
    const readable = all.length - notRead.filter(file => file.why !== 'too_long').length
    return {
      state: 'checked',
      findings: mergeRunFindings([...found, spoken]).map(masked),
      files: readable,
      filesRead: [...readAll].filter(path => !unread.has(path)).length,
      notRead: [...unread].slice(0, 40),
    }
  } catch (error) {
    return { state: 'not_checked', why: 'no_answer', note: `the check failed: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/** A finding can quote what it warns of: a key stays out of the pull request and the step. */
const masked = (finding: RunFinding): RunFinding => ({
  ...finding,
  problem: redactSecretsInText(finding.problem),
  ...(finding.shows ? { shows: redactSecretsInText(finding.shows) } : {}),
  ...(finding.short ? { short: redactSecretsInText(finding.short) } : {}),
  ...(finding.rule ? { rule: redactSecretsInText(finding.rule) } : {}),
})
