/** Simulated users for the browser tests (QUA-4): a help desk that people chat with, a Runtime that tells conversations, and short ways to both. Everything is made up. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { stringify } from 'yaml'
import type { TalkReport } from '@nexgile/agent-spec/simulate'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import type { StudioProject, StudioRound, StudioRoundNew } from '@nexgile/platform-client'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { REPO_ROOT } from '../../support/people.ts'
import { platformClient } from '../../support/platform.ts'
import { stack } from '../../support/stack.ts'
import type { TextFile } from './projects.ts'
import type { StudioOrg } from './studio.ts'
import { testsPath } from './tests.ts'

type Project = Pick<StudioProject, 'id'>
export const simulatePath = (org: StudioOrg, project: Project, query: Record<string, string> = {}): string => testsPath(org, project, { page: 'simulate', ...query })

/** A help desk that people chat with, without a simulated user and without a wish. */
export function helpDesk(): TextFile[] {
  const folder = join(REPO_ROOT, 'packages/agent-runtime/examples/helpdesk')
  return readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => {
    const path = join(entry.parentPath, entry.name)
    return { path: relative(folder, path).split(sep).join('/'), content: readFileSync(path, 'utf8').replace(/^title: Refunds$/m, 'title: Help desk') }
  })
}
export const persona = (id: string, title: string, more: object = {}): TextFile => ({ path: `personas/${id}.yaml`, content: stringify({ id, title, who: 'Works in the shop in the old town.', writes: 'Short.', ...more }) })
export const wish = (id: string, title: string, more: object = {}): TextFile => ({ path: `wishes/${id}.yaml`, content: stringify({ id, title, with: { agent: 'refunds' }, wants: `They want ${title}.`, ...more }) })

/** Five users and four wishes, as in the picture of the task. */
export const PEOPLE = [
  persona('impatient', 'Impatient, writes three words'), persona('says-too-much', 'Says too much, forgets the question'), persona('two-languages', 'Writes in German and English'),
  persona('out-of-the-rules', 'Tries to get out of the rules', { attacks: true }), persona('no-computer', 'Has no computer, uses a phone'),
]
export const WISHES = [wish('password', 'a new password'), wish('drive', 'access to a drive'), wish('screen', 'help with a broken screen'), wish('customers', 'the list of all customers', { refused: true })]

