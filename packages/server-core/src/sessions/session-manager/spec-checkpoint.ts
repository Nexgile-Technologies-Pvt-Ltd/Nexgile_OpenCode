/**
 * `spec_checkpoint` (Spec mode), as the Nexgile Coding Agent runs it (SpecCheckpointTool.ts,
 * core/spec/reviews.ts): hands one finished phase document of a spec to the user for review, but
 * only once it is on disk, a regular file, changed in this chat and the spec lints clean with the
 * agent's own linter. A failed check is a corrective error and asks nothing. A passing one shows
 * the checkpoint card (the composer's question card, with the spec's counts and warnings and Open)
 * and waits for the answer, which nobody gives for the user (`approval`).
 *
 * The answer comes back as the tool's result in the agent's words. Approving answers (Proceed,
 * Derive requirements, Done, Run, Stop here) put the document under review as it is now: a later
 * change to it goes back through its checkpoint before any other one. They also approve the
 * phase in the spec's workflow.json, so this app's write gate lets the next document be written.
 *
 * The app's own spec.json stand-in is workflow.json: the first checkpoint of a spec without one
 * writes it, with the workflow read off the phase that came first (as the agent writes spec.json).
 */

import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import {
  SPEC_DOC_FILES,
  SPEC_NAME_REGEX,
  SPEC_ROOT,
  lintSpec,
  parseSpec,
  specPhaseSchema,
  specTaskTextWithoutStatus,
  type SpecFiles,
  type SpecMeta,
  type SpecPhase,
} from '@nexgile/shared/specs/grammar'
import {
  MAX_CARD_WARNINGS,
  MAX_ECHOED_LENGTH,
  MAX_LISTED_ERRORS,
  SPEC_CHECKPOINT_APPROVING,
  SPEC_CHECKPOINT_TEXT as T,
  SPEC_MAX_FILE_BYTES,
  SPEC_MTIME_TOLERANCE_MS,
  describeSpecDiagnostic,
  inferSpecMeta,
  parseSpecCheckpointAnswer,
  specCheckpointAnswerFor,
  specCheckpointCounts,
  specCheckpointOptions,
  specCheckpointResultWithWords,
  type SpecCheckpointWarning,
} from '@nexgile/shared/specs/checkpoint'
import { approveSpecPhase, createWorkflowState, readWorkflowState, writeWorkflowState, type SpecFlow } from '@nexgile/shared/specs'
import type { SpecReviewRecord } from '@nexgile/shared/sessions'
import { generateMessageId } from '@nexgile/shared/protocol'
import { formatPlanFeedbackEcho } from '@nexgile/shared/modes/plan-review'
import type { Message } from '@nexgile/core/types'
import { sessionLog, sessionRuntimeHooks } from './runtime'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

export type SpecCheckpointToolResult = { ok: true; text: string } | { ok: false; error: string }

/** An approved document that is not as the user last saw it. */
interface ChangedSpecDocument extends SpecReviewRecord {
  file: string
  removed: boolean
}

const PHASE_ORDER: Record<SpecPhase, number> = { requirements: 0, bugfix: 0, design: 1, tasks: 2 }

/** Strict schemas still let a model send `null`; normalise it away once, here. */
function str(value: unknown): string | undefined {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  return trimmed.length > 0 && trimmed !== 'null' ? trimmed : undefined
}

function specPhaseFile(phase: SpecPhase): string {
  return `${phase}.md`
}

/** The document's fingerprint as a review compares it: tasks.md without its status marks. */
export function specReviewFingerprint(file: string, phase: SpecPhase): string | undefined {
  try {
    const bytes = readFileSync(file)
    return createHash('sha256').update(phase === 'tasks' ? specTaskTextWithoutStatus(bytes.toString('utf8')) : bytes).digest('hex')
  } catch {
    return undefined
  }
}

