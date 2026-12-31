/** The library of judges for the browser tests (QUA-1): a project of letters, a Runtime that can ask a judge, and short ways to both. Every answer is made up. */
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import type { StudioJudge, StudioProject } from '@nexgile/platform-client'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { platformClient } from '../../support/platform.ts'
import { stack } from '../../support/stack.ts'
import type { StudioOrg } from './studio.ts'
import { testsPath } from './tests.ts'

type Project = Pick<StudioProject, 'id'>
export const judgesPath = (org: StudioOrg, project: Project, query: Record<string, string> = {}): string => testsPath(org, project, { page: 'judges', ...query })

export const COMPLETE = {
  title: 'Refund letter is complete', description: 'What a letter about a refund always has to say.', question: 'Does the letter say how much money comes back, by when, and what the customer has to do next?',
  scale: { points: ['It says how much money comes back.', 'It says by when the money comes back.', 'It says what the customer has to do next.'] }, good_from: 2,
}
/** A judge of the library, without the page. */
export const makeJudge = (request: APIRequestContext, org: StudioOrg, file: object = COMPLETE): Promise<StudioJudge> =>
  platformClient(request).call('studio.judges.create', { params: { orgId: org.id }, body: { file: file as Record<string, unknown> } })
export const writeJudge = (request: APIRequestContext, org: StudioOrg, id: string, base: number, file: object, note = ''): Promise<StudioJudge> =>
  platformClient(request).call('studio.judges.write', { params: { orgId: org.id, judgeId: id }, body: { base, file: file as Record<string, unknown>, note } })

/** Letters with these marks, without the page. */
export async function markLetters(request: APIRequestContext, org: StudioOrg, judge: { id: string; version: number }, marks: readonly number[]): Promise<string[]> {
  const client = platformClient(request)
  const params = { orgId: org.id, judgeId: judge.id }
  const { answers } = await client.call('studio.judges.addAnswers', { params, body: { answers: marks.map((_, index) => ({ name: `letter-${index + 1}`, text: `Dear customer, this is letter ${index + 1}.` })) } })
  for (const [index, mark] of marks.entries()) await client.call('studio.judges.mark', { params: { ...params, answerId: answers[index]!.id }, body: { mark, was: null, version: judge.version } })
  return answers.map(({ id }) => id)
}

export type JudgeOrder = Extract<StudioLinkOrder, { do: 'judge' }>
export class JudgeRuntime extends MadeUpRuntime {
  /** Connects one whose area for tests has a model for the role `judge`. */
  static async connect<T extends JudgeRuntime>(
    this: new (...of: ConstructorParameters<typeof MadeUpRuntime>) => T, request: APIRequestContext, org: StudioOrg, name: string, over: Partial<Pick<MadeUpRuntime, 'link' | 'takes' | 'areas'>> = {},
  ): Promise<T> {
    const { pairing } = await platformClient(request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
    const runtime = new this({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
    Object.assign(runtime, { link: 2, takes: ['releases', 'tests'], areas: [REAL_AREA, { ...TEST_AREA, models: [{ role: 'judge', model: 'careful-1' }, { role: 'main', model: 'careful-1' }] }] }, over)
    expect((await runtime.pair(pairing.code)).status).toBe(200)
    await runtime.news()
    return runtime
  }

  async takeJudge(): Promise<JudgeOrder> {
    const { orders } = await this.news()
    expect(orders.map((order) => order.do)).toEqual(['judge'])
    return orders[0] as JudgeOrder
  }

  /** What the judge says to each answer, by its text. Null: no result. */
  async says(order: JudgeOrder, resultOf: (text: string, index: number) => number | null, more: object = {}): Promise<void> {
    const answers = order.answers.map(({ id, answer }, index) => {
      const said = Array.from({ length: order.times ?? 1 }, () => resultOf(answer, index)).map((result) => ({ result, reason: result === null ? 'The model gave no result.' : `Point 2 is missing: result ${result}.` }))
      return { id, said }
    })
    expect((await this.answer(order.id, { result: { model: 'careful-1', cost_usd: '0.0400', answers, ...more } })).status).toBe(200)
  }
}

export const part = (page: Page, name: 'list' | 'judge' | 'as-people' | 'new' | 'gone'): Locator => page.locator(`[data-judges-part="${name}"]`)
export const line = (page: Page, key: string): Locator => page.locator(`[data-judge="${key}"]`)
export const isShown = (page: Page): Promise<void> => expect(page.locator('[data-judges-ready]')).toBeVisible()
export const said = (page: Page): Locator => page.locator('[data-judges-said]')
