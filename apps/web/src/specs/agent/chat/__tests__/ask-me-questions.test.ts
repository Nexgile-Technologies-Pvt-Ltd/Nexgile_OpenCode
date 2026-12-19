/**
 * GRN-3.2: **Ask me questions** in a document's toolbar: which documents and people it shows for, the skill and request
 * of each kind, and what pressing it does to the drawer's chat store (a new chat, the request before what was typed,
 * the document's Quick Q&A skill chosen, never Draft test cases; nothing sent). Quick requirements Q&A is also one of
 * the drawer's suggested skills on its documents; on a design, which has more design skills than the four suggested,
 * the button is the way in.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { SkillSummary } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { QUICK_DESIGN_QA_SOURCE as DESIGN_CATALOGUE, QUICK_REQUIREMENTS_QA_SOURCE as REQUIREMENTS_CATALOGUE } from '@nexgile/spec-model/skills/rubric-checks'
import { en } from '../../../__tests__/fixtures'
import { DRAFT_TEST_CASES_SOURCE, openChatWithSkill } from '../../../tests/draft-with-agent'
import { askMeQuestionsShown, qaFlagsOn, qaKindOf, QA_FLAGS, QA_SKILLS, QUICK_DESIGN_QA_SOURCE, QUICK_REQUIREMENTS_QA_SOURCE } from '../ask-me-questions'
import { agentDrawerSnapshot, resetAgentDrawer } from '../drawer-state'
import { chatSkillOf, documentSkillCategories, SUGGESTED_SKILLS, suggestedSkills } from '../skill-menu'
import { chatStoreFor, resetChatStores, type ChatClient } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
let projectN = 300
const aProject = () => ID(++projectN)

afterEach(() => {
  resetChatStores()
  resetAgentDrawer()
})

const KINDS: readonly SpecDocumentKind[] = ['requirements', 'bugfix', 'design', 'tasks', 'steering', 'product', 'system_design', 'skill', 'knowledge', 'feature']

describe('who sees the button, on which documents', () => {
  const ctx = { orgId: ORG, kind: 'requirements' as SpecDocumentKind, allowed: ['document.read', 'document.comment', 'document.suggest', 'document.edit'], shared: false }
  const on = () => true

  test('requirements, bugfix and feature documents ask with the requirements skill; design and system design with the design one; no other kind', () => {
    expect(Object.fromEntries(KINDS.map((k) => [k, qaKindOf(k)]))).toEqual({
      requirements: 'requirements',
      bugfix: 'requirements',
      feature: 'requirements',
      design: 'design',
      system_design: 'design',
      tasks: null,
      steering: null,
      product: null,
      skill: null,
      knowledge: null,
    })
    for (const kind of KINDS) expect(askMeQuestionsShown({ ...ctx, kind }, on)).toBe(qaKindOf(kind) !== null)
  })

  test('for a person of the project who may suggest changes (a Commenter and up), not a Viewer, not on a document only shared with them', () => {
    // a Commenter: the answers become suggestions, which they may make
    expect(askMeQuestionsShown({ ...ctx, allowed: ['document.read', 'document.comment', 'document.suggest'] }, on)).toBe(true)
    expect(askMeQuestionsShown({ ...ctx, kind: 'design', allowed: ['document.read', 'document.comment', 'document.suggest'] }, on)).toBe(true)
    // a Viewer
    expect(askMeQuestionsShown({ ...ctx, allowed: ['document.read'] }, on)).toBe(false)
    expect(askMeQuestionsShown({ ...ctx, allowed: ['document.read', 'document.comment'] }, on)).toBe(false)
    // shared with them alone, even with suggest; absent counts as their own project
    expect(askMeQuestionsShown({ ...ctx, shared: true }, on)).toBe(false)
    expect(askMeQuestionsShown({ ...ctx, shared: undefined }, on)).toBe(true)
  })

  test('each of the four kill switches off hides it', () => {
    expect(QA_FLAGS).toEqual(['specs.agent_chat', 'specs.agent_writes', 'specs.agent_questions', 'specs.agent_chat_skills'])
    expect(qaFlagsOn(ORG, () => true)).toBe(true)
    for (const off of QA_FLAGS) {
      expect(qaFlagsOn(ORG, (_o, key) => key !== off)).toBe(false)
      expect(askMeQuestionsShown(ctx, (o) => qaFlagsOn(o, (_o, key) => key !== off))).toBe(false)
    }
  })
})

describe('the skills and the requests', () => {
  test("each kind's skill is the catalogue's, in its category", () => {
    expect([QUICK_REQUIREMENTS_QA_SOURCE, QUICK_DESIGN_QA_SOURCE]).toEqual([REQUIREMENTS_CATALOGUE, DESIGN_CATALOGUE])
    expect(QA_SKILLS.requirements.source).toBe(REQUIREMENTS_CATALOGUE)
    expect(QA_SKILLS.design.source).toBe(DESIGN_CATALOGUE)
    expect(BUILTIN_SKILLS.filter((s) => s.source === REQUIREMENTS_CATALOGUE || s.source === DESIGN_CATALOGUE).map((s) => [s.title, s.category])).toEqual([
      ['Quick design Q&A', 'design'],
      ['Quick requirements Q&A', 'requirements'],
    ])
  })

  test("the requests are 8090's prompt for its Quick Q&A skills, one line each, naming this document", () => {
    expect(en(QA_SKILLS.requirements.requestKey)).toBe('Ask me the questions that would change what we build, and update this document with my answers.')
    expect(en(QA_SKILLS.design.requestKey)).toBe('Ask me the questions that would change how we build this, and update this document with my answers.')
    expect(en('specs.agent.qa.action')).toBe('Ask me questions')
    for (const k of ['requirements', 'design'] as const) expect(en(QA_SKILLS[k].requestKey)).not.toContain('\n')
  })

  test("the drawer's four suggested skills (AGT-3.2, by category, then by title) hold Quick requirements Q&A on its documents; on a design the other design skills come first, so there the button is the way in", () => {
    const skills = BUILTIN_SKILLS.map((s, i) => chatSkillOf({ id: ID(i + 1), name: s.name, title: s.title, description: s.description, category: s.category, source: s.source } as SkillSummary))
    const suggests = (kind: SpecDocumentKind) => suggestedSkills(skills, documentSkillCategories(kind)).some((s) => s.source === QA_SKILLS[qaKindOf(kind)!].source)
    expect((['requirements', 'bugfix', 'feature', 'design', 'system_design'] as const).map((kind) => [kind, suggests(kind)])).toEqual([
      ['requirements', true],
      ['bugfix', true],
      ['feature', true],
      ['design', false],
      ['system_design', false],
    ])
    // Quick design Q&A is in the "/" menu of a design all the same, under its category, and the button chooses it
    expect(skills.filter((s) => s.category === 'design').map((s) => s.source)).toContain(QA_SKILLS.design.source)
    expect(skills.filter((s) => s.category === 'design').length).toBeGreaterThan(SUGGESTED_SKILLS)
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
    skillSummary(2, 'quick-requirements-qa', QUICK_REQUIREMENTS_QA_SOURCE),
    skillSummary(3, 'our-design-interview', QUICK_DESIGN_QA_SOURCE, 'design'),
  ]

  test("a new chat with the request before what was typed and the document's skill chosen (a renamed copy too); the drawer opens; nothing is sent", async () => {
    for (const kind of ['requirements', 'design'] as const) {
      resetAgentDrawer()
      const projectId = aProject()
      const { client, calls } = fakeClient(SKILLS)
      const store = chatStoreFor(client, { orgId: ORG, projectId })
      store.setDraft('Mostly the reminders 🔔')
      const request = en(QA_SKILLS[kind].requestKey)
      expect(await openChatWithSkill({ orgId: ORG, projectId, request, source: QA_SKILLS[kind].source, client })).toBe('skill')
      const s = store.snapshot()
      expect(s.chatId).toBeNull()
      expect(s.draft).toBe(`${request}\n\nMostly the reminders 🔔`)
      expect(s.skill?.name).toBe(kind === 'requirements' ? 'quick-requirements-qa' : 'our-design-interview')
      expect(agentDrawerSnapshot().open).toBe(true)
      expect(calls.filter((c) => c !== 'specs.agentChats.list' && c !== 'specs.skills.list')).toEqual([])
      // pressed again: the request once, the person's words kept
      await openChatWithSkill({ orgId: ORG, projectId, request, source: QA_SKILLS[kind].source, client })
      expect(store.snapshot().draft).toBe(`${request}\n\nMostly the reminders 🔔`)
    }
  })

  test('pressed on the requirements, then on the design: the design request replaces the requirements one, the words stay, the skill follows', async () => {
    const projectId = aProject()
    const { client } = fakeClient(SKILLS)
    const store = chatStoreFor(client, { orgId: ORG, projectId })
    const requirements = en(QA_SKILLS.requirements.requestKey)
    const design = en(QA_SKILLS.design.requestKey)
    await openChatWithSkill({ orgId: ORG, projectId, request: requirements, source: QA_SKILLS.requirements.source, client })
    store.setDraft(`${store.snapshot().draft}\n\nOnly the tokens`)
    await openChatWithSkill({ orgId: ORG, projectId, request: design, source: QA_SKILLS.design.source, client })
    expect(store.snapshot().draft).toBe(`${design}\n\nOnly the tokens`)
    expect(store.snapshot().skill?.source).toBe(QUICK_DESIGN_QA_SOURCE)
    // after Draft test cases too; a request the person edited is theirs and stays
    await openChatWithSkill({ orgId: ORG, projectId, request: 'Draft acceptance test cases for the spec "Invites" (invites).', client })
    expect(store.snapshot().draft).toBe('Draft acceptance test cases for the spec "Invites" (invites).\n\nOnly the tokens')
    expect(store.snapshot().skill?.source).toBe(DRAFT_TEST_CASES_SOURCE)
    store.setDraft('Draft cases, but only for 1.1')
    await openChatWithSkill({ orgId: ORG, projectId, request: requirements, source: QA_SKILLS.requirements.source, client })
    expect(store.snapshot().draft).toBe(`${requirements}\n\nDraft cases, but only for 1.1`)
  })

  test("without its copy, a skill an earlier press chose is taken off; one the person chose stays", async () => {
    const projectId = aProject()
    const { client } = fakeClient([SKILLS[0]!, SKILLS[1]!])
    const store = chatStoreFor(client, { orgId: ORG, projectId })
    await openChatWithSkill({ orgId: ORG, projectId, request: en(QA_SKILLS.requirements.requestKey), source: QA_SKILLS.requirements.source, client })
    expect(store.snapshot().skill?.name).toBe('quick-requirements-qa')
    expect(await openChatWithSkill({ orgId: ORG, projectId, request: en(QA_SKILLS.design.requestKey), source: QA_SKILLS.design.source, client })).toBe('noSkill')
    expect(store.snapshot().skill).toBeNull()
    expect(store.snapshot().draft).toBe(en(QA_SKILLS.design.requestKey))
    // the person chose Draft test cases themselves: pressing the design button again leaves it
    store.chooseSkill(chatSkillOf(SKILLS[0]!))
    await openChatWithSkill({ orgId: ORG, projectId, request: en(QA_SKILLS.design.requestKey), source: QA_SKILLS.design.source, client })
    expect(store.snapshot().skill?.name).toBe('draft-test-cases')
  })

  test('a project without its copy gets the request alone, and Draft test cases is never chosen instead', async () => {
    const projectId = aProject()
    const { client } = fakeClient([SKILLS[0]!])
    const request = en(QA_SKILLS.design.requestKey)
    expect(await openChatWithSkill({ orgId: ORG, projectId, request, source: QA_SKILLS.design.source, client })).toBe('noSkill')
    const s = chatStoreFor(client, { orgId: ORG, projectId }).snapshot()
    expect(s.draft).toBe(request)
    expect(s.skill).toBeNull()
  })
})
