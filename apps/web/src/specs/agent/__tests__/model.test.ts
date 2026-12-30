/**
 * SAG-01 step 8 without React: which documents the agent works on and who sees its buttons, the passage Ask agent
 * sends (checked against the server's own reading of the document, spec-editor's `findQuote`, so the quote finds the
 * selected range there), the status, error, time and cost words, who may cancel, and the sentence of each refusal.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_JOB_ERROR_CODES, ERROR_CODES, type AgentJob, type Suggestion } from '@nexgile/platform-client'
import { proposeSuggestion, yjsAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { en } from '../../__tests__/fixtures'
import {
  agentActionsShown,
  agentProblem,
  agentTargetOf,
  canCancel,
  costWords,
  durationWords,
  elapsedSeconds,
  firstChars,
  jobErrorKey,
  jobProblem,
  lastChars,
  namedSourceProblem,
  selectionQuote,
  selectionText,
  suggestionsOfRun,
  targetBody,
} from '../model'

const SPEC = '01a2273d-97a2-7000-9e62-0000000000c1'
const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'
const ANN = '01a2273d-97a2-7000-9e62-0000000000b2'
const BEN = '01a2273d-97a2-7000-9e62-0000000000b1'
const EDIT = ['project.view', 'document.read', 'document.suggest', 'document.edit', 'suggestion.decide']

const ctxOf = (o: Partial<{ kind: SpecDocumentKind; specId: string | null; name: string | null; allowed: string[]; mode: 'editing' | 'suggesting' | 'viewing' }> = {}) => ({
  kind: o.kind ?? ('requirements' as SpecDocumentKind),
  specId: o.specId === undefined ? SPEC : o.specId,
  name: o.name ?? null,
  documentId: DOC,
  allowed: o.allowed ?? EDIT,
  mode: o.mode ?? ('editing' as const),
})

describe('the document an agent job targets', () => {
  test("a spec's four documents and the project's product, tech and structure steering documents", () => {
    for (const kind of ['requirements', 'bugfix', 'design', 'tasks'] as const) expect(agentTargetOf(ctxOf({ kind }))).toBe(kind)
    for (const name of ['product', 'tech', 'structure']) expect(agentTargetOf(ctxOf({ kind: 'steering', specId: null, name }))).toBe(`steering-${name}` as never)
  })

  test('nothing else: another steering document, a product document, a system design, a steering kind inside a spec', () => {
    expect(agentTargetOf(ctxOf({ kind: 'steering', specId: null, name: 'api-rules' }))).toBeNull()
    expect(agentTargetOf(ctxOf({ kind: 'steering', specId: null, name: null }))).toBeNull()
    expect(agentTargetOf(ctxOf({ kind: 'product', specId: null, name: 'product' }))).toBeNull()
    expect(agentTargetOf(ctxOf({ kind: 'system_design' }))).toBeNull()
    expect(agentTargetOf(ctxOf({ kind: 'steering', name: 'product' }))).toBeNull()
  })

  test('the body names the spec for its documents and the document for a steering one', () => {
    expect(targetBody(ctxOf({ kind: 'design' }))).toEqual({ target: 'design', specId: SPEC })
    expect(targetBody(ctxOf({ kind: 'steering', specId: null, name: 'tech' }))).toEqual({ target: 'steering-tech', documentId: DOC })
    expect(targetBody(ctxOf({ kind: 'steering', specId: null, name: 'notes' }))).toBeNull()
  })

  test('the buttons show to people who may edit, in Editing and Suggesting, never while viewing (A6)', () => {
    expect(agentActionsShown(ctxOf())).toBe(true)
    expect(agentActionsShown(ctxOf({ mode: 'suggesting' }))).toBe(true)
    expect(agentActionsShown(ctxOf({ mode: 'viewing' }))).toBe(false)
    // a Commenter and a Viewer
    expect(agentActionsShown(ctxOf({ allowed: ['project.view', 'document.read', 'document.suggest'], mode: 'suggesting' }))).toBe(false)
    expect(agentActionsShown(ctxOf({ allowed: ['project.view', 'document.read'], mode: 'viewing' }))).toBe(false)
    expect(agentActionsShown(ctxOf({ kind: 'steering', specId: null, name: 'api-rules' }))).toBe(false)
  })
})

describe('the passage of Ask agent', () => {
  test('context is cut by UTF-16 units but never inside a surrogate pair (C2)', () => {
    expect(lastChars('abc', 64)).toBe('abc')
    expect(firstChars('abc', 64)).toBe('abc')
    // '🌍' is two units: a cut through it drops the half
    expect(lastChars('x🌍yz', 4)).toBe('🌍yz')
    expect(lastChars('x🌍yz', 3)).toBe('yz')
    expect(lastChars('x🌍yz', 5)).toBe('x🌍yz')
    expect(lastChars('🌍yz', 3)).toBe('yz')
    expect(firstChars('ab🌍', 3)).toBe('ab')
    expect(firstChars('ab🌍', 4)).toBe('ab🌍')
  })

  /** The ProseMirror position where `text` starts in the document (the n-th occurrence). */
  function posOf(pm: ProseMirrorNode, text: string, nth = 0): number {
    let found = -1
    let seen = 0
    pm.descendants((node, pos) => {
      if (found >= 0 || !node.isText) return found < 0
      let at = node.text!.indexOf(text)
      while (at >= 0) {
        if (seen === nth) {
          found = pos + at
          return false
        }
        seen++
        at = node.text!.indexOf(text, at + 1)
      }
      return true
    })
    if (found < 0) throw new Error(`"${text}" is not in the document`)
    return found
  }

  /** The quote of the range from `start` to the end of `end`, and where the server's reading finds it. */
  function roundTrip(markdown: string, kind: SpecDocumentKind, start: string, end: string, nth = 0) {
    const collab = yjsAdapter.fromMarkdown(markdown, kind)
    const pm = yjsAdapter.read(collab, kind)
    const from = posOf(pm, start, nth)
    const to = posOf(pm, end, nth) + end.length
    const quote = selectionQuote(pm, { from, to })
    if (!quote.ok) throw new Error(quote.reason)
    const found = yjsAdapter.findQuote(collab, kind, { exact: quote.selection.exact, prefix: quote.selection.prefix ?? '', suffix: quote.selection.suffix ?? '' })
    return { quote: quote.selection, found, from, to }
  }

  const REQUIREMENTS = [
    '# Requirements Document: Session timeout',
    '',
    '## Introduction',
    '',
    'Sessions end after **15 minutes** without activity, with a `warning` first.',
    '',
    '## Requirements',
    '',
    '### Requirement 1: Idle timeout',
    '',
    '**User Story:** As a user, I want idle sessions to end, so that nobody uses my account.',
    '',
    '#### Acceptance Criteria',
    '',
    '1. WHEN a session is idle for 15 minutes THEN the system SHALL end it',
    '2. WHEN a session ends THEN the system SHALL show the sign-in page',
    '',
  ].join('\n')

  test('a passage inside a paragraph with bold and code: the server finds exactly that range', () => {
    const r = roundTrip(REQUIREMENTS, 'requirements', 'after', 'warning')
    expect(r.quote.exact).toBe('after 15 minutes without activity, with a warning')
    expect(r.quote.prefix).toBe('Sessions end ')
    expect(r.quote.suffix).toBe(' first.')
    expect(r.found).toMatchObject({ count: 1, from: r.from, to: r.to })
  })

  test('a passage across two acceptance criteria joins them with a newline, as the server reads them', () => {
    const r = roundTrip(REQUIREMENTS, 'requirements', 'SHALL end it', 'SHALL show')
    expect(r.quote.exact).toContain('\n')
    expect(r.found).toMatchObject({ count: 1, from: r.from, to: r.to })
  })

  test('the same words twice: the context tells them apart (C15)', () => {
    const md = '# Design\n\nThe token expires.\n\nRetry once. The token expires.\n'
    const second = roundTrip(md, 'design', 'The token', 'expires', 1)
    expect(second.quote.prefix).toBe('Retry once. ')
    expect(second.found).toMatchObject({ count: 1, from: second.from, to: second.to })
  })

  test('unicode, right-to-left text and an emoji cut at the 64-character edge of the context (C2)', () => {
    // 65 UTF-16 units before the passage, the first two an emoji: a cut at 64 would keep its second half only
    const lead = `🌍${'a'.repeat(62)} `
    const md = `# Design\n\n${lead}مرحبا שלום é done.\n`
    const r = roundTrip(md, 'design', 'مرحبا', 'é')
    expect(r.quote.exact).toBe('مرحبا שלום é')
    expect(r.quote.prefix).toBe(`${'a'.repeat(62)} `)
    expect(r.found).toMatchObject({ count: 1, from: r.from, to: r.to })
  })

  test('words that wait as a suggestion are not in the passage: the server reads the document without them', () => {
    const md = '# Design\n\nSend at most 1,000 guests at once.\n\nStop after an hour.\n'
    const base = yjsAdapter.read(yjsAdapter.fromMarkdown(md, 'design'), 'design')
    const state = EditorState.create({ doc: base })
    const tr = state.tr
    const at = posOf(tr.doc, 'guests at once')
    proposeSuggestion(tr, { id: 'S1', kind: 'replace', from: at, to: at + 'guests at once'.length, text: 'guest sessions concurrently' })
    const pm = tr.doc
    const whole = { from: posOf(pm, 'Send'), to: posOf(pm, 'an hour') }
    const quote = selectionQuote(pm, whole)
    expect(quote).toEqual({ ok: true, selection: { exact: 'Send at most 1,000 guests at once.\nStop after ', suffix: 'an hour.' } })
    if (quote.ok) expect(yjsAdapter.findQuote(yjsAdapter.fromMarkdown(md, 'design'), 'design', { exact: quote.selection.exact, prefix: '', suffix: quote.selection.suffix! }).count).toBe(1)
    expect(selectionText(pm, whole)).toBe('Send at most 1,000 guests at once.\nStop after ')
    // nothing else is selected: Ask agent has no passage of the document, the chat takes the words as they are
    const added = posOf(pm, 'guest sessions')
    const waiting = { from: added, to: added + 'guest sessions'.length }
    expect(selectionQuote(pm, waiting)).toEqual({ ok: false, reason: 'waiting' })
    expect(selectionText(pm, waiting)).toBe('guest sessions')
  })

  test('empty and over 2,000 characters are refused, not cut', () => {
    const md = `# Design\n\n${'word '.repeat(500)}\n`
    const collab = yjsAdapter.fromMarkdown(md, 'design')
    const pm = yjsAdapter.read(collab, 'design')
    const start = posOf(pm, 'word')
    expect(selectionQuote(pm, { from: start, to: start })).toEqual({ ok: false, reason: 'empty' })
    expect(selectionQuote(pm, { from: start, to: start + 2001 })).toEqual({ ok: false, reason: 'tooLong' })
    const ok = selectionQuote(pm, { from: start + 2000, to: start })
    expect(ok.ok && ok.selection.exact.length).toBe(2000)
  })
})

