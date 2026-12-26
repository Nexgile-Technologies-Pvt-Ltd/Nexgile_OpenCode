/**
 * Spec agent sessions (E5): the first message is the spec request.
 *
 * When a session runs as the Spec agent and its first user message does not
 * mention an existing spec (`[spec:<name>]`, as the Specs panel's "+" and
 * "Review" prompts do), the message starts a new spec: the server creates the
 * spec folder with starter documents (feature: requirements.md, bugfix:
 * bugfix.md, plus design.md and tasks.md) and tells the agent, for that turn,
 * where it is and what to write first.
 *
 * Workflow gates (E5-2): the session that writes a spec is bound to it (the
 * spec's workflow.json names it), so approvals made on the spec page reach it.
 * A short approval reply in that session ("looks good, go ahead") approves the
 * current document and tells the agent which one to write next. In any other
 * chat such a reply counts when a write was just refused for want of the approval.
 */

import { statSync } from 'fs'
import { join } from 'path'
import { RPC_CHANNELS, type SendMessageOptions } from '@nexgile/shared/protocol'
import { BUGFIX_AGENT_ID, QUICK_SPEC_AGENT_ID, SPEC_AGENT_ID, isSpecWritingAgentId } from '@nexgile/shared/agents'
import { getSpecDefaultWorkflow } from '@nexgile/shared/config/storage'
import { specAgentIdForMode } from '@nexgile/shared/modes'
import { NEXGILE_PROJECT_DIR_NAME, NEXGILE_SPECS_DIR_NAME, resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import {
  approveSpecPhase,
  bindSpecSession,
  buildPhasePrompt,
  createSpec,
  currentPhase,
  findSpecForSession,
  getSpecWorkflow,
  isApprovalReply,
  isApprovalWithChanges,
  isGatedFlow,
  nextAvailableSpecName,
  parseGateBlockReason,
  parseSpecMentions,
  specExists,
  getSpecDir,
  SPEC_DOC_FILE_NAMES,
  type SpecDocKind,
  type SpecType,
  type SpecWorkflowState,
} from '@nexgile/shared/specs'
import { sessionLog } from './runtime'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

/** Words of the request used for the spec folder name. */
const SPEC_NAME_WORDS = 6
/** Characters of the request written into the starter documents. */
const SPEC_DESCRIPTION_CHARS = 600

/** Escape a value for a quoted XML-ish attribute. */
function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** Plain text of a request: mentions, tags and markdown markers removed. */
function plainRequestText(message: string): string {
  return message
    .replace(/\[[a-z]+:[^\]]*\]/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[`*_#>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Folder name for a request: its first words ("Add a dark mode toggle to settings" → "add-a-dark-mode-toggle-to"). */
export function specNameFromRequest(message: string): string {
  return plainRequestText(message).split(' ').slice(0, SPEC_NAME_WORDS).join(' ')
}

/** The project root of a session: where its `.nexgile/` lives. */
export function sessionProjectRoot(managed: Pick<ManagedSession, 'workspace' | 'workingDirectory'>): string {
  return resolveNexgileProjectRoot({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory })
}

/** A workflow the request names in so many words ("design-first", "requirements first", "quick spec"), or undefined. */
export function namedSpecWorkflow(message: string): 'requirements-first' | 'design-first' | 'quick' | undefined {
  if (/\bdesign[- ]first\b/i.test(message)) return 'design-first'
  if (/\brequirements[- ]first\b/i.test(message)) return 'requirements-first'
  if (/\bquick[- ]spec\b/i.test(message)) return 'quick'
  return undefined
}

/** The turn context that tells the Spec agent which spec this request starts and what to write. */
export function formatSpecRequestContext(name: string, type: SpecType, specDir: string, quick = false, designFirst = false): string {
  if (quick) {
    return [
      `<spec_request type="feature" flow="quick" name="${escapeAttr(name)}" path="${escapeAttr(specDir)}">`,
      `The user's message above starts a new Quick Spec. Its folder was created with starter documents at the path above (requirements.md, design.md, tasks.md); replace their placeholders.`,
      `Write all three in one pass, without stopping for approval (a Quick Spec has no approval gates): requirements.md with EARS acceptance criteria, then design.md, then tasks.md. Then summarise the spec.`,
      `</spec_request>`,
    ].join('\n')
  }
  if (designFirst && type === 'feature') {
    return [
      `<spec_request type="feature" flow="design-first" name="${escapeAttr(name)}" path="${escapeAttr(specDir)}">`,
      `The user's message above starts a new Design-First feature spec. Its folder was created with starter documents at the path above (design.md, requirements.md, tasks.md); replace their placeholders.`,
      `Write design.md first, from the user's request and what you find in the project. Then summarise it and ask the user to review it before you write requirements.md, derived from the design.`,
      `</spec_request>`,
    ].join('\n')
  }
  const firstDoc = type === 'bugfix' ? SPEC_DOC_FILE_NAMES.bugfix : SPEC_DOC_FILE_NAMES.requirements
  const firstStep = type === 'bugfix'
    ? `Investigate the bug in the code, then write ${firstDoc} (Current Behaviour, Expected Behaviour, Unchanged Behaviour, Root Cause)`
    : `Write ${firstDoc}: an introduction and numbered requirements with user stories and EARS acceptance criteria`
  return [
    `<spec_request type="${type}" name="${escapeAttr(name)}" path="${escapeAttr(specDir)}">`,
    `The user's message above starts a new ${type === 'bugfix' ? 'bugfix' : 'feature'} spec. Its folder was created with starter documents at the path above (${firstDoc}, design.md, tasks.md); replace their placeholders.`,
    `${firstStep}, from the user's request and what you find in the project. Then summarise it and ask the user to review it before you write design.md.`,
    `</spec_request>`,
  ].join('\n')
}

