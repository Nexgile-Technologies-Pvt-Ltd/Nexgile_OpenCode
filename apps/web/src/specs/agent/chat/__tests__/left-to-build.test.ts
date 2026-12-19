/**
 * BRN-5: **What is left to build** in the toolbar of a spec's design and a feature document: which documents and people
 * it shows for, its skill and request, and what pressing it does to the drawer's chat store (a new chat, the request
 * before what was typed, the project's copy of What is left to build chosen; nothing sent).
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { SkillSummary } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { WHAT_IS_LEFT_TO_BUILD_SOURCE as CATALOGUE } from '@nexgile/spec-model/skills/rubric-checks'
import { en } from '../../../__tests__/fixtures'
import { DRAFT_TEST_CASES_SOURCE, openChatWithSkill } from '../../../tests/draft-with-agent'
import { agentDrawerSnapshot, resetAgentDrawer } from '../drawer-state'
import { LEFT_TO_BUILD_ACTION_KEY, LEFT_TO_BUILD_FLAGS, LEFT_TO_BUILD_KINDS, LEFT_TO_BUILD_REQUEST_KEY, leftToBuildFlagsOn, leftToBuildShown, WHAT_IS_LEFT_TO_BUILD_SOURCE } from '../left-to-build'
import { LINK_DESIGN_TO_CODE_SOURCE } from '../link-to-code'
import { chatSkillOf, documentSkillCategories, suggestedSkills } from '../skill-menu'
import { chatStoreFor, resetChatStores, type ChatClient } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
let projectN = 900
const aProject = () => ID(++projectN)

afterEach(() => {
  resetChatStores()
  resetAgentDrawer()
})

const KINDS: readonly SpecDocumentKind[] = ['requirements', 'bugfix', 'design', 'tasks', 'steering', 'product', 'system_design', 'skill', 'knowledge', 'feature']
/** A project Editor's actions (SPECS_MATRIX), a Commenter's and a Viewer's. */
const EDITOR = ['document.comment', 'document.edit', 'document.read', 'document.suggest', 'project.view', 'spec.create', 'suggestion.decide', 'workItem.write']
const COMMENTER = ['document.comment', 'document.read', 'document.suggest', 'project.view']
const VIEWER = ['document.read', 'project.view']

describe('who sees the button, on which documents', () => {
  const ctx = { orgId: ORG, kind: 'design' as SpecDocumentKind, allowed: EDITOR, shared: false }
  const on = () => true

  test("a spec's design and a feature document; no other kind (a system design has no work items of its own)", () => {
    expect(LEFT_TO_BUILD_KINDS).toEqual(['design', 'feature'])
    expect(KINDS.filter((kind) => leftToBuildShown({ ...ctx, kind }, on))).toEqual(['design', 'feature'])
  })

  test('for a person of the project who may write work items (an Editor and up), not a Commenter or a Viewer, not on a document only shared with them', () => {
    expect(leftToBuildShown(ctx, on)).toBe(true)
    expect(leftToBuildShown({ ...ctx, kind: 'feature' }, on)).toBe(true)
    expect(leftToBuildShown({ ...ctx, allowed: COMMENTER }, on)).toBe(false)
    expect(leftToBuildShown({ ...ctx, allowed: VIEWER }, on)).toBe(false)
    expect(leftToBuildShown({ ...ctx, allowed: [] }, on)).toBe(false)
    expect(leftToBuildShown({ ...ctx, shared: true }, on)).toBe(false)
    expect(leftToBuildShown({ ...ctx, shared: undefined }, on)).toBe(true)
  })

  test('each of the three kill switches off hides it; the question cards switch does not (the skill asks none)', () => {
    expect(LEFT_TO_BUILD_FLAGS).toEqual(['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills'])
    expect(leftToBuildFlagsOn(ORG, () => true)).toBe(true)
    for (const off of LEFT_TO_BUILD_FLAGS) {
      expect(leftToBuildFlagsOn(ORG, (_o, key) => key !== off)).toBe(false)
      expect(leftToBuildShown(ctx, (o) => leftToBuildFlagsOn(o, (_o, key) => key !== off))).toBe(false)
    }
    expect(leftToBuildShown(ctx, (o) => leftToBuildFlagsOn(o, (_o, key) => (key as string) !== 'specs.agent_questions'))).toBe(true)
  })
})

