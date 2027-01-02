/**
 * The `draft` and `refine` kinds of agent jobs (SAG-01): one spec document (requirements, bugfix, design, tasks) or one
 * of the project's three steering documents (`product`, `tech`, `structure`), drafted whole or revised, and the answer
 * diffed block by block into whole-block SPC-04 suggestions (block-diff.ts).
 *
 * Refusals of the create route (step 4): 422 `invalid_target` (no such document for the target), 403 / 404 through
 * SPC-01's `authorizeSpecs` (`document.edit` on the spec, or on the project for steering), 409 `phase_approved` (the
 * document's phase is approved, or the document is locked: reopen first) and 409 `phase_gate` (`gateBlockReason`'s
 * text), 422 `document_too_large` (no selection and the stored Markdown is longer than the agent can return).
 *
 * GRN-6.1: both take the sources the person picked (sources.ts); the prompt lists them, and each suggestion's note is
 * the citations of those sources in its text (`specAgentSourceCitations`).
 *
 * GRN-6.2: while `specs.agent_job_guesses` is on, the prompt asks where the agent had to guess, and each guess of the
 * answer (`parseSpecAgentGuesses`) becomes an SPC-05 comment thread on its passage, after the suggestions that hold the
 * agent's text (`writeGuessComments`); the job counts them (`guess_count`).
 * TRC-1: where the organisation has knowledge files, the prompt asks for a `sources` block: which words of which file
 * each place of the document rests on. Every quote is looked for in its file as the person who asked
 * (`plannedSources`); those found go with the suggestion that holds their place and count once it is accepted, and the
 * others are left out and counted in the log, so an invented quote never becomes a link.
 * REG-1: there too, while `specs.open_points` is on, the prompt asks for an `open-points` block where two sources cannot
 * both hold. Each becomes a proposed point of the project (`proposePoint`: the words of every side are looked for as the
 * person who asked), and its key takes the place of the agent's number in the document before the suggestions are made.
 * REG-4: and for an `assumptions` block, with or without knowledge files: each fact nobody could tell the agent becomes a
 * proposed assumption, and the source of the places that rest on it.
 *
 * IMP-3: while `specs.rule_states` is on, a requirements or bugfix document's prompt lists the rules of the features the
 * spec changes, and what the answer says its criteria do to them (`specAgentRuleChanges`) becomes proposals that a
 * person accepts or dismisses (`proposeRuleChanges`).
 *
 * SSK-2.2: the prompt carries the team's writing rules for the target: the text of every skill of the project tied to
 * its kind of writing (`specAgentRuleActionOf`: requirements and a bug report `requirements.write`, a design
 * `design.write`, a task list `work_items.write`; a steering document none), as the person who asked may read it.
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_JOB_LIMITS, openPointKey, SUGGESTION_LIMITS, type AgentJobErrorCode, type AgentJobTarget } from '@nexgile/platform-client'
import {
  buildSpecAgentJobPrompt,
  specAgentRuleActionOf,
  specAgentSourceCitations,
  parseSpecAgentAssumptions,
  parseSpecAgentGuesses,
  parseSpecAgentNamedSources,
  parseSpecAgentOpenPoints,
  parseSpecAgentOpenQuestions,
  withOpenPointKeys,
  openPointNumbersIn,
  isAmbiguousAnchor,
  resolveSourceAnchor,
  sourceAnchorsOf,
  specAgentRuleChanges,
  type SpecAgentGuess,
  type SpecAgentNamedSource,
  canWritePhase,
  currentPhase,
  explainSpecAgentDocumentReply,
  gateBlockReason,
  isPhaseApproved,
  parseWorkflowState,
  type SpecAgentCodeSnippet,
  type SpecAgentDocument,
  type SpecAgentJobKind,
  type SpecAgentKnowledgeSnippet,
  type SpecAgentJobPromptInput,
  type SpecAgentWritingRule,
  type SpecDocKind,
  type SpecType,
} from '@nexgile/spec-model'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { RULE_CHANGES_PROMPT_RULES } from '@nexgile/spec-model/feature-rules'
import { parseBugfix, parseRequirements } from '@nexgile/spec-model/grammar'
import { ApiError } from '../../http/errors.ts'
import { keptSentence } from '../../knowledge/labels/kept.ts'
import { readNote, readsOf } from '../../knowledge/outline/reads.ts'
import { outlinesOn } from '../../knowledge/outline/switch.ts'
import { stateNote, withStateNote } from '../../knowledge/states/note.ts'
import { authorizeSpecs, findLiveProject, isReadOnlyRefusal } from '../authz.ts'
import { createBlockSuggestion, type SuggestionActor } from '../suggestions.ts'
import { createThread, type CommentActor } from '../comments.ts'
import { checkNamedPoint, checkNamedSources, sourcesByPart, type CheckedSource, type RefusedSource } from '../requirement-sources.ts'
import { proposePoint } from '../open-points/agent.ts'
import { linkPoint, openPointsOn, SidesRefused } from '../open-points/service.ts'
import { proposeRuleChanges, rulesForDrafting } from '../feature-rules.ts'
import { firstFoundForm, quoteForms } from '../../mcp/tools/quote-forms.ts'
import { placeHunk, planSuggestions, type SelectionQuote, type SuggestionPlan } from './block-diff.ts'
import { codeQueryOf } from './code-query.ts'
import { invalid, registerAgentJobKind, type AgentJobKind, type AgentJobOutcome, type AgentJobsEnv, type CreateAgentJobInput } from './service.ts'
import { readerOfJob, type AgentJobRow } from './store.ts'
import { projectWritingStandard } from '../templates.ts'
import { rulesWithText } from '../agent-chat/rules-with-text.ts'
import { ruleSkillsOf } from '../agent-chat/skill-rules.ts'
import { shippedSkillOf } from '../builtin-skills.ts'
import { recordJobUses, type UsingJob } from '../skill-uses/record.ts'
import { skillInstructionsOf } from '@nexgile/spec-model/skills'
import { houseRulesOf } from '@nexgile/spec-model/skills/house-rules'
import { twoWaysOfJob } from '@nexgile/spec-model/two-ways'
import { writingLanguageOf } from '@nexgile/spec-model/writing-language'
import type { SpecAgentJobResult } from '@nexgile/spec-model'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { openQuestionsOf } from '../flags/raise.ts'
import { writeDraftDepth } from './draft-depth.ts'

const SPEC_TARGETS: readonly SpecDocKind[] = ['requirements', 'bugfix', 'design', 'tasks']
const STEERING_NAMES = { 'steering-product': 'product', 'steering-tech': 'tech', 'steering-structure': 'structure' } as const

const steeringName = (t: AgentJobTarget): 'product' | 'tech' | 'structure' | null => (t in STEERING_NAMES ? STEERING_NAMES[t as keyof typeof STEERING_NAMES] : null)

/**
 * The target is gone or changed kind between the request and the dispatch: the job ends `failed` with `target_gone`
 * (or `code`: SAG-08's `no_repository` when the project lost its repository).
 */