type StartFlow = 'requirements-first' | 'design-first' | 'quick'

/**
 * Spec mode's first message when neither it nor Settings → Modes → New spec workflow names a
 * workflow (the Coding Agent's "Ask"): the agent recommends one and asks; the spec is created for
 * the workflow picked (`settleSpecWorkflowChoice`).
 */
export const SPEC_WORKFLOW_QUESTION_CONTEXT = [
  '<spec_request type="feature" workflow="ask">',
  "The user's message above starts a new spec, and neither it nor the user's settings name a workflow. Recommend one in one sentence and ask with ask_followup_question, suggesting the workflows with your recommendation first, each suggestion exactly one of: Requirements-First, Design-First, Quick, Bugfix. Write nothing before the answer: the app then creates the spec's folder for the workflow picked and tells you where it is and what to write first.",
  '</spec_request>',
].join('\n')

/** The workflow an answer names (a picked suggestion or words), or undefined. */
export function workflowFromAnswer(text: string): StartFlow | 'bugfix' | undefined {
  if (/\bbug ?fix\b/i.test(text)) return 'bugfix'
  if (/\bdesign[- ]first\b/i.test(text)) return 'design-first'
  if (/\brequirements[- ]first\b/i.test(text)) return 'requirements-first'
  if (/\bquick\b/i.test(text)) return 'quick'
  return undefined
}

/** Create the spec a request starts, bind it to the session, and return its turn context. */
function startSpec(
  this: SessionManager,
  managed: ManagedSession,
  projectRoot: string,
  message: string,
  type: SpecType,
  flow: StartFlow,
): string | null {
  const request = plainRequestText(message)
  if (!request) return null
  try {
    const name = nextAvailableSpecName(projectRoot, specNameFromRequest(message))
    const spec = createSpec(projectRoot, name, type, {
      description: request.length > SPEC_DESCRIPTION_CHARS ? `${request.slice(0, SPEC_DESCRIPTION_CHARS - 1)}…` : request,
      sessionId: managed.id,
      ...(type === 'feature' && flow !== 'requirements-first' ? { flow } : {}),
    })
    managed.specRequestName = spec.name
    managed.specRequestType = type
    managed.specRequestFlow = flow
    sessionLog.info(`Session ${managed.id}: spec request created ${type} spec "${spec.name}" (${type === 'bugfix' ? 'bugfix' : flow}) in ${spec.path}`)
    this.eventSink?.(RPC_CHANNELS.specs.CHANGED, { to: 'workspace', workspaceId: managed.workspace.id }, managed.workspace.id, projectRoot)
    return formatSpecRequestContext(spec.name, type, spec.path, type === 'feature' && flow === 'quick', type === 'feature' && flow === 'design-first')
  } catch (error) {
    sessionLog.warn(`Session ${managed.id}: could not create the spec for the request:`, error)
    return null
  }
}

/**
 * The answer to Spec mode's workflow question (or, when it asked in words, the user's next
 * message): create the spec for the workflow it names, Requirements-First when it names none,
 * and return what the agent is told. Undefined when the session waits for no such answer.
 */