describe('the skill and the request', () => {
  test("the skill is the catalogue's work items skill", () => {
    expect(WHAT_IS_LEFT_TO_BUILD_SOURCE).toBe(CATALOGUE)
    expect(BUILTIN_SKILLS.filter((s) => s.source === CATALOGUE).map((s) => [s.name, s.title, s.category])).toEqual([['what-is-left-to-build', 'What is left to build', 'work_items']])
  })

  test('the button and its one-line request', () => {
    expect(en(LEFT_TO_BUILD_ACTION_KEY)).toBe('What is left to build')
    expect(en(LEFT_TO_BUILD_REQUEST_KEY)).toBe('What is left to build of this document? Check the code and the work items, list what is already built, and propose work items only for the rest.')
    expect(en(LEFT_TO_BUILD_REQUEST_KEY)).not.toContain('\n')
  })

  test('the drawer does not suggest it on a design or a feature (their categories are design and requirements): the button is the way in', () => {
    const skills = BUILTIN_SKILLS.map((s, i) => chatSkillOf({ id: ID(i + 1), name: s.name, title: s.title, description: s.description, category: s.category, source: s.source } as SkillSummary))
    const suggests = (kind: SpecDocumentKind) => suggestedSkills(skills, documentSkillCategories(kind)).some((s) => s.source === CATALOGUE)
    expect(LEFT_TO_BUILD_KINDS.map((kind) => [kind, suggests(kind)])).toEqual([
      ['design', false],
      ['feature', false],
    ])
  })
})

const skillSummary = (n: number, name: string, source: string | null, category = 'work_items'): SkillSummary =>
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
  const SKILLS = [skillSummary(1, 'draft-test-cases', DRAFT_TEST_CASES_SOURCE, 'tests'), skillSummary(2, 'link-design-to-code', LINK_DESIGN_TO_CODE_SOURCE, 'design'), skillSummary(3, 'what-is-left', WHAT_IS_LEFT_TO_BUILD_SOURCE)]

  test("a new chat with the request before what was typed and the project's copy chosen (renamed too); the drawer opens; nothing is sent", async () => {
    const projectId = aProject()
    const { client, calls } = fakeClient(SKILLS)
    const store = chatStoreFor(client, { orgId: ORG, projectId })
    store.setDraft('Only the refunds 💶 und Rückerstattungen')
    const request = en(LEFT_TO_BUILD_REQUEST_KEY)
    expect(await openChatWithSkill({ orgId: ORG, projectId, request, source: WHAT_IS_LEFT_TO_BUILD_SOURCE, client })).toBe('skill')
    const s = store.snapshot()
    expect(s.chatId).toBeNull()
    expect(s.draft).toBe(`${request}\n\nOnly the refunds 💶 und Rückerstattungen`)
    expect(s.skill?.name).toBe('what-is-left')
    expect(agentDrawerSnapshot().open).toBe(true)
    expect(calls.filter((c) => c !== 'specs.agentChats.list' && c !== 'specs.skills.list')).toEqual([])
    // pressed again (a double click): the request once
    await openChatWithSkill({ orgId: ORG, projectId, request, source: WHAT_IS_LEFT_TO_BUILD_SOURCE, client })
    expect(store.snapshot().draft).toBe(`${request}\n\nOnly the refunds 💶 und Rückerstattungen`)
    expect(store.snapshot().skill?.source).toBe(WHAT_IS_LEFT_TO_BUILD_SOURCE)
  })

  test('a project without its copy gets the request alone; no other skill is chosen instead', async () => {
    const projectId = aProject()
    const { client } = fakeClient([SKILLS[0]!, SKILLS[1]!])
    expect(await openChatWithSkill({ orgId: ORG, projectId, request: en(LEFT_TO_BUILD_REQUEST_KEY), source: WHAT_IS_LEFT_TO_BUILD_SOURCE, client })).toBe('noSkill')
    const s = chatStoreFor(client, { orgId: ORG, projectId }).snapshot()
    expect(s.draft).toBe(en(LEFT_TO_BUILD_REQUEST_KEY))
    expect(s.skill).toBeNull()
  })
})