export class AgentJobTargetGone extends Error {
  constructor(
    readonly detail: string,
    readonly code: AgentJobErrorCode = 'target_gone',
  ) {
    super(`agent job target gone: ${detail}`)
    this.name = 'AgentJobTargetGone'
  }
}

export const invalidTarget = (reason: string, message: string) => new ApiError('invalid_target', message, { details: { reason } })

export interface TargetDocument {
  id: string
  projectId: string
  specId: string | null
  kind: SpecDocumentKind
  name: string | null
  title: string
  markdown: string
  revision: number
  lock: string
}

export interface SpecInfo {
  id: string
  projectId: string
  title: string
  type: SpecType
  workflow: Record<string, unknown>
}

const DOC_COLUMNS = (tx: OrgTx) => tx.fragment`
  d.id, d.project_id as "projectId", d.spec_id as "specId", d.kind, d.name, d.title, d.markdown, d.revision::float8 as revision, d.lock`

export async function readSpec(tx: OrgTx, projectId: string, specId: string): Promise<SpecInfo | null> {
  const rows = await tx.named('specs.agent_jobs.spec')<SpecInfo>`
    select id, project_id as "projectId", title, type, workflow from specs where org_id = ${tx.orgId} and id = ${specId} and project_id = ${projectId} and deleted_at is null`
  return rows[0] ?? null
}

export async function readSpecDocument(tx: OrgTx, specId: string, kind: SpecDocKind): Promise<TargetDocument | null> {
  const rows = await tx.named('specs.agent_jobs.spec_document')<TargetDocument>`
    select ${DOC_COLUMNS(tx)} from spec_documents d where d.org_id = ${tx.orgId} and d.spec_id = ${specId} and d.kind = ${kind} and d.deleted_at is null`
  return rows[0] ?? null
}

async function readSteeringDocument(tx: OrgTx, projectId: string, documentId: string): Promise<TargetDocument | null> {
  const rows = await tx.named('specs.agent_jobs.steering_document')<TargetDocument>`
    select ${DOC_COLUMNS(tx)} from spec_documents d
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.project_id = ${projectId} and d.spec_id is null and d.kind = 'steering' and d.deleted_at is null`
  return rows[0] ?? null
}

/** The documents of the prompt: every live document of the spec (approved ones marked), or the project's steering set. */
export async function promptDocuments(tx: OrgTx, job: AgentJobRow, spec: SpecInfo | null): Promise<SpecAgentDocument[]> {
  if (spec) {
    const state = parseWorkflowState(spec.workflow)
    const rows = await tx.named('specs.agent_jobs.spec_documents')<TargetDocument>`
      select ${DOC_COLUMNS(tx)} from spec_documents d
      where d.org_id = ${tx.orgId} and d.spec_id = ${spec.id} and d.deleted_at is null and d.kind = any(${`{${SPEC_TARGETS.join(',')}}`}::text[])
      order by array_position(${`{${SPEC_TARGETS.join(',')}}`}::text[], d.kind::text)`
    return rows.map((d) => ({
      target: d.kind as SpecDocKind,
      title: d.title,
      markdown: d.markdown,
      approved: d.lock === 'approved' || (state ? isPhaseApproved(state, d.kind as SpecDocKind) : false),
    }))
  }
  const rows = await tx.named('specs.agent_jobs.steering_documents')<TargetDocument>`
    select ${DOC_COLUMNS(tx)} from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${job.projectId} and d.spec_id is null and d.kind = 'steering' and d.deleted_at is null
      and d.name in ('product', 'tech', 'structure')
    order by array_position('{product,tech,structure}'::text[], d.name)`
  return rows.map((d) => ({ target: `steering-${d.name}` as AgentJobTarget, title: d.title, markdown: d.markdown, approved: d.lock === 'approved' }))
}

/** What `onResult` needs from the time the prompt was built. */
interface DocumentJobContext {
  base: string
  editorKind: SpecDocumentKind
  documentId: string
  selection: SelectionQuote | null
  /** GRN-6.1: the titles of the sources the prompt gave, as the agent cites them. */
  sourceTitles?: string[]
  /** GRN-6.2: the prompt asked where the agent had to guess. */
  guesses?: boolean
  /** TRC-1: the prompt asked for the sources of the text. */
  namedSources?: boolean
  /** REG-1: the prompt asked to name open points where sources contradict each other. */
  openPoints?: boolean
  /** REG-4: the answer has an `assumptions` block to read. */
  assumptions?: boolean
  /** DPH-4: the prompt asked for requirements in full depth: what it has beside the text is read too, for a page in this language. */
  inDepth?: { language: SpecLanguage }
  /** IMP-3: the rules the prompt listed, in its order: their rows' ids, and the ids people gave them. */
  rules?: Array<{ id: string; ref: string | null }>
}

