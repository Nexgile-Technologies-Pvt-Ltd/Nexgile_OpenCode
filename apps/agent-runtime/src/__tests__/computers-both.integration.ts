/**
 * An area with computers of its own and an account at Browserbase beside them (APP-4, #2149): which of the two a browser begins in, what happens when that one
 * is full, away or taken away, that nothing which the vault gave goes from one to the other, and that the record says the same whichever it was. How an agent
 * works in each of them alone: computers.integration.ts. One such file at a time runs on a machine whose browser is a wrapper.
 */
import { type OwnComputers, ownComputers } from '@nexgile/agent-runtime/box/testing'
import type { Computers, ComputerOpened } from '@nexgile/agent-runtime/contracts'
import { getRun, raiseClass } from '@nexgile/agent-runtime/store'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { ACCOUNT, PORTAL, PRICES } from '../../../../infra/dev/fake-web/portal.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { buyer, hasBrowser, PortalDesk, portalIn, runsWith } from './portal-desk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const SETTING = '/api/v1/areas/finance/settings/outsidePlaces.browserbase'
const FULL: ComputerOpened = { kind: 'refused', code: 'busy', message: 'All computers here are in use.' }

describe.skipIf(!hasBrowser)('an area with both', () => {
  let desk: PortalDesk
  let own: OwnComputers
  let t: TestInstallation
  let program: Program
  let olga: TestCaller
  let paul: TestCaller
  let adam: TestCaller
  /** Whether the own service has a free place. */
  let isFull = false
  const runs = runsWith(() => program, () => olga)
  const there = () => desk.places!.browserbase

  beforeAll(async () => {
    desk = await PortalDesk.open('there')
    own = ownComputers({ proxy: desk.web.url, authority: desk.web.authority.certificate })
    const computers: Computers = { open: async (...given) => (isFull ? FULL : own.open(...given)), act: (...given) => own.act(...given), close: (...given) => own.close(...given) }
    // from PROTECTED on, a case may be seen by the portal and by no other system
    const classes = JSON.stringify({ classes: [{ scheme: 'pspf', rules: [{ from: 'protected', systems: ['portal'] }] }] })
    t = await createInstallation((text) => desk.settings({ features: ['settings', 'connections', 'organization_rules'] })(text).replace('    connectionHosts: [127.0.0.1]', `$&\n    content: ${classes}`))
    t.env.PORTAL_PASSWORD = ACCOUNT.password
    program = await t.start({ fetch: desk.world.fetch, env: t.env, computers })
    await desk.connect(program)
    await portalIn(program)
    olga = await addPerson(program, 'Olga', { finance: ['operator'] })
    paul = await addPerson(program, 'Paul', { finance: ['purchasing', 'approver'] })
    adam = await addPerson(program, 'Adam', { finance: ['administrator'] })
  }, 60_000)
  afterAll(async () => {
    await t?.drop()
    await own?.stop()
    await desk?.stop()
  }, 60_000)
  afterEach(() => {
    isFull = false
    desk.portal.isClosed = false
    desk.world.script = buyer
    there().works()
    for (const one of there().accounts) one.isOnHold = false
  })

  const known = async () => (await call(program, adam, 'GET', '/api/v1/areas/finance/outside-places')).body.places.find(({ id }: { id: string }) => id === 'browserbase')
  async function set(more: object): Promise<void> {
    const { now, change } = await known()
    const value = { address: now.address, key: { named: now.key.at }, region: now.region, atOnce: now.atOnce, uses: now.uses, leavesTheNetwork: true, ...more }
    expect((await call(program, adam, 'PUT', SETTING, { value, replaces: change, reason: 'For the next test.' })).status).toBe(200)
  }
  /** Where each browser of the run was. */
  const places = async (run: string): Promise<string[]> => (await runs.events(run, 'computer.opened')).map(({ place }) => place ?? 'own')
  const isRight = ({ state, output }: any) => expect([state, output?.prices]).toEqual(['done', PRICES.map(({ article, euros }) => ({ article, price: euros }))])
  /** Something happens when the model has seen this page, once. */
  function onPage(page: string, happens: () => void): void {
    let isOver = false
    desk.world.script = (heard) => {
      if (!isOver && heard.answers.at(-1)?.includes(page)) {
        isOver = true
        happens()
      }
      return buyer(heard)
    }
  }

  test('one that steps in is asked only while the own service is full, and then the same comes out, with the same record', async () => {
    const made = there().made
    const home = await runs.start({ number: 'B-1' })
    isRight(await runs.ended(home))
    expect([await places(home), there().made]).toEqual([['own'], made])
    // nobody has asked for one there, so nobody knows how it is
    expect((await known()).now.state).toBeNull()
    isFull = true
    const away = await runs.start({ number: 'B-2' })
    isRight(await runs.ended(away))
    expect([await places(away), there().made]).toEqual([['browserbase'], made + 1])
    // event for event the same, but for the numbers of files, pictures and requests, the times, and the place, with which the event has its second version
    const same = async (run: string) =>
      JSON.stringify((await runs.events(run)).map(({ place, ms: _ms, ...event }) => (place === undefined ? event : { ...event, v: event.v - 1 })), (key, value) => (/^(?:digest|mark|receipt|requestKey|attemptId|file|ms|bytes|covered)$|(?:Ms|At)$/.test(key) ? 'one' : value))
        .replace(/file-[0-9a-f-]+/g, 'file').replaceAll('B-2', 'B-1').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'id').replace(/[0-9a-f]{40,}/g, 'digest')
    expect(await same(away)).toBe(await same(home))
    expect((await known()).now.state).toEqual({ works: true, why: null, triedAt: expect.any(String) })
    await until('nothing is open there', () => there().open.length === 0)
  }, 180_000)

  test('while both are full the step waits, with its clock standing still, and goes on in the first that is free', async () => {
    isFull = true
    there().fail('busy', 1_000)
    const run = await runs.start({ number: 'B-3' })
    await until('it waits', async () => (await runs.computer(run))?.state === 'waits')
    const { activeMs } = await runs.computer(run)
    await Bun.sleep(2_000)
    expect((await runs.computer(run)).activeMs).toBe(activeMs)
    there().works()
    isRight(await runs.ended(run))
    expect(await places(run)).toEqual(['browserbase'])
  }, 180_000)

  test('the account has no money left in the middle of a step that began there: the own computer goes on with what the site remembers', async () => {
    await set({ uses: 'first' })
    onPage('Prices, page 3 of 5', () => {
      for (const one of there().accounts) one.isOnHold = true
      for (const one of there().open) one.end()
    })
    const run = await runs.start({ number: 'B-4' })
    isRight(await runs.ended(run))
    expect(await places(run)).toEqual(['browserbase', 'own'])
    await set({ uses: 'steps_in' })
  }, 180_000)

  test('what a site remembers after the vault has signed in goes to no browser outside: a person signs in there', async () => {
    desk.portal.isClosed = true
    const signIns = desk.portal.signIns.length
    onPage('Prices, page 2 of 5', () => {
      isFull = true
      own.crash()
    })
    // what each browser over there is given to begin with. The first one ends before anything was done on it
    const given: Array<{ state: object; tabs: Array<{ address: string; session: object }> }> = []
    const { outsidePlaces } = program.runtime
    const browserOf = outsidePlaces.browserOf.bind(outsidePlaces)
    outsidePlaces.browserOf = (area) => {
      const place = browserOf(area)
      if (place === null) return null
      const { computers } = place
      return {
        name: place.name, uses: place.uses,
        computers: {
          isOpen: (id) => computers.isOpen(id), close: (id) => computers.close(id),
          open: (one, signal) => (given.push(JSON.parse(one.saved!)), computers.open(one, signal)),
          act: (...one) => {
            if (given.length === 1) for (const { end } of there().open) end()
            return computers.act(...one)
          },
        },
      }
    }
    const run = await runs.start({ number: 'B-5' })
    const asked = await runs.question(run, paul).finally(() => void (outsidePlaces.browserOf = browserOf))
    expect(given.length).toBeGreaterThan(1)
    for (const { state, tabs } of given) expect([state, tabs]).toEqual([{ cookies: [], origins: [] }, [{ address: expect.stringMatching(/^https:\/\/portal\.example\.test\/[a-z-]+$/), session: {}, filled: [] }]])
    expect(asked).toMatchObject({ title: `Fetch prices from the portal: a sign-in on ${PORTAL}` })
    // the vault has signed in once, at home, and nobody has yet over there
    expect(desk.portal.signIns).toHaveLength(signIns + 1)
    expect(await places(run)).toEqual(['own', 'browserbase', 'browserbase'])
    expect((await runs.post(run, 'take', { step: 'fetch' }, paul)).status).toBe(204)
    const hand = async (act: object) => (await runs.post(run, 'hand', { step: 'fetch', act }, paul)).body.seen
    for (const [field, text] of [['E-mail', ACCOUNT.name], ['Password', ACCOUNT.password]]) {
      let seen = await hand({ do: 'key', name: 'Tab' })
      for (let nth = 0; nth < 8 && seen.focus?.name !== field; nth++) seen = await hand({ do: 'key', name: 'Tab' })
      await hand({ do: 'type', text })
    }
    await hand({ do: 'key', name: 'Enter' })
    expect((await runs.post(run, 'give-back', { step: 'fetch' }, paul)).status).toBe(204)
    isRight(await runs.ended(run))
    expect(desk.portal.signIns).toHaveLength(signIns + 2)
    // and nothing of it stands in what was asked of the account
    expect(JSON.stringify(there().seen)).not.toContain(ACCOUNT.password)
  }, 180_000)

  test('a case that gets a class in the middle, whose rule does not name the place: its browser there is ended, the step goes on at home, and nothing of it goes there again', async () => {
    await set({ uses: 'first' })
    let run = ''
    const raised = async (): Promise<void> => {
      const { caseId } = (await program.runtime.store.inArea('finance', (tx) => getRun(tx, run)))!
      await program.runtime.store.inArea('finance', (tx) => raiseClass(tx, caseId, { mark: 'a', class: 'protected', rank: 3, source: 'text' }, new Date()))
    }
    let isRaised: Promise<void> | null = null
    onPage('Prices, page 3 of 5', () => void (isRaised = raised()))
    run = await runs.start({ number: 'B-8' })
    isRight(await runs.ended(run))
    await isRaised
    expect(await places(run)).toEqual(['browserbase', 'own'])
    expect(there().open).toHaveLength(0)
    await set({ uses: 'steps_in' })
  }, 180_000)

  test('an administrator takes the account away in the middle: its browser is ended, and the step goes on at home', async () => {
    await set({ uses: 'first' })
    const { change } = await known()
    onPage('Prices, page 3 of 5', () => void call(program, adam, 'POST', `${SETTING}/back`, { to: 0, replaces: change, reason: 'We stop it.' }))
    const run = await runs.start({ number: 'B-6' })
    isRight(await runs.ended(run))
    const at = await places(run)
    // the change can come after the last page was read
    expect(at[0]).toBe('browserbase')
    expect(at.slice(1).every((one) => one === 'own')).toBe(true)
    await until('nothing is open there', () => there().open.length === 0)
    const next = await runs.start({ number: 'B-7' })
    isRight(await runs.ended(next))
    expect(await places(next)).toEqual(['own'])
  }, 180_000)
})
