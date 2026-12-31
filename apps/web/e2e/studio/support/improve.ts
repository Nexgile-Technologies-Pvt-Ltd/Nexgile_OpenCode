/** What goes wrong and what is proposed for it, for the browser tests (QUA-5): a help desk, a Runtime that tells groups and changes, and short ways to both. Everything is made up. */
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import type { GroupsOrder, GroupsReport, ImproveReport, ImproveState, ProposedEdit, TriedRun, TriedTest, Way, WrongGroup } from '@nexgile/agent-spec/improve'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import type { StudioImproveChange, StudioImproveChangeNew, StudioProject, StudioWrongLook } from '@nexgile/platform-client'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { platformClient } from '../../support/platform.ts'
import { stack } from '../../support/stack.ts'
import type { TextFile } from './projects.ts'
import { helpDesk } from './rounds.ts'
import type { StudioOrg } from './studio.ts'
import { testsPath } from './tests.ts'

type Project = Pick<StudioProject, 'id'>
export const improvePath = (org: StudioOrg, project: Project, query: Record<string, string> = {}): string => testsPath(org, project, { page: 'improve', ...query })

export const PACKAGE = 'helpdesk'
export const AGENT_FILE = 'agents/help-desk.yaml'
export const FELL = 'asks-nothing-when-it-is-clear'
const testOf = (id: string, title: string): TextFile => ({ path: `tests/${id}.yaml`, content: `id: ${id}\ntitle: ${title}\nagent: help-desk\ninput: {}\nexpect: { state: done }\n` })
const JUDGE = 'Answers the question'
/** A help desk that answers from help texts, whose agent is called as in the picture of the task. */
export function answers(): TextFile[] {
  const files = helpDesk().filter(({ path }) => !path.startsWith('tests/')).map(({ path, content }) => {
    const named = content.replaceAll('Agent::"refunds"', 'Agent::"help-desk"')
    if (path !== 'agents/refunds.yaml') return { path, content: named }
    return { path: AGENT_FILE, content: named.replace(/^id: refunds$/m, 'id: help-desk').replace(/^instructions: \|\n(?: {2}.*\n|\n)+/m, 'instructions: |\n  Answer from the help texts only.\n\n') }
  })
  const judge = `id: answers-question\ntitle: ${JUDGE}\nready: answers-question\nversion: 1\nof: "\${output.answer}"\n`
  return [...files, { path: 'judges/answers-question.yaml', content: judge }, testOf('says-where-it-stands', 'Says where it stands'), testOf(FELL, 'Asks nothing when it is clear'), testOf('answers-in-german', 'Answers in German')]
}

