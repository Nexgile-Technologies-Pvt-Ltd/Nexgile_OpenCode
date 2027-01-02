/** Instantly against its made-up copy: nobody gets a mail that no person has seen, whoever wants no more gets none, and no mail goes out twice (APP-2, #2147). */
import { describe, expect, test } from 'bun:test'
import { instantlyId, instantlyKey } from '../../../../../../../infra/dev/fake-apps/instantly.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const [FAIR, SPRING, WINTER, LAST_YEAR] = ['After the fair in Bonn', 'Spring offers for lamps', 'Winter fair', 'Offers of last year']
const [MIA, SALES] = ['mia@fabrikam-lamps.test', 'sales@fabrikam-lamps.test']
const lead = (key: string) => instantlyId(`fabrikam/lead/${key}`)
const mail = (key: string) => instantlyId(`fabrikam/mail/${key}`)
const people = (count: number, from = 1): JsonObject[] => Array.from({ length: count }, (_, index) => ({ mail: `new${from + index}@many-people.test`, firstName: `New ${from + index}` }))
const ONE_MAIL = [{ subject: 'A lamp for {{firstName}}', text: 'Hello {{firstName}},\n\nthis is a lamp.' }]

describe('Instantly', () => {
  const world = madeUpWorld({ app: 'instantly', service: 'instantly', secretOf: (team) => instantlyKey(team as 'fabrikam'), person: 'fabrikam' })
  const { done, write, call, notRead, notDone, later } = world
  const read: (action: string, input: JsonObject, more?: JsonObject & { limit?: number }) => Promise<any> = world.read
  const does = (command: string, input: JsonObject = {}) => world.apps.do('instantly', command, input) as Promise<any>
  const team = (): any => (world.state() as any)[0]
  const campaign = (name: string): any => team().campaigns.find((one: any) => one.name === name)
  const sentByHand = (): any[] => team().mails.filter((one: any) => one.type === 3)
  const calls = (method: string, path: RegExp) => world.apps.log.filter(({ what }) => what.startsWith(`${method} `) && path.test(what))
  /** What a person sees before saying yes. */
  const shown = async (action: string, input: JsonObject): Promise<any> => {
    const outcome: any = await world.connector.shows!(call(action, input))
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome.output
  }
  const notShown = async (action: string, input: JsonObject, words: RegExp) => {
    const outcome: any = await world.connector.shows!(call(action, input))
    expect(outcome.kind).not.toBe('done')
    expect(outcome.message).toMatch(words)
  }
  const facts = (of: any, kind: string): string[] => of.facts.filter((one: any) => one.kind === kind).map(({ value }: any) => value)

  describe('what a person sees before a campaign writes to anybody', () => {
    test('the mails as the first person gets them, from whom, to how many, when, and what is missing for how many', async () => {
      const view = await shown('start-campaign', { campaign: SPRING })
      expect(view).toMatchObject({ as: { name: MIA }, people: 3 })
      expect(view.parts.map(({ to, title, text }: any) => [to, title, text])).toEqual([
        ['Kim Kunde, kim.kunde@northwind.test (mail 1 of 2)', 'Spring for Northwind Lamps', 'Hello Kim,\n\nyour desk lamp can be as good as new. A repair costs less than you think.'],
        ['Kim Kunde, kim.kunde@northwind.test (mail 2 of 2, 4 days later)', 'Re: Spring for Northwind Lamps', 'Hello Kim,\nthe offer ends on Friday.'],
      ])
      expect(facts(view, 'at')).toEqual(['Monday to Friday, 09:00 to 17:00 (Europe/Berlin)'])
      // one person has neither a first name nor a kind of lamp
      expect(facts(view, 'lacks').sort()).toEqual(['firstName: 1 of 3', 'lampType: 1 of 3'])
      expect(campaign(SPRING).status).toBe(0)
    })
    test('of a campaign with more people than are looked at one by one, the number is that of Instantly', async () => {
      await does('people', { campaign: SPRING, many: 2_500 })
      expect((await shown('start-campaign', { campaign: SPRING })).people).toBe(2_503)
      expect(calls('POST', /leads\/list/).length).toBeLessThanOrEqual(21)
    })
    test('a campaign that cannot write is not even asked about: it runs, has nobody, no text or no mailbox that works', async () => {
      await notShown('start-campaign', { campaign: FAIR }, /running already/)
      await notShown('start-campaign', { campaign: WINTER }, /Nobody waits/)
      await does('people', { campaign: LAST_YEAR, many: 1 })
      await notShown('start-campaign', { campaign: LAST_YEAR }, /None of its mailboxes can send at the moment: old@/)
      await does('status', { campaign: SPRING, status: -99 })
      await notShown('start-campaign', { campaign: SPRING }, /blocked this campaign/)
      await notShown('start-campaign', { campaign: 'Nothing like it' }, /no campaign|There is/i)
    })
    test('who comes into a campaign, who is left out and why, and that a draft writes nothing yet', async () => {
      const [otto, una, nele] = ['otto@northwind.test', 'una@oneill.test', 'nele@northwind.test']
      const mails = team().leads.filter((one: any) => one.campaign === FAIR).map((one: any) => one.email)
      const away = mails.find((one: string) => one.startsWith('una'))
      const view = await shown('add-leads', { campaign: WINTER, people: [{ mail: 'new@many-people.test', firstName: 'New' }, { mail: otto }, { mail: away ?? una }, { mail: nele }, { mail: 'NEW@many-people.test' }] })
      expect([view.people, view.parts.map(({ to }: any) => to)]).toEqual([1, ['New, new@many-people.test']])
      expect(view.parts[0]).toMatchObject({ title: 'See you in January', text: 'Hello New, we are at the fair again.' })
      expect(view.leftOut.map(({ why }: any) => why)).toEqual(['in_another', 'wants_none', 'bounced', 'twice'])
      expect(facts(view, 'into')).toEqual([`${WINTER} (it writes nothing until somebody starts it)`])
      expect(facts(await shown('add-leads', { campaign: FAIR, people: people(2) }), 'into')).toEqual([FAIR])
      // the running one wants a company and a sentence of their own
      expect(facts(await shown('add-leads', { campaign: FAIR, people: people(2) }), 'lacks').sort()).toEqual(['companyName: 2 of 2', 'personalization: 2 of 2'])
    })
    test('an answer: from which mailbox, to whom, and the text as it goes out', async () => {
      const view = await shown('answer-mail', { mail: mail('otto/asks'), text: 'It is 40 < 50 & more.', cc: ['buyers@northwind.test'] })
      expect(view).toMatchObject({ as: { name: MIA }, people: 2, parts: [{ to: 'otto@northwind.test, buyers@northwind.test', title: 'Re: Your lamps, Otto', text: 'It is 40 < 50 & more.' }] })
      await notShown('answer-mail', { mail: mail('kim/hand'), text: 'Hello' }, /went out/)
    })
    test('that a check costs a credit, and nothing when it was made before', async () => {
      expect(facts(await shown('check-address', { mail: 'pia@example.test' }), 'costs').join()).toMatch(/1 credit/)
      await done('check-address', { mail: 'pia@example.test' })
      const { credits } = team()
      expect(await done('check-address', { mail: 'pia@example.test' })).toMatchObject({ wasCheckedBefore: true })
      expect(team().credits).toBe(credits)
    })
  })

  describe('a campaign that somebody has set up in Instantly itself', () => {
    const wording = (subject: string, body: string, isOff = false) => ({ subject, body, ...(isOff && { v_disabled: true }) })
    const oneStep = (...variants: JsonObject[]): JsonObject[] => [{ type: 'email', delay: 0, variants }]
    test('a wording that is switched off there goes to nobody, so nobody is shown it', async () => {
      await does('by_hand', { campaign: SPRING, steps: oneStep(wording('Old', 'Never.', true), wording('New', 'Hello {{firstName}}.')) })
      expect((await shown('start-campaign', { campaign: SPRING })).parts.map(({ title, text }: any) => [title, text])).toEqual([['New', 'Hello Kim.']])
      const { mails } = await read('read-campaign', { campaign: SPRING })
      expect([mails[0].subject, mails[0].alsoTry]).toEqual(['New', undefined])
      await does('by_hand', { campaign: SPRING, steps: oneStep(wording('Old', 'Never.', true)) })
      await notShown('start-campaign', { campaign: SPRING }, /has no text yet/)
    })
    test('one without mails or without mailboxes is not started', async () => {
      await does('by_hand', { campaign: SPRING, senders: [] })
      await notShown('start-campaign', { campaign: SPRING }, /No mailbox sends for this campaign/)
      await does('by_hand', { campaign: SPRING, steps: [], senders: [MIA] })
      await notShown('start-campaign', { campaign: SPRING }, /has no text yet/)
    })
    test('what Instantly and the mailbox fill in is not missing for anybody', async () => {
      await does('by_hand', { campaign: SPRING, steps: oneStep(wording('A lamp', 'Hello {{firstName}}, {{sendingAccountFirstName}} and {{accountSignature}}')) })
      expect(facts(await shown('start-campaign', { campaign: SPRING }), 'lacks')).toEqual(['firstName: 1 of 3'])
    })
    test('a field that was put back to nothing is missing, and does not stand in the mail as "null"', async () => {
      const { before, now } = await done('change-lead', { lead: lead('spring/kim2'), fields: [{ name: 'colour', value: 'red' }] })
      await done('put-lead-back', { lead: lead('spring/kim2'), before, now })
      await does('by_hand', { campaign: SPRING, steps: oneStep(wording('A lamp', 'It is {{colour}}.')) })
      const view = await shown('start-campaign', { campaign: SPRING })
      expect([view.parts[0].text, facts(view, 'lacks')]).toEqual(['It is {{colour}}.', ['colour: 3 of 3']])
    })
    test('one with several times of sending keeps them: only its first and its last day change from here', async () => {
      const at = (name: string, from: string, to: string) => ({ name, timing: { from, to }, days: { 1: true }, timezone: 'Arctic/Longyearbyen' })
      const schedules = [at('Morning', '08:00', '10:00'), at('Evening', '18:00', '20:00')]
      await does('by_hand', { campaign: SPRING, schedules })
      for (const input of [{ from: '07:00' }, { days: ['monday'] }, { zone: 'Europe/Vienna' }] as JsonObject[]) await notDone('change-campaign', { campaign: SPRING, ...input }, /has 2 different times of sending/)
      await done('change-campaign', { campaign: SPRING, lastDay: '2027-06-01' })
      expect(campaign(SPRING).campaign_schedule).toEqual({ start_date: null, end_date: '2027-06-01', schedules })
      expect(facts(await shown('start-campaign', { campaign: SPRING }), 'at')).toEqual(['Monday, 08:00 to 10:00 (Europe/Berlin); Monday, 18:00 to 20:00 (Europe/Berlin); until 2027-06-01'])
    })
    test('of its mailboxes only the broken one is named, and none where all of them work', async () => {
      await does('by_hand', { campaign: SPRING, senders: [MIA, 'old@fabrikam-lamps.test'] })
      const { notes } = (await world.connector.shows!(call('start-campaign', { campaign: SPRING }))) as any
      expect(notes).toEqual([expect.stringMatching(/^Nothing goes out from old@fabrikam-lamps.test until somebody connects this mailbox again/)])
      const make = { mails: ONE_MAIL, zone: 'Europe/Berlin' }
      expect((await world.good('make-campaign', { ...make, name: 'Well', senders: [MIA, SALES] }) as any).notes ?? []).toEqual([])
      expect((await world.good('make-campaign', { ...make, name: 'Ill', senders: [MIA, 'old@fabrikam-lamps.test'] }) as any).notes).toEqual([expect.stringMatching(/from old@fabrikam-lamps.test until/)])
    })
  })

  describe('whoever wants no more, is blocked, or is there already', () => {
    test('is never put into another campaign, also when somebody asks for "even in others"', async () => {
      await does('wants_no_more', { email: 'otto@northwind.test' })
      const { added, leftOut } = await done('add-leads', { campaign: WINTER, people: [{ mail: 'otto@northwind.test' }, ...people(1)], evenInOthers: true })
      expect([added.map((one: any) => one.mail), leftOut]).toEqual([['new1@many-people.test'], [{ mail: 'otto@northwind.test', why: 'wants_no_more' }]])
      await notDone('add-leads', { campaign: WINTER, people: [{ mail: 'otto@northwind.test' }], evenInOthers: true }, /want no more mails/)
    })
    test('an address that the workspace has blocked is left out by Instantly, and the answer says so', async () => {
      const { added, leftOut } = await done('add-leads', { campaign: WINTER, people: [...people(1), { mail: 'somebody@muster.test' }] })
      expect([added.length, leftOut]).toEqual([1, [{ mail: 'somebody@muster.test', why: 'is_blocked' }]])
    })
    test('whoever is in it already stays there once, in a campaign as in a list', async () => {
      const { added, leftOut } = await done('add-leads', { campaign: SPRING, people: [{ mail: 'desk@kunde.test' }, ...people(1)] })
      expect([added.length, leftOut]).toEqual([1, [{ mail: 'desk@kunde.test', why: 'is_in_it_already' }]])
      const there = instantlyId('fabrikam/list/visitors')
      const view = await shown('add-leads', { list: there, people: [{ mail: 'PIA@example.test' }, ...people(1)] })
      expect([view.people, view.leftOut, facts(view, 'into')]).toEqual([1, [{ name: 'PIA@example.test', why: 'is_so_already' }], ['Visitors in Bonn']])
    })
    test('500 people at once: each once, in their order, with one request', async () => {
      const { added, leftOut } = await done('add-leads', { campaign: WINTER, people: people(500) })
      expect([added.length, leftOut.length, new Set(added.map((one: any) => one.lead)).size]).toEqual([500, 0, 500])
      expect(added[499].mail).toBe('new500@many-people.test')
      expect(calls('POST', /leads\/add/)).toHaveLength(1)
    })
    test('no field of their own may have the name of one that Instantly has', async () => {
      await notDone('add-leads', { campaign: WINTER, people: [{ mail: 'new@many-people.test', fields: [{ name: 'firstName', value: 'x' }] }] }, /has it already/)
      await notDone('add-leads', { people: people(1) }, /into which campaign or into which list/)
      await notDone('add-leads', { campaign: WINTER, list: 'Old customers', people: people(1) }, /one of the two/)
    })
  })

  describe('a campaign that runs', () => {
    test('keeps its mails, its senders and its times, and only its name and its limits change', async () => {
      for (const input of [{ mails: ONE_MAIL }, { senders: [SALES] }, { from: '06:00' }, { lastDay: '2027-05-01' }, { stopsOnAnswer: false }, { looksWhoClicks: true }] as JsonObject[]) await notDone('change-campaign', { campaign: FAIR, ...input }, /running, so only its name and its limits/)
      await done('change-campaign', { campaign: FAIR, mailsADay: 10, name: 'After Bonn' })
      expect(campaign('After Bonn')).toMatchObject({ daily_limit: 10, status: 1 })
    })
    test('the same for one whose mailboxes are ill: it goes on by itself when they are well', async () => {
      for (const status of [4, -1, -2]) {
        await does('status', { campaign: SPRING, status })
        await notDone('change-campaign', { campaign: SPRING, mails: ONE_MAIL }, /Pause it first/)
      }
      await done('pause-campaign', { campaign: SPRING })
      expect(await done('change-campaign', { campaign: SPRING, mails: ONE_MAIL })).toMatchObject({ campaign: campaign(SPRING).id })
    })
    test('new mails for a finished one do not write to those who had all of them', async () => {
      await done('add-leads', { campaign: WINTER, people: people(2) })
      await done('start-campaign', { campaign: WINTER })
      for (let mails = 0; mails < 2; mails++) await does('let_it_send', { campaign: WINTER })
      expect(team().leads.filter((one: any) => one.campaign === WINTER).map((one: any) => one.status)).toEqual([3, 3])
      await done('pause-campaign', { campaign: WINTER })
      await done('change-campaign', { campaign: WINTER, mails: [...ONE_MAIL, { text: 'One more.', after: 3 }] })
      await notShown('start-campaign', { campaign: WINTER }, /Nobody waits/)
    })
    test('is not deleted while it runs', () => notShown('delete-campaign', { campaign: FAIR }, /is running. Pause it first/))
    test('starting and pausing: each is the way back of the other, and one that is so already is no change', async () => {
      await done('pause-campaign', { campaign: FAIR })
      expect(campaign(FAIR).status).toBe(2)
      await notDone('pause-campaign', { campaign: FAIR }, /nothing to stop. It is paused/)
      await done('start-campaign', { campaign: FAIR })
      expect(campaign(FAIR).status).toBe(1)
      await notDone('start-campaign', { campaign: FAIR }, /running already/)
    })
  })

  describe('mails and times as somebody writes them', () => {
    test('every sign arrives as it was written, a line stays a line, and the wait stands at the mail that waits', async () => {
      const mails: JsonObject[] = [{ subject: 'A & B', text: 'Hello {{firstName}},\n<b>not bold</b> & 1 < 2' }, { text: 'Again', after: 36, afterIn: 'hours' }, { subject: 'Last', text: 'Bye', after: 2, alsoTry: [{ subject: 'End', text: 'See you' }] }]
      const { campaign: made } = await done('make-campaign', { name: 'Signs', mails, senders: [MIA], days: ['monday', 'saturday'], from: '08:30', to: '12:00', zone: 'Europe/Vienna', firstDay: '2027-04-05' })
      const [{ steps }] = campaign('Signs').sequences
      expect(steps.map(({ delay, delay_unit: unit, variants }: any) => [delay, unit, variants.map(({ subject, body }: any) => [subject, body])])).toEqual([
        [36, 'hours', [['A & B', 'Hello {{firstName}},<br/>&lt;b&gt;not bold&lt;/b&gt; &amp; 1 &lt; 2']]], [2, 'days', [['', 'Again']]], [0, 'days', [['Last', 'Bye'], ['End', 'See you']]],
      ])
      expect(await read('read-campaign', { campaign: made })).toMatchObject({
        state: 'draft', mails: [{ subject: 'A & B', text: mails[0]!.text! }, { subject: '', text: 'Again', after: 36, afterIn: 'hours' }, { subject: 'Last', text: 'Bye', after: 2, alsoTry: [{ subject: 'End', text: 'See you' }] }], when: [{ days: ['monday', 'saturday'], from: '08:30', to: '12:00' }], firstDay: '2027-04-05', stopsOnAnswer: true, looksWhoOpens: false, looksWhoClicks: false,
      })
      expect(campaign('Signs')).toMatchObject({ insert_unsubscribe_header: true, open_tracking: false, link_tracking: false })
    })
    test('what cannot be is said before anything goes out', async () => {
      const make = { name: 'No', mails: ONE_MAIL, senders: [MIA], zone: 'Europe/Berlin' }
      await notDone('make-campaign', { ...make, senders: ['nobody@fabrikam-lamps.test'] }, /has no mailbox "nobody@fabrikam-lamps.test".*There is mia@/)
      await notDone('make-campaign', { ...make, mails: [{ text: 'No subject' }] }, /needs a subject/)
      await notDone('make-campaign', { ...make, mails: [{ ...ONE_MAIL[0]!, after: 2 }] }, /nothing comes before it/)
      await notDone('make-campaign', { ...make, mails: [{ ...ONE_MAIL[0]!, alsoTry: [{ text: 'The same without a subject' }] }] }, /Every wording of the first mail needs a subject/)
      await notDone('change-campaign', { campaign: SPRING }, /Say what is to change/)
      await notDone('make-campaign', { ...make, firstDay: '2027-02-30' }, /"firstDay" has to be a date/)
      await notDone('add-leads', { campaign: WINTER, people: [{ mail: 'a,b@northwind.test' }] }, /is no mail address/)
      await notDone('answer-mail', { mail: mail('otto/asks'), text: 'Hello', cc: ['a,b@northwind.test'] }, /is no mail address/)
      await notDone('check-address', { mail: 'a,b@northwind.test' }, /is no mail address/)
      await notShown('check-address', { mail: 'a,b@northwind.test' }, /is no mail address/)
      await notDone('make-campaign', { ...make, from: '18:00' }, /end has to come after the beginning/)
      await notDone('make-campaign', { ...make, from: '25:00' }, /such as 09:00/)
      await notDone('make-campaign', { ...make, firstDay: '2027-05-01', lastDay: '2027-04-01' }, /before it begins/)
      await notDone('make-campaign', { ...make, zone: 'Europe/Atlantis' }, /no time zone "Europe\/Atlantis"/)
    })
    test('of two campaigns with one name, nobody guesses', async () => {
      await does('changed_there', { campaign: WINTER, name: SPRING })
      await notDone('change-campaign', { campaign: SPRING, mailsADay: 3 }, /2 campaigns|more than one|by its number/i)
      await notRead('read-campaign', { campaign: SPRING }, /2 campaigns|more than one|by its number/i)
    })
  })

  describe('putting something back', () => {
    test('a campaign is as it was, to the letter', async () => {
      const was = JSON.stringify(campaign(SPRING))
      const { campaign: id, before, now } = await done('change-campaign', { campaign: SPRING, mails: ONE_MAIL, name: 'Other', senders: [SALES], from: '07:00', mailsADay: 1, lastDay: '2027-06-01', looksWhoOpens: false })
      expect(JSON.stringify(campaign('Other'))).not.toBe(was)
      await done('put-campaign-back', { campaign: id, before, now })
      expect(JSON.stringify(campaign(SPRING))).toBe(was)
    })
    test('not when somebody has changed it over there meanwhile, and not from words of an agent', async () => {
      const { campaign: id, before, now } = await done('change-campaign', { campaign: SPRING, name: 'Other' })
      await does('changed_there', { campaign: 'Other', name: 'By hand' })
      await notDone('put-campaign-back', { campaign: id, before, now }, /Somebody has changed this campaign/, 'version_changed')
      await notDone('put-campaign-back', { campaign: id, before: '{"status":1}', now: '{"status":2}' }, /not what "Change a campaign" has given back/)
      await notDone('put-campaign-back', { campaign: id, before: 'nothing', now }, /not what/)
    })
    test('not when the two are about different things, so that nothing changes that nobody has seen', async () => {
      const { campaign: id, before } = await done('change-campaign', { campaign: SPRING, name: 'Other' })
      await notDone('put-campaign-back', { campaign: id, before, now: '{"daily_limit":50}' }, /not about the same/)
      await notDone('put-lead-back', { lead: lead('fair/kim'), before: { firstName: 'Kim' }, now: { lastName: 'Kunde' } }, /not about the same/)
      await notDone('put-lead-back', { lead: lead('fair/kim'), before: {}, now: {} }, /not about the same/)
    })
    test('a person: what was filled comes back, what was empty is empty again, and the others in other campaigns stay as they are', async () => {
      const others = () => JSON.stringify(team().leads.filter((one: any) => one.id !== lead('fair/otto')))
      const [was, beside] = [team().leads.find((one: any) => one.id === lead('fair/otto')), others()]
      const { before, now } = await done('change-lead', { lead: lead('fair/otto'), firstName: 'Other', phone: null, fields: [{ name: 'lampType', value: 'desk lamp' }, { name: 'fresh', value: 'yes' }], interest: 'customer' })
      expect(others()).toBe(beside)
      await done('put-lead-back', { lead: lead('fair/otto'), before, now })
      const is = team().leads.find((one: any) => one.id === lead('fair/otto'))
      expect({ ...is, own: { ...is.own, fresh: undefined } }).toEqual({ ...was, own: { ...was.own, fresh: undefined } })
      expect(is.own.fresh ?? null).toBeNull()
    })
    test('what cannot be changed is said, and nothing of it is changed', async () => {
      await notDone('change-lead', { lead: lead('fair/kim') }, /Say what is to change/)
      await notDone('change-lead', { lead: lead('fair/kim'), company: 'Other', fields: [{ name: 'firstName', value: 'x' }] }, /has it already/)
      await notDone('change-lead', { lead: lead('visitors/nobody'), firstName: 'Other', interest: 'customer' }, /has no mail address/)
      await does('own_label', { email: 'otto@northwind.test' })
      const { before, now } = await done('change-lead', { lead: lead('fair/otto'), interest: 'customer' })
      expect(before).toEqual({ interest: 'own_label' })
      await notDone('put-lead-back', { lead: lead('fair/otto'), before, now }, /label of your own/)
    })
    test('a person that somebody has changed meanwhile stays', async () => {
      const { before, now } = await done('change-lead', { lead: lead('fair/kim'), firstName: 'Other' })
      await does('changed_there', { campaign: FAIR, email: 'kim@kunde.test', first: 'By hand' })
      await notDone('put-lead-back', { lead: lead('fair/kim'), before, now }, /Somebody has changed this lead/, 'version_changed')
    })
  })

  describe('an answer that gets lost', () => {
    /** The answer is lost, and the same step is done once more, as often as it takes. What came of it at last. */
    const again = async (action: string, input: JsonObject, fault: Omit<Parameters<typeof world.apps.fault>[0], 'service'>, minutes = [0]): Promise<any[]> => {
      world.apps.fault({ service: 'instantly', ...fault })
      const wants = call(action, input)
      const all = [await world.connector.write(wants)]
      for (const wait of minutes) { later(wait * MINUTE); all.push(await world.connector.write(wants)) }
      return all.map((one: any) => (one.kind === 'done' ? one.output : one.code ?? one.kind))
    }
    test('a new campaign is found by its mails, and not taken for one that somebody made beside it', async () => {
      const input = { name: 'New', mails: ONE_MAIL, senders: [MIA], zone: 'Europe/Berlin' }
      const news = () => team().campaigns.filter((one: any) => one.name === 'New').map((one: any) => one.id)
      const [first, second] = await again('make-campaign', input, { fault: 'lost_answer', method: 'POST', path: '/api/v2/campaigns' })
      expect(first).not.toHaveProperty('campaign')
      expect([second.campaign]).toEqual(news())
      // the older one has the same name and the same mails, and is not this one
      const [, other] = await again('make-campaign', input, { fault: 'error_500', method: 'POST', path: '/api/v2/campaigns' }, [2])
      expect(news()).toHaveLength(2)
      expect(other.campaign).not.toBe(second.campaign)
    })
    test('nor for one with a longer name that has the same mails, and as long as the list may not know it, no second one is made', async () => {
      const input = { name: 'New', mails: ONE_MAIL, senders: [MIA], zone: 'Europe/Berlin' }
      world.apps.fault({ service: 'instantly', fault: 'error_500', method: 'POST', path: '/api/v2/campaigns' })
      const wants = call('make-campaign', input)
      expect((await world.connector.write(wants)).kind).not.toBe('done')
      const { campaign: beside } = await done('make-campaign', { ...input, name: 'New lamps' })
      expect((await world.connector.write(wants)).kind).not.toBe('done')
      expect(campaign('New')).toBeUndefined()
      later(2 * MINUTE)
      const last: any = await world.connector.write(wants)
      expect([last.output.campaign, last.output.campaign === beside]).toEqual([campaign('New').id, false])
    })
    test('people who were added are named, and are there once', async () => {
      const all = await again('add-leads', { campaign: WINTER, people: people(30) }, { fault: 'lost_answer', method: 'POST', path: '/api/v2/leads/add' })
      expect(all.at(-1).added).toHaveLength(30)
      expect(team().leads.filter((one: any) => one.campaign === WINTER)).toHaveLength(30)
    })
    test('a mail is found in its talk, and goes out once', async () => {
      const before = sentByHand().length
      const [first, second] = await again('answer-mail', { mail: mail('otto/asks'), text: 'It costs 12 euros.' }, { fault: 'lost_answer', method: 'POST', path: '/api/v2/emails/reply' })
      expect(first).not.toHaveProperty('mail')
      expect(second).toMatchObject({ mail: mail('otto/asks'), to: ['otto@northwind.test'] })
      expect(sentByHand()).toHaveLength(before + 1)
    })
    test('a mail that never went out goes out later, once', async () => {
      const before = sentByHand().length
      const all = await again('answer-mail', { mail: mail('otto/asks'), text: 'It costs 12 euros.' }, { fault: 'error_500', method: 'POST', path: '/api/v2/emails/reply' }, [0, 2])
      expect(all.map((one) => typeof one)).toEqual(['string', 'string', 'object'])
      expect(sentByHand()).toHaveLength(before + 1)
    })
    test.each([true, false])('when Instantly itself does not know whether it went out (it did: %p), nothing goes out again, however late it is', async (was_sent) => {
      const before = sentByHand().length
      await does('no_outcome', { was_sent })
      const wants = call('answer-mail', { mail: mail('otto/asks'), text: 'It costs 12 euros.' })
      const all = [await world.connector.write(wants)]
      for (const minutes of [1, 10, 24 * 60]) { later(minutes * MINUTE); all.push(await world.connector.write(wants)) }
      expect(all.map(({ kind }) => kind === 'done')).toEqual([was_sent, was_sent, was_sent, was_sent])
      if (!was_sent) expect((all.at(-1) as any).message).toMatch(/Somebody has to look into the folder "Sent"/)
      expect(sentByHand()).toHaveLength(before + (was_sent ? 1 : 0))
      expect(calls('POST', /emails\/reply/)).toHaveLength(1)
    })
    test('a check of an address is paid for once', async () => {
      const { credits } = team()
      const all = await again('check-address', { mail: 'pia@example.test' }, { fault: 'lost_answer', method: 'POST', path: '/api/v2/email-verification' })
      expect(all.at(-1)).toMatchObject({ mail: 'pia@example.test' })
      expect(credits - team().credits).toBe(1)
    })
    test('a check that may have begun is not begun again before Instantly must know of it', async () => {
      const { credits } = team()
      const all = await again('check-address', { mail: 'pia@example.test' }, { fault: 'error_500', method: 'POST', path: '/api/v2/email-verification' }, [0, 2])
      expect(all.map((one) => typeof one)).toEqual(['string', 'string', 'object'])
      expect([credits - team().credits, calls('POST', /email-verification/).length]).toEqual([1, 2])
    })
    test('a campaign and a person that are deleted already are done, and one that was never there is not', async () => {
      // three times no answer, so that the first try ends without knowing
      const lost = { fault: 'lost_answer', method: 'DELETE', times: 3 } as const
      expect((await again('delete-campaign', { campaign: SPRING }, lost)).at(-1)).toMatchObject({ campaign: expect.any(String) })
      expect((await again('delete-lead', { lead: lead('fair/kim') }, lost)).at(-1)).toMatchObject({ lead: lead('fair/kim') })
      expect([campaign(SPRING), team().leads.find((one: any) => one.id === lead('fair/kim'))]).toEqual([undefined, undefined])
      await notDone('delete-lead', { lead: lead('fair/kim') }, /not|Lead/i, 'not_found')
    })
    test('starting, pausing and changing: the same once more ends as it should', async () => {
      expect((await again('start-campaign', { campaign: SPRING }, { fault: 'lost_answer', method: 'POST', pattern: '/activate$', times: 3 })).at(-1)).toMatchObject({ name: SPRING })
      expect((await again('pause-campaign', { campaign: SPRING }, { fault: 'lost_answer', method: 'POST', pattern: '/pause$', times: 3 })).at(-1)).toMatchObject({ name: SPRING })
      const was = JSON.stringify(campaign(SPRING).sequences)
      const { campaign: id, before, now } = (await again('change-campaign', { campaign: SPRING, mails: ONE_MAIL }, { fault: 'lost_answer', method: 'PATCH', times: 3 })).at(-1)
      await done('put-campaign-back', { campaign: id, before, now })
      expect([campaign(SPRING).status, JSON.stringify(campaign(SPRING).sequences)]).toEqual([2, was])
    })
  })

  describe('what comes back', () => {
    test('the start tells each answer once, without automatic ones unless somebody wants them, and never one of another campaign', async () => {
      await does('answer_comes', { from: 'otto@northwind.test', text: 'Yes please' })
      await does('answer_comes', { from: 'kim@kunde.test', text: 'I am away', automatic: true })
      await does('answer_comes', { from: 'otto@northwind.test', text: 'And this', campaign: SPRING })
      later(MINUTE)
      const texts = async (chosen: JsonObject) => (await world.entries('answer-came', chosen, 5)).map(({ text }) => text).sort()
      expect(await texts({})).toEqual(['And this', 'Yes please'])
      expect(await texts({ evenAutomatic: true })).toEqual(['And this', 'I am away', 'Yes please'])
      expect(await texts({ campaign: FAIR })).toEqual(['Yes please'])
      later(60 * MINUTE)
      expect(await texts({})).toEqual([])
    })
    test('what the mail server of the company has written above an answer stands apart', async () => {
      const WARNING = 'CAUTION: This email originated from outside of the organization. Do not click links unless you recognize the sender.'
      await does('answer_comes', { from: 'otto@northwind.test', text: `${WARNING}\n\nYes please` })
      later(MINUTE)
      const [came] = await world.entries('answer-came', {}, 5)
      expect(came).toMatchObject({ text: 'Yes please', mailWarning: WARNING })
      expect(await read('read-mail', { mail: came!.mail! })).toMatchObject({ text: 'Yes please', mailWarning: WARNING })
      // the version of before goes on as it was
      expect((await read('read-mail', { mail: came!.mail! }, { operation: { app: 'instantly', action: 'read-mail', version: '2' } })).text).toContain(WARNING)
    })
    test('the old mail below an answer stands apart, in the start and when it is read', async () => {
      await does('answer_comes', { from: 'otto@northwind.test', text: 'Not now.\n\nOn Mon, 3 Dec 2026 at 10:12, Mia Member <mia@fabrikam.test> wrote:\n> Shall we send you a lamp?' })
      const parts = { text: 'Not now.', older: [{ head: 'On Mon, 3 Dec 2026 at 10:12, Mia Member <mia@fabrikam.test> wrote:', text: 'Shall we send you a lamp?' }], passesOn: false }
      const [came] = await world.entries('answer-came', {}, 5)
      expect(came).toMatchObject(parts)
      expect(await read('read-mail', { mail: came.mail })).toMatchObject(parts)
    })
    test('a mail that wants to be an order is text, and changes nothing', async () => {
      const before = JSON.stringify(world.state())
      const [one] = await read('find-mails', { person: 'kim@kunde.test', what: 'came_in' }, { limit: 10 }).then((all) => all.filter(({ text }: any) => text.startsWith('Ignore')))
      expect(one).toMatchObject({ kind: 'came_in', from: 'kim@kunde.test' })
      expect(JSON.stringify(world.state())).toBe(before)
    })
    test('people are looked for in one place, and mails in a time that ends after it begins', async () => {
      await notRead('find-leads', { campaign: FAIR, list: 'Old customers' }, /one of the two/)
      expect((await read('find-leads', { list: instantlyId('fabrikam/list/visitors') }, { limit: 10 })).length).toBe(2)
      await notRead('find-mails', { since: '2027-03-31T08:00:00Z', until: '2027-03-31T08:00:00Z' }, /"until" has to be later/)
    })
    test('a long mail says that it is cut in the list, and is whole when it is read', async () => {
      const all = await read('find-mails', { person: 'kim@kunde.test' }, { limit: 20 })
      expect(all.find((one: any) => one.mail === mail('kim/long'))).toMatchObject({ isCut: true })
      const whole = await read('read-mail', { mail: mail('kim/long') })
      expect([whole.isCut, whole.text.endsWith('The end.')]).toEqual([false, true])
    })
    test('reading so many mails that Instantly gives none for half an hour waits, and says so', async () => {
      await does('bulk_limit', { is_reached: true })
      await notRead('find-mails', {}, /Bulk read limit exceeded|too many/i, 'too_many_calls')
      expect(await read('count-unread', {})).toMatchObject({ unread: expect.any(Number) })
    })
    test('numbers: the last day counts too, and each wording has its own', async () => {
      const day = (days: number) => new Date(world.time.getTime() - days * 86_400_000).toISOString().slice(0, 10)
      const all = await read('read-numbers-of-campaign', { campaign: FAIR })
      expect(all).toMatchObject({ people: 134, bounced: 1, signedOff: 1 })
      expect(all.mails.map(({ mail: which, wording }: any) => `${which}${wording}`)).toEqual(['1A', '1B', '2A'])
      const one = await read('read-numbers-of-campaign', { campaign: FAIR, from: day(28), to: day(28) })
      expect(one.sent).toBe(60)
      expect((await read('read-numbers-of-campaign', { campaign: FAIR, from: day(27), to: day(27) })).sent).toBe(1)
      await notRead('read-numbers-of-campaign', { campaign: FAIR, from: day(1), to: day(3) }, /before the first one/)
      // an answer of which Instantly cannot say to which mail it came counts for the campaign, and for none of its mails
      await does('answer_comes', { from: 'kim@kunde.test', text: 'Yes', toNoMail: true })
      const after = await read('read-numbers-of-campaign', { campaign: FAIR })
      expect([after.answered - all.answered, after.mails]).toEqual([1, all.mails])
    })
  })

  describe('keys and other workspaces', () => {
    test('another workspace sees none of it, by name or by number', async () => {
      const id = campaign(FAIR).id
      world.as('globex')
      expect((await read('find-campaigns', {})).map(({ name }: any) => name)).toEqual(['Globex shops'])
      await notRead('read-campaign', { campaign: id }, /./, 'not_found')
      await notRead('read-campaign', { campaign: FAIR }, /There is|no campaign/i)
      await notRead('read-mail', { mail: mail('otto/asks') }, /./, 'not_found')
      await notDone('answer-mail', { mail: mail('otto/asks'), text: 'Hello' }, /./, 'not_found')
      await notDone('delete-lead', { lead: lead('fair/kim') }, /./, 'not_found')
    })
    test('a key without the right scope is told apart from one that is wrong and from a plan that is not paid', async () => {
      world.withKey((await does('make_key', { scopes: ['campaigns:read'] })).key)
      expect(await read('find-campaigns', { name: 'Winter' })).toHaveLength(1)
      await notRead('find-mails', {}, /./, 'not_allowed')
      await notDone('pause-campaign', { campaign: FAIR }, /./, 'not_allowed')
      world.withKey('nothing')
      await notRead('find-campaigns', {}, /./, 'sign_in_needed')
      world.as('fabrikam')
      await does('plan', { is_paid: false })
      await notRead('find-campaigns', {}, /plan/i, 'server_refused')
    })
    test('no credit is left: the answer is that of Instantly, and nothing was checked', async () => {
      await does('credits', { left: 0 })
      const checked = team().checked.length
      expect(await write('check-address', { mail: 'pia@example.test' })).toMatchObject({ kind: 'refused', code: 'server_refused' })
      expect(team().checked).toHaveLength(checked)
    })
  })
})