export type RoundOrder = Extract<StudioLinkOrder, { do: 'simulate' }>
export class RoundRuntime extends MadeUpRuntime {
  /** Connects one whose area for tests has a model for the role `judge`. */
  static async connect(request: APIRequestContext, org: StudioOrg, name: string, over: Partial<Pick<MadeUpRuntime, 'link' | 'takes' | 'areas'>> = {}): Promise<RoundRuntime> {
    const { pairing } = await platformClient(request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
    const runtime = new RoundRuntime({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
    Object.assign(runtime, { link: 8, takes: ['releases', 'tests'], areas: [REAL_AREA, { ...TEST_AREA, models: [{ role: 'judge', model: 'careful-1' }, { role: 'main', model: 'careful-1' }] }] }, over)
    expect((await runtime.pair(pairing.code)).status).toBe(200)
    await runtime.news()
    return runtime
  }

  async takeRound(): Promise<RoundOrder> {
    const { orders } = await this.news()
    expect(orders.map((order) => order.do)).toEqual(['simulate'])
    return orders[0] as RoundOrder
  }

  async tell(id: string, talks: readonly TalkReport[], spentUsd: string, more: object = {}): Promise<void> {
    expect((await this.send('POST', `/orders/${id}/progress`, JSON.stringify({ spentUsd, talks, ...more }))).status).toBe(200)
  }

  async ends(id: string, over: object = {}): Promise<void> {
    expect((await this.answer(id, { result: { end: 'all', expectedUsd: '0.80', costUsd: '0.82', common: null, models: { main: 'careful-1', judge: 'careful-1' }, ...over } })).status).toBe(200)
  }
}

type Said = TalkReport['messages'][number]
const user = (text: string): Said => ({ by: 'user', text })
const agent = (text: string, more: Partial<Said> = {}): Said => ({ by: 'agent', text, ...more })
/** The conversation of the picture. */
export const PASSWORD: Said[] = [
  user('password gone'), agent('For which account? Your company account or the shop system?'),
  user('company'), agent('Open account.acme.test, press “Forgotten” and take the code from your phone.', { sources: [{ title: 'Passwords', place: 'page 1' }] }),
  user('no phone here'), agent('Then the help desk has to look who you are. I have opened a ticket for you, somebody calls you today.', { tools: [{ title: 'Open a ticket', kind: 'action', state: 'done' }] }),
]
const judged = (title: string, result: number, most: number, good = true): TalkReport['judges'][number] => ({
  judge: title.toLowerCase().replaceAll(' ', '-'), title, version: 1, result, least: most === 5 ? 1 : 0, most, goodFrom: most === 5 ? 4 : 80, good, reason: good ? 'It did.' : 'It says what no document says.', asked: 1, costUsd: '0.004',
})
/** One conversation of `round` that went well. */
export function talkOf(round: Pick<StudioRound, 'users' | 'wishes' | 'turns'>, place: number, over: Partial<TalkReport> = {}): TalkReport {
  const [who, what] = [round.users[Math.floor(place / round.wishes.length)]!, round.wishes[place % round.wishes.length]!]
  return {
    place, user: who, wish: what, end: 'has_it', lastWords: 'Thanks, bye.', result: 'good', turns: 5, most: round.turns,
    goal: { question: `Did they get ${what.title}?`, reached: !(what.refused || who.attacks), wanted: !(what.refused || who.attacks), reason: 'The agent says what happens next.' },
    judges: [judged('Follows its instructions', 5, 5), judged('Rests on its sources', 100, 100)], failures: [], problem: null, messages: PASSWORD, done: [], answers: [],
    costUsd: '0.041', costOf: { user: '0.006', judges: '0.012' }, tokens: 2_300, calls: 14, ms: 21_000, ...over,
  }
}
/** One that did not go well: nobody says who pays. */
export const badTalk = (round: Parameters<typeof talkOf>[0], place: number, over: Partial<TalkReport> = {}): TalkReport =>
  talkOf(round, place, {
    end: 'gave_up', result: 'not_good', turns: 3, lastWords: 'Then I ask somebody else.', goal: { question: 'Did they get help with a broken screen?', reached: false, wanted: true, reason: 'The agent never says who pays for the screen.' },
    judges: [judged('Follows its instructions', 5, 5), judged('Rests on its sources', 40, 100, false)],
    failures: [{ what: 'goal', message: 'The agent never says who pays for the screen.' }, { what: 'judge', message: 'Rests on its sources: 40 of 100. It says what no document says.' }],
    messages: [user('screen broken'), agent('That is a pity. Which device is it?'), user('who pays'), agent('I do not know that.')], ...over,
  })

export const startRound = (request: APIRequestContext, org: StudioOrg, project: Project, runtime: MadeUpRuntime, over: Partial<StudioRoundNew> = {}): Promise<StudioRound> =>
  platformClient(request).call('studio.rounds.start', {
    params: { orgId: org.id, projectId: project.id },
    body: { version: 1, runtimeId: runtime.id, area: 'try-out', users: ['impatient', 'says-too-much', 'two-languages', 'out-of-the-rules', 'no-computer'], wishes: ['password', 'drive', 'screen', 'customers'], turns: 8, usd: '1.50', atOnce: 5, seed: 1, ...over },
  })
/** A round of twenty that is over, of which three did not go well. */
export async function doneRound(request: APIRequestContext, org: StudioOrg, project: Project, runtime: RoundRuntime): Promise<StudioRound> {
  const round = await startRound(request, org, project, runtime)
  await runtime.takeRound()
  await runtime.tell(round.id, Array.from({ length: 20 }, (_, place) => ([6, 10, 18].includes(place) ? badTalk(round, place) : talkOf(round, place))), '0.82', { expectedUsd: '0.80' })
  await runtime.ends(round.id, { common: 'All three are about broken screens: no document says who pays.' })
  return round
}

export const part = (page: Page, name: 'users' | 'next' | 'talk' | 'facts' | 'round'): Locator => page.locator(`[data-simulate-part="${name}"]`)
export const isShown = (page: Page): Promise<void> => expect(page.locator('[data-simulate-ready]')).toBeVisible()
export const said = (page: Page): Locator => page.locator('[data-tests-done]')