const job = (o: Partial<AgentJob> = {}): AgentJob => ({
  id: '01a2273d-97a2-7000-9e62-0000000000e1',
  projectId: '01a2273d-97a2-7000-9e62-0000000000a1',
  specId: SPEC,
  documentId: DOC,
  kind: 'draft',
  target: 'requirements',
  source: 'person',
  requestedBy: ANN,
  requestedByName: 'Ann Owner',
  automationId: null,
  status: 'running',
  instruction: null,
  hasSelection: false,
  model: 'deepseek-chat',
  inputTokens: null,
  outputTokens: null,
  costUsd: null,
  maxCostUsd: 1,
  suggestionCount: 0,
  guessCount: 0,
  skippedCount: 0,
  errorCode: null,
  errorDetail: null,
  createdAt: '2026-12-02T10:00:00.000Z',
  startedAt: '2026-12-02T10:00:05.000Z',
  finishedAt: null,
  ...o,
})

describe('the job panel words', () => {
  test('the error of each ended job; none while it runs or when it succeeded (A21)', () => {
    expect(jobErrorKey(job())).toBeNull()
    expect(jobErrorKey(job({ status: 'succeeded' }))).toBeNull()
    expect(jobErrorKey(job({ status: 'failed', errorCode: 'no_document' }))).toBe('specs.agent.errors.noDocument')
    expect(jobErrorKey(job({ status: 'failed', errorCode: 'runner_unavailable' }))).toBe('specs.agent.errors.runnerUnavailable')
    expect(jobErrorKey(job({ status: 'refused', errorCode: 'feature_disabled' }))).toBe('specs.agent.errors.featureDisabled')
    expect(jobErrorKey(job({ status: 'canceled', errorCode: null }))).toBe('specs.agent.errors.canceled')
    // a code a later server version adds
    expect(jobErrorKey(job({ status: 'failed', errorCode: 'something_new' }))).toBe('specs.agent.errors.turnFailed')
    expect(en('specs.agent.errors.noDocument')).toBe("The agent's answer held no document, so nothing was suggested. Try again.")
    expect(en('specs.agent.errors.runnerUnavailable')).toBe('The agent could not be reached. Try again in a few minutes.')
  })

  test('elapsed time from the start (from the request while queued) until it ended', () => {
    const now = Date.parse('2026-12-02T10:01:10.000Z')
    expect(elapsedSeconds(job(), now)).toBe(65)
    expect(elapsedSeconds(job({ status: 'queued', startedAt: null }), now)).toBe(70)
    expect(elapsedSeconds(job({ status: 'succeeded', finishedAt: '2026-12-02T10:00:47.900Z' }), now)).toBe(42)
    expect(elapsedSeconds(job({ startedAt: '2026-12-02T10:05:00.000Z' }), now)).toBe(0)
    const t = (key: string, values?: Record<string, unknown>) => en(key, values)
    expect(durationWords(42, t)).toBe('42 s')
    expect(durationWords(125, t)).toBe('2 min 05 s')
    expect(durationWords(3720, t)).toBe('1 h 02 min')
  })

  test('cost in US dollars, below a cent with the digits that say something', () => {
    expect(costWords(0.0123, 'en')).toBe('$0.01')
    expect(costWords(0.0042, 'en')).toBe('$0.0042')
    expect(costWords(1.2, 'en')).toBe('$1.20')
    expect(costWords(0, 'en')).toBe('$0.00')
    expect(costWords(0.5, 'not a locale!')).toBe('$0.50')
  })

  test('the person who asked or an Admin may cancel a job that is not final (C12)', () => {
    expect(canCancel(job(), ANN, EDIT)).toBe(true)
    expect(canCancel(job(), BEN, EDIT)).toBe(false)
    expect(canCancel(job(), BEN, [...EDIT, 'project.manage'])).toBe(true)
    expect(canCancel(job({ status: 'queued' }), ANN, EDIT)).toBe(true)
    expect(canCancel(job({ status: 'succeeded' }), ANN, [...EDIT, 'project.manage'])).toBe(false)
    expect(canCancel(job(), null, EDIT)).toBe(false)
  })

  test("the run's pending suggestions: agent suggestions with the job's id only", () => {
    const s = (n: number, o: Partial<Suggestion>) => ({ id: `s${n}`, status: 'pending', source: 'agent', sourceRef: { agentRunId: job().id }, ...o }) as Suggestion
    const list = [s(1, {}), s(2, {}), s(3, { sourceRef: { agentRunId: 'other' } }), s(4, { source: 'person', sourceRef: {} }), s(5, { status: 'accepted' })]
    expect(suggestionsOfRun(list, job().id).map((x) => x.id)).toEqual(['s1', 's2'])
  })
})