function documentKind(kind: SpecAgentJobKind): AgentJobKind {
  return {
    kind,
    // SAG-04: an automation may refine a document; drafting one stays a person's choice
    automatable: kind === 'refine',
    takesSources: true,

    async authorize(tx, actor, input: CreateAgentJobInput, env) {
      if (!input.target) throw invalid('body.target', 'is required')
      if (input.selection && kind !== 'refine') throw invalid('body.selection', 'is only for refine')
      const target = input.target
      const steering = steeringName(target)
      let doc: TargetDocument | null
      let spec: SpecInfo | null = null
      if (steering) {
        if (input.specId) throw invalidTarget('spec_not_for_steering', 'A steering document belongs to the project, not to a spec: send documentId only.')
        if (!input.documentId) throw invalidTarget('document_required', 'documentId is required for a steering document.')
        doc = await readSteeringDocument(tx, input.projectId, input.documentId)
        if (!doc || doc.name !== steering) throw invalidTarget('not_steering_document', `documentId is not the project's ${steering} steering document.`)
        await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.edit', { projectId: input.projectId })
      } else {
        if (!input.specId) throw invalidTarget('spec_required', 'specId is required for a spec document.')
        spec = await readSpec(tx, input.projectId, input.specId)
        if (!spec) throw invalidTarget('spec_not_in_project', 'specId is not a spec of this project.')
        await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.edit', { projectId: input.projectId, specId: spec.id })
        doc = await readSpecDocument(tx, spec.id, target as SpecDocKind)
        if (!doc) throw invalidTarget('no_document_of_kind', `This spec has no ${target} document.`)
        if (input.documentId && input.documentId !== doc.id) throw invalidTarget('document_mismatch', `documentId is not the spec's ${target} document.`)
      }
      const state = spec ? parseWorkflowState(spec.workflow) : null
      if (doc.lock === 'approved' || (state && isPhaseApproved(state, target as SpecDocKind))) {
        throw new ApiError('phase_approved', 'This document is approved: reopen it before the agent works on it.')
      }
      if (spec && state && !canWritePhase(state, target as SpecDocKind)) {
        throw new ApiError('phase_gate', gateBlockReason(spec.title, state, target as SpecDocKind), { details: { waitingFor: currentPhase(state) } })
      }
      if (!input.selection && doc.markdown.length > AGENT_JOB_LIMITS.replyChars) {
        throw new ApiError('document_too_large', `This document is longer than ${AGENT_JOB_LIMITS.replyChars} characters: select the passage the agent should change.`, {
          details: { max: AGENT_JOB_LIMITS.replyChars },
        })
      }
      return { specId: spec?.id ?? null, documentId: doc.id, target, baseVersions: [{ documentId: doc.id, revision: doc.revision }] }
    },

    async buildRequest(tx, job, ctx) {
      if (!job.target || !job.documentId) throw new AgentJobTargetGone('no_target')
      const steering = steeringName(job.target)
      let spec: SpecInfo | null = null
      let doc: TargetDocument | null
      if (steering) {
        doc = await readSteeringDocument(tx, job.projectId, job.documentId)
      } else {
        spec = job.specId ? await readSpec(tx, job.projectId, job.specId) : null
        if (!spec) throw new AgentJobTargetGone('spec_deleted')
        doc = await readSpecDocument(tx, spec.id, job.target as SpecDocKind)
        if (doc && doc.id !== job.documentId) doc = null
      }
      if (!doc) throw new AgentJobTargetGone('document_deleted')
      const project = steering
        ? (await tx.named('specs.agent_jobs.project_name')<{ name: string }>`select name from spec_projects where org_id = ${tx.orgId} and id = ${job.projectId}`)[0]
        : null
      const state = spec ? parseWorkflowState(spec.workflow) : null
      const documents = await promptDocuments(tx, job, spec)
      const standard = await projectWritingStandard(tx, job.projectId)
      const language = writingLanguageOf({ kind: doc.kind, markdown: doc.markdown }, steering ? [] : documents.map((d) => ({ kind: d.target, markdown: d.markdown })), standard.language)
      // SSK-2.2: the team's writing rules for the target's kind
      const writingRules = ctx.skillRules && job.requestedBy ? await jobWritingRules(tx, job, job.requestedBy, ctx.fullDepth === true) : null
      // DPH-4: a whole requirements document comes in parts, with its open questions and how it stands with the list of cases
      const inDepth = ctx.fullDepth && job.target === 'requirements' && !job.selection ? { cases: writingRules?.hasCases === true, asked: (await openQuestionsOf(tx, doc.id)).flatMap((q) => (q.membersOnly ? [] : [q.question])) } : null
      const input: SpecAgentJobPromptInput = {
        kind,
        specName: spec?.title ?? project?.name ?? 'Project',
        specType: spec?.type ?? 'feature',
        flow: state?.flow ?? 'quick',
        ...(state?.designLevel ? { designLevel: state.designLevel } : {}),
        target: job.target,
        documents,
        ...(job.instruction ? { instruction: job.instruction } : {}),
        ...(job.selection && kind === 'refine' ? { selection: job.selection } : {}),
        repositoryAvailable: ctx.repositoryAvailable,
        // KB-1.2: the Specs read tools, so the agent reads whole knowledge files and documents when it needs them
        ...(ctx.specsTools ? { tools: ctx.specsTools } : {}),
        // GRN-6.1: the sources the person picked, read again as them
        ...(ctx.sources ? { sources: ctx.sources.sources, sourcesUnavailable: ctx.sources.unavailable } : {}),
        // GRN-9: requirements are written to the project's writing standard
        ...(job.target === 'requirements' ? { requirementsStandard: standard } : {}),
        // LNG-3: the document stays in its language; nothing is said while it and the project's are English
        ...(language === 'en' && standard.language === 'en' ? {} : { language }),
        // GRN-6.2: where the agent had to guess, it says so
        ...(ctx.guesses ? { guesses: true } : {}),
        // TRC-1: which words of which knowledge file its text rests on
        ...(ctx.namedSources ? { namedSources: true } : {}),
        // REG-1: two sources that cannot both hold are named, not chosen between
        ...(ctx.openPoints ? { openPoints: true } : {}),
        // REG-4: a fact that nothing gives is an assumption, not an invented number
        ...(ctx.assumptions ? { assumptions: true } : {}),
        // #2547: 03/04/2027 is asked with both readings
        ...(ctx.twoWays ? { twoWays: twoWaysOfJob(language) } : {}),
        ...(writingRules ? { writingRules: writingRules.rules } : {}),
        ...(inDepth ? { inDepth } : {}),
        // DSI-4: the team's words for what the documents are about
        ...(ctx.terms ? { terms: await ctx.terms({ specId: spec?.id ?? null, texts: [doc.markdown, job.instruction ?? '', spec?.title ?? '', ...documents.map((d) => d.markdown)] }) } : {}),
      }
      // IMP-3: the rules of today of the features the spec changes; the agent says which of them its criteria change
      const rules = ctx.ruleStates && spec && !job.selection && (job.target === 'requirements' || job.target === 'bugfix') ? await rulesForDrafting(tx, spec.id, ctx.ruleStates.at, RULE_CHANGES_PROMPT_RULES, { certainty: ctx.ruleStates.certainty }) : []
      if (rules.length > 0) input.featureRules = rules
      const prompt = buildSpecAgentJobPrompt(input)
      const sourceTitles = ctx.sources?.sources.map((source) => source.title) ?? []
      const context: DocumentJobContext = {
        base: doc.markdown,
        editorKind: doc.kind,
        documentId: doc.id,
        selection: job.selection,
        ...(sourceTitles.length > 0 ? { sourceTitles } : {}),
        ...(ctx.guesses ? { guesses: true } : {}),
        ...(ctx.namedSources ? { namedSources: true } : {}),
        ...(ctx.openPoints ? { openPoints: true } : {}),
        ...(ctx.assumptions ? { assumptions: true } : {}),
        ...(inDepth ? { inDepth: { language } } : {}),
        ...(rules.length > 0 ? { rules: rules.map((r) => ({ id: r.id, ref: r.ref })) } : {}),
      }
      const render = (found: Pick<SpecAgentJobPromptInput, 'knowledge' | 'knowledgeNotChecked' | 'codeSnippets'>) =>
        buildSpecAgentJobPrompt({ ...input, ...(found.knowledge?.length ? { knowledge: found.knowledge } : {}), ...(found.knowledgeNotChecked?.length ? { knowledgeNotChecked: found.knowledgeNotChecked } : {}), ...(found.codeSnippets?.length ? { codeSnippets: found.codeSnippets } : {}) })
      // SAG-02: the project's knowledge, as the person who asked (the spec's introduction is its first document)
      const knowledgeSearch = job.requestedBy
        ? { projectId: job.projectId, viewerId: job.requestedBy, specName: input.specName, title: doc.title, intro: (steering ? doc : documents[0])?.markdown ?? '', ...(job.instruction ? { instruction: job.instruction } : {}), documentId: doc.id }
        : undefined
      const plan = { prompt, context, render, ...(knowledgeSearch ? { knowledgeSearch } : {}), ...(ctx.specsTools ? { specsTools: true } : {}) }
      // SAG-07: a design document gets passages of the project's code (the spec's name and the document's headings, and
      // LNG-4: what the code calls the project's terms in them)
      if (job.target !== 'design' || !ctx.repositoryAvailable) return plan
      const query = codeQueryOf(input.specName, documents, ctx.allTerms ? await ctx.allTerms() : [])
      return query ? { ...plan, codeSearch: { query, render: (codeSnippets) => render({ codeSnippets }) } } : plan
    },

    textsOf(reply, raw) {
      const context = raw as DocumentJobContext
      const parsed = explainSpecAgentDocumentReply(reply)
      if (!parsed.ok) return []
      const suggested = planSuggestions({ base: context.base, reply: parsed.markdown, kind: context.editorKind, ...(context.selection ? { selection: context.selection } : {}) }).suggestions.map((s) => s.markdown)
      return context.inDepth ? [...suggested, ...parseSpecAgentOpenQuestions(reply).map((q) => q.question)] : suggested
    },

    async onResult(env: AgentJobsEnv, job, result, raw) {
      const context = raw as DocumentJobContext
      const parsed = explainSpecAgentDocumentReply(result.reply)
      if (!parsed.ok) return { error: 'no_document', detail: parsed.problem }
      // REG-1: the open points it names get their keys before the text is compared
      const markdown = context.openPoints ? withOpenPointKeys(parsed.markdown, await proposeDraftedPoints(env, job, result.reply, context)) : parsed.markdown
      if (context.openPoints) await linkNamedPoints(env, job, markdown, context)
      const planned = planSuggestions({ base: context.base, reply: markdown, kind: context.editorKind, ...(context.selection ? { selection: context.selection } : {}) })
      // GRN-6.2: a guess is about text the agent wrote, so only an answer that changed something has any
      const guesses = context.guesses ? parseSpecAgentGuesses(result.reply) : []
      await proposeDraftedRuleChanges(env, job, result.reply, markdown, context)
      const { inDepth } = context
      const writeDepth = async () => {
        if (inDepth && job.requestedBy) await writeDraftDepth(env, job, result.reply, { documentId: context.documentId, kind: context.editorKind, markdown, language: inDepth.language }, await commentActorOf(env, job, job.requestedBy, result))
      }
      if (planned.suggestions.length === 0) {
        // a page that says everything already can still have something that nobody answered
        await writeDepth()
        return { suggestionCount: 0, skippedCount: planned.skipped }
      }
      // GRN-6.1: a suggestion that cites the person's sources says which in its note
      const titles = context.sourceTitles ?? []
      const plan: SuggestionPlan =
        titles.length === 0
          ? planned
          : {
              ...planned,
              suggestions: planned.suggestions.map((p) => {
                const note = specAgentSourceCitations(p.markdown, titles, SUGGESTION_LIMITS.noteChars)
                return note ? { ...p, note } : p
              }),
            }
      const named = context.namedSources ? parseSpecAgentNamedSources(result.reply) : []
      const assumed = context.assumptions ? await proposeDraftedAssumptions(env, job, result.reply, context) : []
      const sourced = named.length > 0 || assumed.length > 0 ? await plannedSources(env, job, { markdown, kind: context.editorKind }, plan, named, assumed) : null
      const { outcome: written, sources: kept } = await writeBlockSuggestions(env, job, result, context.documentId, sourced?.plan ?? plan)
      if (sourced) env.logger.info('Agent job: sources named', { event: 'specs.agent_job.sources', job_id: job.id, org_id: job.orgId, named: named.length, assumed: assumed.length, kept, unplaced: sourced.unplaced, refused: problemCounts(sourced.refused) })
      if ('error' in written || written.suggestionCount === 0) return written
      await writeDepth()
      if (guesses.length === 0) return written
      return { ...written, guessCount: await writeGuessComments(env, job, result, context.documentId, guesses) }
    },
  }
}