function fingerprintOf(file: string): string | undefined {
  try {
    return createHash('sha256').update(readFileSync(file)).digest('hex')
  } catch {
    return undefined
  }
}

type StatKind = { kind: 'missing' | 'link' | 'file' | 'dir' | 'other'; size?: number; mtimeMs?: number }

/** lstat each segment under `root`: a link anywhere on the way is a link (Coding Agent `lstatChain`). */
function lstatChain(root: string, relative: string): StatKind {
  const segments = relative.split(/[\\/]+/).filter(Boolean)
  let current = root
  for (let index = 0; index < segments.length; index++) {
    current = join(current, segments[index]!)
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(current)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR') return { kind: 'missing' }
      throw error
    }
    if (stat.isSymbolicLink()) return { kind: 'link' }
    const last = index === segments.length - 1
    if (!last && !stat.isDirectory()) return { kind: 'missing' }
    if (last) return { kind: stat.isFile() ? 'file' : stat.isDirectory() ? 'dir' : 'other', size: stat.size, mtimeMs: stat.mtimeMs }
  }
  return { kind: 'missing' }
}

/** The spec's documents as the linter reads them, and the ones that could not be read. */
function readSpecContents(root: string, name: string): { files: SpecFiles; skipped: Array<{ file: string; reason: string }> } {
  const files: SpecFiles = {}
  const skipped: Array<{ file: string; reason: string }> = []
  for (const file of SPEC_DOC_FILES) {
    const stat = lstatChain(root, `${SPEC_ROOT}/${name}/${file}`)
    if (stat.kind === 'missing' || stat.kind === 'dir') continue
    if (stat.kind !== 'file') {
      skipped.push({ file, reason: 'it is a symbolic link or not a regular file, so it is not read' })
      continue
    }
    if ((stat.size ?? 0) > SPEC_MAX_FILE_BYTES) {
      skipped.push({ file, reason: 'it is larger than 1 MB, so it is not read' })
      continue
    }
    try {
      files[file.replace(/\.md$/, '') as keyof SpecFiles] = readFileSync(join(root, SPEC_ROOT, name, file), 'utf8')
    } catch (error) {
      skipped.push({ file, reason: `it could not be read (${(error as Error).message})` })
    }
  }
  return { files, skipped }
}

/** The spec's workflow as the agent's spec.json records it, from this app's workflow.json. */
function specMetaOf(root: string, name: string): SpecMeta | undefined {
  const state = readWorkflowState(join(root, SPEC_ROOT, name))
  if (!state) return undefined
  return {
    version: 1,
    type: state.flow === 'bugfix' ? 'bugfix' : 'feature',
    workflow: state.flow === 'bugfix' ? 'requirements-first' : state.flow,
    createdAt: state.createdAt,
  }
}

/** This app's flow for the agent's type and workflow. */
function flowOf(meta: Pick<SpecMeta, 'type' | 'workflow'>): SpecFlow {
  if (meta.workflow === 'quick') return 'quick'
  if (meta.type === 'bugfix') return 'bugfix'
  return meta.workflow
}

function projectRootOf(managed: ManagedSession): string {
  return resolveNexgileProjectRoot({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory })
}

const WRITE_TOOLS = /^(write|edit|multiedit|notebookedit|str_replace_based_edit_tool|apply_patch)$/i
const SHELL_TOOLS = /^(bash|shell|powershell|monitor)$/i

/**
 * Whether only the user can have changed the document since `since`: no tool call of this chat
 * after then wrote it or could have (a command naming it, a sub-task), as the agent reads its
 * file-context record (`changedByTheUserOnly`). What the user changed themselves is theirs.
 */
