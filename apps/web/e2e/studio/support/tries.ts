/** A made-up Runtime that somebody tries a draft in (STU-10): it takes what the page starts, and tells and hears what the test wants. */
import { expect, type APIRequestContext, type Page } from '@playwright/test'
import type { StudioLinkOrder, TryAsk, TryStep } from '@nexgile/agent-spec/studio-link'
import { MadeUpRuntime } from '../../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { platformClient } from '../../support/platform.ts'
import { stack } from '../../support/stack.ts'
import { example, projectPath, type TextFile } from './projects.ts'
import type { StudioOrg } from './studio.ts'

export type TryOrder = Extract<StudioLinkOrder, { do: 'try' }>
export type ToldStep = Partial<TryStep> & { key: string }

export const FOUR_MODELS = [{ role: 'main', model: 'careful-1' }, { role: 'small', model: 'quick-2' }, { role: 'large', model: 'deep-3' }, { role: 'other', model: 'other-4' }]
export const tryArea = (more: object = {}) => ({ id: 'try-out', isTest: true, open: 0, active: [], models: FOUR_MODELS.slice(0, 2), ...more })
export const REAL_AREA = { id: 'finance', isTest: false, open: 3, active: [] }

export class TryRuntime extends MadeUpRuntime {
  static async connect(request: APIRequestContext, org: StudioOrg, name: string, { areas = [REAL_AREA, tryArea()], takes = ['releases', 'try', 'tests'], link = 1 }: { areas?: object[]; takes?: string[]; /** The version of the protocol that it speaks. */ link?: number } = {}): Promise<TryRuntime> {
    const runtime = new TryRuntime({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
    Object.assign(runtime, { areas, takes, link })
    const { pairing } = await platformClient(request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
    expect((await runtime.pair(pairing.code)).status).toBe(200)
    expect((await runtime.ask()).status).toBe(200)
    return runtime
  }

  /** The next tries that the page starts. */
  async take(count = 1): Promise<TryOrder[]> {
    const taken: TryOrder[] = []
    await expect.poll(async () => {
      for (const order of (await this.news({ free: 16, busy: taken.map(({ id }) => id) })).orders) if (order.do === 'try') taken.push(order)
      return taken.length
    }, { intervals: [100] }).toBe(count)
    return taken
  }

  /** What the person said last to the try. The page hears that it arrived, with what is new since then. */
  async hear(id: string, number: number, { problem = null, ...then }: { problem?: string | null; steps?: ToldStep[]; costUsd?: string } = {}): Promise<unknown> {
    let what: unknown
    await expect.poll(async () => {
      what = (await this.news({ free: 0, busy: [id], heard: number === 1 ? [] : [{ order: id, number: number - 1 }] })).said?.find((one) => one.number === number)?.what
      return what !== undefined
    }, { intervals: [100] }).toBe(true)
    await this.tell(id, { ...then, said: [{ number, problem }] })
    return what
  }

  async tell(id: string, news: Parameters<MadeUpRuntime['progress']>[1]): Promise<void> {
    const { status, body } = await this.progress(id, news)
    expect([status, status === 200 ? null : body]).toEqual([200, null])
  }
  async end(id: string, body: object): Promise<void> {
    expect((await this.answer(id, body)).status).toBe(200)
  }
}

export const triesPath = (org: StudioOrg, project: { id: string }, query: Record<string, string> = {}): string => {
  const search = new URLSearchParams(query).toString()
  return `${projectPath(org, project)}/try${search && `?${search}`}`
}

/** The refund example, with a pause of two days before the money goes back. */
export function refundWithPause(): TextFile[] {
  return example('refund').map((file) => (file.path === 'workflows/refund.yaml' ? { ...file, content: file.content.replace('  - id: allowed\n', '  - { id: rest, title: Wait two days, kind: wait, for: 48h }\n\n  - id: allowed\n') } : file))
}

/** Two more agents: the lead has a helper, the clerk, and only the clerk books. From 500 euros on, finance has to agree. */
export function withClerk(files: TextFile[]): TextFile[] {
  const agent = (id: string, title: string, more: string) => ({ path: `agents/${id}.yaml`, content: `id: ${id}\ntitle: ${title}\nrole: You pay money back.\ninstructions: Do what the letter asks for.\nmodel: main\nmode: act\n${more}
input: { type: object, properties: { letter: { type: string, title: The letter } }, required: [letter] }\noutput: { type: object, properties: { refund: { type: string, title: The refund } }, required: [refund] }
budget: { money: { amount: "1.00", currency: EUR } }\nmax_model_calls: 4\nmax_answer_tokens: 1000\nmax_tool_calls: 4\ntimeout: 5m\n` })
  return [
    ...files,
    agent('lead', 'Leads the clerks', 'tools: []\nteam: { helpers: [{ agent: clerk, hands_over: [invoice] }], tools: [action:book-refund] }'), agent('clerk', 'Books the refund', 'tools: [action:book-refund]'),
    { path: 'policies/clerks.cedar', content: ['lead', 'clerk'].map((id) => `permit (principal == Agent::"${id}", action == Action::"book-refund", resource);\n`).join('') },
  ]
}

export const value = (value: unknown) => ({ value })
export const LETTER = 'The lamp arrived broken. I want my money back. مرحبا 👋'
const DONE = { state: 'done', endedAt: '2026-12-25T10:00:02.500Z' } as const
/** The steps of the refund example as a Runtime tells them. */
export const READ_LETTER: ToldStep = {
  key: 'read-letter', kind: 'agent', ...DONE, costUsd: '0.0031', input: value({ invoiceId: 'INV-7', letter: LETTER }), output: value({ amount: '1200.00', reason: 'broken' }),
  models: [{ role: 'main', model: 'careful-1', inputTokens: 1_204, outputTokens: 310, costUsd: '0.0031', failure: null }],
  tools: [{ key: 'read-letter/1', kind: 'read', id: 'get-invoice', input: value({ invoiceId: 'INV-7' }), state: 'done', output: value({ invoiceId: 'INV-7', amount: '1200.00', status: 'paid' }), problem: null }],
}
export const INVOICE: ToldStep = { key: 'invoice', kind: 'read', ...DONE, input: value({ invoiceId: 'INV-7' }), output: value({ invoiceId: 'INV-7', amount: '1200.00', status: 'paid' }) }
const ALLOWED = value({ allowed: true, reason: 'The invoice is paid.' })
export const DECIDE: ToldStep = { key: 'decide', kind: 'rule', ...DONE, input: value({ amount: '1200.00', status: 'paid' }), output: ALLOWED, rules: [{ rule: 'refund-allowed', by: 'table', row: 'paid', output: ALLOWED }] }
export const REST: ToldStep = { key: 'rest', kind: 'wait', state: 'waiting', waits: { for: 'time' } }
export const ASK: TryAsk = {
  id: 'ask-1', role: 'finance-lead', title: 'Book a refund', until: '2027-01-03T08:00:00.000Z', state: 'open',
  about: { kind: 'approval', action: 'book-refund', input: value({ invoiceId: 'INV-7', amount: '1200.00' }), amount: { value: '1200.00', currency: 'EUR' }, effect: 'final', askedBy: 'action:book-refund', because: 'decimal(${input.amount}) > 500', given: 0, needed: 1 },
}
export const BOOK: ToldStep = { key: 'book', kind: 'action', state: 'waiting', input: value({ invoiceId: 'INV-7', amount: '1200.00' }), asks: [ASK] }
export const BOOKED: ToldStep[] = [
  { ...BOOK, ...DONE, asks: [{ ...ASK, state: 'given' }], output: value({ refundId: 'R-1' }), tools: [{ key: 'book', kind: 'action', id: 'book-refund', input: value({ invoiceId: 'INV-7', amount: '1200.00' }), state: 'done', output: value({ refundId: 'R-1' }), problem: null }] },
  { key: 'booked', kind: 'end', ...DONE },
]

export const column = (page: Page, id: string) => page.locator(`[data-try-column="${id}"]`)
export const stepOf = (page: Page, key: string) => page.locator(`[data-try-step="${key}"]`)
