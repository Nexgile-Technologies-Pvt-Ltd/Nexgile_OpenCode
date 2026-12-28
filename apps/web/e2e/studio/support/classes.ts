/** The marked cases of a step that decides between classes, for the browser tests (FLW-6): a project with one, and a made-up Runtime that says how sure its model is. */
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { StudioClassCases, StudioProject } from '@nexgile/platform-client'
import { filePath } from '@nexgile/agent-spec/schema'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { expect } from '../../support/fixtures.ts'
import { platformClient } from '../../support/platform.ts'
import { stack } from '../../support/stack.ts'
import type { TextFile } from './projects.ts'
import type { StudioOrg } from './studio.ts'

export const MAILBOX = 'mailbox'
export const ABOUT = 'about'
/** A workflow whose step says what a letter is about. `more`: other fields of this step. */
export const letterFiles = (more: object = {}, id = ABOUT): TextFile[] => [
  { path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: mailbox\nversion: "1.0.0"\ntitle: Mailbox\ndescription: Letters are sorted.\nowner: role:service-lead\n' },
  { path: 'models.yaml', content: 'models:\n  small: { description: Decides what a letter is about. }\n' },
  {
    path: filePath('workflows', MAILBOX),
    content: `id: ${MAILBOX}
title: Mailbox
time_zone: Europe/Berlin
case: { key: "\${input.id}" }
triggers: []
deadline: 1h
input: { type: object, properties: { id: { type: string }, letter: { type: string } }, required: [id, letter] }
steps:
  - id: ${id}
    title: What is it about?
    kind: classify
    of: \${input.letter}
    classes:
      - { id: order, title: Order, description: The customer wants to buy something. }
      - { id: question, title: Question, description: The customer wants to know something. }
      - { id: other, title: Something else, description: "Everything else, such as advertising." }
    model: small
    budget: { money: { amount: "0.02", currency: EUR } }
${Object.entries(more).map(([key, value]) => `    ${key}: ${JSON.stringify(value)}\n`).join('')}  - { id: done, title: Done, kind: end, result: done }
`,
  },
]

export type ClassOrder = Extract<StudioLinkOrder, { do: 'classify' }>
export class ClassRuntime extends MadeUpRuntime {
  static async connect(request: APIRequestContext, org: StudioOrg, name: string, over: Partial<Pick<MadeUpRuntime, 'link' | 'takes' | 'areas'>> = {}): Promise<ClassRuntime> {
    const { pairing } = await platformClient(request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
    const runtime = new ClassRuntime({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
    Object.assign(runtime, { link: 9, takes: ['releases', 'tests'], areas: [REAL_AREA, { ...TEST_AREA, models: [{ role: 'small', model: 'quick-1' }] }] }, over)
    expect((await runtime.pair(pairing.code)).status).toBe(200)
    await runtime.news()
    return runtime
  }

  async takeCases(): Promise<ClassOrder> {
    const { orders } = await this.news()
    expect(orders.map((order) => order.do)).toEqual(['classify'])
    return orders[0] as ClassOrder
  }

  /** What the model says of each case, by what it looks at. Null: no result. */
  async says(order: ClassOrder, sayOf: (of: unknown, index: number) => readonly [name: string, score: string] | null): Promise<void> {
    const cases = order.cases.map(({ id, of }, index) => {
      const said = sayOf(of, index)
      return { id, said: said && { class: said[0], score: said[1] }, reason: said ? 'It asks for goods.' : 'The model gave no result.' }
    })
    expect((await this.answer(order.id, { result: { model: 'quick-1', cost_usd: '0.0400', cases } })).status).toBe(200)
  }
}

const paramsOf = (org: StudioOrg, project: StudioProject) => ({ orgId: org.id, projectId: project.id, workflow: MAILBOX, step: ABOUT })
export const casesNow = (request: APIRequestContext, org: StudioOrg, project: StudioProject): Promise<StudioClassCases> => platformClient(request).call('studio.classes.get', { params: paramsOf(org, project) })
/** So many letters, each with the class that is right, or without one. */
export const addLetters = (request: APIRequestContext, org: StudioOrg, project: StudioProject, count: number, classOf: (index: number) => string | null = () => 'order'): Promise<StudioClassCases> =>
  platformClient(request).call('studio.classes.add', { params: paramsOf(org, project), body: { cases: Array.from({ length: count }, (_, index) => ({ of: `Letter ${index + 1}: please send two chairs.`, class: classOf(index) })) } })

export const part = (page: Page, name: 'steps' | 'gone' | 'worth' | 'cases'): Locator => page.locator(`[data-judges-part="${name}"]`)
export const told = (page: Page): Locator => page.locator('[data-classes-said]')
/** What stands in the line of a group of scores: how many cases, how many percent of them were right, and what the score is worth. */
export const band = (page: Page, from: number): Locator => page.locator(`[data-band="${from}"]`)