/**
 * REG-1: the contradictions of the answer, each a proposed point about the spec (or the steering document), written by
 * the agent for the person who asked, and the key each got by the agent's own number. A point about the same passages is
 * named in its place, whatever became of it, and so is one where a person called the sentence of a source out of date; one with words its sources do not have, or that the project has no room
 * for, gets no key. Points never fail the job: the draft itself is what was asked for.
 */
async function proposeDraftedPoints(env: AgentJobsEnv, job: AgentJobRow, reply: string, context: DocumentJobContext): Promise<Map<number, string>> {
  const keys = new Map<number, string>()
  const { openPoints } = env
  const userId = job.requestedBy
  if (!openPoints || !userId || !openPointsOn(openPoints, job.orgId, userId) || !env.flagEnabled('specs.knowledge', { orgId: job.orgId, userId })) return keys
  const named = parseSpecAgentOpenPoints(reply)
  if (named.length === 0) return keys
  const actor = pointActorOf(job, userId)
  const sourceRef = pointRefOf(job)
  const counts = { proposed: 0, there: 0, refused: 0, left_out: 0 }
  for (const point of named) {
    try {
      const made = await env.db.withOrg(
        job.orgId,
        async (tx) => {
          await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.comment', { projectId: job.projectId })
          const project = await findLiveProject(tx, job.projectId)
          if (!project) throw new ApiError('not_found')
          return proposePoint(tx, openPoints, { userId }, actor, project, { ...point, links: [job.specId ? { specId: job.specId } : { documentId: context.documentId }], sourceRef, oncePerSentence: 'outdated' })
        },
        { userId, name: 'specs.agent_jobs.open_point' },
      )
      keys.set(point.n, openPointKey(made.number))
      counts[made.result === 'proposed' ? 'proposed' : 'there']++
    } catch (err) {
      if (err instanceof SidesRefused) counts.refused++
      else {
        counts.left_out++
        env.logger.warn('Agent job: an open point was left out', { event: 'specs.agent_job.open_point_failed', job_id: job.id, org_id: job.orgId, error_code: err instanceof ApiError ? err.code : 'error' })
      }
    }
  }
  env.logger.info('Agent job: open points named', { event: 'specs.agent_job.open_points', job_id: job.id, org_id: job.orgId, named: named.length, ...counts })
  return keys
}