describe('the sentence of a refused request', () => {
  const err = (code: string, status: number, details?: unknown, retryAfterSeconds?: number) => ({ code, status, details, retryAfterSeconds })

  test("the create route's own refusals use the keys ERROR_CODES names", () => {
    expect(agentProblem(err('phase_gate', 409, { waitingFor: 'requirements' }))).toEqual({ key: ERROR_CODES.phase_gate.i18nKey })
    expect(agentProblem(err('phase_approved', 409))).toEqual({ key: 'specs.agent.errors.phaseApproved' })
    expect(agentProblem(err('invalid_target', 422))).toEqual({ key: 'specs.agent.errors.invalidTarget' })
    expect(agentProblem(err('document_too_large', 422, { max: 200000 }))).toEqual({ key: 'specs.agent.errors.documentTooLarge' })
  })

  test('ACC-2: no AI connection the agent can use: the sentence says who sets one up, never a retry', () => {
    const problem = agentProblem(err('agent_not_ready', 409, { reason: 'no_default_connection' }))
    expect(problem).toEqual({ key: 'specs.agent.errors.agentNotReady' })
    expect(en(problem.key)).toBe("The agent has no AI connection to work with. An Owner or Admin can set one up under Settings, AI.")
    expect(en('specs.agent.errors.agentNotReady_personalSpace')).toBe("The agent has no AI connection to work with. Set one up in your personal space's AI settings.")
    // each reason has its sentence; an unknown reason, none, or one that names an Object property gets the general one
    expect(agentProblem(err('agent_not_ready', 409, { reason: 'connection_not_shared' }))).toEqual({ key: 'specs.agent.errors.agentNotShared' })
    expect(agentProblem(err('agent_not_ready', 409, { reason: 'connection_failing' }))).toEqual({ key: 'specs.agent.errors.agentConnectionFailing' })
    for (const details of [{ reason: 'something_new' }, {}, undefined, { reason: 'constructor' }, { reason: '__proto__' }, { reason: 7 }]) {
      expect(agentProblem(err('agent_not_ready', 409, details))).toEqual({ key: 'specs.agent.errors.agentNotReady' })
    }
    expect(en('specs.agent.errors.agentConnectionFailing')).toBe("The organisation's AI connection is failing, so the agent can't work. An Owner or Admin can repair it under Settings, AI.")
    // an automation's job refused by the dispatcher
    expect(jobErrorKey({ status: 'refused', errorCode: 'no_ai_connection' })).toBe('specs.agent.errors.noAiConnection')
  })

  test('GRN-6.2: a picked source refused is named from what was sent; picking turned off says only that', () => {
    const refused = agentProblem(err('not_found', 404, { reason: 'source_not_found', index: 1 }))
    expect(refused).toEqual({ key: 'specs.agent.errors.sourceNotFound', values: { index: 1 } })
    const sent = [{ label: 'interview.md' }, { label: 'support-notes-日本語-🔐.md' }]
    expect(namedSourceProblem(refused, sent)).toEqual({ key: 'specs.agent.errors.sourceNotFoundNamed', values: { name: 'support-notes-日本語-🔐.md' } })
    expect(en('specs.agent.errors.sourceNotFoundNamed', { name: 'support-notes-日本語-🔐.md' })).toBe('support-notes-日本語-🔐.md is gone, or you may no longer read it. Remove it from the sources and try again.')
    // an index the box does not hold, or none: the sentence without a name
    expect(namedSourceProblem(refused, sent.slice(0, 1))).toEqual(refused)
    expect(namedSourceProblem(agentProblem(err('not_found', 404, { reason: 'source_not_found' })), sent)).toEqual({ key: 'specs.agent.errors.sourceNotFound', values: { index: -1 } })
    expect(namedSourceProblem(agentProblem(err('not_found', 404, { reason: 'source_not_found', index: '0' })), sent)?.key).toBe('specs.agent.errors.sourceNotFound')
    // any other problem passes through; a job or document gone keeps its own sentence
    expect(namedSourceProblem(null, sent)).toBeNull()
    expect(agentProblem(err('not_found', 404))).toEqual({ key: 'specs.agent.errors.gone' })
    expect(agentProblem(err('feature_disabled', 403, { flag: 'specs.agent_job_sources' }))).toEqual({ key: 'specs.agent.errors.sourcesDisabled' })
    expect(en('specs.agent.errors.sourcesDisabled')).toBe('Picking sources is turned off for now. Remove the sources you picked to start without them.')
  })

  test('job_running names who started it when the server says (A10)', () => {
    expect(agentProblem(err('job_running', 409, { requestedByName: 'Ann Owner' }))).toEqual({ key: 'specs.agent.errors.jobRunningBy', values: { name: 'Ann Owner' } })
    expect(agentProblem(err('job_running', 409, {}))).toEqual({ key: 'specs.agent.errors.jobRunning' })
    expect(en('specs.agent.errors.jobRunningBy', { name: 'Ann Owner' })).toBe('Ann Owner already started an agent job on this document. Wait for it to finish or cancel it.')
  })

  test('the kill switch, the day’s cost, the plan’s jobs, the hour (A13, A14, A15)', () => {
    expect(agentProblem(err('feature_disabled', 403, { flag: 'specs.agent_drafting' }))).toEqual({ key: 'specs.agent.errors.featureDisabled' })
    expect(agentProblem(err('quota_exceeded', 402, { limitKey: 'specs.agent.daily_cost' }))).toEqual({ key: 'specs.agent.errors.dailyCost' })
    // the organisation's own limit: who can raise it, and where
    expect(agentProblem(err('quota_exceeded', 402, { limitKey: 'specs.agent.daily_cost', raisable: true }))).toEqual({ key: 'specs.agent.errors.dailyCostRaisable' })
    expect(agentProblem(err('quota_exceeded', 402, { limitKey: 'specs.agent.daily_cost', raisable: true, held: true }))).toEqual({ key: 'specs.agent.errors.dailyCostHeldRaisable' })
    expect(agentProblem(err('quota_exceeded', 402, { limitKey: 'specs.agent_jobs.daily', held: true }))).toEqual({ key: 'specs.agent.errors.jobsDaily' })
    expect(agentProblem(err('quota_exceeded', 402, { limitKey: 'specs.agent.daily_cost', raisable: false }))).toEqual({ key: 'specs.agent.errors.dailyCost' })
    expect(agentProblem(err('quota_exceeded', 402, { limitKey: 'specs.agent_jobs.daily' }))).toEqual({ key: 'specs.agent.errors.jobsDaily' })
    expect(agentProblem(err('rate_limited', 429, undefined, 61))).toEqual({ key: 'specs.agent.errors.rateLimited', values: { minutes: 2 } })
    expect(agentProblem(err('rate_limited', 429))).toEqual({ key: 'specs.agent.errors.rateLimited', values: { minutes: 1 } })
  })

  test('the rest: validation, 403, 404, the network, 503, anything else; a 401 is the session’s', () => {
    expect(agentProblem(err('validation_failed', 400)).key).toBe('specs.agent.errors.invalidInput')
    expect(agentProblem(err('forbidden', 403)).key).toBe('specs.agent.errors.forbidden')
    expect(agentProblem(err('not_found', 404)).key).toBe('specs.agent.errors.gone')
    expect(agentProblem(err('network', 0))).toEqual({ key: 'specs.agent.errors.offline', retryable: true })
    expect(agentProblem(err('unavailable', 503))).toEqual({ key: 'specs.agent.errors.unavailable', retryable: true })
    expect(agentProblem(err('internal', 500))).toEqual({ key: 'specs.agent.errors.unexpected', retryable: true })
    expect(agentProblem(new Error('boom'))).toEqual({ key: 'specs.agent.errors.unexpected', retryable: true })
    expect(agentProblem(err('unauthenticated', 401)).silent).toBe(true)
  })

  test('every key of these sentences has English words', () => {
    const keys = [
      'specs.agent.errors.jobRunningBy',
      'specs.agent.errors.dailyCost',
      'specs.agent.errors.dailyCostRaisable',
      'specs.agent.errors.jobsDaily',
      'specs.agent.errors.rateLimited',
      'specs.agent.errors.invalidInput',
      'specs.agent.errors.forbidden',
      'specs.agent.errors.gone',
      'specs.agent.errors.offline',
      'specs.agent.errors.unavailable',
      'specs.agent.errors.unexpected',
      'specs.agent.errors.selectionTooLong',
      'specs.agent.errors.selectionEmpty',
    ]
    for (const key of keys) expect(en(key, { name: 'Ann', minutes: 2 })).not.toBe(key)
  })
})

describe('why a job left nothing', () => {
  test('each code of a job and each refusal has a sentence', () => {
    const codes = [...AGENT_JOB_ERROR_CODES, 'agent_not_ready', 'job_running', 'document_too_large', 'quota_exceeded', 'forbidden', 'rate_limited', 'something_new']
    for (const code of codes) {
      const { key, values } = jobProblem({ code, reason: null })
      expect(en(key, values)).not.toBe(key)
    }
  })

  test('the reason chooses between the sentences of a code', () => {
    const key = (code: string, reason: string | null) => jobProblem({ code, reason }).key
    expect(key('agent_not_ready', 'connection_failing')).not.toBe(key('agent_not_ready', null))
    expect(key('quota_exceeded', 'specs.agent_jobs.daily')).not.toBe(key('quota_exceeded', null))
  })
})
