/**
 * SYNC-2.2: **Check design against requirements** in the toolbar of a design: which documents and people it shows for,
 * its skill and request, and what pressing it does to the drawer's chat store (a new chat, the request before what was
 * typed, the project's copy of Requirements and design in step chosen; nothing sent).
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { SkillSummary } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { REQUIREMENTS_AND_DESIGN_IN_STEP_SOURCE as CATALOGUE } from '@nexgile/spec-model/skills/rubric-checks'
import { en } from '../../../__tests__/fixtures'
import { DRAFT_TEST_CASES_SOURCE, openChatWithSkill } from '../../../tests/draft-with-agent'
import {
  CHECK_DESIGN_ACTION_KEY,
  CHECK_DESIGN_FLAGS,
  CHECK_DESIGN_KINDS,
  CHECK_DESIGN_REQUEST_KEY,
  checkDesignFlagsOn,
  checkDesignShown,
  REQUIREMENTS_AND_DESIGN_IN_STEP_SOURCE,
} from '../check-design'
import { agentDrawerSnapshot, resetAgentDrawer } from '../drawer-state'
import { REVIEW_DESIGN_SOURCE } from '../review-with-agent'
import { chatSkillOf, documentSkillCategories, suggestedSkills } from '../skill-menu'
import { chatStoreFor, resetChatStores, type ChatClient } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
let projectN = 1200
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

  test("a spec's design and a system design document; no other kind (the requirements are what it checks against)", () => {
    expect(CHECK_DESIGN_KINDS).toEqual(['design', 'system_design'])
    expect(KINDS.filter((kind) => checkDesignShown({ ...ctx, kind }, on))).toEqual(['design', 'system_design'])
  })

  test('for a person of the project who may comment (a Commenter and up), not a Viewer, not on a document only shared with them', () => {
    expect(checkDesignShown(ctx, on)).toBe(true)
    expect(checkDesignShown({ ...ctx, kind: 'system_design' }, on)).toBe(true)
    expect(checkDesignShown({ ...ctx, allowed: COMMENTER }, on)).toBe(true)
    expect(checkDesignShown({ ...ctx, allowed: ['document.read', 'document.comment'] }, on)).toBe(true)
    expect(checkDesignShown({ ...ctx, allowed: VIEWER }, on)).toBe(false)
    expect(checkDesignShown({ ...ctx, allowed: [] }, on)).toBe(false)
    expect(checkDesignShown({ ...ctx, shared: true }, on)).toBe(false)
    expect(checkDesignShown({ ...ctx, shared: undefined }, on)).toBe(true)
  })

  test("each of the three kill switches off hides it; the question cards switch and the automation's own switch do not", () => {
    expect(CHECK_DESIGN_FLAGS).toEqual(['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills'])
    expect(checkDesignFlagsOn(ORG, () => true)).toBe(true)
    for (const off of CHECK_DESIGN_FLAGS) {
      expect(checkDesignFlagsOn(ORG, (_o, key) => key !== off)).toBe(false)
      expect(checkDesignShown(ctx, (o) => checkDesignFlagsOn(o, (_o, key) => key !== off))).toBe(false)
    }
    for (const other of ['specs.agent_questions', 'specs.design_in_step']) {
      expect(checkDesignShown(ctx, (o) => checkDesignFlagsOn(o, (_o, key) => (key as string) !== other))).toBe(true)
    }
  })
})

describe('the skill and the request', () => {
  test("the skill is the catalogue's Requirements and design in step, a design skill", () => {
    expect(REQUIREMENTS_AND_DESIGN_IN_STEP_SOURCE).toBe(CATALOGUE)
    expect(BUILTIN_SKILLS.filter((s) => s.source === CATALOGUE).map((s) => [s.name, s.title, s.category])).toEqual([['requirements-and-design-in-step', 'Requirements and design in step', 'design']])
  })

  test("the button and its one-line request: the question of the skill's rubric", () => {
    expect(en(CHECK_DESIGN_ACTION_KEY)).toBe('Check design against requirements')
    expect(en(CHECK_DESIGN_REQUEST_KEY)).toBe('Check this design against the requirements and comment wherever they disagree.')
    expect(en(CHECK_DESIGN_REQUEST_KEY)).not.toContain('\n')
    // the skill's own text names the button
    const skill = BUILTIN_SKILLS.find((s) => s.source === CATALOGUE)!
    expect(skill.markdown).toContain(`**${en(CHECK_DESIGN_ACTION_KEY)}**`)
  })

  test('the drawer does not suggest it on a design (the project has more design skills than the four it suggests): the button is the way in', () => {
    const skills = BUILTIN_SKILLS.map((s, i) => chatSkillOf({ id: ID(i + 1), name: s.name, title: s.title, description: s.description, category: s.category, source: s.source } as SkillSummary))
    for (const kind of CHECK_DESIGN_KINDS) {
      const suggested = suggestedSkills(skills, documentSkillCategories(kind))
      expect(skills.filter((s) => s.category === 'design').length).toBeGreaterThan(suggested.length)
      expect([kind, suggested.some((s) => s.source === CATALOGUE)]).toEqual([kind, false])
    }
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
  const SKILLS = [skillSummary(1, 'draft-test-cases', DRAFT_TEST_CASES_SOURCE, 'tests'), skillSummary(2, 'review-design', REVIEW_DESIGN_SOURCE), skillSummary(3, 'in-step', REQUIREMENTS_AND_DESIGN_IN_STEP_SOURCE)]

  test("a new chat with the request before what was typed and the project's copy chosen (renamed too); the drawer opens; nothing is sent", async () => {
    const projectId = aProject()
    const { client, calls } = fakeClient(SKILLS)
    const store = chatStoreFor(client, { orgId: ORG, projectId })
    store.setDraft('Nur die Exporte 📦 और रिपोर्ट')
    const request = en(CHECK_DESIGN_REQUEST_KEY)
    expect(await openChatWithSkill({ orgId: ORG, projectId, request, source: REQUIREMENTS_AND_DESIGN_IN_STEP_SOURCE, client })).toBe('skill')
    const s = store.snapshot()
    expect(s.chatId).toBeNull()
    expect(s.draft).toBe(`${request}\n\nNur die Exporte 📦 और रिपोर्ट`)
    expect(s.skill?.name).toBe('in-step')
    expect(agentDrawerSnapshot().open).toBe(true)
    expect(calls.filter((c) => c !== 'specs.agentChats.list' && c !== 'specs.skills.list')).toEqual([])
    // pressed again (a double click): the request once
    await openChatWithSkill({ orgId: ORG, projectId, request, source: REQUIREMENTS_AND_DESIGN_IN_STEP_SOURCE, client })
    expect(store.snapshot().draft).toBe(`${request}\n\nNur die Exporte 📦 और रिपोर्ट`)
    expect(store.snapshot().skill?.source).toBe(REQUIREMENTS_AND_DESIGN_IN_STEP_SOURCE)
  })

  test('a project without its copy gets the request alone; no other design skill is chosen instead', async () => {
    const projectId = aProject()
    const { client } = fakeClient([SKILLS[0]!, SKILLS[1]!])
    expect(await openChatWithSkill({ orgId: ORG, projectId, request: en(CHECK_DESIGN_REQUEST_KEY), source: REQUIREMENTS_AND_DESIGN_IN_STEP_SOURCE, client })).toBe('noSkill')
    const s = chatStoreFor(client, { orgId: ORG, projectId }).snapshot()
    expect(s.draft).toBe(en(CHECK_DESIGN_REQUEST_KEY))
    expect(s.skill).toBeNull()
  })
})