/**
 * REG-1: a question that the project has a point about already is named by its key, and is a question of this document as
 * much as a new one: the point concerns the spec (or the steering document) too, so that it holds an approval back. Only
 * points that wait for a decision, and only those that the answer names and the document did not.
 */
async function linkNamedPoints(env: AgentJobsEnv, job: AgentJobRow, markdown: string, context: DocumentJobContext): Promise<void> {
  const { openPoints } = env
  const userId = job.requestedBy
  if (!openPoints || !userId || !openPointsOn(openPoints, job.orgId, userId)) return
  const before = new Set(openPointNumbersIn(context.base))
  const numbers = openPointNumbersIn(markdown).filter((n) => !before.has(n))
  if (numbers.length === 0) return
  const waiting = await env.db.withOrg(
    job.orgId,
    (tx) => tx.named('specs.agent_jobs.points_named')<{ number: number }>`
      select number from open_points where org_id = ${tx.orgId} and project_id = ${job.projectId} and state in ('proposed', 'open')
        and number = any(array(select n::int from jsonb_array_elements_text(${numbers}::jsonb) n)) order by number`,
    { userId, name: 'specs.agent_jobs.points_named' },
  )
  for (const { number } of waiting) {
    try {
      await linkPoint(openPoints, { userId }, pointActorOf(job, userId), job.orgId, job.projectId, number, job.specId ? { specId: job.specId } : { documentId: context.documentId })
    } catch (err) {
      env.logger.warn('Agent job: an open point does not name the document that names it', { event: 'specs.agent_job.open_point_link_failed', job_id: job.id, org_id: job.orgId, error_code: err instanceof ApiError ? err.code : 'error' })
    }
  }
}

/** An assumption of the answer that is a point of the project now, as the source of the places that rest on it. */
interface PlacedAssumption {
  places: readonly string[]
  checked: CheckedSource
}

/**
 * REG-4: the assumptions of the answer, each a proposed point about the spec (or the steering document), written by the
 * agent for the person who asked. One whose question the project has already is that one, and what holds is the source
 * once it was confirmed. They never fail the job.
 */
async function proposeDraftedAssumptions(env: AgentJobsEnv, job: AgentJobRow, reply: string, context: DocumentJobContext): Promise<PlacedAssumption[]> {
  const { openPoints } = env
  const userId = job.requestedBy
  if (!openPoints || !userId || !openPointsOn(openPoints, job.orgId, userId)) return []
  const named = parseSpecAgentAssumptions(reply)
  const actor = pointActorOf(job, userId)
  const out: PlacedAssumption[] = []
  const counts = { proposed: 0, there: 0, left_out: 0 }
  for (const { places, ...assumption } of named) {
    try {
      const source = await env.db.withOrg(
        job.orgId,
        async (tx) => {
          await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.comment', { projectId: job.projectId })
          const project = await findLiveProject(tx, job.projectId)
          if (!project) throw new ApiError('not_found')
          const made = await proposePoint(tx, openPoints, { userId }, actor, project, { ...assumption, kind: 'assumption', links: [job.specId ? { specId: job.specId } : { documentId: context.documentId }], sourceRef: pointRefOf(job) })
          counts[made.result === 'proposed' ? 'proposed' : 'there']++
          // one that was wrong, or that a person dismissed, is no source of anything
          return made.state === 'wrong' || made.state === 'dismissed' ? null : checkNamedPoint(tx, job.projectId, openPointKey(made.number))
        },
        { userId, name: 'specs.agent_jobs.assumption' },
      )
      if (source) out.push({ places, checked: source })
    } catch (err) {
      counts.left_out++
      env.logger.warn('Agent job: an assumption was left out', { event: 'specs.agent_job.open_point_failed', job_id: job.id, org_id: job.orgId, error_code: err instanceof ApiError ? err.code : 'error' })
    }
  }
  if (named.length > 0) env.logger.info('Agent job: assumptions named', { event: 'specs.agent_job.assumptions', job_id: job.id, org_id: job.orgId, named: named.length, ...counts })
  return out
}

