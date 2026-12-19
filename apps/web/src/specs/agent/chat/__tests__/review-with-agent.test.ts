/**
 * GRN-4.3: **Review with agent** in a document's toolbar: which documents and people it shows for, the skill of each
 * kind and the request, and what pressing it does to the drawer's chat store (a new chat, the request before what was
 * typed, the document's review skill chosen; nothing sent). Both skills are also the drawer's suggested skills on their
 * documents.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { SkillSummary } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { REVIEW_DESIGN_SOURCE as DESIGN_CATALOGUE, REVIEW_REQUIREMENTS_SOURCE as REQUIREMENTS_CATALOGUE } from '@nexgile/spec-model/skills/rubric-checks'
import { en } from '../../../__tests__/fixtures'
import { DRAFT_TEST_CASES_SOURCE, openChatWithSkill } from '../../../tests/draft-with-agent'
import { askMeQuestionsShown, QA_SKILLS } from '../ask-me-questions'
import { agentDrawerSnapshot, resetAgentDrawer } from '../drawer-state'
import { REVIEW_ACTION_KEY, REVIEW_DESIGN_SOURCE, REVIEW_FLAGS, REVIEW_REQUEST_KEY, REVIEW_REQUIREMENTS_SOURCE, REVIEW_SKILLS, reviewFlagsOn, reviewKindOf, reviewWithAgentShown } from '../review-with-agent'
import { chatSkillOf, documentSkillCategories, suggestedSkills } from '../skill-menu'
import { chatStoreFor, resetChatStores, type ChatClient } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
let projectN = 500
const aProject = () => ID(++projectN)

afterEach(() => {
  resetChatStores()
  resetAgentDrawer()
})

const KINDS: readonly SpecDocumentKind[] = ['requirements', 'bugfix', 'design', 'tasks', 'steering', 'product', 'system_design', 'skill', 'knowledge', 'feature']

describe('who sees the button, on which documents', () => {
  const ctx = { orgId: ORG, kind: 'requirements' as SpecDocumentKind, allowed: ['document.read', 'document.comment', 'document.suggest', 'document.edit'], shared: false }
  const on = () => true

  test('requirements, bugfix and feature documents are reviewed with Review requirements; design and system design with Review design; no other kind', () => {
    expect(KINDS.filter((kind) => reviewWithAgentShown({ ...ctx, kind }, on))).toEqual(['requirements', 'bugfix', 'design', 'system_design', 'feature'])
    expect(KINDS.map((kind) => [kind, reviewKindOf(kind)])).toEqual([
      ['requirements', 'requirements'],
      ['bugfix', 'requirements'],
      ['design', 'design'],
      ['tasks', null],
      ['steering', null],
      ['product', null],
      ['system_design', 'design'],
      ['skill', null],
      ['knowledge', null],
      ['feature', 'requirements'],
    ])
  })

  test('for a person of the project who may comment (a Commenter and up), not a Viewer, not on a document only shared with them', () => {
    // a Commenter may comment and suggest: a review leaves comments
    expect(reviewWithAgentShown({ ...ctx, allowed: ['document.read', 'document.comment', 'document.suggest'] }, on)).toBe(true)
    expect(reviewWithAgentShown({ ...ctx, kind: 'design', allowed: ['document.read', 'document.comment'] }, on)).toBe(true)
    // a Viewer reads only
    expect(reviewWithAgentShown({ ...ctx, allowed: ['document.read'] }, on)).toBe(false)
    expect(reviewWithAgentShown({ ...ctx, allowed: [] }, on)).toBe(false)
    expect(reviewWithAgentShown({ ...ctx, shared: true }, on)).toBe(false)
    expect(reviewWithAgentShown({ ...ctx, shared: undefined }, on)).toBe(true)
    // where Ask me questions shows, so does Review with agent
    for (const kind of KINDS) expect([kind, reviewWithAgentShown({ ...ctx, kind }, on)]).toEqual([kind, askMeQuestionsShown({ ...ctx, kind }, on)])
  })

  test('each of the three kill switches off hides it; the question cards switch does not (the skills ask none)', () => {
    expect(REVIEW_FLAGS).toEqual(['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills'])
    expect(reviewFlagsOn(ORG, () => true)).toBe(true)
    for (const off of REVIEW_FLAGS) {
      expect(reviewFlagsOn(ORG, (_o, key) => key !== off)).toBe(false)
      expect(reviewWithAgentShown(ctx, (o) => reviewFlagsOn(o, (_o, key) => key !== off))).toBe(false)
    }
    expect(reviewWithAgentShown(ctx, (o) => reviewFlagsOn(o, (_o, key) => (key as string) !== 'specs.agent_questions'))).toBe(true)
  })
})

describe('the skills and the request', () => {
  test("each kind's skill is the catalogue's, in its category", () => {
    expect([REVIEW_REQUIREMENTS_SOURCE, REVIEW_DESIGN_SOURCE]).toEqual([REQUIREMENTS_CATALOGUE, DESIGN_CATALOGUE])
    expect(REVIEW_SKILLS).toEqual({ requirements: { source: REQUIREMENTS_CATALOGUE }, design: { source: DESIGN_CATALOGUE } })
    const shipped = (source: string) => BUILTIN_SKILLS.filter((s) => s.source === source).map((s) => [s.name, s.title, s.category])
    expect(shipped(REQUIREMENTS_CATALOGUE)).toEqual([['review-requirements', 'Review requirements', 'requirements']])
    expect(shipped(DESIGN_CATALOGUE)).toEqual([['review-design', 'Review design', 'design']])
  })

  test("the button, and one request for both: the question of the skills' rubrics", () => {
    expect(en(REVIEW_ACTION_KEY)).toBe('Review with agent')
    expect(en(REVIEW_REQUEST_KEY)).toBe('Review this document.')
    // not the words of Analyze requirements beside it
    expect(en('specs.agent.analyze.run')).not.toBe(en(REVIEW_ACTION_KEY))
  })

  test("the drawer's four suggested skills (AGT-3.2, by category, then by title) hold Review requirements on its documents; on a design the other design skills come first, so there the button is the way in", () => {
    const skills = BUILTIN_SKILLS.map((s, i) => chatSkillOf({ id: ID(i + 1), name: s.name, title: s.title, description: s.description, category: s.category, source: s.source } as SkillSummary))
    const suggests = (kind: SpecDocumentKind) => suggestedSkills(skills, documentSkillCategories(kind)).some((s) => s.source === REVIEW_SKILLS[reviewKindOf(kind)!].source)
    expect((['requirements', 'bugfix', 'feature', 'design', 'system_design'] as const).map((kind) => [kind, suggests(kind)])).toEqual([
      ['requirements', true],
      ['bugfix', true],
      ['feature', true],
      ['design', false],
      ['system_design', false],
    ])
    // Review design is in the "/" menu of a design all the same, under its category
    expect(skills.filter((s) => s.category === 'design').map((s) => s.source)).toContain(REVIEW_DESIGN_SOURCE)
  })
})

const skillSummary = (n: number, name: string, source: string | null, category = 'requirements'): SkillSummary =>
  ({ id: ID(n), name, title: name, description: 'A skill', category, source }) as unknown as SkillSummary

function fakeClient(skills: SkillSummary[]) {
  const calls: string[] = []
  const client = {
    async call(route: string) {
      calls.push(route)
      if (route === 'specs.agentChats.list') return { items: [], nextCursor: null }
      if (route === 'specs.skills.list') return { items: skills }
      throw new Error(`no answer for ${route}`)
    },
    async events() {
      return new Response(new ReadableStream())
    },
  } as unknown as ChatClient
  return { client, calls }
}

describe('pressing it', () => {
  const SKILLS = [
    skillSummary(1, 'draft-test-cases', DRAFT_TEST_CASES_SOURCE, 'tests'),
    skillSummary(2, 'review-requirements', REVIEW_REQUIREMENTS_SOURCE),
    skillSummary(3, 'our-design-review', REVIEW_DESIGN_SOURCE, 'design'),
    skillSummary(4, 'quick-requirements-qa', QA_SKILLS.requirements.source),
  ]
  const request = () => en(REVIEW_REQUEST_KEY)

  test("a new chat with the request before what was typed and the document's skill chosen (a renamed copy too); the drawer opens; nothing is sent", async () => {
    for (const kind of ['requirements', 'design'] as const) {
      resetAgentDrawer()
      const projectId = aProject()
      const { client, calls } = fakeClient(SKILLS)
      const store = chatStoreFor(client, { orgId: ORG, projectId })
      store.setDraft('Mostly the alerts 🔔 и письма')
      expect(await openChatWithSkill({ orgId: ORG, projectId, request: request(), source: REVIEW_SKILLS[kind].source, client })).toBe('skill')
      const s = store.snapshot()
      expect(s.chatId).toBeNull()
      expect(s.draft).toBe(`${request()}\n\nMostly the alerts 🔔 и письма`)
      expect(s.skill?.name).toBe(kind === 'requirements' ? 'review-requirements' : 'our-design-review')
      expect(agentDrawerSnapshot().open).toBe(true)
      expect(calls.filter((c) => c !== 'specs.agentChats.list' && c !== 'specs.skills.list')).toEqual([])
      // pressed again (a double click): the request once, the person's words kept
      await Promise.all([1, 2].map(() => openChatWithSkill({ orgId: ORG, projectId, request: request(), source: REVIEW_SKILLS[kind].source, client })))
      expect(store.snapshot().draft).toBe(`${request()}\n\nMostly the alerts 🔔 и письма`)
      expect(calls.filter((c) => c !== 'specs.agentChats.list' && c !== 'specs.skills.list')).toEqual([])
    }
  })

  test('pressed on the requirements, then on a design: one request (the same words), the skill follows the document', async () => {
    const projectId = aProject()
    const { client } = fakeClient(SKILLS)
    const store = chatStoreFor(client, { orgId: ORG, projectId })
    await openChatWithSkill({ orgId: ORG, projectId, request: request(), source: REVIEW_SKILLS.requirements.source, client })
    expect(store.snapshot().skill?.source).toBe(REVIEW_REQUIREMENTS_SOURCE)
    store.setDraft(`${store.snapshot().draft}\n\nOnly the senders`)
    await openChatWithSkill({ orgId: ORG, projectId, request: request(), source: REVIEW_SKILLS.design.source, client })
    expect(store.snapshot().draft).toBe(`${request()}\n\nOnly the senders`)
    expect(store.snapshot().skill?.source).toBe(REVIEW_DESIGN_SOURCE)
  })

  test("after Ask me questions, the review request replaces its request and the review skill replaces its skill; a request the person edited stays", async () => {
    const projectId = aProject()
    const { client } = fakeClient(SKILLS)
    const store = chatStoreFor(client, { orgId: ORG, projectId })
    const qa = en(QA_SKILLS.requirements.requestKey)
    await openChatWithSkill({ orgId: ORG, projectId, request: qa, source: QA_SKILLS.requirements.source, client })
    expect(store.snapshot().skill?.name).toBe('quick-requirements-qa')
    await openChatWithSkill({ orgId: ORG, projectId, request: request(), source: REVIEW_SKILLS.requirements.source, client })
    expect([store.snapshot().draft, store.snapshot().skill?.name]).toEqual([request(), 'review-requirements'])
    store.setDraft('Review only requirement 2, please')
    await openChatWithSkill({ orgId: ORG, projectId, request: request(), source: REVIEW_SKILLS.design.source, client })
    expect(store.snapshot().draft).toBe(`${request()}\n\nReview only requirement 2, please`)
  })

  test("a project without the document's copy gets the request alone: a skill an earlier press chose is taken off, one the person chose stays, and no other skill is chosen instead", async () => {
    const projectId = aProject()
    const { client } = fakeClient([SKILLS[0]!, SKILLS[1]!, SKILLS[3]!])
    const store = chatStoreFor(client, { orgId: ORG, projectId })
    await openChatWithSkill({ orgId: ORG, projectId, request: request(), source: REVIEW_SKILLS.requirements.source, client })
    expect(store.snapshot().skill?.name).toBe('review-requirements')
    expect(await openChatWithSkill({ orgId: ORG, projectId, request: request(), source: REVIEW_SKILLS.design.source, client })).toBe('noSkill')
    expect([store.snapshot().draft, store.snapshot().skill]).toEqual([request(), null])
    store.chooseSkill(chatSkillOf(SKILLS[0]!))
    await openChatWithSkill({ orgId: ORG, projectId, request: request(), source: REVIEW_SKILLS.design.source, client })
    expect(store.snapshot().skill?.name).toBe('draft-test-cases')
  })
})
