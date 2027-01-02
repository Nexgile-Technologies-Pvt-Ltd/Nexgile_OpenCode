/**
 * An agent works on a computer of its own (SBX-4, docs/agents/computer.md), through HTTP with the real engine, the real record, a real browser and the
 * made-up portal of a supplier, which counts what comes to it. One such file at a time runs on a machine whose browser is a wrapper.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ACCOUNT, PORTAL, PRICES } from '../../../../infra/dev/fake-web/portal.ts'
import { lookAtApproval } from '../inbox/cards/approval.ts'
import { CardWriter } from '../inbox/cards/values.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { at, buyer, hasBrowser, PortalDesk, portalIn, runsWith, WHERE } from './portal-desk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

for (const where of WHERE) describe.skipIf(!hasBrowser)(`an agent with a computer, ${where}`, () => {
  let desk: PortalDesk
  let t: TestInstallation
  let program: Program
  let olga: TestCaller
  let paul: TestCaller
  let pia: TestCaller
  let rita: TestCaller
  const runs = runsWith(() => program, () => olga)

  beforeAll(async () => {
    desk = await PortalDesk.open(where)
    t = await createInstallation(desk.settings())
    t.env.PORTAL_PASSWORD = ACCOUNT.password
    program = await t.start({ fetch: desk.world.fetch, env: t.env, ...(desk.own && { computers: desk.own }) })
    await desk.connect(program)
    await portalIn(program)
    olga = await addPerson(program, 'Olga', { finance: ['operator'] })
    paul = await addPerson(program, 'Paul', { finance: ['purchasing', 'approver'] })
    pia = await addPerson(program, 'Pia', { finance: ['purchasing'] })
    // she starts runs and buys, too
    rita = await addPerson(program, 'Rita', { finance: ['operator', 'purchasing'] })
  }, 60_000)
  const picture = (run: string, digest: string, who = olga) => fetch(`${program.url}/api/v1/areas/finance/runs/${run}/computers/pictures/${digest}`, { headers: who.headers })
  const fileOf = async (id: string) => {
    const answer = await fetch(`${program.url}/api/v1/areas/finance/files/${id}/content`, { headers: olga.headers })
    return { status: answer.status, bytes: await answer.text() }
  }

  afterAll(async () => {
    await t?.drop()
    await desk?.stop()
  }, 60_000)

  test('it reads the 40 prices of five pages, right and complete, and the list is a file of the case', async () => {
    const run = await runs.start({ number: 'P-1' })
    const { state, output } = await runs.ended(run)
    expect(state).toBe('done')
    expect(output.prices).toEqual(PRICES.map(({ article, euros }) => ({ article, price: euros })))
    expect(output.files).toEqual([expect.stringMatching(/^file-/)])
    const { bytes } = await fileOf(output.files[0])
    expect(bytes).toBe(`article,price\r\n${PRICES.map(({ article, euros }) => `${article},${euros}\r\n`).join('')}`)

    // the record has each act with the address, the reason, the page and pictures of before and after
    const all = await runs.events(run)
    expect(all.filter(({ type }) => type.startsWith('computer.')).map(({ type, act, on, end }) => [type, act, on, end].filter((one) => one).join(' '))).toEqual([
      'computer.opened', `computer.acted open ${at('/prices')} done`, ...Array(4).fill('computer.acted press Next page done'), 'computer.ended',
    ])
    const presses = all.filter(({ act }) => act === 'press')
    for (const [nth, one] of presses.entries()) {
      expect(one).toMatchObject({ number: nth + 2, why: 'There are more prices on the next page.', page: { address: at(`/prices?page=${nth + 2}`), title: `Prices, page ${nth + 2} of 5` }, before: { mark: expect.any(Object) }, refused: [], says: null })
      for (const { digest } of [one.before, one.picture]) expect((await picture(run, digest)).status).toBe(200)
    }
    // the page after one act is the page before the next one, and lies there once
    expect(presses[1].before.digest).toBe(presses[0].picture.digest)
    expect(desk.portal.orders).toEqual([])
    expect(desk.outside).toBe(0)
    expect(await runs.computer(run)).toMatchObject({ step: 'fetch', title: 'Fetch prices from the portal', sites: [PORTAL], state: 'over', acts: 5, times: 1, mostMs: 900_000, mostUsd: '1.00', costUsd: '0.0225', takenBy: null, seen: { address: at('/prices?page=5'), title: 'Prices, page 5 of 5' } })
  }, 120_000)

  const acts = async (run: string) => (await runs.events(run, 'computer.acted')).map(({ act, on, with: value, end }) => [act, on, value, end].filter((one) => one !== null).join(' '))
  const ordering = async (number: string, pieces = 3) => {
    const run = await runs.start({ number, order: { article: 'NW-1010', pieces } })
    return { run, asked: await runs.approval(run, paul) }
  }

  test('it asks before it presses "Order", with the picture of what it will press, and orders once after the yes', async () => {
    const before = desk.portal.orders.length
    const { run, asked } = await ordering('O-1')
    // nothing is sent as long as nobody has said yes
    expect(desk.portal.orders).toHaveLength(before)
    expect(asked).toMatchObject({
      state: 'open', title: 'Fetch prices from the portal: press "Order"', effect: 'final', action: 'computer:fetch', askedBy: 'computer:fetch', you: { may: true }, amount: null,
      input: { for: 'buy', on: 'Order', fields: [{ name: 'Amount', value: '3' }], to: `POST ${PORTAL}/orders`, says: [], address: at('/order?article=NW-1010') },
      computer: { step: 'fetch', picture: { mark: expect.any(Object), covered: 0 } },
    })
    const shown = await picture(run, asked.computer.picture.digest, paul)
    // a browser that several people use keeps nothing of it
    expect([shown.status, shown.headers.get('content-type'), shown.headers.get('cache-control')]).toEqual([200, 'image/webp', 'no-store'])
    expect(await runs.computer(run, paul)).toMatchObject({ state: 'asks', approval: asked.id, mayTake: true, seen: { asks: { for: 'buy', on: 'Order' } } })
    // a card in a chat program has no picture, so it leads to the page and takes no yes, also where everything may be answered there
    const card = await lookAtApproval(program.runtime, { areaId: 'finance', channel: 'teams', personId: paul.id, about: 'approval', id: asked.id, language: 'en', onlyName: false }, new CardWriter('en', 'Europe/Berlin', new Date()), { approvals: 'all', alsoForGood: true, questions: true, tellsWhatWaits: true }, false)
    expect(card).toEqual({ kind: 'none', link: expect.stringContaining(asked.id) })
    expect(await runs.decide(asked.id, olga, 'yes')).toMatchObject({ outcome: 'refused', problem: { code: 'not_asked' } })
    expect(desk.portal.orders).toHaveLength(before)

    expect(await runs.decide(asked.id, paul, 'yes')).toMatchObject({ outcome: 'taken' })
    const { state, output } = await runs.ended(run)
    expect(state).toBe('done')
    const order = desk.portal.orders.at(-1)!
    expect(desk.portal.orders).toHaveLength(before + 1)
    expect(order).toMatchObject({ article: 'NW-1010', amount: 3 })
    expect(output.order).toBe(order.number)
    expect((await acts(run)).slice(5)).toEqual([`open ${at('/order?article=NW-1010')} done`, 'fill Amount 3 done', 'press Order asks', 'press Order done'])
    const [waits, done] = (await runs.events(run, 'computer.acted')).slice(-2)
    expect([waits.approvalId, done.approvalId]).toEqual([asked.id, asked.id])
    expect(done).toMatchObject({ asks: 'buy', page: { address: at(`/orders?new=${order.number}`) } })
    expect(desk.outside).toBe(0)
  }, 120_000)

  test('after a no it orders nothing, and hears why', async () => {
    const before = desk.portal.orders.length
    const { run, asked } = await ordering('O-2')
    expect(await runs.decide(asked.id, paul, 'no', 'We have enough of these.')).toMatchObject({ outcome: 'taken' })
    const { state, output } = await runs.ended(run)
    expect([state, output.order ?? null, output.prices.length]).toEqual(['done', null, 40])
    expect(desk.portal.orders).toHaveLength(before)
    expect((await acts(run)).at(-1)).toBe('press Order refused')
    expect(desk.world.heard.at(-1)!.answers.at(-1)).toContain('We have enough of these.')
  }, 120_000)

  test('whoever has started the run says yes to nothing in it: not in the inbox, and not with their own hands', async () => {
    const before = desk.portal.orders.length
    const run = await runs.start({ number: 'O-3', order: { article: 'NW-1011', pieces: 2 } }, rita)
    const asked = await runs.approval(run, paul)
    expect(await runs.decide(asked.id, rita, 'yes')).toMatchObject({ outcome: 'refused', problem: { code: 'own' } })
    expect((await runs.post(run, 'take', { step: 'fetch' }, rita)).status).toBe(204)
    const { mark } = asked.computer.picture
    const { status, body } = await runs.post(run, 'hand', { step: 'fetch', act: { do: 'point', x: mark.x + mark.w / 2, y: mark.y + mark.h / 2 } }, rita)
    expect([status, body.seen]).toEqual([200, expect.objectContaining({ says: expect.stringContaining('somebody else has to press this'), asks: expect.objectContaining({ on: 'Order' }) })])
    expect((await runs.post(run, 'hand', { step: 'fetch', act: { do: 'key', name: 'Enter' } }, rita)).status).toBe(200)
    expect(desk.portal.orders).toHaveLength(before)
    expect((await runs.post(run, 'give-back', { step: 'fetch' }, rita)).status).toBe(204)
    await runs.decide(asked.id, paul, 'no', 'Not today.')
    expect((await runs.ended(run)).state).toBe('done')
    expect(desk.portal.orders).toHaveLength(before)
  }, 120_000)

  test('a person takes over in the middle, does a step with their own hands and lets the agent go on from there', async () => {
    let isHeld = true
    desk.world.script = async (heard) => {
      while (isHeld && heard.answers.length === 1) await Bun.sleep(20)
      return buyer(heard)
    }
    const run = await runs.start({ number: 'T-1' })
    await until('it is on the second page', async () => (await runs.computer(run))?.seen?.title === 'Prices, page 2 of 5')
    // only those whom the step asks may do it, and only on a computer that they have taken
    for (const [who, status] of [[olga, 403], [paul, 204], [paul, 204], [pia, 409]] as const) expect((await runs.post(run, 'take', { step: 'fetch' }, who)).status).toBe(status)
    expect(await runs.computer(run)).toMatchObject({ state: 'taken', takenBy: { id: paul.id, name: 'Paul' }, mayTake: false })
    expect((await runs.post(run, 'hand', { step: 'fetch', act: { do: 'key', name: 'Tab' } }, pia)).body.error).toMatchObject({ reason: 'taken' })
    isHeld = false
    // the agent wants to press "Next page" now, and waits
    const key = { 'idempotency-key': crypto.randomUUID() }
    const search = { step: 'fetch', act: { do: 'scroll', down: 100 } }
    expect((await runs.post(run, 'hand', search, paul, key)).status).toBe(200)
    expect((await runs.post(run, 'hand', search, paul, key)).status).toBe(200)
    await Bun.sleep(300)
    expect((await acts(run)).filter((one) => one.startsWith('scroll'))).toHaveLength(1)
    expect((await acts(run)).filter((one) => one.startsWith('press'))).toHaveLength(1)
    expect((await runs.post(run, 'give-back', { step: 'fetch' }, pia)).status).toBe(409)
    expect((await runs.post(run, 'give-back', { step: 'fetch' }, paul)).status).toBe(204)
    desk.world.script = buyer
    const { state, output } = await runs.ended(run)
    expect([state, output.prices.length]).toEqual(['done', 40])
    const all = (await runs.events(run)).filter(({ type }) => type.startsWith('computer.'))
    expect(all.find(({ type }) => type === 'computer.taken')).toMatchObject({ person: paul.id, for: 'own' })
    expect(all.find(({ type }) => type === 'computer.given_back')).toMatchObject({ person: paul.id, because: 'person' })
    // what it wanted was not done behind the back of the person: it looks first
    expect(await acts(run)).toContain('press Next page refused')
  }, 120_000)

  // Where a text stands in the database, in the lines of the log, and in what the model has heard. Six figures stand by chance in the long rows of figures of encrypted bytes and digests, so these are only looked through for the bytes of the text
  const placesOf = async (text: string): Promise<string[]> => {
    const tables = await t.owner.unsafe<Array<{ name: string }>>(`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)
    const found: string[] = []
    for (const { name } of tables) {
      const [row] = await t.owner.unsafe<Array<{ count: number }>>(`select count(*)::int as count from "${name}" one where strpos(regexp_replace(one::text, '[0-9a-f]{40,}', '', 'g'), $1) > 0 or strpos(one::text, $2) > 0`, [text, Buffer.from(text).toString('hex')])
      if (row!.count > 0) found.push(name)
    }
    return [...found, ...(JSON.stringify(t.lines).includes(text) ? ['log'] : []), ...(JSON.stringify(desk.world.heard).includes(text) ? ['model'] : [])]
  }

  /** What the person does with the computer of this run. Gives what stands there afterwards. */
  const hands = (run: string) => async (act: object) => (await runs.post(run, 'hand', { step: 'fetch', act }, paul)).body.seen
  async function writes(run: string, field: string, text: string): Promise<any> {
    const hand = hands(run)
    let seen = await hand({ do: 'key', name: 'Tab' })
    for (let nth = 0; nth < 8 && seen.focus?.name !== field; nth++) seen = await hand({ do: 'key', name: 'Tab' })
    expect(seen.focus?.name).toBe(field)
    return hand({ do: 'type', text })
  }
  /** A password of the vault goes into no browser outside of the network, so a person writes it there. */
  async function signsIn(run: string): Promise<any> {
    const asked = await runs.question(run, paul)
    expect(asked).toMatchObject({ title: `Fetch prices from the portal: a sign-in on ${PORTAL}`, text: expect.stringContaining('sign in there with your own hands') })
    await until('its computer says so', async () => (await runs.computer(run, paul)).question === asked.id)
    expect((await runs.post(run, 'take', { step: 'fetch' }, paul)).status).toBe(204)
    await writes(run, 'E-mail', ACCOUNT.name)
    await writes(run, 'Password', ACCOUNT.password)
    return hands(run)({ do: 'key', name: 'Enter' })
  }
  const givesBack = async (run: string) => expect((await runs.post(run, 'give-back', { step: 'fetch' }, paul)).status).toBe(204)

  test('it signs in with the password of the vault, which stands in no text for the model, no record, no answer and no log', async () => {
    desk.portal.isClosed = true
    try {
      const run = await runs.start({ number: 'V-1' })
      if (where === 'there') {
        expect(await signsIn(run)).toMatchObject({ title: 'Your account' })
        await givesBack(run)
      }
      const { state, output } = await runs.ended(run)
      expect([state, output.prices.length]).toEqual(['done', 40])
      expect(desk.portal.signIns).toEqual([{ host: PORTAL, name: ACCOUNT.name, right: true }])
      if (where === 'here') expect((await acts(run)).slice(0, 3)).toEqual([`open ${at('/prices')} done`, `sign_in ${PORTAL} done`, 'press To the prices done'])
      else expect((await acts(run)).filter((one) => one.startsWith('sign_in'))).toEqual(['sign_in asks', 'sign_in done'])
      expect(await placesOf(ACCOUNT.password)).toEqual([])
      expect(JSON.stringify([await runs.events(run), await runs.computer(run)])).not.toContain(ACCOUNT.password)
    } finally {
      desk.portal.isClosed = false
    }
  }, 120_000)

  test('a code for the second step is asked from a person, who enters it with their own hands, and it is written down nowhere', async () => {
    Object.assign(desk.portal, { isClosed: true, asksForCode: true })
    try {
      const run = await runs.start({ number: 'V-2' })
      const hand = hands(run)
      if (where === 'here') {
        const asked = await runs.question(run, paul)
        expect(asked).toMatchObject({ title: `Fetch prices from the portal: a code for ${PORTAL}`, details: { answer: { options: { done: 'It is done', cannot: 'It cannot be done' } } }, text: expect.stringContaining('asks for a code that only a person gets'), state: 'open' })
        await until('its computer says so', async () => (await runs.computer(run, paul)).question === asked.id)
        expect(await runs.computer(run, paul)).toMatchObject({ state: 'asks', questionFor: 'code', mayTake: true, seen: { title: 'Your code' } })
        expect((await runs.post(run, 'take', { step: 'fetch' }, paul)).status).toBe(204)
      } else expect(await signsIn(run)).toMatchObject({ title: 'Your code' })
      // the field for the code
      let seen = await hand({ do: 'key', name: 'Tab' })
      for (let nth = 0; nth < 8 && seen.focus?.name !== 'Code'; nth++) seen = await hand({ do: 'key', name: 'Tab' })
      expect(seen.focus).toEqual({ name: 'Code', isField: true, isSecret: true })
      await hand({ do: 'type', text: ACCOUNT.code })
      expect(await hand({ do: 'key', name: 'Enter' })).toMatchObject({ title: 'Your account' })
      expect((await runs.post(run, 'give-back', { step: 'fetch' }, paul)).status).toBe(204)
      const { state, output } = await runs.ended(run)
      expect([state, output.prices.length]).toEqual(['done', 40])
      expect((await runs.events(run)).find(({ type }) => type === 'computer.taken')).toMatchObject({ person: paul.id, for: where === 'here' ? 'code' : 'sign_in' })
      expect(await placesOf(ACCOUNT.code)).toEqual([])
      expect(JSON.stringify([await runs.events(run), await runs.computer(run)])).not.toContain(ACCOUNT.code)
    } finally {
      Object.assign(desk.portal, { isClosed: false, asksForCode: false })
    }
  }, 120_000)

  test('a stop holds it in the middle, and it goes on from there when the stop is lifted', async () => {
    let isHeld = true
    desk.world.script = async (heard) => {
      while (isHeld && heard.answers.length === 1) await Bun.sleep(20)
      return buyer(heard)
    }
    const run = await runs.start({ number: 'S-1' })
    await until('it is on the second page', async () => (await runs.computer(run))?.seen?.title === 'Prices, page 2 of 5')
    const stop = await call(program, olga, 'POST', '/api/v1/areas/finance/stops', { covers: 'run', id: run, form: 'pause', reason: 'I look at it first' })
    expect(stop.status).toBeLessThan(300)
    isHeld = false
    await until('it waits', async () => (await runs.computer(run)).state === 'waits')
    const seen = desk.web.web.seen.length
    await Bun.sleep(500)
    expect([await acts(run), desk.web.web.seen.length]).toEqual([[`open ${at('/prices')} done`, 'press Next page done'], seen])
    const { body } = await call(program, olga, 'GET', '/api/v1/areas/finance/stops')
    expect((await call(program, olga, 'DELETE', `/api/v1/areas/finance/stops/${body.stops[0].stopId}`, { reason: 'It is right' })).status).toBeLessThan(300)
    desk.world.script = buyer
    const { state, output } = await runs.ended(run)
    expect([state, output.prices.length]).toEqual(['done', 40])
    expect(await runs.computer(run)).toMatchObject({ state: 'over', times: 1, acts: 5 })
  }, 120_000)

  test('the browser ends on page 4: another one begins with what the sites remember, and nothing is lost or done twice', async () => {
    desk.portal.isClosed = true
    let isCrashed = false
    desk.world.script = (heard) => {
      if (!isCrashed && heard.answers.at(-1)?.includes('Prices, page 4 of 5')) {
        isCrashed = true
        desk.computers.crash()
      }
      return buyer(heard)
    }
    try {
      const signIns = desk.portal.signIns.length
      const run = await runs.start({ number: 'C-1' })
      if (where === 'there') {
        await signsIn(run)
        await givesBack(run)
      }
      const { state, output } = await runs.ended(run)
      desk.world.script = buyer
      expect(state).toBe('done')
      expect(output.prices).toEqual(PRICES.map(({ article, euros }) => ({ article, price: euros })))
      expect(isCrashed).toBe(true)
      expect(await runs.computer(run)).toMatchObject({ state: 'over', times: 2 })
      expect(await acts(run)).toContain('press Next page refused')
      // the portal still knows the visitor
      expect(desk.portal.signIns).toHaveLength(signIns + 1)
    } finally {
      desk.portal.isClosed = false
    }
  }, 120_000)
})