/** Who writes a job's points: the person who asked, through their agent or an automation. */
const pointActorOf = (job: AgentJobRow, userId: string) =>
  job.automationId ? { userId, source: 'automation' as const, sourceRef: `automation:${job.automationId}` } : { userId, source: 'agent' as const, sourceRef: `agent-job:${job.id}` }
const pointRefOf = (job: AgentJobRow) => (job.automationId ? { automationId: job.automationId, agentRunId: job.id } : { agentRunId: job.id })

/** How many of the refused sources had each problem, for a log line. */
function problemCounts(refused: readonly RefusedSource[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const r of refused) counts[r.problem] = (counts[r.problem] ?? 0) + 1
  return counts
}

/**
 * TRC-1: the plan with each source on the suggestion that holds its place (REG-4: the assumptions among them). The files and words are checked as the person
 * who asked, now; a source that is not what it says, or is for a place the agent's text does not have, is refused. One
 * for text the agent left as it was goes with no suggestion.
 */
async function plannedSources(env: AgentJobsEnv, job: AgentJobRow, text: { markdown: string; kind: SpecDocumentKind }, plan: SuggestionPlan, named: readonly SpecAgentNamedSource[], assumed: readonly PlacedAssumption[]): Promise<{ plan: SuggestionPlan; refused: RefusedSource[]; unplaced: number }> {
  const userId = job.requestedBy
  const who = { orgId: job.orgId, ...(userId ? { userId } : {}) }
  if (!userId || !env.flagEnabled('specs.requirement_sources', who)) return { plan, refused: [], unplaced: 0 }
  const { checked, refused } =
    named.length > 0 && env.flagEnabled('specs.knowledge', who)
      ? await env.db.withOrg(job.orgId, (tx) => checkNamedSources(tx, { userId }, job.projectId, named), { userId, name: 'specs.agent_jobs.sources' })
      : { checked: [], refused: [] }
  const places = sourceAnchorsOf(text.markdown, text.kind)
  const found = named.flatMap((source, index) => {
    if (!checked[index]) return []
    const anchor = resolveSourceAnchor(source.anchor, places)
    if (anchor && !isAmbiguousAnchor(source.anchor, anchor)) return [{ anchor, checked: checked[index]! }]
    refused.push({ index, problem: anchor ? 'anchor_repeated' : 'anchor_not_found' })
    return []
  })
  // an assumption the document has no such place for stays a point of the spec
  for (const { places: rests, checked: source } of assumed) {
    for (const id of rests) {
      const anchor = resolveSourceAnchor(id, places)
      if (anchor && !isAmbiguousAnchor(id, anchor)) found.push({ anchor, checked: source })
    }
  }
  const { of, left } = sourcesByPart(found, plan.suggestions.map((p) => p.markdown), text.kind)
  return {
    plan: { ...plan, suggestions: plan.suggestions.map((p, i) => ({ ...p, ...(of(i) ? { sources: of(i)! } : {}) })) },
    refused,
    unplaced: left,
  }
}

/**
 * IMP-3: what the answer says its criteria do to the rules of today, as proposals on the spec. A criterion the answer's
 * document does not have is left out. The proposals never fail the job: the draft itself is what was asked for.
 */
async function proposeDraftedRuleChanges(env: AgentJobsEnv, job: AgentJobRow, reply: string, markdown: string, context: DocumentJobContext): Promise<void> {
  const rules = context.rules ?? []
  if (rules.length === 0 || !job.specId || !job.requestedBy || !env.flagEnabled('specs.rule_states', { orgId: job.orgId, userId: job.requestedBy })) return
  const drafted = specAgentRuleChanges(reply, rules)
  if (drafted.length === 0) return
  const specId = job.specId
  try {
    const file = context.editorKind === 'bugfix' ? parseBugfix(markdown) : parseRequirements(markdown)
    const written = new Map((file.criteria ?? []).map((c) => [c.id, c.text]))
    const proposals = drafted.filter((d) => written.has(d.criterion)).map((d) => ({ criterionId: d.criterion, criterionText: written.get(d.criterion)!, ruleId: rules[d.rule - 1]!.id, action: d.action, reason: d.reason }))
    const actor = job.automationId ? { source: 'automation' as const, sourceRef: `automation:${job.automationId}` } : { source: 'agent' as const, sourceRef: `agent-job:${job.id}` }
    const made = await env.db.withOrg(job.orgId, (tx) => proposeRuleChanges(tx, env.events, { userId: job.requestedBy!, ...actor }, specId, proposals, new Date(env.now())), { name: 'specs.rule_changes.propose' })
    env.logger.info('A draft proposed which rules its criteria change', { event: 'specs.rule_changes.proposed', job_id: job.id, org_id: job.orgId, spec_id: specId, proposed: made, left_out: drafted.length - made })
  } catch (err) {
    env.logger.warn('The rule changes of a draft could not be kept', { event: 'specs.rule_changes.propose_failed', job_id: job.id, org_id: job.orgId, error_name: err instanceof Error ? err.name : typeof err })
  }
}

/** SSK-2.2: the skills of the project tied to the target's kind of writing, with their current text (and, DPH-3, the list of cases under it), as `userId` may read them. */
async function jobWritingRules(tx: OrgTx, job: Pick<AgentJobRow, 'target'> & UsingJob, userId: string, fullDepth: boolean): Promise<{ rules: SpecAgentWritingRule[]; hasCases: boolean }> {
  const { projectId } = job
  const action = job.target === null ? null : specAgentRuleActionOf(job.target)
  const out: SpecAgentWritingRule[] = []
  let hasCases = false
  if (!action) return { rules: out, hasCases }
  const used: string[] = []
  for (const skill of await rulesWithText(tx, { userId, projectId }, await ruleSkillsOf(tx, projectId, fullDepth, action), action, fullDepth)) {
    used.push(skill.id)
    if (skill.cases?.text) hasCases = true
    const shipped = shippedSkillOf(skill.source)
    out.push({ name: skill.name, title: skill.title, instructions: skill.words, houseRules: shipped ? houseRulesOf(skillInstructionsOf(skill.markdown), skillInstructionsOf(shipped.markdown)) : null })
  }
  await recordJobUses(tx, job, used)
  return { rules: out, hasCases }
}