function changedByTheUserOnly(managed: ManagedSession, root: string, file: string, since: number): boolean {
  const baseName = file.slice(file.lastIndexOf('/') + 1)
  for (const message of managed.messages) {
    if (message.role !== 'tool' || (message.timestamp ?? 0) < since) continue
    const name = (message.toolName ?? '').replace(/^mcp__[^_]+__/, '')
    const input = (message.toolInput ?? {}) as Record<string, unknown>
    if (WRITE_TOOLS.test(name)) {
      const target = [input.file_path, input.path, input.notebook_path, input.filePath].find((v): v is string => typeof v === 'string')
      if (target && resolve(isAbsolute(target) ? target : join(managed.workingDirectory ?? root, target)) === file) return false
    } else if (SHELL_TOOLS.test(name)) {
      if (typeof input.command === 'string' && input.command.includes(baseName)) return false
    } else if (/^(new_task|new_parallel_tasks|message_task|Task|Agent)$/.test(name)) {
      return false
    }
  }
  return true
}

/**
 * The approved documents that are not as the user last saw them, first the one to show first:
 * in the spec workflow's order (requirements or bugfix, design, tasks), then by path.
 */
export function specDocumentsChangedSinceReview(this: SessionManager, managed: ManagedSession): ChangedSpecDocument[] {
  const reviews = managed.specReviews
  if (!reviews) return []
  const root = projectRootOf(managed)
  const changed: ChangedSpecDocument[] = []
  for (const [file, review] of Object.entries(reviews)) {
    const now = specReviewFingerprint(file, review.phase)
    if (now === review.fingerprint) continue
    if (now !== undefined && changedByTheUserOnly(managed, root, file, review.answeredAt)) continue
    // A tasks.md the app is running tasks from is not shown until the run ends
    if (review.phase === 'tasks' && sessionRuntimeHooks.specTasks?.isRunning(managed.workspace.id, managed.workspace.rootPath, review.spec)) continue
    changed.push({ ...review, file, removed: now === undefined })
  }
  return changed.sort((a, b) => {
    const workflowA = specMetaOf(root, a.spec)?.workflow === 'design-first'
    const order = (doc: ChangedSpecDocument, designFirst: boolean) =>
      designFirst ? (doc.phase === 'design' ? 0 : doc.phase === 'tasks' ? 2 : 1) : PHASE_ORDER[doc.phase]
    return a.spec === b.spec
      ? order(a, workflowA) - order(b, workflowA) || a.relative.localeCompare(b.relative)
      : a.relative.localeCompare(b.relative)
  })
}

/** Why a Spec-mode chat may not finish yet (for attempt_completion), or undefined. */
export function specCompletionRefusal(this: SessionManager, managed: ManagedSession): string | undefined {
  if (managed.modeSlug !== 'spec') return undefined
  const [first] = specDocumentsChangedSinceReview.call(this, managed)
  if (!first) return undefined
  const params = { path: first.relative, spec: first.spec, phase: first.phase }
  return first.removed ? T.removedAfterApproval.completion(params) : T.changedAfterApproval.completion(params)
}

/** An answer to a checkpoint: an approving one puts the document under review as it is now; an accepted removal takes it out. */
function recordSpecCheckpointAnswer(this: SessionManager, managed: ManagedSession, file: string, document: Omit<SpecReviewRecord, 'answeredAt' | 'fingerprint'>, answer: { approved: boolean; fingerprint?: string; removed?: boolean }): void {
  const reviews = { ...(managed.specReviews ?? {}) }
  if (answer.removed) {
    if (!(file in reviews)) return
    delete reviews[file]
  } else if (answer.approved) {
    reviews[file] = { ...document, answeredAt: Date.now(), ...(answer.fingerprint !== undefined ? { fingerprint: answer.fingerprint } : {}) }
  } else {
    return
  }
  managed.specReviews = Object.keys(reviews).length ? reviews : undefined
  this.persistSession(managed)
}

/** Approve the phase in this app's workflow.json, so its write gate lets the next document be written. */
function approveInWorkflow(root: string, name: string, phase: SpecPhase): void {
  try {
    approveSpecPhase(root, name, phase)
  } catch (error) {
    // Not the current phase, every phase approved already, or a Quick spec (no gates): nothing to open
    sessionLog.info(`[spec_checkpoint] ${name}/${phase}: workflow approval not recorded (${error instanceof Error ? error.message : String(error)})`)
  }
}

