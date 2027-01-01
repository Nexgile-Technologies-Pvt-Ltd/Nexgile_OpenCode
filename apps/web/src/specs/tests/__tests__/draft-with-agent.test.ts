/**
 * TST-2.2: **Draft test cases** (requirements toolbar) and **Draft from requirements** (Test cases list): who sees
 * them, the request they fill in, and what opening the agent does to the drawer's chat store (a new chat, the request
 * before what was typed, the skill chosen, the requirements as a chip; nothing sent).
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { SkillSummary } from '@nexgile/platform-client'
import { DRAFT_TEST_CASES_SOURCE as CATALOGUE_SOURCE } from '@nexgile/spec-model/skills/draft-test-cases'
import { en } from '../../__tests__/fixtures'
import { agentDrawerSnapshot, closeAgentDrawer, openAgentDrawer, resetAgentDrawer } from '../../agent/chat/drawer-state'
import { chatSkillOf } from '../../agent/chat/skill-menu'
import { chatStoreFor, resetChatStores, type ChatClient } from '../../agent/chat/store'
import { draftableSpecs, isFeature } from '../DraftFromRequirementsDialog'
import {
  criteriaDocumentOf,
  criteriaReference,
  draftActionShown,
  draftFlagsOn,
  draftSkillOf,
  draftTestCasesWithAgent,
  draftWith,
  DRAFT_FLAGS,
  DRAFT_TEST_CASES_SOURCE,
  FEATURE_PAGE_REQUEST_KEY,
  featureReference,
  openChatWithSkill,
  requestTitle,
  watchDrawerClose,
} from '../draft-with-agent'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
let projectN = 100
/** A project of its own per test: the chat stores and skill lists are kept per project. */
const aProject = () => ID(++projectN)

afterEach(() => {
  resetChatStores()
  resetAgentDrawer()
})

const skillSummary = (n: number, name: string, source: string | null, over: Partial<SkillSummary> = {}): SkillSummary =>
  ({ id: ID(n), name, title: name, description: 'A skill', category: 'tests', source, ...over }) as unknown as SkillSummary

function fakeClient(skills: SkillSummary[] | Error) {
  const calls: string[] = []
  const client = {
    async call(route: string) {
      calls.push(route)
      if (route === 'specs.agentChats.list') return { items: [], nextCursor: null }
      if (route === 'specs.skills.list') {
        if (skills instanceof Error) throw skills
        return { items: skills }
      }
      throw new Error(`no answer for ${route}`)
    },
    async events() {
      return new Response(new ReadableStream())
    },
  } as unknown as ChatClient
  return { client, calls }
}

const REQUEST = en('specs.tests.draft.request', { spec: 'Lockout', slug: 'lockout' })

describe('who sees the buttons', () => {
  const ctx = { orgId: ORG, kind: 'requirements' as const, specId: ID(5), allowed: ['document.read', 'document.comment', 'document.suggest', 'document.edit'], shared: false }
  const on = () => true

  test("Draft test cases: a spec's requirements or bugfix document, for a person of the project who may edit it, with the four switches on", () => {
    expect(draftActionShown(ctx, on)).toBe(true)
    expect(draftActionShown({ ...ctx, kind: 'bugfix' }, on)).toBe(true)
    for (const kind of ['design', 'tasks', 'product', 'feature'] as const) expect(draftActionShown({ ...ctx, kind }, on)).toBe(false)
    // a project document has no spec
    expect(draftActionShown({ ...ctx, specId: null }, on)).toBe(false)
    // a Commenter or Viewer (no document.edit), and someone the document is only shared with
    expect(draftActionShown({ ...ctx, allowed: ['document.read', 'document.comment'] }, on)).toBe(false)
    expect(draftActionShown({ ...ctx, allowed: ['document.read'] }, on)).toBe(false)
    expect(draftActionShown({ ...ctx, shared: true }, on)).toBe(false)
    expect(draftActionShown({ ...ctx, shared: undefined }, on)).toBe(true)
    expect(draftActionShown(ctx, () => false)).toBe(false)
  })

  test('each of the four kill switches off hides both buttons', () => {
    expect(DRAFT_FLAGS).toEqual(['specs.agent_chat', 'specs.agent_writes', 'specs.tests', 'specs.agent_test_cases'])
    expect(draftFlagsOn(ORG, () => true)).toBe(true)
    for (const off of DRAFT_FLAGS) expect(draftFlagsOn(ORG, (_o, key) => key !== off)).toBe(false)
  })
})