export function settleSpecWorkflowChoice(this: SessionManager, managed: ManagedSession, answer: string | undefined): string | undefined {
  const pending = managed.specWorkflowChoice
  if (!pending) return undefined
  managed.specWorkflowChoice = undefined
  const picked = workflowFromAnswer(answer ?? '')
  const context = startSpec.call(this, managed, sessionProjectRoot(managed), pending.message, picked === 'bugfix' ? 'bugfix' : 'feature', picked && picked !== 'bugfix' ? picked : 'requirements-first')
  return context ?? undefined
}

/**
 * When this turn is a Spec agent session's spec request, create the spec (once per session) and
 * return the turn context for it; otherwise null.
 */
export function prepareSpecRequest(
  this: SessionManager,
  managed: ManagedSession,
  message: string,
  options: SendMessageOptions | undefined,
): string | null {
  // A spec-writing mode (Spec, Bug Fix, Quick Spec; MSH-02) shares its agent's workflow
  const specAgentId = specAgentIdForMode(managed.modeSlug) ?? (isSpecWritingAgentId(managed.agentId) ? managed.agentId : undefined)
  if (options?.hidden) return null

  const projectRoot = sessionProjectRoot(managed)
  if (!specAgentId) return approveAfterRefusedWrite.call(this, managed, message, projectRoot)
  const visibleUserMessages = managed.messages.filter(m => m.role === 'user' && !m.hidden).length

  // A retry of the request turn (auth refresh, source activation) reuses the spec it created
  if (managed.specRequestName) {
    if (visibleUserMessages > 1) return prepareSpecWorkflowTurn.call(this, managed, message, projectRoot)
    if (!specExists(projectRoot, managed.specRequestName)) return null
    const type = managed.specRequestType ?? 'feature'
    const flow = managed.specRequestFlow ?? 'requirements-first'
    return formatSpecRequestContext(managed.specRequestName, type, getSpecDir(projectRoot, managed.specRequestName), type === 'feature' && flow === 'quick', type === 'feature' && flow === 'design-first')
  }
  // Spec mode asked which workflow: a retry asks again; the user's next message is the answer
  if (managed.specWorkflowChoice) {
    if (visibleUserMessages <= 1) return SPEC_WORKFLOW_QUESTION_CONTEXT
    return settleSpecWorkflowChoice.call(this, managed, message) ?? null
  }

  // Only the first message, and not when it works on an existing spec ("+" / Review prompts)
  if (visibleUserMessages !== 1 || parseSpecMentions(message).length > 0) {
    return prepareSpecWorkflowTurn.call(this, managed, message, projectRoot)
  }
  if (!plainRequestText(message)) return null

  // The Bug Fix agent always starts a bugfix spec (E5-5); the Spec agent asks Feature or Bug
  const type: SpecType = specAgentId === BUGFIX_AGENT_ID || options?.specType === 'bugfix' ? 'bugfix' : 'feature'
  // The Quick Spec agent writes a feature spec in one pass, without gates (E5-6)
  if (specAgentId === QUICK_SPEC_AGENT_ID) return startSpec.call(this, managed, projectRoot, message, type, 'quick')
  if (specAgentId !== SPEC_AGENT_ID || type === 'bugfix') return startSpec.call(this, managed, projectRoot, message, type, 'requirements-first')
  // Spec mode: a workflow the message names, else Settings → Modes → New spec workflow (Coding
  // Agent `specDefaultWorkflow`), else it asks
  const workflow = namedSpecWorkflow(message) ?? getSpecDefaultWorkflow()
  if (workflow !== 'ask') return startSpec.call(this, managed, projectRoot, message, type, workflow)
  managed.specWorkflowChoice = { message }
  sessionLog.info(`Session ${managed.id}: spec request waits for the workflow to be picked`)
  return SPEC_WORKFLOW_QUESTION_CONTEXT
}

/** Whether the agent's last reply asked the user to review or approve something. */
function lastReplyAskedForReview(managed: ManagedSession): boolean {
  for (let i = managed.messages.length - 1; i >= 0; i--) {
    const m = managed.messages[i]!
    if (m.role === 'assistant' && !m.hidden && m.content.trim()) return /\b(?:review|approv)/i.test(m.content)
  }
  return false
}

/**
 * A later turn of a spec-writing session: bind the spec it mentions, and when the user's
 * reply approves the document under review, record the approval and return the turn context
 * for the next step.
 */
