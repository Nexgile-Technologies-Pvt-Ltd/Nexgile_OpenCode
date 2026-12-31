/** Apollo against its made-up copy: nobody is paid for twice, credits that end in the middle, and a lost answer that the credits explain (APP-1, #2146). */
import { describe, expect, test } from 'bun:test'
import { apolloId, apolloKey } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject, ToolOutcome } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const contact = (key: string) => apolloId(`fabrikam/contact/${key}`)
const NORTHWIND = apolloId('fabrikam/account/northwind')
const [OTTO, NELE] = [apolloId('person/otto'), apolloId('person/nele')]
const FAIR = 'After the fair in Bonn'
const guests = (count: number, from = 1): JsonObject[] => Array.from({ length: count }, (_, index) => ({ mail: `guest${from + index}@muster.test` }))
/** Of the made-up guests, each 40th has no mail address, so nobody finds them by it. */
const known = (count: number, from = 1): number => guests(count, from).filter((_, index) => (from + index) % 40 !== 0).length

describe('Apollo', () => {
  const world = madeUpWorld({ app: 'apollo', service: 'apollo', secretOf: () => apolloKey('fabrikam'), person: 'mia' })
  const { done, good, write, call, notRead, notDone, lost, later } = world
  const read: (action: string, input: JsonObject, more?: JsonObject & { limit?: number }) => Promise<any> = world.read
  const does = (command: string, input: JsonObject = {}) => world.apps.do('apollo', command, input) as Promise<any>
  const team = (): any => (world.state() as any)[0]
  const used = (): number => team().credits.used
  const paid = (): string[] => team().paid
  /** What a person sees before saying yes. */
  const shown = async (action: string, input: JsonObject): Promise<any> => {
    const outcome: any = await world.connector.shows!(call(action, input))
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome.output
  }
  const fact = (of: any, kind: string) => of.facts.find((one: any) => one.kind === kind)?.value
  /** Several changes of one run: each sees what the others have written down, and has a memory of its own. */
  function inOneRun() {
    const written: Array<JsonObject | null> = []
    return (action: string, input: JsonObject, again?: number) => {
      const place = again ?? written.push(null) - 1
      const memory = { get known() { return written[place] ?? null }, write: async (value: JsonObject) => void (written[place] = JSON.parse(JSON.stringify(value))), inRun: async () => ({ turn: { isOurs: () => true, end: async () => {} }, written: written.filter((one, index): one is JsonObject => one !== null && index !== place) }) }
      return write(action, input, { memory: memory as unknown as JsonObject })
    }
  }
  const outputOf = (outcome: ToolOutcome): any => { if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome)); return outcome.output }

  describe('what credits are paid for', () => {
    test('a hundred people: a person sees the price first, each is paid for once, and whoever stands there twice costs nothing', async () => {
      const people = [...guests(100), { mail: 'GUEST1@muster.test' }].slice(0, 100)
      const before = used()
      const view = await shown('enrich-many', { people })
      expect([fact(view, 'costs'), fact(view, 'left'), view.people]).toEqual(['100 credits at most', 'At least 7000', 100])
      expect(used()).toBe(before)
      const { people: all, found, credits, notAsked } = await done('enrich-many', { people })
      expect([all.length, found, credits, notAsked]).toEqual([100, known(100), known(100), 0])
      expect(used() - before).toBe(known(100))
      expect(new Set(paid()).size).toBe(paid().length)
      expect(all.filter((one: any) => !one.isFound).map(({ why }: any) => why)).toEqual(['not_known', 'not_known'])
      expect(all[0]).toMatchObject({ mail: 'guest1@muster.test', company: { name: 'Muster Fairs', domain: 'muster.test' }, wasPaidBefore: false })
    })
    test('the same person under four names is one person', async () => {
      const { linkedin } = await done('enrich-person', { person: OTTO })
      const before = used()
      const people: JsonObject[] = [{ mail: 'otto@northwind.test' }, { person: OTTO }, { linkedin: `${linkedin}/` }, { mail: 'Otto@Northwind.test' }, { name: 'Otto Outside', company: 'northwind.test' }]
      const view = await shown('enrich-many', { people })
      expect([view.people, view.leftOut]).toEqual([4, [{ name: 'Otto@Northwind.test', why: 'twice' }]])
      const { people: all, credits } = await done('enrich-many', { people })
      // they go in one question, and only the answer says that they are one
      expect(all.map((one: any) => one.person)).toEqual(people.map(() => OTTO))
      expect([credits, used() - before]).toEqual([1, 1])
    })
    test('in one run nobody is paid for twice, whichever action asks and however they are named', async () => {
      const act = inOneRun()
      const first = outputOf(await act('enrich-person', { mail: 'otto@northwind.test' }))
      expect(first).toMatchObject({ isFound: true, person: OTTO, wasPaidBefore: false })
      const before = used()
      expect(outputOf(await act('enrich-person', { person: OTTO }))).toEqual({ ...first, wasPaidBefore: true })
      const { people, credits } = outputOf(await act('enrich-many', { people: [{ linkedin: first.linkedin }, { mail: 'kim@kunde.test' }] }))
      expect(people.map(({ name, wasPaidBefore }: any) => [name, wasPaidBefore])).toEqual([['Otto Outside', true], ['Kim Kunde', false]])
      expect([credits, used() - before]).toEqual([1, 1])
      expect(outputOf(await act('enrich-person', { name: 'Kim Kunde', company: 'kunde.test' })).person).toBe(people[1].person)
      expect(outputOf(await act('enrich-person', { person: people[1].person })).wasPaidBefore).toBeTrue()
      const company = outputOf(await act('enrich-company', { domain: 'www.northwind.test' }))
      const now = used()
      expect(outputOf(await act('enrich-company', { domain: 'https://northwind.test/lamps' }))).toEqual({ ...company, wasPaidBefore: true })
      expect(outputOf(await act('enrich-company', { linkedin: company.linkedin })).wasPaidBefore).toBeTrue()
      expect(used()).toBe(now)
      // a mobile phone is something else, and was not paid for yet
      expect(outputOf(await act('enrich-person', { person: OTTO, withMobilePhone: true }))).toMatchObject({ wasPaidBefore: false, mobilePhones: ['+491700000004'] })
      const after = used()
      expect(outputOf(await act('enrich-person', { person: OTTO, withMobilePhone: true }))).toMatchObject({ wasPaidBefore: true, mobilePhones: ['+491700000004'] })
      expect(used()).toBe(after)
    })
    test('credits that end in the middle: whoever was paid for is there, and the rest is named', async () => {
      await does('credits', { left: 14 })
      const people = guests(30)
      expect(fact(await shown('enrich-many', { people }), 'left')).toBe('14. Whoever comes after them is not asked for')
      const { people: all, found, credits, notAsked } = await done('enrich-many', { people })
      expect([found, credits, notAsked, team().credits.left]).toEqual([14, 14, 16, 0])
      expect(all.map(({ isFound }: any) => isFound)).toEqual([...Array(14).fill(true), ...Array(16).fill(false)])
      expect(new Set(all.slice(14).map(({ why }: any) => why))).toEqual(new Set(['no_credits_left']))
      await notDone('enrich-person', { mail: 'guest50@muster.test' }, /Insufficient credits/, 'server_refused')
    })
    test('a colleague uses the last credits at the same moment: the answer keeps what is there', async () => {
      // this key may not read how many are left, so only the refusal says it
      const key = await does('make_key', { paths: ['api/v1/people/bulk_match', 'api/v1/people/match'] })
      await does('credits', { left: 20 })
      world.withKey(key.key)
      expect(fact(await shown('enrich-many', { people: guests(35) }), 'left')).toBeUndefined()
      const outcome = await done('enrich-many', { people: guests(35) })
      expect([outcome.found, outcome.notAsked, team().credits.left]).toEqual([20, 15, 0])
    })
    test('half an answer: whoever has no place in it may be paid for, is told so, and is not asked for again', async () => {
      await does('half_an_answer', { people: 3 })
      const act = inOneRun()
      const before = used()
      const { people, found } = outputOf(await act('enrich-many', { people: guests(5) }))
      expect([found, people.map(({ why }: any) => why ?? 'found')]).toEqual([3, ['found', 'found', 'found', 'answer_lost', 'answer_lost']])
      const now = used()
      expect(now - before).toBeGreaterThanOrEqual(3)
      await does('half_an_answer', {})
      // the same action once more asks for nobody
      expect(outputOf(await act('enrich-many', { people: guests(5) }, 0)).found).toBe(3)
      expect(used()).toBe(now)
    })
    test('when Apollo does not say what it has cost, those who were found are counted', async () => {
      await does('half_an_answer', { credits: false })
      expect(await done('enrich-many', { people: [...guests(3), { mail: 'nobody@muster.test' }] })).toMatchObject({ found: 3, credits: 3 })
    })
    test('a question that Apollo does not take is no question without credits: nobody is paid for, and its words come back', async () => {
      await notDone('enrich-many', { people: [{ person: 'no number' }] }, /did not take the question: .*no number is not a valid ID/, 'server_refused')
    })
    test('companies page by page, and never a page behind the last one', async () => {
      const before = used()
      expect(fact(await shown('find-companies', { about: ['lamps'], pages: 3 }), 'costs')).toBe('3 credits at most')
      const { companies, all, nextPage } = await done('find-companies', { about: ['lamps'], pages: 3 })
      expect([companies.map(({ domain }: any) => domain), all, nextPage, used() - before]).toEqual([['northwind.test', 'northwind-lamps.test'], 2, undefined, 1])
      await notDone('find-companies', { fromPeople: 100, toPeople: 10 }, /fromPeople/)
    })
    test('two companies have the same name, and the domain tells them apart', async () => {
      expect((await done('enrich-company', { domain: 'northwind-lamps.test' }))).toMatchObject({ name: 'Northwind Lamps', town: 'Dublin', employees: 12, isFound: true })
      expect((await done('enrich-company', { domain: 'northwind.test' }))).toMatchObject({ name: 'Northwind Lamps', town: 'Siegburg', employees: 420, account: NORTHWIND })
      const before = used()
      expect(await done('enrich-company', { domain: 'nobody.test' })).toEqual({ isFound: false, why: 'not_known', wasPaidBefore: false })
      expect(used()).toBe(before)
    })
    test('a person without a mail address is found, and nothing is made up for it', async () => {
      expect(await done('enrich-person', { person: NELE })).toMatchObject({ name: 'Nele Nordmann', mail: null, mailState: 'unavailable', isFound: true })
      await notDone('enrich-person', { name: 'Kim Kunde' }, /A name alone can be that of many people/)
      await notDone('enrich-many', { people: [{ mail: 'a@b.test' }, { name: 'Kim Kunde' }] }, /^Number 2 of the list: /)
    })
    test('a mobile phone comes later, and asking for it again costs nothing', async () => {
      await does('phones_after', { seconds: 90 })
      const { phoneRequest, mobilePhones } = await done('enrich-person', { person: NELE, withMobilePhone: true })
      expect(mobilePhones).toEqual([])
      const before = used()
      expect(await read('read-mobile-phone', { phoneRequest })).toEqual({ isReady: false, mobilePhones: [] })
      later(2 * MINUTE)
      expect(await read('read-mobile-phone', { phoneRequest })).toEqual({ isReady: true, person: NELE, mobilePhones: ['+491700000005'] })
      expect(used()).toBe(before)
      await notRead('read-mobile-phone', { phoneRequest: 'the phone of Nele' }, /number of a request/)
      await notRead('read-mobile-phone', { phoneRequest: '12345' }, /knows no question for a phone/)
    }, 15_000)
    test('for somebody without a mobile phone Apollo says so at once, and there is nothing to wait for', async () => {
      const before = used()
      const one = await done('enrich-person', { mail: 'guest1@muster.test', withMobilePhone: true })
      expect([one.isFound, one.mobilePhones, one.phoneRequest, used() - before]).toEqual([true, [], undefined, 1])
      expect(world.apps.log.filter(({ what }) => what.includes('webhook'))).toEqual([])
    })
    test('how many credits are left stands there by what they are for', async () => {
      const { credits, from, to } = await read('read-use', {})
      expect(credits.find((one: any) => one.for === 'people_and_companies')).toEqual({ for: 'people_and_companies', all: 10_000, used: 2_500, left: 7_500 })
      expect([from < to, credits.length]).toEqual([true, 7])
    })
  })

  describe('a lost answer', () => {
    const start = (action: string, input: JsonObject) => {
      const act = inOneRun()
      return { act: () => act(action, input, 0) }
    }
    const paying: Array<[action: string, path: string, input: JsonObject]> = [
      ['enrich-person', '/people/match', { mail: 'guest7@muster.test' }], ['enrich-company', '/organizations/enrich', { domain: 'muster.test' }], ['find-companies', '/mixed_companies/search', { about: ['lamps'] }], ['enrich-many', '/people/bulk_match', { people: guests(4) }],
    ]
    test.each(paying)('%s: Apollo did it, the credits say so, and it is not asked again', async (action, path, input) => {
      const { act } = start(action, input)
      const before = used()
      world.apps.fault({ fault: 'lost_answer', service: 'apollo', path })
      expect((await act()).kind).toBe('not_known')
      const taken = used() - before
      expect(taken).toBeGreaterThan(0)
      // for a minute the question can still be on its way
      expect(await act()).toMatchObject({ kind: 'not_known', code: 'timeout' })
      expect(used() - before).toBe(taken)
      later(MINUTE + 1)
      const outcome = outputOf(await act())
      expect(used() - before).toBe(taken)
      if (action === 'enrich-many') expect(outcome.people.map(({ why }: any) => why)).toEqual(Array(4).fill('answer_lost'))
      else if (action === 'find-companies') expect(outcome).toMatchObject({ wasLost: true, nextPage: 1, companies: [] })
      else expect(outcome).toEqual({ isFound: false, why: 'answer_lost', wasPaidBefore: false })
    })
    test.each(paying)('%s: Apollo did not do it, the credits are as they were, and it is asked again', async (action, path, input) => {
      const { act } = start(action, input)
      const before = used()
      world.apps.fault({ fault: 'error_500', service: 'apollo', path })
      expect((await act()).kind).toBe('not_known')
      expect(used()).toBe(before)
      later(MINUTE + 1)
      const outcome = outputOf(await act())
      expect(outcome.isFound ?? outcome.found ?? outcome.all).toBeTruthy()
      expect(used() - before).toBe(action === 'enrich-many' ? 4 : 1)
    })
    test('another step of the run about the same person waits for the credits too, and does not pay again', async () => {
      const act = inOneRun()
      const before = used()
      world.apps.fault({ fault: 'lost_answer', service: 'apollo', path: '/people/match' })
      expect((await act('enrich-person', { mail: 'guest7@muster.test' })).kind).toBe('not_known')
      // somebody else is asked for without a wait
      expect(outputOf(await act('enrich-person', { mail: 'guest8@muster.test' })).isFound).toBeTrue()
      const people = [{ mail: 'guest7@muster.test' }, { mail: 'guest9@muster.test' }]
      expect(await act('enrich-many', { people })).toMatchObject({ kind: 'not_sent', code: 'too_many_calls' })
      expect(used() - before).toBe(2)
      later(MINUTE + 1)
      expect(outputOf(await act('enrich-many', { people })).people.map(({ why }: any) => why ?? 'found')).toEqual(['answer_lost', 'found'])
      expect(used() - before).toBe(3)
    })
    test('after a clear no nobody waits for the credits', async () => {
      const act = inOneRun()
      world.withKey((await does('make_key', { paths: ['api/v1/usage_stats/credit_usage_stats'] })).key)
      expect(await act('enrich-person', { mail: 'guest7@muster.test' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
      world.as('mia')
      expect(outputOf(await act('enrich-person', { mail: 'guest7@muster.test' }))).toMatchObject({ isFound: true, wasPaidBefore: false })
    })
    test('what is saved is found again by the list, once, and not before the list can know it', async () => {
      const wants: Array<[action: string, input: JsonObject, field: string, path: string]> = [
        ['make-contact', { firstName: 'Nora', lastName: 'Neu', mail: 'nora@northwind.test' }, 'contact', 'contacts'], ['make-account', { name: 'Lamps & More', domain: 'more.test' }, 'account', 'accounts'], ['make-deal', { name: 'New hall', amount: '10' }, 'deal', 'opportunities'],
        ['make-task', { contact: contact('otto'), kind: 'call', dueAt: '2027-04-05T08:00:00Z' }, 'task', 'tasks'], ['write-down-call', { contact: contact('otto'), startedAt: '2027-03-31T08:00:00Z', minutes: 3 }, 'call', 'phone_calls'],
      ]
      for (const [action, input, field, path] of wants) {
        const fault = { method: 'POST', pattern: `/api.apollo.io/api/v1/${path}` }
        const { found } = await lost(action, input, fault)
        expect({ action, found }).toMatchObject({ action, found: { kind: 'found', output: { [field]: expect.stringMatching(/^[0-9a-f]{24}$/) as unknown as string } } })
        // and when nothing was done, an empty list says so only after the minute in which it may be behind
        const never = call(action, { ...input, ...(action === 'make-task' ? { dueAt: '2027-05-05T08:00:00Z' } : action === 'write-down-call' ? { startedAt: '2027-03-30T08:00:00Z' } : action === 'make-contact' ? { mail: 'other@northwind.test' } : { name: 'Another one' }) })
        world.apps.fault({ fault: 'error_500', service: 'apollo', ...fault })
        expect((await world.connector.write(never)).kind).toBe('not_known')
        expect((await world.connector.findWrite!(never))!.kind).not.toBe('not_found')
        later(3 * MINUTE)
        expect({ action, found: await world.connector.findWrite!(never) }).toMatchObject({ action, found: { kind: 'not_found' } })
      }
    })
  })

  describe('people and companies that the team has saved', () => {
    test('the same person and the same company are not saved twice, unless somebody says so', async () => {
      const count = () => [team().contacts.length, team().accounts.length]
      const before = count()
      expect(await done('make-contact', { firstName: 'Otto', mail: 'OTTO@northwind.test' })).toEqual({ contact: contact('otto'), isNew: false })
      expect(await done('make-account', { name: 'Northwind Lamps', domain: 'www.northwind.test' })).toEqual({ account: NORTHWIND, isNew: false })
      expect(count()).toEqual(before)
      // the same name with another domain is another company
      expect(await done('make-account', { name: 'Northwind Lamps', domain: 'northwind-lamps.test' })).toMatchObject({ isNew: true })
      expect((await done('make-contact', { firstName: 'Otto', mail: 'otto@northwind.test', evenIfThere: true })).isNew).toBeTrue()
      expect(count()).toEqual([before[0]! + 1, before[1]! + 1])
    })
    test('the answer says that somebody was there already, and a person without a name and a mail address is none', async () => {
      expect((await good('make-contact', { mail: 'otto@northwind.test' })).notes).toEqual([expect.stringMatching(/was saved already, so nothing was made/)])
      expect((await good('make-account', { name: 'Northwind Lamps' })).notes).toEqual([expect.stringMatching(/was saved already, so nothing was made/)])
      await notDone('make-contact', { title: 'Buyer' }, /needs a name or a mail address/)
    })
    test('a stage by its name, a colleague by name or mail, and a wrong one says which there are', async () => {
      const { contact: made } = await done('make-contact', { firstName: 'Ada', stage: 'interested', lists: ['Fair in Bonn'], title: 'Buyer' })
      expect(await read('read-person', { contact: made })).toMatchObject({ stage: 'Interested', lists: ['Fair in Bonn'], title: 'Buyer', mail: null, phones: [] })
      await notDone('make-contact', { firstName: 'Ada', stage: 'Warm' }, /There is "Cold", "Approaching"/)
      await done('change-account', { account: NORTHWIND, owner: 'Eddie Editor' })
      expect(await read('read-company', { account: NORTHWIND })).toMatchObject({ owner: { name: 'Eddie Editor', mail: 'editor@acme.test' }, employees: 420 })
      // somebody who has left can look after nothing new
      await notDone('change-account', { account: NORTHWIND, owner: 'viewer@acme.test' }, /There is no "viewer@acme.test"/)
      await notDone('change-contact', { contact: contact('otto') }, 'Say what changes.')
    })
    test('null empties a field, and what is not named stays', async () => {
      await done('change-contact', { contact: contact('otto'), title: null, directPhone: null })
      const { title, stage, mail, phones } = await read('read-person', { contact: contact('otto') })
      expect([title, stage, mail, phones]).toEqual([null, 'Replied', 'otto@northwind.test', []])
    })
    test('lists stop where they are told to, and say that there is more', async () => {
      const { output, more } = await world.answered('find-saved-people', {}, { limit: 2 }) as any
      expect([output.length, more]).toEqual([2, true])
      // and nobody is asked for more pages than it takes
      world.apps.fault({ fault: 'small_pages', service: 'apollo', times: 9 })
      const asked = world.apps.log.length
      expect((await world.answered('find-saved-people', {}, { limit: 2 }) as any).more).toBeTrue()
      expect(world.apps.log.slice(asked).filter(({ what }) => what.includes('contacts/search'))).toHaveLength(3)
      world.apps.clearFaults()
      expect(await read('find-saved-people', { madeSince: '2027-01-01T00:00:00Z' })).toHaveLength(2)
      expect((await read('find-people', { domains: ['muster.test'] }, { limit: 500 })).length).toBe(120)
      expect((await world.answered('find-people', { domains: ['muster.test'] }, { limit: 7 }) as any).more).toBeTrue()
      await notRead('find-people', {}, /Say whom to look for/)
    })
    test('a deal of another team is not there, and one that is gone neither', async () => {
      await does('contact_deleted', { contact: contact('una') })
      await notRead('read-person', { contact: contact('una') }, /./, 'not_found')
      await notRead('read-person', { contact: apolloId('nobody') }, /./, 'not_found')
      await notRead('read-company', { account: apolloId('globex/account/northwind') }, /./, 'not_found')
      await notDone('change-contact', { contact: contact('una'), title: 'x' }, /./, 'not_found')
    })
    test('an amount is a number, with its currency when it comes back', async () => {
      const { deal } = await done('make-deal', { name: 'Lamps', amount: '1234.50', stage: 'Offer', closesOn: '2027-05-01', owner: 'Mia Member', account: NORTHWIND })
      expect(await read('read-deal', { deal })).toMatchObject({ name: 'Lamps', amount: '1234.5', currency: 'EUR', stage: 'Offer', isClosed: false, closesOn: '2027-05-01', company: 'Northwind Lamps', owner: { name: 'Mia Member' } })
      await done('change-deal', { deal, stage: 'Closed Won' })
      expect(await read('read-deal', { deal })).toMatchObject({ isClosed: true, isWon: true, amount: '1234.5' })
      expect((await read('find-deals', { isClosed: false, fromAmount: '9000' })).map(({ name }: any) => name)).toEqual(['Lamps for the hall'])
      await notDone('make-deal', { name: 'x', amount: '-1' }, /only as a number from zero on/)
    })
  })

  describe('tasks', () => {
    test('are found by the person, the colleague, the state and the day, each alone and together', async () => {
      const task = async (key: string, owner: string, day: string) => (await done('make-task', { contact: contact(key), kind: 'call', dueAt: `2027-05-${day}T08:00:00Z`, owner })).task
      const [ofOtto, ofKim, later] = [await task('otto', 'Mia Member', '03'), await task('kim2', 'Mia Member', '04'), await task('otto', 'Eddie Editor', '05')]
      const found = async (input: JsonObject) => (await read('find-tasks', { dueFrom: '2027-05-01T00:00:00Z', ...input }, { limit: 20 })).map((one: any) => one.task).sort()
      expect(await found({})).toEqual([ofOtto, ofKim, later].sort())
      expect(await found({ contact: contact('otto') })).toEqual([ofOtto, later].sort())
      expect(await found({ owner: 'Mia Member' })).toEqual([ofOtto, ofKim].sort())
      expect(await found({ dueTo: '2027-05-04T23:59:59Z' })).toEqual([ofOtto, ofKim].sort())
      expect(await found({ isOpen: false })).toEqual([])
      expect(await found({ contact: contact('otto'), owner: 'Mia Member', isOpen: true })).toEqual([ofOtto])
    })
  })

  describe('calls', () => {
    test('are with somebody: a saved person, a saved company or a number', () => notDone('write-down-call', { startedAt: '2027-03-31T08:00:00Z', minutes: 3 }, /Say with whom it was/))
    const at = { startedAt: '2027-03-31T08:00:00Z', minutes: 3 }
    test('of one person are only those with this person, also when others were called more often', async () => {
      const { call: ofOtto } = await done('write-down-call', { contact: contact('otto'), ...at })
      for (const minutes of [1, 2, 4]) await done('write-down-call', { contact: contact('kim2'), startedAt: '2027-03-31T08:30:00Z', minutes })
      const day = { from: '2027-03-31', to: '2027-03-31' }
      expect((await read('find-calls', { contact: contact('otto'), ...day }, { limit: 1 })).map((one: any) => one.call)).toEqual([ofOtto])
      expect((await world.answered('find-calls', { contact: contact('kim2'), ...day }, { limit: 2 }) as any).more).toBeTrue()
    })
    test('whose answer was lost is not taken for another one of that day', async () => {
      const others = [{ contact: contact('kim2'), ...at, note: 'Yes' }, { contact: contact('otto'), ...at, note: 'No' }, { contact: contact('otto'), ...at, startedAt: '2027-03-31T08:00:05Z', note: 'Yes' }]
      const there = []
      for (const one of others) there.push((await done('write-down-call', one)).call)
      const { found } = await lost('write-down-call', { contact: contact('otto'), ...at, note: 'Yes' }, { method: 'POST', pattern: '/api.apollo.io/api/v1/phone_calls' })
      expect(found.kind).toBe('found')
      expect(there).not.toContain((found as any).output.call)
    })
  })

  describe('sequences', () => {
    const wants = { sequence: FAIR, contacts: ['otto', 'kim2', 'kim', 'una', 'nele'].map(contact), from: 'member@acme.test' }
    test('a person sees who comes into it, who does not and why, and exactly these are added', async () => {
      const view = await shown('add-to-sequence', { ...wants, contacts: [...wants.contacts, contact('kim2'), apolloId('nobody')] })
      expect(view.parts.map(({ to }: any) => to)).toEqual(['Kim Kunde, kim.kunde@northwind.test'])
      expect(view.leftOut.map(({ why }: any) => why)).toEqual(['in_another', 'in_another', 'wants_none', 'no_address', 'twice', 'not_there'])
      // a name and its address, and only the name of somebody without one
      expect(view.leftOut.map(({ name }: any) => name).slice(0, 4)).toEqual(['Otto Outside, otto@northwind.test', 'Kim Kunde, kim@kunde.test', "Una O'Neill, una.o'neill@oneill.test", 'Nele Nordmann'])
      expect([view.as, view.people, fact(view, 'goes_to')]).toEqual([{ name: 'member@acme.test' }, 1, FAIR])
      expect(JSON.stringify(view.parts.map(({ to, title, text }: any) => ({ to, title, text })))).not.toContain('raw')
      const { added, leftOut } = await done('add-to-sequence', wants, { agreed: view })
      expect([added, leftOut]).toEqual([[contact('kim2')], []])
      expect((await read('read-person', { contact: contact('kim2') })).sequences).toMatchObject([{ state: 'active', from: 'member@acme.test' }])
    })
    test('an address that Apollo has not checked is left out, and the person sees why, unless somebody allows it', async () => {
      const { contact: lea } = await done('make-contact', { firstName: 'Lea', mail: 'lea@northwind.test' })
      const both = { ...wants, contacts: [contact('kim2'), lea] }
      expect((await shown('add-to-sequence', both)).leftOut).toMatchObject([{ name: 'Lea, lea@northwind.test', why: 'not_checked' }])
      expect((await shown('add-to-sequence', { ...both, evenUnverified: true })).parts.map(({ to }: any) => to)).toEqual(['Kim Kunde, kim.kunde@northwind.test', 'Lea, lea@northwind.test'])
      await notDone('add-to-sequence', { ...wants, contacts: [lea] }, /Nobody of them can come into this sequence/)
    })
    test('nobody who has said no gets a mail, whatever else is allowed', async () => {
      const view = await shown('add-to-sequence', { ...wants, evenUnverified: true, evenInOthers: true, evenAfterOthers: true })
      expect(view.leftOut.map(({ name, why }: any) => [name.split(',')[0], why])).toEqual([["Una O'Neill", 'wants_none'], ['Nele Nordmann', 'no_address']])
      await notDone('add-to-sequence', { ...wants, contacts: [contact('una')] }, /they want no mail/)
    })
    test('a second time adds nobody twice, and taking out and in again works', async () => {
      const input = { ...wants, contacts: [contact('kim2')] }
      const agreed = await shown('add-to-sequence', input)
      const again = [await done('add-to-sequence', input, { agreed }), await done('add-to-sequence', input, { agreed })]
      expect(again[1]).toEqual(again[0])
      expect((await read('read-person', { contact: contact('kim2') })).sequences).toHaveLength(1)
      // whoever is in this one is told apart from whoever is in another one, also when both are allowed
      const view = await shown('add-to-sequence', { ...wants, contacts: ['kim2', 'otto', 'kim'].map(contact), evenInOthers: true, evenAfterOthers: true })
      expect([view.leftOut, view.people]).toEqual([[{ name: 'Kim Kunde, kim.kunde@northwind.test', why: 'is_so_already' }], 2])
      await notDone('add-to-sequence', { ...input, evenInOthers: true }, /in it already/)
      await done('take-out-of-sequence', { sequence: FAIR, contacts: [contact('kim2')] })
      expect((await read('read-person', { contact: contact('kim2') })).sequences).toEqual([])
      expect((await done('add-to-sequence', input, { agreed })).added).toEqual([contact('kim2')])
    })
    test('somebody who is gone between the yes and the call is not among those who were added, and nobody at all is no success', async () => {
      const { contact: made } = await does('contact_made', { name: 'Ada Sample', email: 'ada@muster.test' })
      const agreed = await shown('add-to-sequence', { ...wants, contacts: [contact('kim2'), made], evenUnverified: true })
      expect(agreed.people).toBe(2)
      await does('contact_deleted', { contact: made })
      const { added, leftOut } = await done('add-to-sequence', { ...wants, contacts: [contact('kim2'), made] }, { agreed })
      expect([added, leftOut]).toEqual([[contact('kim2')], [{ contact: made, why: 'contact_not_found' }]])
      const alone = { ...agreed, parts: agreed.parts.filter(({ to }: any) => to.startsWith('Ada')) }
      await notDone('add-to-sequence', { ...wants, contacts: [made] }, /added nobody: contact_not_found/, 'server_refused', { agreed: alone })
    })
    test('a mailbox that is not connected, a sequence that was put away and one that does not run are told before', async () => {
      const said = async (input: JsonObject) => ((await world.connector.shows!(call('add-to-sequence', { ...wants, ...input }))) as any).message
      expect(await said({ from: 'nobody@acme.test' })).toMatch(/There is member@acme.test, owner@acme.test/)
      expect(await said({ from: 'old-sales@acme.test' })).toMatch(/not connected with Apollo any more/)
      expect(await said({ sequence: 'Offers of last year' })).toMatch(/put away/)
      expect(await said({ sequence: 'No such one' })).toMatch(/There is/)
      expect(fact(await shown('add-to-sequence', { ...wants, contacts: [contact('kim2')], sequence: 'Spring offers for lamps' }), 'goes_to')).toMatch(/it writes nothing until somebody starts it/)
    })
  })

  describe('what a key may do', () => {
    test('a key that is held to other addresses says which one is missing, and changes nothing', async () => {
      world.withKey((await does('make_key', { paths: ['api/v1/contacts/search'] })).key)
      await notDone('make-deal', { name: 'x' }, /deals\/api\/v1\/opportunities\/create/, 'not_allowed')
    })
    test('a plan without the interface, a crowded Apollo and a key that is over are three things', async () => {
      await does('plan', { plan: 'free' })
      await notRead('find-saved-companies', { name: 'Northwind' }, /paid plans/, 'server_refused')
      await does('plan', { plan: 'paid' })
      await does('crowded', { calls: 50 })
      expect(await world.connector.read({ ...(call('read-use', {}) as object), timeoutMs: 1_500 } as never)).toMatchObject({ code: 'too_many_calls' })
      await does('crowded', { calls: 0 })
      world.withKey('no-such-key')
      await notDone('make-deal', { name: 'x' }, /This API key is not valid/, 'sign_in_needed')
    })
  })

  describe('starts', () => {
    test('a new person once, and only in the stage that was chosen', async () => {
      later(-MINUTE)
      await does('contact_made', { name: 'Ada Sample', email: 'ada@muster.test' })
      later(2 * MINUTE)
      expect(await world.entries('contact-made')).toMatchObject([{ name: 'Ada Sample', mail: 'ada@muster.test', stage: 'Cold' }])
      expect(await world.entries('contact-made', { stage: 'Interested' })).toEqual([])
      later(20 * MINUTE)
      expect(await world.entries('contact-made')).toEqual([])
    })
    test('what happens while it is asked comes with the next question, and once', async () => {
      later(MINUTE)
      await does('contact_made', { name: 'Ada Sample', email: 'ada@muster.test' })
      await does('deal_moved', { deal: apolloId('deal/hall'), stage: 'Closed Won' })
      // the question is about the time before, and Apollo knows more already
      later(-MINUTE)
      expect([await world.entries('contact-made'), await world.entries('deal-changed')]).toEqual([[], []])
      later(2 * MINUTE)
      expect([await world.entries('contact-made', {}, 2), await world.entries('deal-changed', {}, 2)]).toEqual([[expect.objectContaining({ name: 'Ada Sample' })], [expect.objectContaining({ isWon: true })]])
    })
    test('a deal that moves, each time', async () => {
      const deal = apolloId('deal/hall')
      await does('deal_moved', { deal, stage: 'Closed Won' })
      later(MINUTE)
      expect(await world.entries('deal-changed')).toMatchObject([{ deal, isWon: true, stage: 'Closed Won' }])
      expect(await world.entries('deal-changed', { stage: 'Offer' })).toEqual([])
    })
  })
})
