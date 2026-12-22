/**
 * BRN-3.3: **Link to code with agent** in a design document's toolbar: which documents and people it shows for, its
 * skill and request, and what pressing it does to the drawer's chat store (a new chat, the request before what was
 * typed, the project's copy of Link design to code chosen; nothing sent). The drawer's suggested skills on a design
 * are the first four design skills by title, the writing rules left out (GRN-8): it is a chip only while it is among
 * them, so the button is the way in.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { SkillSummary } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { LINK_DESIGN_TO_CODE_SOURCE as CATALOGUE } from '@nexgile/spec-model/skills/rubric-checks'
import { en } from '../../../__tests__/fixtures'
import { DRAFT_TEST_CASES_SOURCE, openChatWithSkill } from '../../../tests/draft-with-agent'
import { QA_SKILLS } from '../ask-me-questions'
import { agentDrawerSnapshot, resetAgentDrawer } from '../drawer-state'
import { LINK_CODE_ACTION_KEY, LINK_CODE_FLAGS, LINK_CODE_KINDS, LINK_CODE_REQUEST_KEY, LINK_DESIGN_TO_CODE_SOURCE, linkCodeFlagsOn, linkToCodeShown } from '../link-to-code'
import { chatSkillOf, documentSkillCategories, SUGGESTED_SKILLS, suggestedSkills } from '../skill-menu'
import { chatStoreFor, resetChatStores, type ChatClient } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
let projectN = 400
const aProject = () => ID(++projectN)

afterEach(() => {
  resetChatStores()
  resetAgentDrawer()
})

const KINDS: readonly SpecDocumentKind[] = ['requirements', 'bugfix', 'design', 'tasks', 'steering', 'product', 'system_design', 'skill', 'knowledge', 'feature']

describe('who sees the button, on which documents', () => {
  const ctx = { orgId: ORG, kind: 'system_design' as SpecDocumentKind, allowed: ['document.read', 'document.comment', 'document.suggest', 'document.edit'], shared: false }
  const on = () => true

  test("a spec's design, a system design and a feature document; no other kind", () => {
    expect(LINK_CODE_KINDS).toEqual(['design', 'system_design', 'feature'])
    expect(KINDS.filter((kind) => linkToCodeShown({ ...ctx, kind }, on))).toEqual(['design', 'system_design', 'feature'])
  })

  test('for a person of the project who may suggest changes (a Commenter and up), not a Viewer, not on a document only shared with them', () => {
    expect(linkToCodeShown({ ...ctx, allowed: ['document.read', 'document.comment', 'document.suggest'] }, on)).toBe(true)
    expect(linkToCodeShown({ ...ctx, kind: 'design', allowed: ['document.read', 'document.comment', 'document.suggest'] }, on)).toBe(true)
    expect(linkToCodeShown({ ...ctx, allowed: ['document.read'] }, on)).toBe(false)
    expect(linkToCodeShown({ ...ctx, allowed: ['document.read', 'document.comment'] }, on)).toBe(false)
    expect(linkToCodeShown({ ...ctx, shared: true }, on)).toBe(false)
    expect(linkToCodeShown({ ...ctx, shared: undefined }, on)).toBe(true)
  })

  test('each of the three kill switches off hides it; the question cards switch does not (the skill asks none)', () => {
    expect(LINK_CODE_FLAGS).toEqual(['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills'])
    expect(linkCodeFlagsOn(ORG, () => true)).toBe(true)
    for (const off of LINK_CODE_FLAGS) {
      expect(linkCodeFlagsOn(ORG, (_o, key) => key !== off)).toBe(false)
      expect(linkToCodeShown(ctx, (o) => linkCodeFlagsOn(o, (_o, key) => key !== off))).toBe(false)
    }
    expect(linkToCodeShown(ctx, (o) => linkCodeFlagsOn(o, (_o, key) => (key as string) !== 'specs.agent_questions'))).toBe(true)
  })
})

describe('the skill and the request', () => {
  test("the skill is the catalogue's design skill", () => {
    expect(LINK_DESIGN_TO_CODE_SOURCE).toBe(CATALOGUE)
    expect(BUILTIN_SKILLS.filter((s) => s.source === CATALOGUE).map((s) => [s.name, s.title, s.category])).toEqual([['link-design-to-code', 'Link design to code', 'design']])
  })

  test('the button and its one-line request', () => {
    expect(en(LINK_CODE_ACTION_KEY)).toBe('Link to code with agent')
    expect(en(LINK_CODE_REQUEST_KEY)).toBe('Link this document to the code that implements it: suggest code links to the folders and main files of each part it names.')
    expect(en(LINK_CODE_REQUEST_KEY)).not.toContain('\n')
    // not the words of the manual Link to code in the same toolbar
    expect(en('specs.designDocs.picker.codeAction')).toBe('Link to code')
  })

  test("the drawer suggests it on a design only while it is among the first four design skills by title, writing rules aside (AGT-3.2, GRN-8); a feature's skills are the requirements ones: the button is the way in", () => {
    const skills = BUILTIN_SKILLS.map((s, i) => chatSkillOf({ id: ID(i + 1), name: s.name, title: s.title, description: s.description, category: s.category, source: s.source } as SkillSummary))
    const suggests = (kind: SpecDocumentKind) => suggestedSkills(skills, documentSkillCategories(kind)).some((s) => s.source === CATALOGUE)
    // (nor is Data migration mapping a chip: it is for a spec that moves data, RPL-2)
    const firstFour = BUILTIN_SKILLS.filter((s) => s.category === 'design' && !s.source.startsWith('writing-rules/') && s.source !== 'builtin/data-migration-mapping')
      .sort((a, b) => a.title.localeCompare(b.title))
      .slice(0, SUGGESTED_SKILLS)
      .map((s) => s.source)
    const onDesign = firstFour.includes(CATALOGUE)
    expect(LINK_CODE_KINDS.map((kind) => [kind, suggests(kind)])).toEqual([
      ['design', onDesign],
      ['system_design', onDesign],
      ['feature', false],
    ])
    // the skill is in the "/" menu of a design all the same, under its category, and the button chooses it
    expect(skills.filter((s) => s.category === 'design').map((s) => s.source)).toContain(CATALOGUE)
    expect(skills.filter((s) => s.category === 'design').length).toBeGreaterThan(SUGGESTED_SKILLS)
  })
})

const skillSummary = (n: number, name: string, source: string | null, category = 'design'): SkillSummary =>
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
  const SKILLS = [skillSummary(1, 'draft-test-cases', DRAFT_TEST_CASES_SOURCE, 'tests'), skillSummary(2, 'quick-design-qa', QA_SKILLS.design.source), skillSummary(3, 'our-code-links', LINK_DESIGN_TO_CODE_SOURCE)]

  test("a new chat with the request before what was typed and the project's copy chosen (renamed too); the drawer opens; nothing is sent", async () => {
    const projectId = aProject()
    const { client, calls } = fakeClient(SKILLS)
    const store = chatStoreFor(client, { orgId: ORG, projectId })
    store.setDraft('Only the billing module 💳')
    const request = en(LINK_CODE_REQUEST_KEY)
    expect(await openChatWithSkill({ orgId: ORG, projectId, request, source: LINK_DESIGN_TO_CODE_SOURCE, client })).toBe('skill')
    const s = store.snapshot()
    expect(s.chatId).toBeNull()
    expect(s.draft).toBe(`${request}\n\nOnly the billing module 💳`)
    expect(s.skill?.name).toBe('our-code-links')
    expect(agentDrawerSnapshot().open).toBe(true)
    expect(calls.filter((c) => c !== 'specs.agentChats.list' && c !== 'specs.skills.list')).toEqual([])
    // pressed again: the request once; after Ask me questions, its request is replaced and the skill follows
    await openChatWithSkill({ orgId: ORG, projectId, request, source: LINK_DESIGN_TO_CODE_SOURCE, client })
    expect(store.snapshot().draft).toBe(`${request}\n\nOnly the billing module 💳`)
    await openChatWithSkill({ orgId: ORG, projectId, request: en(QA_SKILLS.design.requestKey), source: QA_SKILLS.design.source, client })
    await openChatWithSkill({ orgId: ORG, projectId, request, source: LINK_DESIGN_TO_CODE_SOURCE, client })
    expect(store.snapshot().draft).toBe(`${request}\n\nOnly the billing module 💳`)
    expect(store.snapshot().skill?.source).toBe(LINK_DESIGN_TO_CODE_SOURCE)
  })

  test('a project without its copy gets the request alone; no other design skill is chosen instead', async () => {
    const projectId = aProject()
    const { client } = fakeClient([SKILLS[0]!, SKILLS[1]!])
    expect(await openChatWithSkill({ orgId: ORG, projectId, request: en(LINK_CODE_REQUEST_KEY), source: LINK_DESIGN_TO_CODE_SOURCE, client })).toBe('noSkill')
    const s = chatStoreFor(client, { orgId: ORG, projectId }).snapshot()
    expect(s.draft).toBe(en(LINK_CODE_REQUEST_KEY))
    expect(s.skill).toBeNull()
  })
})