describe('the request', () => {
  test("names the spec's title and slug in the skill's words, and is one line", () => {
    expect(REQUEST).toBe('Draft acceptance test cases for the spec "Lockout" (lockout) from its acceptance criteria. Include preconditions, steps and an observable expected result for each step.')
    expect(REQUEST).not.toContain('\n')
  })

  test("a spec's title: on one line, at most 120 characters, other scripts and emoji kept", () => {
    expect(requestTitle('  Sign\nin   flow ')).toBe('Sign in flow')
    expect(requestTitle('ログイン 🔐')).toBe('ログイン 🔐')
    const long = requestTitle('x'.repeat(200))
    expect(long.length).toBe(120)
    expect(long.endsWith('…')).toBe(true)
  })

  test('goes before what the person had typed, once: a second press does not repeat it', () => {
    expect(draftWith(REQUEST, '')).toBe(REQUEST)
    expect(draftWith(REQUEST, '   ')).toBe(REQUEST)
    expect(draftWith(REQUEST, 'Only the unlock criteria')).toBe(`${REQUEST}\n\nOnly the unlock criteria`)
    expect(draftWith(REQUEST, draftWith(REQUEST, 'Only the unlock criteria'))).toBe(`${REQUEST}\n\nOnly the unlock criteria`)
    expect(draftWith(REQUEST, REQUEST)).toBe(REQUEST)
    // the person wrote on the request's own line (UXQ / GRN-017): pressed again, still once
    expect(draftWith(REQUEST, `${REQUEST} Focus on sign-in.`)).toBe(`${REQUEST} Focus on sign-in.`)
  })

  test("another button's request, left as it was, gives way, whether the person wrote on its line or below it", () => {
    const other = 'Ask me the questions that would change how we build this.'
    expect(draftWith(REQUEST, `${other}\n\nOnly sign-in`, other)).toBe(`${REQUEST}\n\nOnly sign-in`)
    expect(draftWith(REQUEST, `${other} Only sign-in`, other)).toBe(`${REQUEST}\n\nOnly sign-in`)
    expect(draftWith(REQUEST, other, other)).toBe(REQUEST)
    // edited, it is the person's own words
    expect(draftWith(REQUEST, 'Ask me fewer questions', other)).toBe(`${REQUEST}\n\nAsk me fewer questions`)
  })
})

describe('the skill, the spec and its document', () => {
  test("the project's copy is found by its source, the catalogue's", () => {
    expect(DRAFT_TEST_CASES_SOURCE).toBe(CATALOGUE_SOURCE)
    const skills = [chatSkillOf(skillSummary(1, 'house-rules', null)), chatSkillOf(skillSummary(2, 'draft-test-cases-2', DRAFT_TEST_CASES_SOURCE))]
    // renamed by the team, still the copy
    expect(draftSkillOf(skills)?.name).toBe('draft-test-cases-2')
    expect(draftSkillOf([chatSkillOf(skillSummary(3, 'draft-test-cases', null))])).toBeNull()
    expect(draftSkillOf([])).toBeNull()
  })

  test('requirements first, then bugfix; a spec without either is not offered; by title, then slug', () => {
    const doc = (n: number, kind: 'requirements' | 'bugfix' | 'design' | 'tasks') => ({ id: ID(n), kind, title: kind })
    expect(criteriaDocumentOf([doc(1, 'design'), doc(2, 'bugfix'), doc(3, 'requirements')])?.id).toBe(ID(3))
    expect(criteriaDocumentOf([doc(1, 'design'), doc(2, 'bugfix')])?.id).toBe(ID(2))
    expect(criteriaDocumentOf([doc(1, 'design'), doc(4, 'tasks')])).toBeNull()
    const specs = draftableSpecs([
      { id: ID(10), slug: 'zeta', title: 'Zeta', documents: [doc(11, 'requirements')] },
      { id: ID(20), slug: 'design-only', title: 'Alpha', documents: [doc(21, 'design')] },
      { id: ID(30), slug: 'beta-2', title: 'Beta', documents: [doc(31, 'bugfix')] },
      { id: ID(40), slug: 'beta-1', title: 'Beta', documents: [doc(41, 'requirements'), doc(42, 'design')] },
    ])
    expect(specs.map((s) => [s.slug, s.document.kind])).toEqual([
      ['beta-1', 'requirements'],
      ['beta-2', 'bugfix'],
      ['zeta', 'requirements'],
    ])
  })

  test('the chip is the document, named after its spec', () => {
    const ref = criteriaReference({ title: 'Lockout', slug: 'lockout' }, { id: ID(7), title: 'Requirements' })
    expect(ref).toEqual({ key: `document:${ID(7)}#`, ref: { kind: 'document', id: ID(7) }, kind: 'document', label: 'Lockout: Requirements' })
  })

  test('WLK-6: a feature is its own document: told from a spec, and the chip has its name', () => {
    const [spec] = draftableSpecs([{ id: ID(10), slug: 'zeta', title: 'Zeta', documents: [{ id: ID(11), kind: 'requirements', title: 'Requirements' }] }])
    expect(isFeature(spec!)).toBe(false)
    expect(isFeature({ id: ID(8), title: 'Give tools back' })).toBe(true)
    expect(featureReference({ id: ID(8), title: 'Give tools back' })).toEqual({ key: `document:${ID(8)}#`, ref: { kind: 'document', id: ID(8) }, kind: 'document', label: 'Give tools back' })
    expect(en(FEATURE_PAGE_REQUEST_KEY, { feature: 'Give tools back' })).toStartWith('Draft acceptance test cases for the feature “Give tools back” from the criteria of its requirements')
  })
})