export function prepareSpecWorkflowTurn(
  this: SessionManager,
  managed: ManagedSession,
  message: string,
  projectRoot: string,
): string | null {
  try {
    // A session that works on one spec ("+" / Review prompts, #spec) is the one approvals go to
    const mentions = parseSpecMentions(message).filter(name => specExists(projectRoot, name))
    if (mentions.length === 1) {
      bindSpecSession(projectRoot, mentions[0]!, managed.id)
      return null
    }
    // "Approved with one change: … Then go on" is the approval too: read as mere feedback it left the gate shut,
    // and the agent searched the whole disk for a way to record what the user had just said
    if (!(isApprovalReply(message) || isApprovalWithChanges(message)) || !lastReplyAskedForReview(managed)) return null
    return approveCurrentSpecPhase.call(this, managed, projectRoot, 'message') ?? approveAfterRefusedWrite.call(this, managed, message, projectRoot)
  } catch (error) {
    sessionLog.warn(`Session ${managed.id}: spec workflow update failed:`, error)
    return null
  }
}

/** Specs that refused a write since the user's message before this one, each with the document it waits for. */
function specsThatRefusedAWrite(managed: ManagedSession): Map<string, SpecDocKind> {
  const refused = new Map<string, SpecDocKind>()
  let userMessages = 0
  for (let i = managed.messages.length - 1; i >= 0; i--) {
    const m = managed.messages[i]!
    // The newest one is the reply itself
    if (m.role === 'user' && !m.hidden && ++userMessages === 2) break
    const reason = m.role === 'tool' ? parseGateBlockReason(m.toolResult || m.content || '') : null
    if (reason && !refused.has(reason.specName)) refused.set(reason.specName, reason.waitingFor)
  }
  return refused
}

/**
 * The refusal of a write tells the agent to ask for the document's approval, "or by replying that they approve", in
 * whichever chat it works. Only the chat that wrote the spec took such a reply: in any other one "I approve design.md."
 * recorded nothing, and the next write was refused again. So the reply that follows a refused write approves the document
 * which that spec waits for, unless it names another document or two specs refused.
 */
function approveAfterRefusedWrite(
  this: SessionManager,
  managed: ManagedSession,
  message: string,
  projectRoot: string,
): string | null {
  try {
    if (!(isApprovalReply(message) || isApprovalWithChanges(message)) || !lastReplyAskedForReview(managed)) return null
    const refused = [...specsThatRefusedAWrite(managed)]
    if (refused.length !== 1) return null
    const [specName, phase] = refused[0]!
    const file = SPEC_DOC_FILE_NAMES[phase]
    const named = Object.values(SPEC_DOC_FILE_NAMES).filter(name => message.toLowerCase().includes(name))
    if (named.length > 0 && !named.includes(file)) return null
    const workflow = specExists(projectRoot, specName) ? getSpecWorkflow(projectRoot, specName) : null
    if (!workflow || !isGatedFlow(workflow.flow) || currentPhase(workflow) !== phase) return null
    recordApproval.call(this, managed, projectRoot, specName, phase, 'message')
    return [
      `<spec_gate spec="${escapeAttr(specName)}" approved="${file}">`,
      `The user's message approves ${file}; the approval is recorded in the spec's workflow.json.`,
      `When it also names changes to ${file}, make those there first. Then go on with the write that was refused.`,
      `</spec_gate>`,
    ].join('\n')
  } catch (error) {
    sessionLog.warn(`Session ${managed.id}: spec approval after a refused write failed:`, error)
    return null
  }
}

/** Record the user's approval of a document and tell the spec's open pages. */
function recordApproval(
  this: SessionManager,
  managed: ManagedSession,
  projectRoot: string,
  specName: string,
  phase: SpecDocKind,
  by: 'message' | 'answer',
): SpecWorkflowState {
  const approved = approveSpecPhase(projectRoot, specName, phase)
  sessionLog.info(`Session ${managed.id}: the user approved ${SPEC_DOC_FILE_NAMES[phase]} of spec "${specName}" in chat (${by})`)
  this.eventSink?.(RPC_CHANNELS.specs.CHANGED, { to: 'workspace', workspaceId: managed.workspace.id }, managed.workspace.id, projectRoot)
  return approved
}

/**
 * Approve the document under review of the spec the session writes (a gated flow), and return
 * the turn context that names the next document; null when there is none to approve.
 */
