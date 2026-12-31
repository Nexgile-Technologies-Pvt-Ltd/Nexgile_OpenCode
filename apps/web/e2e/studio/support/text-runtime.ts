/** A made-up Runtime with an area for tests that takes locked texts from Studio, and answers what a test wants (docs/agents/connect-studio.md#a-text-that-somebody-tries). */
import type { Page } from '@playwright/test'
import type { TriedText } from '@nexgile/agent-spec/content-rules'
import { lockText, newTextKeys, openText, type StudioLinkOrder, type TextKeys, TextToTry } from '@nexgile/agent-spec/studio-link'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { expect } from '../../support/fixtures.ts'
import { platformClient } from '../../support/platform.ts'
import { stack } from '../../support/stack.ts'
import type { StudioOrg } from './studio.ts'

type Order = Extract<StudioLinkOrder, { do: 'text' }>
/** No text was looked at. */
export const NOT_TRIED: TriedText = { verdict: 'pass', raises: false, reads: [], found: [], more: 0, gaps: [], tookMs: 0 }

export class TextRuntime {
  readonly asked: TextToTry[] = []
  private constructor(readonly of: MadeUpRuntime, private readonly keys: TextKeys) {}

  static async connect(page: Page, org: StudioOrg, name: string): Promise<TextRuntime> {
    const keys = await newTextKeys()
    const { pairing } = await platformClient(page.request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
    const of = new MadeUpRuntime({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
    Object.assign(of, { takes: ['releases', 'tests'], link: 6, textKey: keys.publicKey, areas: [REAL_AREA, TEST_AREA] })
    expect((await of.pair(pairing.code)).status).toBe(200)
    await of.news()
    return new TextRuntime(of, keys)
  }
  /** Takes the next order. Without an answer to it, somebody waits. */
  async takes(): Promise<Order> {
    let order: Order | undefined
    await expect.poll(async () => (order = (await this.of.news()).orders.find((one): one is Order => one.do === 'text')) !== undefined, { intervals: [50], timeout: 20_000 }).toBe(true)
    this.asked.push(TextToTry.parse(await openText({ mine: this.keys, other: order!.key, way: 'to-runtime', order: order!.id }, order!.text)))
    return order!
  }
  async answers(tried: Partial<TriedText>): Promise<void> {
    const { id, key } = await this.takes()
    expect((await this.of.answer(id, { result: { locked: await lockText({ mine: this.keys, other: key, way: 'to-studio', order: id }, { ...NOT_TRIED, ...tried }) } })).status).toBe(200)
  }
}