describe('opening the agent', () => {
  test('a new chat with the request, the skill chosen and the requirements as a chip; the drawer opens; nothing is sent', async () => {
    const projectId = aProject()
    const { client, calls } = fakeClient([skillSummary(1, 'house-rules', null), skillSummary(2, 'draft-test-cases', DRAFT_TEST_CASES_SOURCE)])
    const store = chatStoreFor(client, { orgId: ORG, projectId })
    store.setDraft('Only the unlock criteria')
    const reference = criteriaReference({ title: 'Lockout', slug: 'lockout' }, { id: ID(7), title: 'Requirements' })
    expect(await draftTestCasesWithAgent({ orgId: ORG, projectId, request: REQUEST, reference, client, referencesOn: () => true })).toBe('skill')
    const s = store.snapshot()
    expect(s.chatId).toBeNull()
    expect(s.draft).toBe(`${REQUEST}\n\nOnly the unlock criteria`)
    expect(s.skill).toMatchObject({ id: ID(2), name: 'draft-test-cases', source: DRAFT_TEST_CASES_SOURCE })
    expect(s.references.map((r) => r.key)).toEqual([reference.key])
    expect(agentDrawerSnapshot().open).toBe(true)
    expect(calls).not.toContain('specs.agentChats.send')
    expect(calls).not.toContain('specs.agentChats.create')
  })

  test('#1123: a request that goes through a whole project says which tool it is for, until the person asks something else', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const projectId = aProject()
    const { client } = fakeClient([])
    const plain = client.call.bind(client) as (...args: unknown[]) => Promise<unknown>
    ;(client as { call: unknown }).call = async (route: string, input: { body: Record<string, unknown> }) => {
      if (route === 'specs.agentChats.create') return { chat: { id: ID(900), projectId } }
      if (route !== 'specs.agentChats.send') return plain(route, input)
      bodies.push(input.body)
      throw new Error('the network is gone')
    }
    const store = chatStoreFor(client, { orgId: ORG, projectId })
    const request = 'Fill the list for closing the old system.'
    const press = () => openChatWithSkill({ orgId: ORG, projectId, request, source: null, task: 'propose_closing', client })
    await press()
    // words after the request are still that request, and a question that did not arrive is sent again as it was
    store.setDraft(`${request}\n\nOnly the interfaces`)
    await store.send()
    await store.send()
    // another question, and another button's request
    store.setDraft('What is an interface?')
    await store.send()
    await press()
    await openChatWithSkill({ orgId: ORG, projectId, request: REQUEST, client })
    await store.send()
    expect(bodies.map((b) => b.task)).toEqual(['propose_closing', 'propose_closing', undefined, undefined])
  })

  test('Escape while the spec is read: the drawer stays closed and the chat is left as it was', async () => {
    const projectId = aProject()
    const { client, calls } = fakeClient([skillSummary(2, 'draft-test-cases', DRAFT_TEST_CASES_SOURCE)])
    const store = chatStoreFor(client, { orgId: ORG, projectId })
    store.setDraft('My own question')
    openAgentDrawer()
    const watch = watchDrawerClose()
    closeAgentDrawer({ restoreFocus: false })
    expect(await draftTestCasesWithAgent({ orgId: ORG, projectId, request: REQUEST, client, watch })).toBe('closed')
    watch.stop()
    expect(agentDrawerSnapshot().open).toBe(false)
    expect(store.snapshot().draft).toBe('My own question')
    expect(store.snapshot().skill).toBeNull()
    // nothing read for it: neither the skills nor a new chat
    expect(calls).not.toContain('specs.skills.list')
  })

  test('Escape while the chats are read: the request waits in the box with the skill, and the drawer stays closed', async () => {
    const projectId = aProject()
    const { client } = fakeClient([skillSummary(2, 'draft-test-cases', DRAFT_TEST_CASES_SOURCE)])
    const slow = { ...client, async call(route: string, args: unknown) {
      if (route === 'specs.agentChats.list') closeAgentDrawer({ restoreFocus: false })
      return (client as unknown as { call(r: string, a: unknown): Promise<unknown> }).call(route, args)
    } } as unknown as ChatClient
    openAgentDrawer()
    expect(await draftTestCasesWithAgent({ orgId: ORG, projectId, request: REQUEST, client: slow })).toBe('skill')
    expect(agentDrawerSnapshot().open).toBe(false)
    const s = chatStoreFor(slow, { orgId: ORG, projectId }).snapshot()
    expect(s.draft).toBe(REQUEST)
    expect(s.skill).toMatchObject({ name: 'draft-test-cases' })
  })

  test('on a slow network the request comes into the box together with its skill, so nobody sends one without the other', async () => {
    const projectId = aProject()
    const { client } = fakeClient([skillSummary(2, 'draft-test-cases', DRAFT_TEST_CASES_SOURCE)])
    let answer = () => {}
    const held = new Promise<void>((resolve) => { answer = resolve })
    const slow = { ...client, async call(route: string, args: unknown) {
      if (route === 'specs.skills.list') await held
      return client.call(route as never, args as never)
    } } as unknown as ChatClient
    const store = chatStoreFor(slow, { orgId: ORG, projectId })
    const seen: Array<{ draft: string; skill: string | null }> = []
    const stop = store.subscribe(() => void seen.push({ draft: store.snapshot().draft, skill: store.snapshot().skill?.name ?? null }))
    const opened = draftTestCasesWithAgent({ orgId: ORG, projectId, request: REQUEST, client: slow })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(store.snapshot().draft).toBe('')
    expect(agentDrawerSnapshot().open).toBe(false)
    answer()
    expect(await opened).toBe('skill')
    stop()
    expect(agentDrawerSnapshot().open).toBe(true)
    expect(seen.at(-1)).toEqual({ draft: REQUEST, skill: 'draft-test-cases' })
  })

  test('pressed with the drawer closed, or open and left open: it opens (or stays open)', async () => {
    for (const startOpen of [false, true]) {
      resetAgentDrawer()
      const projectId = aProject()
      const { client } = fakeClient([skillSummary(2, 'draft-test-cases', DRAFT_TEST_CASES_SOURCE)])
      if (startOpen) openAgentDrawer()
      expect(await draftTestCasesWithAgent({ orgId: ORG, projectId, request: REQUEST, client })).toBe('skill')
      expect(agentDrawerSnapshot().open).toBe(true)
    }
  })

  test('pressed twice: one request, one chip, no notice', async () => {
    const projectId = aProject()
    const { client } = fakeClient([skillSummary(2, 'draft-test-cases', DRAFT_TEST_CASES_SOURCE)])
    const reference = criteriaReference({ title: 'Lockout', slug: 'lockout' }, { id: ID(7), title: 'Requirements' })
    const input = { orgId: ORG, projectId, request: REQUEST, reference, client, referencesOn: () => true }
    await Promise.all([draftTestCasesWithAgent(input), draftTestCasesWithAgent(input)])
    const s = chatStoreFor(client, { orgId: ORG, projectId }).snapshot()
    expect(s.draft).toBe(REQUEST)
    expect(s.references).toHaveLength(1)
    expect(s.notices).toEqual([])
  })

  test('no copy of the skill (an older project, or deleted), or the list cannot be read: the request alone', async () => {
    for (const skills of [[skillSummary(1, 'house-rules', null)], new Error('offline')]) {
      const projectId = aProject()
      const { client } = fakeClient(skills)
      expect(await draftTestCasesWithAgent({ orgId: ORG, projectId, request: REQUEST, client })).toBe('noSkill')
      const s = chatStoreFor(client, { orgId: ORG, projectId }).snapshot()
      expect(s.draft).toBe(REQUEST)
      expect(s.skill).toBeNull()
    }
  })

  test('with the references switched off, the chip stays out and the request names the spec instead', async () => {
    const projectId = aProject()
    const { client } = fakeClient([skillSummary(2, 'draft-test-cases', DRAFT_TEST_CASES_SOURCE)])
    const reference = criteriaReference({ title: 'Lockout', slug: 'lockout' }, { id: ID(7), title: 'Requirements' })
    await draftTestCasesWithAgent({ orgId: ORG, projectId, request: REQUEST, reference, client, referencesOn: () => false })
    const s = chatStoreFor(client, { orgId: ORG, projectId }).snapshot()
    expect(s.references).toEqual([])
    expect(s.draft).toContain('(lockout)')
  })

  test('on the document itself there is no chip: the drawer already names the document', async () => {
    const projectId = aProject()
    const { client } = fakeClient([])
    await draftTestCasesWithAgent({ orgId: ORG, projectId, request: en('specs.tests.draft.requestHere'), client })
    const s = chatStoreFor(client, { orgId: ORG, projectId }).snapshot()
    expect(s.references).toEqual([])
    expect(s.draft).toBe('Draft acceptance test cases from the acceptance criteria of this document. Include preconditions, steps and an observable expected result for each step.')
  })
})
