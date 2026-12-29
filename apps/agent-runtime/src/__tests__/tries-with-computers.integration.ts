/**
 * Trying a draft whose agent works on a computer (SBX-4): Studio hears what stands in its browser while it works, a person says yes or no from Studio, and a
 * connection that is not for tests gives no computer. The running program with a made-up Studio, the real browser and the made-up portal.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { packPackage } from '@nexgile/agent-spec/release'
import { pressOf, TryProgress, TryResult, type TryStep } from '@nexgile/agent-spec/studio-link'
import { ACCOUNT, PORTAL, PRICES } from '../../../../infra/dev/fake-web/portal.ts'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { buyer, hasBrowser, PortalDesk, portalFiles } from './portal-desk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

describe.skipIf(!hasBrowser)('a try with a computer', () => {
  let desk: PortalDesk
  let t: TestInstallation
  let studio: MadeUpStudio
  let server: ReturnType<MadeUpStudio['serve']>
  let program: Program

  beforeAll(async () => {
    desk = await PortalDesk.open()
    studio = new MadeUpStudio(systemClock)
    server = studio.serve()
    const portal = (test: string) => `connections: { portal: { kind: web, settings: { sites: [${PORTAL}, "*.${PORTAL}"], forms: [${PORTAL}], browser: true, sign_ins: { ${PORTAL}: { name: "${ACCOUNT.name}" } } }, secrets: { ${PORTAL}: { env: PORTAL_PASSWORD } }${test} } }`
    const area = (id: string, test: string) => `  ${id}:\n    name: ${id}\n    timeZone: Europe/Berlin\n    forTests: true\n    features: [computers, files, web]\n    ${portal(test)}\n    roles: { administrator: { people: [owner@acme.test] }, purchasing: { people: [buyer@acme.test] }, purchasing-head: { people: [head@acme.test] } }\n`
    t = await createInstallation((text) => desk.settings()(text).replace('https://studio.example.com', `${server.url}\n  orders: [releases, try]`)
      .replace(/^models:$/m, `${area('try-out', ', test: true')}${area('half', '')}$&`)
      .replace(/^ {4}finance: (\{ main: .*)$/m, '$&\n    try-out: $1\n    half: $1'))
    t.env.PORTAL_PASSWORD = ACCOUNT.password
    program = await t.start({ fetch: desk.world.fetch, env: t.env, computers: desk.computers })
    studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
    expect(await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => console.error(text) }, t.env)).toBe(0)
    await until('it is connected', () => studio.open === 1)
  }, 60_000)
  afterAll(async () => {
    await t?.drop()
    await server?.stop()
    await desk?.stop()
  }, 60_000)

  type Order = Extract<Parameters<MadeUpStudio['order']>[0], { do: 'try' }>
  const drafted = (): Uint8Array => {
    const packed = packPackage(portalFiles())
    if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
    return packed.archive
  }
  const order = (more: Partial<Order> = {}): string => studio.order({ do: 'try', id: Bun.randomUUIDv7(), link: 11, area: 'try-out', start: { workflow: 'prices' }, input: { number: 'T-1' }, ...more }, drafted())
  /** What Studio heard of the step, one after the other. */
  const heard = (id: string): TryStep[] => (studio.progress.get(id) ?? []).flatMap((said) => TryProgress.parse(said).steps).filter(({ key }) => key === 'fetch')
  async function over(id: string): Promise<TryResult> {
    await until('the order is answered', () => studio.answers.has(id), 60_000)
    const answer = studio.answers.get(id)![0]!
    if ('failed' in answer) throw new Error(`${answer.failed}: ${answer.message}`)
    return TryResult.parse(answer.result)
  }

  test('Studio hears the site, its last lines, what is pressed next and why, the time at work and the files', async () => {
    let isHeld = true
    desk.world.script = async (talk) => {
      while (isHeld && talk.answers.length === 1) await Bun.sleep(20)
      return buyer(talk)
    }
    const id = order()
    await until('Studio sees the second page', () => heard(id).at(-1)?.computer?.page?.title === 'Prices, page 2 of 5', 30_000)
    const { computer } = heard(id).at(-1)!
    expect(computer).toMatchObject({ state: 'works', since: expect.any(String), acts: 2, page: { site: PORTAL, address: `https://${PORTAL}/prices?page=2` }, act: { does: 'press', on: 'Next page', why: 'There are more prices on the next page.', end: 'done' } })
    expect(computer!.page!.lines.length).toBeGreaterThan(0)
    isHeld = false
    const result = await over(id)
    expect(result).toMatchObject({ state: 'done', problem: null })
    expect((result.output as { value: { prices: unknown[] } }).value.prices).toHaveLength(PRICES.length)
    const last = heard(id).at(-1)!
    expect(last).toMatchObject({ kind: 'computer', state: 'done', computer: { state: 'over', since: null, files: [{ name: 'prices.csv' }] } })
    expect(last.computer!.workedMs).toBeGreaterThan(0)
    // a picture stays with the Runtime, and the password is nowhere
    expect(JSON.stringify(studio.progress.get(id))).not.toContain(ACCOUNT.password)
    expect(JSON.stringify(studio.progress.get(id))).not.toMatch(/"picture"|image\//)
  }, 120_000)

  test('before something is ordered Studio is asked: what is pressed and what stands in the form; a yes orders once, and a no nothing', async () => {
    desk.world.script = buyer
    const input = { number: 'T-2', order: { article: 'NW-1008', pieces: 5 } }
    const openAsk = (id: string) => heard(id).at(-1)?.asks.find(({ state }) => state === 'open')
    const before = desk.portal.orders.length
    const [first, second] = [order({ input }), order({ input })]
    await until('both ask', () => openAsk(first) !== undefined && openAsk(second) !== undefined, 60_000)
    const ask = openAsk(first)!
    expect(ask).toMatchObject({ role: 'purchasing', about: { kind: 'approval', action: 'computer:fetch', effect: 'final', amount: null } })
    expect(pressOf(ask)).toMatchObject({ for: 'buy', on: 'Order', fields: expect.arrayContaining([expect.objectContaining({ value: '5' })]), address: `https://${PORTAL}/order?article=NW-1008` })
    expect([heard(first).at(-1)!.computer!.state, desk.portal.orders.length]).toEqual(['asks', before])

    studio.say(first, { do: 'decide', ask: ask.id, answer: 'yes', reason: null })
    studio.say(second, { do: 'decide', ask: openAsk(second)!.id, answer: 'no', reason: 'Not this month' })
    const [done, refused] = [await over(first), await over(second)]
    expect([done.state, refused.state]).toEqual(['done', 'done'])
    expect(desk.portal.orders.slice(before)).toMatchObject([{ article: 'NW-1008', amount: 5 }])
    expect((done.output as { value: { order: string } }).value.order).toBe(desk.portal.orders.at(-1)!.number)
    expect([heard(first), heard(second)].map((steps) => steps.at(-1)!.asks.map(({ state }) => state))).toEqual([['given'], ['refused']])
  }, 120_000)

  test('a connection that is not for tests gives no computer, and the try says why', async () => {
    desk.world.script = buyer
    const before = desk.web.web.seen.length
    const result = await over(order({ area: 'half' }))
    expect(result).toMatchObject({ state: 'failed', problem: { code: 'no_computer', step: 'fetch' } })
    expect(result.problem!.message).toContain('portal')
    expect(desk.web.web.seen).toHaveLength(before)
  }, 60_000)
})