function approveCurrentSpecPhase(
  this: SessionManager,
  managed: ManagedSession,
  projectRoot: string,
  by: 'message' | 'answer',
): string | null {
  const spec = findSpecForSession(projectRoot, managed.id)
  const workflow = spec?.workflow
  if (!spec || !workflow || !isGatedFlow(workflow.flow)) return null
  const phase = currentPhase(workflow)
  if (!phase) return null
  // An answer approves only a document written since the workflow last changed: not a starter
  // document, and not the next one after the user pressed Approve on the page ("Done, I approved it")
  if (by === 'answer' && !writtenSinceWorkflowChanged(getSpecDir(projectRoot, spec.name), SPEC_DOC_FILE_NAMES[phase])) return null
  const approved = recordApproval.call(this, managed, projectRoot, spec.name, phase, by)
  const next = currentPhase(approved)
  const specDir = `${NEXGILE_PROJECT_DIR_NAME}/${NEXGILE_SPECS_DIR_NAME}/${spec.name}`
  return [
    `<spec_gate spec="${escapeAttr(spec.name)}" approved="${SPEC_DOC_FILE_NAMES[phase]}"${next ? ` next="${SPEC_DOC_FILE_NAMES[next]}"` : ''}>`,
    `The user's ${by} approves ${SPEC_DOC_FILE_NAMES[phase]}; the approval is recorded in the spec's workflow.json.`,
    `When it also names changes to ${SPEC_DOC_FILE_NAMES[phase]}, make those there first, and nothing else.`,
    next
      ? buildPhasePrompt({ specName: spec.name, specDir, state: approved }, next)
      : `Every document of the spec is approved. Do not start implementing tasks unless the user asks.`,
    `</spec_gate>`,
  ].join('\n')
}

/** Whether a spec document changed after the spec's workflow.json (written after the starter documents, and on every approval). */
function writtenSinceWorkflowChanged(specDir: string, fileName: string): boolean {
  try {
    return statSync(join(specDir, fileName)).mtimeMs > statSync(join(specDir, 'workflow.json')).mtimeMs
  } catch {
    return false
  }
}

/** A question that asks the user to review a spec document or to let the agent go on to the next one. */
const ASKS_FOR_REVIEW_RE = /\b(?:review|approv\w*|look(?:s)? (?:right|good|correct|ok)|correct|proceed|go ahead|move on|next (?:document|step|phase)|(?:requirements|bugfix|design|tasks)\.md)\b/i
/** An offered answer that agrees ("Yes, the analysis is correct — write design.md"). */
const AFFIRMATIVE_SUGGESTION_RE = /^(?:yes|yep|yeah|ok|okay|sure|correct|done)\b/i
/** Words of a reservation, as in a chat reply ("but", "change", "instead"…), and their plurals. */
const RESERVATION_RE = /\b(?:not|don't|dont|do not|no|but|changes?|instead|however|wait|unless|fix(?:es)?|adjust\w*|edit\w*)\b|\?/i

/**
 * The user's answer to the agent's own question about the document under review: it approves
 * the document as a chat reply would. Bug Fix mode asked "Does the bug analysis look correct?
 * Shall I proceed to write design.md?"; the answer "Yes, the analysis is correct — write
 * design.md" came back to the agent as a tool result, the gate stayed shut, and the agent went
 * looking through the app's folders for a way to approve. An approval in the user's own words
 * counts ("approved, go ahead"); a suggestion the agent offered counts when it agrees ("Yes, …")
 * with no reservation. Spec mode's checkpoint cards approve on their own and are not read here.
 */
export function settleSpecApprovalAnswer(
  this: SessionManager,
  managed: ManagedSession,
  question: { question: string; suggestions: ReadonlyArray<{ answer: string }> },
  text: string,
): string | undefined {
  try {
    const isSpecSession = !!specAgentIdForMode(managed.modeSlug) || isSpecWritingAgentId(managed.agentId)
    if (!isSpecSession || !ASKS_FOR_REVIEW_RE.test(question.question)) return undefined
    const picked = question.suggestions.some(s => s.answer === text)
    const agrees = isApprovalReply(text) || isApprovalWithChanges(text) || (picked && AFFIRMATIVE_SUGGESTION_RE.test(text.trim()) && !RESERVATION_RE.test(text))
    if (!agrees) return undefined
    return approveCurrentSpecPhase.call(this, managed, sessionProjectRoot(managed), 'answer') ?? undefined
  } catch (error) {
    sessionLog.warn(`Session ${managed.id}: spec approval from an answer failed:`, error)
    return undefined
  }
}