/**
 * GRN-6.2: each place the agent had to guess as an SPC-05 comment thread on its passage (`createThread`), written by
 * the agent for the person who asked (source `agent`, the job's run on its badge; for a job an automation started, that
 * automation's), with what it assumed as the comment. The quote is looked for in the live document, where the
 * suggestions just made hold the agent's text (as written, then without Markdown marks: `quoteForms`). A quote not
 * found, or found more than once, and a text SPC-05 refuses (a credential in it) are left out; a comment limit, the
 * kill switch turned off meanwhile, or the document gone stop the rest. A guess never fails the job. Returns how many
 * threads were made.
 */
export async function writeGuessComments(env: AgentJobsEnv, job: AgentJobRow, result: Pick<SpecAgentJobResult, 'usage'>, documentId: string, guesses: readonly SpecAgentGuess[]): Promise<number> {
  const comments = env.comments
  if (!comments || !job.requestedBy || guesses.length === 0) return 0
  if (!env.flagEnabled('specs.agent_job_guesses', { orgId: job.orgId, userId: job.requestedBy })) return 0
  const actor = await commentActorOf(env, job, job.requestedBy, result)
  let made = 0
  for (const guess of guesses.slice(0, AGENT_JOB_LIMITS.guessesMax)) {
    try {
      await firstFoundForm(quoteForms({ exact: guess.quote }), (form) => createThread(comments, actor, job.orgId, documentId, { anchor: { type: 'quote', quote: form.quote }, body: guess.text }))
      made++
    } catch (err) {
      const code = err instanceof ApiError ? err.code : null
      // not placed, or refused for this text only: the next guess may still be
      if (code === 'anchor_not_found' || code === 'anchor_ambiguous' || code === 'secret_in_comment' || code === 'validation_failed' || code === 'too_many_mentions' || code === 'mention_not_member') continue
      // a limit, the kill switch, or the document or access gone: none of the rest can be made either
      env.logger.warn('Agent job: guesses left out', { event: 'specs.agent_job.guesses_stopped', job_id: job.id, org_id: job.orgId, error_code: code ?? 'error', left_out: guesses.length - made })
      break
    }
  }
  return made
}

/** The agent, for the person who asked, as the author of a comment; for a job an automation started, that automation's. */
async function commentActorOf(env: AgentJobsEnv, job: AgentJobRow, userId: string, result: Pick<SpecAgentJobResult, 'usage'>): Promise<CommentActor> {
  const model = modelOf(result)
  return job.automationId
    ? { userId, source: 'automation', sourceDetails: { automationId: job.automationId, ...(await automationNameOf(env, job.orgId, job.automationId, job.id)), agentRunId: job.id, ...model } }
    : { userId, source: 'agent', sourceDetails: { agentRunId: job.id, ...model } }
}

/** SAG-04: the name of the automation that started a job, for its suggestions' badge (none once it was deleted). */
/** The automation's name, and AUTO-3's `testRun` when the job is a Test run's (shown "Test run"). */
async function automationNameOf(env: AgentJobsEnv, orgId: string, automationId: string, jobId: string): Promise<{ automationName?: string; testRun?: true }> {
  const rows = await env.db.withOrg(
    orgId,
    (tx) => tx.named('specs.agent_jobs.automation_name')<{ name: string; test: boolean }>`
      select a.name, exists (select 1 from automation_runs r where r.org_id = a.org_id and r.automation_id = a.id and r.agent_job_id = ${jobId} and r.test) as test
      from automations a where a.org_id = ${tx.orgId} and a.id = ${automationId}`,
    { name: 'specs.agent_jobs.automation_name' },
  )
  const row = rows[0]
  if (!row) return {}
  return { automationName: row.name.slice(0, 200), ...(row.test ? { testRun: true as const } : {}) }
}

/**
 * REG-3: which files the prompt quoted are drafts or replaced, for an answer that does not say what rests on what. One that
 * names its files has this under each suggestion instead (`storeCreated`).
 */
async function draftsAtHand(env: AgentJobsEnv, job: AgentJobRow): Promise<string | null> {
  return env.db.withOrg(
    job.orgId,
    async (tx) => {
      const rows = await tx.named('specs.agent_jobs.quoted_files')<{ id: string }>`
        select distinct f.id from agent_jobs j cross join lateral jsonb_to_recordset(coalesce(j.knowledge_used, '[]'::jsonb)) as u ("fileId" uuid) join knowledge_files f on f.id = u."fileId" and f.org_id = j.org_id
        where j.id = ${job.id} and j.org_id = ${tx.orgId} and f.status <> 'deleted'`
      return rows.length > 0 ? stateNote(tx, rows.map((r) => r.id), 'at_hand') : null
    },
    { files: readerOfJob(job), name: 'specs.agent_jobs.drafts_at_hand' },
  )
}

/**
 * TRC-8: which chapters of the long files the agent read for this job, and which not; null when there is nothing to say. Everyone
 * who reads the document reads the note, so a file that only some people may open is not in it (SRC-6, SCP-2).
 */
async function chaptersNote(env: AgentJobsEnv, job: AgentJobRow): Promise<string | null> {
  return env.db.withOrg(job.orgId, async (tx) => (outlinesOn(tx.orgId) ? readNote(await readsOf(tx, { jobId: job.id })) : null), { files: 'nobody', isServiceToken: true, name: 'specs.agent_jobs.chapters_read' })
}

/**
 * SRC-15: how many files the job did not get because of their labels; null for none. As `chaptersNote`, without those that only some
 * people may open.
 */
async function keptNote(env: AgentJobsEnv, job: AgentJobRow): Promise<string | null> {
  return env.db.withOrg(
    job.orgId,
    async (tx) => {
      const [row] = await tx.named('specs.agent_jobs.kept_files')<{ n: number }>`
        select count(*)::int as n from agent_jobs j join knowledge_files f on f.org_id = j.org_id and f.id = any(j.kept_files) and f.status <> 'deleted' where j.org_id = ${tx.orgId} and j.id = ${job.id}`
      return row && row.n > 0 ? keptSentence(row.n) : null
    },
    { files: 'nobody', isServiceToken: true, name: 'specs.agent_jobs.kept_files' },
  )
}