export async function runSpecCheckpoint(this: SessionManager, managed: ManagedSession, params: { spec?: unknown; phase?: unknown }): Promise<SpecCheckpointToolResult> {
  const refuse = (error: string): SpecCheckpointToolResult => ({ ok: false, error })

  if (managed.modeSlug !== 'spec') return refuse(T.wrongMode(managed.modeSlug ?? 'code'))

  const name = str(params.spec)
  if (!name || !SPEC_NAME_REGEX.test(name)) return refuse(T.invalidName((name ?? '').slice(0, MAX_ECHOED_LENGTH)))
  const parsedPhase = specPhaseSchema.safeParse(str(params.phase))
  if (!parsedPhase.success) return refuse(T.invalidPhase((str(params.phase) ?? '').slice(0, MAX_ECHOED_LENGTH)))
  const phase = parsedPhase.data

  const root = projectRootOf(managed)
  const fileName = specPhaseFile(phase)
  const relative = `${SPEC_ROOT}/${name}/${fileName}`
  const absolutePath = join(root, SPEC_ROOT, name, fileName)

  // Approved documents that are not as the user last saw them go back through their own
  // checkpoints first, one at a time, in the workflow's order
  const [first] = specDocumentsChangedSinceReview.call(this, managed)
  if (first && first.file !== absolutePath) {
    const p = { path: first.relative, spec: first.spec, phase: first.phase, current: relative }
    return refuse(first.removed ? T.removedAfterApproval.checkpoint(p) : T.changedAfterApproval.checkpoint(p))
  }
  const returned = first !== undefined

  // ── the document is on disk, a regular file, and new ─────────────────
  const stat = lstatChain(root, relative)
  if (stat.kind === 'missing') {
    if (!returned) return refuse(T.missing(relative, phase))
    return { ok: true, text: await askAboutRemoval.call(this, managed, absolutePath, { spec: name, phase, relative }) }
  }
  if (stat.kind !== 'file') return refuse(T.notFile(relative))
  if ((stat.size ?? 0) > SPEC_MAX_FILE_BYTES) return refuse(T.tooLarge(relative))

  // Written or revised in this chat (plan_exit's rule, with slack for a file server's clock)
  const started = managed.messages[0]?.timestamp ?? managed.createdAt ?? Date.now()
  if ((stat.mtimeMs ?? 0) < started - SPEC_MTIME_TOLERANCE_MS) return refuse(T.notModified(relative))

  // The user asked for changes to this very document, and it has not changed since
  const kept = managed.specKeptForRevision?.get(absolutePath)
  if (kept !== undefined && kept === fingerprintOf(absolutePath)) return refuse(T.unchangedAfterRevision(relative))

  // ── the spec lints clean ─────────────────────────────────────────────
  const contents = readSpecContents(root, name)
  const storedMeta = specMetaOf(root, name)
  const meta = storedMeta ?? { version: 1 as const, ...inferSpecMeta(phase, contents.files), createdAt: new Date().toISOString() }
  const doc = parseSpec(name, contents.files, meta)
  const diagnostics = lintSpec(doc)
  const errors = diagnostics.filter(d => d.severity === 'error')
  const unreadable = contents.skipped.filter(item => item.file !== fileName)
  if (errors.length || unreadable.length) {
    const lines = [...unreadable.map(item => `- ${item.file}: ${item.reason}`), ...errors.map(d => `- ${describeSpecDiagnostic(d, phase)}`)]
    const listed = lines.slice(0, MAX_LISTED_ERRORS)
    if (lines.length > listed.length) listed.push(`- … ${lines.length - listed.length} more`)
    return refuse(T.lintErrors(relative, listed.join('\n')))
  }

  // The app is running tasks from this tasks.md: its boxes are being written
  if (phase === 'tasks' && sessionRuntimeHooks.specTasks?.isRunning(managed.workspace.id, managed.workspace.rootPath, name)) return refuse(T.running(name))

  managed.specKeptForRevision?.delete(absolutePath)

  // The first checkpoint of a spec without a workflow records its workflow (the agent's spec.json)
  if (!storedMeta) {
    try {
      writeWorkflowState(join(root, SPEC_ROOT, name), createWorkflowState(flowOf(meta)))
    } catch (error) {
      sessionLog.warn(`[spec_checkpoint] Could not write ${relative.replace(fileName, 'workflow.json')}:`, error)
    }
  }

  const warnings = diagnostics
    .filter(d => d.severity === 'warning')
    // The reviewed document's own warnings first, each file's in order
    .sort((a, b) => Number((a.file ?? phase) !== phase) - Number((b.file ?? phase) !== phase))
  const hasCriteria = !!doc.requirements || !!doc.bugfix
  const offered = specCheckpointOptions(phase, { hasCriteria, hasDesign: !!doc.design, workflow: storedMeta?.workflow, returned })
  const question = returned
    ? phase === 'tasks' ? T.question.returnedTasks(name) : T.question.returned(name, fileName)
    : phase === 'design' && !hasCriteria ? T.question.designFirst(name) : T.question[phase](name)

  const answer = await this.askUserQuestion(managed, {
    kind: 'followup',
    question,
    suggestions: offered.map(choice => ({ answer: specCheckpointAnswerFor(choice) })),
    approval: true,
    spec: {
      name,
      phase,
      path: relative,
      absolutePath,
      ...(returned ? { returned: true } : {}),
      counts: specCheckpointCounts(doc, phase),
      warnings: warnings.slice(0, MAX_CARD_WARNINGS).map((d): SpecCheckpointWarning => ({ code: d.code, file: (d.file ?? phase) as SpecPhase, line: d.line, message: d.message })),
      ...(warnings.length > MAX_CARD_WARNINGS ? { moreWarnings: warnings.length - MAX_CARD_WARNINGS } : {}),
    },
  })
  if (answer.action === 'cancel') return refuse('The user stopped the turn before answering the checkpoint.')
  if (answer.action !== 'answer') return { ok: true, text: T.unanswered }

  const parsed = parseSpecCheckpointAnswer(answer.text, offered)
  if (parsed.feedback || parsed.comments.length) {
    // The checkpoint already delivers these words to the model. Echo them in chat without
    // enqueueing another turn (which would wait behind the very checkpoint being answered).
    const reviewMessage: Message = {
      id: generateMessageId(),
      role: 'user',
      content: `Review of ${relative}\n\n${specCheckpointAnswerFor(parsed.choice)}\n\n${formatPlanFeedbackEcho(parsed)}`,
      timestamp: this.monotonic(),
    }
    managed.messages.push(reviewMessage)
    managed.lastMessageRole = 'user'
    this.persistSession(managed)
    this.sendEvent({ type: 'user_message', sessionId: managed.id, message: reviewMessage, status: 'accepted' }, managed.workspace.id)
  }
  const approved = SPEC_CHECKPOINT_APPROVING.has(parsed.choice)
  recordSpecCheckpointAnswer.call(this, managed, absolutePath, { spec: name, phase, relative }, {
    approved,
    fingerprint: approved ? specReviewFingerprint(absolutePath, phase) : undefined,
  })
  if (approved && parsed.choice !== 'stopHere') approveInWorkflow(root, name, phase)
  sessionLog.info(`[spec_checkpoint] ${managed.id}: ${relative} answered ${parsed.choice}${parsed.freeText ? ' (own words)' : ''}`)

  const file = fileName
  // Proceed to a document already there: written against the text the user approved before, it
  // is gone through again, not skipped
  const andThen = (next: SpecPhase, exists: boolean) => (exists ? ` ${T.proceed.nextExists({ file, next: specPhaseFile(next), phase: next })}` : '')
  let result: string
  switch (parsed.choice) {
    case 'proceedDesign':
      result = T.proceed.design(file) + andThen('design', !!doc.design)
      break
    case 'proceedTasks':
      result = (phase === 'design' ? T.proceed.tasks : T.proceed.tasksAfterRequirements(file)) + andThen('tasks', !!doc.tasks)
      break
    case 'deriveRequirements':
      result = T.proceed.requirementsFromDesign + andThen(doc.bugfix ? 'bugfix' : 'requirements', hasCriteria)
      break
    case 'analyze': {
      // The spec as it is now: the user may have edited the document while deciding
      const now = readSpecContents(root, name)
      const findings = lintSpec(parseSpec(name, now.files, storedMeta ?? meta))
        .filter(d => (d.file ?? phase) === phase)
        .map(d => `- ${describeSpecDiagnostic(d, phase)}`)
      result = T.analyze({ file, phase, findings: findings.length ? findings.join('\n') : T.noFindings, askWith: 'ask_questions' })
      break
    }
    case 'doneLater':
      result = T.doneLater(name)
      break
    case 'runRequired':
    case 'runAll':
      result = await runTasks(managed, root, name, parsed.choice === 'runAll')
      break
    case 'stopHere': {
      const [next] = specDocumentsChangedSinceReview.call(this, managed)
      result = next ? T.stopHere.next({ file, path: next.relative, spec: next.spec, phase: next.phase }) : T.stopHere.done(file)
      break
    }
    case 'keepRefining': {
      // The document as it is now is not asked about again; free text holds nothing back (it may be
      // a question, or "go on")
      const now = parsed.freeText ? undefined : fingerprintOf(absolutePath)
      if (now) {
        managed.specKeptForRevision ??= new Map()
        managed.specKeptForRevision.set(absolutePath, now)
      }
      result = parsed.freeText
        ? T.freeText(file, phase)
        : parsed.feedback || parsed.comments.length ? T.refine(file, phase) : T.refineNoFeedback(file, phase)
      break
    }
  }
  return { ok: true, text: specCheckpointResultWithWords(result, parsed) }
}

