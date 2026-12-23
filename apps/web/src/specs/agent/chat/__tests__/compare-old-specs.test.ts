/**
 * BRN-7: **Compare with old specs** in the toolbar of a feature document: which documents and people it shows for, its
 * skill and request, that the drawer suggests the skill on the Knowledge page (a Knowledge skill), and what pressing it
 * does to the drawer's chat store (a new chat, the request before what was typed, the project's copy of Compare old
 * specs chosen; nothing sent).
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { SkillSummary } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { COMPARE_OLD_SPECS_SOURCE as CATALOGUE } from '@nexgile/spec-model/skills/rubric-checks'
import { en } from '../../../__tests__/fixtures'
import { openChatWithSkill } from '../../../tests/draft-with-agent'
import {
  COMPARE_OLD_SPECS_ACTION_KEY,
  COMPARE_OLD_SPECS_FLAGS,
  COMPARE_OLD_SPECS_KINDS,
  COMPARE_OLD_SPECS_REQUEST_KEY,
  COMPARE_OLD_SPECS_SOURCE,
  compareOldSpecsFlagsOn,
  compareOldSpecsShown,
} from '../compare-old-specs'
import { agentDrawerSnapshot, resetAgentDrawer } from '../drawer-state'
import { chatSkillOf, contextSkillCategories, documentSkillCategories, suggestedSkills } from '../skill-menu'
import { chatStoreFor, resetChatStores, type ChatClient } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
let projectN = 1700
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
  const ctx = { orgId: ORG, kind: 'feature' as SpecDocumentKind, allowed: EDITOR, shared: false }
  const on = () => true

  test('a feature document only', () => {
    expect(COMPARE_OLD_SPECS_KINDS).toEqual(['feature'])
    expect(KINDS.filter((kind) => compareOldSpecsShown({ ...ctx, kind }, on))).toEqual(['feature'])
  })

  test('for a person of the project who may comment (a Commenter and up), not a Viewer, not on a document only shared with them', () => {
    expect(compareOldSpecsShown(ctx, on)).toBe(true)
    expect(compareOldSpecsShown({ ...ctx, allowed: COMMENTER }, on)).toBe(true)
    expect(compareOldSpecsShown({ ...ctx, allowed: ['document.read', 'document.comment'] }, on)).toBe(true)
    expect(compareOldSpecsShown({ ...ctx, allowed: VIEWER }, on)).toBe(false)
    expect(compareOldSpecsShown({ ...ctx, allowed: [] }, on)).toBe(false)
    expect(compareOldSpecsShown({ ...ctx, shared: true }, on)).toBe(false)
    expect(compareOldSpecsShown({ ...ctx, shared: undefined }, on)).toBe(true)
  })

  test('each of the three kill switches off hides it; the question cards switch does not', () => {
    expect(COMPARE_OLD_SPECS_FLAGS).toEqual(['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills'])
    expect(compareOldSpecsFlagsOn(ORG, () => true)).toBe(true)
    for (const off of COMPARE_OLD_SPECS_FLAGS) {
      expect(compareOldSpecsFlagsOn(ORG, (_o, key) => key !== off)).toBe(false)
      expect(compareOldSpecsShown(ctx, (o) => compareOldSpecsFlagsOn(o, (_o, key) => key !== off))).toBe(false)
    }
    expect(compareOldSpecsShown(ctx, (o) => compareOldSpecsFlagsOn(o, (_o, key) => (key as string) !== 'specs.agent_questions'))).toBe(true)
  })
})

describe('the skill, the request and the chips', () => {
  test("the skill is the catalogue's Compare old specs, a Knowledge skill", () => {
    expect(COMPARE_OLD_SPECS_SOURCE).toBe(CATALOGUE)
    expect(BUILTIN_SKILLS.filter((s) => s.source === CATALOGUE).map((s) => [s.name, s.title, s.category])).toEqual([['compare-old-specs', 'Compare old specs', 'knowledge']])
  })

  test('the button and its one-line request', () => {
    expect(en(COMPARE_OLD_SPECS_ACTION_KEY)).toBe('Compare with old specs')
    expect(en(COMPARE_OLD_SPECS_REQUEST_KEY)).toBe('Compare the old specs with this document and raise every place where they disagree.')
    expect(en(COMPARE_OLD_SPECS_REQUEST_KEY)).not.toContain('\n')
    // the skill's own text names the button
    const skill = BUILTIN_SKILLS.find((s) => s.source === CATALOGUE)!
    expect(skill.markdown).toContain(`**${en(COMPARE_OLD_SPECS_ACTION_KEY)}**`)
  })

  test("the drawer suggests it on the Knowledge page and on a knowledge file or note, first by title; not on a feature document, where the button is the way in", () => {
    const skills = BUILTIN_SKILLS.map((s, i) => chatSkillOf({ id: ID(i + 1), name: s.name, title: s.title, description: s.description, category: s.category, source: s.source } as SkillSummary))
    const titles = (categories: ReturnType<typeof documentSkillCategories>) => suggestedSkills(skills, categories).map((s) => s.title)
    // the knowledge skills by title, the first four (more knowledge skills ship than there are chips: UX-3's Design system
    // took Meeting notes' chip; Compare releases has none, but a button on the page Releases); Compare old specs is second,
    // after Agent operating guide
    const knowledge = skills.filter((s) => s.category === 'knowledge' && s.source !== 'builtin/compare-releases').map((s) => s.title).sort((a, b) => a.localeCompare(b))
    expect(knowledge.slice(0, 2)).toEqual(['Agent operating guide', 'Compare old specs'])
    for (const categories of [contextSkillCategories({ kind: 'page', page: 'knowledge' } as never), contextSkillCategories({ kind: 'knowledgeFile' } as never), documentSkillCategories('knowledge')]) {
      expect(titles(categories)).toEqual(knowledge.slice(0, 4))
      expect(titles(categories)).toContain('Compare old specs')
    }
    expect(titles(documentSkillCategories('feature'))).not.toContain('Compare old specs')
  })
})

const skillSummary = (n: number, name: string, source: string | null, category = 'knowledge'): SkillSummary =>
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
  const SKILLS = [skillSummary(1, 'meeting-notes', 'builtin/meeting-notes'), skillSummary(2, 'old-specs', COMPARE_OLD_SPECS_SOURCE)]

  test("a new chat with the request before what was typed and the project's copy chosen (renamed too); the drawer opens; nothing is sent", async () => {
    const projectId = aProject()
    const { client, calls } = fakeClient(SKILLS)
    const store = chatStoreFor(client, { orgId: ORG, projectId })
    store.setDraft('Nur die Buchungsregeln 📅 और अनुस्मारक')
    const request = en(COMPARE_OLD_SPECS_REQUEST_KEY)
    expect(await openChatWithSkill({ orgId: ORG, projectId, request, source: COMPARE_OLD_SPECS_SOURCE, client })).toBe('skill')
    const s = store.snapshot()
    expect(s.chatId).toBeNull()
    expect(s.draft).toBe(`${request}\n\nNur die Buchungsregeln 📅 और अनुस्मारक`)
    expect(s.skill?.name).toBe('old-specs')
    expect(agentDrawerSnapshot().open).toBe(true)
    expect(calls.filter((c) => c !== 'specs.agentChats.list' && c !== 'specs.skills.list')).toEqual([])
    // pressed again (a double click): the request once
    await openChatWithSkill({ orgId: ORG, projectId, request, source: COMPARE_OLD_SPECS_SOURCE, client })
    expect(store.snapshot().draft).toBe(`${request}\n\nNur die Buchungsregeln 📅 और अनुस्मारक`)
    expect(store.snapshot().skill?.source).toBe(COMPARE_OLD_SPECS_SOURCE)
  })

  test('a project without its copy gets the request alone; no other knowledge skill is chosen instead', async () => {
    const projectId = aProject()
    const { client } = fakeClient([SKILLS[0]!])
    expect(await openChatWithSkill({ orgId: ORG, projectId, request: en(COMPARE_OLD_SPECS_REQUEST_KEY), source: COMPARE_OLD_SPECS_SOURCE, client })).toBe('noSkill')
    const s = chatStoreFor(client, { orgId: ORG, projectId }).snapshot()
    expect(s.draft).toBe(en(COMPARE_OLD_SPECS_REQUEST_KEY))
    expect(s.skill).toBeNull()
  })
})