export type GroupsAsked = Extract<StudioLinkOrder, { do: 'groups' }>
export type ImproveAsked = Extract<StudioLinkOrder, { do: 'improve' }>
/** The package works in its area for real work, and its area for tests may read what went wrong there. */
export class ImproveRuntime extends MadeUpRuntime {
  static async connect(request: APIRequestContext, org: StudioOrg, name = 'Help desk machine', over: Partial<Pick<MadeUpRuntime, 'link' | 'areas'>> = {}): Promise<ImproveRuntime> {
    const { pairing } = await platformClient(request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
    const runtime = new ImproveRuntime({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
    const areas = [{ ...REAL_AREA, active: [{ package: PACKAGE, version: '1.8.0', digest: 'a'.repeat(64) }] }, { ...TEST_AREA, improves: [REAL_AREA.id] }]
    Object.assign(runtime, { link: 11, takes: ['releases', 'tests'], areas }, over)
    expect((await runtime.pair(pairing.code)).status).toBe(200)
    await runtime.news()
    return runtime
  }

  async take<Do extends 'groups' | 'improve'>(what: Do): Promise<Extract<StudioLinkOrder, { do: Do }>> {
    const { orders } = await this.news()
    expect(orders.map((order) => order.do)).toEqual([what])
    return orders[0] as Extract<StudioLinkOrder, { do: Do }>
  }

  async tells(id: string, body: object): Promise<void> {
    expect((await this.send('POST', `/orders/${id}/progress`, JSON.stringify(body))).status).toBe(200)
  }

  async found(id: string, groups: readonly WrongGroup[], over: Partial<GroupsReport> = {}): Promise<void> {
    expect((await this.answer(id, { result: reportOf(groups, over) })).status).toBe(200)
  }

  async tried(id: string, state: ImproveState, end: ImproveReport['end'] = 'all'): Promise<void> {
    expect((await this.answer(id, { result: { end, state, models: { writer: 'careful-1', main: 'careful-1' } } satisfies ImproveReport })).status).toBe(200)
  }
}

export const NONE = { low_score: 0, mark: 0, repair: 0, said_no: 0, test: 0, error: 0, asked_again: 0, handed_over: 0 }
export const wrongGroup = (name: string, over: Partial<WrongGroup> = {}): WrongGroup => ({
  id: crypto.randomUUID(), name, cause: 'instructions', cases: 14, from: { ...NONE, low_score: 14 }, agent: 'help-desk', since: { version: '1.8.0', isNew: true }, last: new Date().toISOString().slice(0, 10), ...over,
})
export const reportOf = (groups: readonly WrongGroup[], over: Partial<GroupsReport> = {}): GroupsReport => ({
  end: 'all', looked: { ...NONE, low_score: 38, test: 3 }, groups: [...groups], alone: 4, waiting: 0, unreadable: 0, costUsd: '0.08', model: 'careful-1', ...over,
})
/** The four groups of the picture. */
export const fourGroups = (): [WrongGroup, WrongGroup, WrongGroup, WrongGroup] => [
  wrongGroup('Answers about Windows when a Mac is meant'), wrongGroup('Does not know who pays for a broken screen', { cause: 'document', cases: 9, since: null }),
  wrongGroup('Asks for the room number twice', { cause: 'example', cases: 8, since: { version: '1.7.0', isNew: false } }), wrongGroup('Wrong language in the first answer', { cases: 4, since: null }),
]

export const ran = (isGood: boolean, usd = '0.018', score: number | null = null): TriedRun => ({ result: isGood ? 'good' : 'not_good', usd, ms: 4_200, ...(score !== null && { scores: [{ judge: JUDGE, value: score }] }) })
export const SAY: ProposedEdit = { do: 'say', agent: 'help-desk', text: 'When the person does not say which computer they have, look into the ticket. If it is not there, ask. Never answer for another system than theirs.' }
export const way = (over: Partial<Way> = {}): Way => ({ edits: [SAY], missing: null, why: '12 of 14 cases name a Mac only in the ticket. The agent never read that field.', left: null, runs: Array.from({ length: 14 }, (_, at) => ran(at > 0, '0.019', 90)), ...over })
const packageTest = (id: string, title: string, before: boolean, after: boolean, why: string | null = null): TriedTest => ({ id, title, of: 'package', before: [ran(before)], after: [ran(after, '0.019')], why })
/** What the picture shows: 13 of 14 cases are repaired, and with `fell` one test fell. */
export function stateOf({ fell = false, ways, ...over }: Partial<ImproveState> & { fell?: boolean } = {}): ImproveState {
  const tests = Array.from({ length: 147 }, (_, at) => packageTest(`made-up-${at}`, `Made up ${at}`, at > 2, true))
  tests.push(packageTest('says-where-it-stands', 'Says where it stands', true, true), packageTest('answers-in-german', 'Answers in German', true, true))
  tests.push(packageTest(FELL, 'Asks nothing when it is clear', true, !fell, fell ? 'It asked “Mac or Windows?”, and the ticket said it.' : null))
  return {
    cases: Array.from({ length: 14 }, () => crypto.randomUUID()), before: Array.from({ length: 14 }, () => ran(false, '0.018', 78)),
    ways: ways ?? [way(), way({ edits: [{ ...SAY, text: 'Ask “Mac or Windows?” before each answer.' } as ProposedEdit], why: 'It is short.', runs: Array.from({ length: 14 }, (_, at) => ran(at % 2 === 0, '0.019', 70)) }), way({ edits: null, why: '', left: 'from_a_case', runs: [] })],
    best: 0, tests, testsOf: tests.length, spentUsd: '1.21', ...over,
  }
}
export const missingState = (what = 'Who pays when the screen of a work computer breaks.'): ImproveState =>
  stateOf({ ways: [way({ edits: null, missing: { kind: 'document', what }, why: 'No help text says a word about costs.', runs: [] })], best: 0, tests: [], testsOf: 0, spentUsd: '0.02' })

type Asked = Partial<Omit<GroupsOrder, 'usd'>> & { usd?: string; area?: string }
export const startLook = (request: APIRequestContext, org: StudioOrg, project: Project, runtime: MadeUpRuntime, over: Asked = {}): Promise<StudioWrongLook> =>
  platformClient(request).call('studio.improve.look', { params: { orgId: org.id, projectId: project.id }, body: { runtimeId: runtime.id, area: REAL_AREA.id, days: 14, usd: '1.00', ...over } })
/** A look that is over and found these. */
export async function lookedAt(request: APIRequestContext, org: StudioOrg, project: Project, runtime: ImproveRuntime, groups: readonly WrongGroup[], over: Partial<GroupsReport> = {}): Promise<StudioWrongLook> {
  const look = await startLook(request, org, project, runtime)
  await runtime.take('groups')
  await runtime.found(look.id, groups, over)
  return look
}
export const startChange = (request: APIRequestContext, org: StudioOrg, project: Project, look: { id: string }, group: { id: string }, over: Partial<StudioImproveChangeNew> = {}): Promise<StudioImproveChange> =>
  platformClient(request).call('studio.improve.start', { params: { orgId: org.id, projectId: project.id }, body: { lookId: look.id, group: group.id, version: 1, ways: 3, usd: '2.50', ...over } })
/** A change that was tried. */
export async function triedChange(request: APIRequestContext, org: StudioOrg, project: Project, runtime: ImproveRuntime, look: { id: string }, group: { id: string }, state = stateOf(), end: ImproveReport['end'] = 'all'): Promise<StudioImproveChange> {
  const change = await startChange(request, org, project, look, group)
  await runtime.take('improve')
  await runtime.tried(change.id, state, end)
  return change
}

export const part = (page: Page, name: 'groups' | 'change' | 'tests' | 'say' | 'refused'): Locator => page.locator(`[data-improve-part="${name}"]`)
export const isShown = (page: Page): Promise<void> => expect(page.locator('[data-improve-ready]')).toBeVisible()
export const said = (page: Page): Locator => page.locator('[data-tests-done]')
export const row = (page: Page, key: string): Locator => page.locator(`[data-row="${key}"]`)