/** Refuses a job whose suggestions would be more than a document holds: none is written then. */
export async function noRoomFor(env: AgentJobsEnv, job: AgentJobRow, documentId: string, count: number): Promise<AgentJobOutcome | null> {
  const max = Math.min(env.suggestions.maxPending ?? 500, 500)
  const pending = await env.db.withOrg(
    job.orgId,
    async (tx) =>
      (
        await tx.named('specs.agent_jobs.pending_count')<{ n: number }>`
          select count(*)::int as n from spec_suggestions where org_id = ${tx.orgId} and document_id = ${documentId} and status = 'pending'`
      )[0]?.n ?? 0,
    { name: 'specs.agent_jobs.pending_count' },
  )
  return pending + count > max ? { error: 'too_many_pending', detail: `pending:${pending}` } : null
}

const modelOf = (result: Pick<SpecAgentJobResult, 'usage'>) => (result.usage.model ? { model: result.usage.model.slice(0, 100) } : {})

/** The agent, for the person who asked: who a job's suggestions are of. */
export const agentActorOf = (job: AgentJobRow, userId: string, result: Pick<SpecAgentJobResult, 'usage'>): SuggestionActor => ({
  userId,
  source: 'agent',
  sourceRef: `agent-job:${job.id}`,
  sourceDetails: { agentRunId: job.id, ...modelOf(result) },
})

/** What a job comes to when a suggestion was refused in a way that holds for the ones after it too, or null. `so`: what it has written and left out. */
export function endedBy(err: unknown, so: { suggestionCount: number; skippedCount: number }): AgentJobOutcome | null {
  const code = err instanceof ApiError ? err.code : null
  if (code === 'limit_reached' || code === 'suggestions_paused') return so
  if (code === 'feature_disabled') return { error: 'feature_disabled', status: 'canceled', ...so }
  if (isReadOnlyRefusal(err)) return { error: 'project_read_only', status: 'canceled', ...so }
  if (code === 'not_found') return { error: 'target_gone', detail: 'document_deleted', ...so }
  return null
}

/**
 * SAG-01 step 6: the planned whole-block suggestions written into the live document as the agent's (actor: the person
 * who asked, source `agent`, `agent-job:<jobId>`; for a job an automation started, source `automation`,
 * `automation:<id>`, with the job's run kept), within the document's pending cap. `ids[i]` is the record of the
 * plan's i-th suggestion, or null when it was skipped (the text changed while the agent worked, or SPC-15 could not
 * place it). `sources` is how many sources were stored with them (TRC-1). SAG-08's analysis writes its EARS rewrites
 * through it too.
 */
export async function writeBlockSuggestions(
  env: AgentJobsEnv,
  job: AgentJobRow,
  result: Pick<SpecAgentJobResult, 'usage'>,
  documentId: string,
  plan: SuggestionPlan,
  /** SAG-06: another actor than the agent's (a drift check's suggestions are the `automation` source's). */
  as?: SuggestionActor,
): Promise<{ outcome: AgentJobOutcome; ids: Array<string | null>; sources: number }> {
  let sources = 0
  const ids: Array<string | null> = plan.suggestions.map(() => null)
  if (plan.suggestions.length === 0) return { outcome: { suggestionCount: 0, skippedCount: plan.skipped }, ids, sources }
  if (!job.requestedBy) return { outcome: { error: 'target_gone', detail: 'requester_deleted' }, ids, sources }
  const full = await noRoomFor(env, job, documentId, plan.suggestions.length)
  if (full) return { outcome: full, ids, sources }
  const model = modelOf(result)
  const actor: SuggestionActor = as ??
    (job.automationId
      ? {
          // SAG-04: a job an automation started suggests as that automation, for the person it runs as ("Automation
          // <name>" by <person>), and `automation:<id>` keeps its own work from starting it again (the loop guard)
          userId: job.requestedBy,
          source: 'automation',
          sourceRef: `automation:${job.automationId}`,
          sourceDetails: { automationId: job.automationId, ...(await automationNameOf(env, job.orgId, job.automationId, job.id)), agentRunId: job.id, ...model },
        }
      : agentActorOf(job, job.requestedBy, result))
  const drafts = plan.suggestions.some((p) => p.sources) ? null : await draftsAtHand(env, job)
  // said once, with the first suggestion
  const atHand = [await chaptersNote(env, job), await keptNote(env, job)].filter((note) => note !== null)
  const own = new Set<string>()
  let made = 0
  let skipped = plan.skipped
  for (let i = 0; i < plan.suggestions.length; i++) {
    const planned = plan.suggestions[i]!
    const more = [...(drafts ? [drafts] : []), ...(made === 0 ? atHand : [])].join('\n') || null
    try {
      const out = await createBlockSuggestion(env.suggestions, actor, job.orgId, documentId, {
        place: (doc) => {
          const at = placeHunk(doc, plan.baseKeys, planned.hunk, own)
          return at ? { ...at, markdown: planned.markdown } : null
        },
        ...(planned.note || more ? { note: withStateNote(planned.note ?? null, more, SUGGESTION_LIMITS.noteChars)! } : {}),
        ...(planned.sources ? { sources: planned.sources } : {}),
      })
      if ('row' in out) {
        own.add(out.row.id)
        ids[i] = out.row.id
        sources += out.sources.filter((source) => 'id' in source).length
        made++
      } else skipped++
    } catch (err) {
      const outcome = endedBy(err, { suggestionCount: made, skippedCount: skipped + plan.suggestions.length - i })
      if (outcome) return { outcome, ids, sources }
      throw err
    }
  }
  return { outcome: { suggestionCount: made, skippedCount: skipped }, ids, sources }
}

export const draftKind = documentKind('draft')
export const refineKind = documentKind('refine')

let registered = false
/** Registers `draft` and `refine` (once per process). */
export function registerDocumentJobKinds(): void {
  if (registered) return
  registered = true
  registerAgentJobKind(draftKind)
  registerAgentJobKind(refineKind)
}