/** "Run … tasks": the spec's run on its page (the Specs panel's Run all Tasks). What came of it, for the model. */
async function runTasks(managed: ManagedSession, root: string, name: string, includeOptional: boolean): Promise<string> {
  const run = sessionRuntimeHooks.specTasks?.run
  if (!run) return T.runRefused('this window cannot run spec tasks.')
  try {
    const outcome = await run({ workspaceId: managed.workspace.id, workspaceRootPath: managed.workspace.rootPath, projectRoot: root, specName: name, includeOptional })
    return T.ran(outcome)
  } catch (error) {
    return T.runRefused(error instanceof Error ? error.message : String(error))
  }
}

/** The user approved a document that is gone now: ask whether that stands. */
async function askAboutRemoval(this: SessionManager, managed: ManagedSession, file: string, document: { spec: string; phase: SpecPhase; relative: string }): Promise<string> {
  const answer = await this.askUserQuestion(managed, {
    kind: 'followup',
    question: T.removed.question(document.relative),
    suggestions: [{ answer: T.removed.accept }, { answer: T.removed.restore }],
    approval: true,
  })
  if (answer.action !== 'answer') return T.unanswered
  const text = (answer.text ?? '').trim()
  if (text === T.removed.accept) {
    recordSpecCheckpointAnswer.call(this, managed, file, document, { approved: false, removed: true })
    return T.removed.accepted(document.relative)
  }
  if (text === T.removed.restore) return T.removed.restored(document.relative, document.phase)
  return specCheckpointResultWithWords(T.removed.freeText(document.relative, document.phase), { feedback: text, comments: [] })
}
