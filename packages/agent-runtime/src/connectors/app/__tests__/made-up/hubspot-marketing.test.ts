/** Campaigns, marketing emails, lists and forms of HubSpot (ACT-7, #2141) against the made-up copy, which writes down to whom an email really went. */
import { describe, expect, test } from 'bun:test'
import { hubspotWorld } from './hubspot-world.ts'

const { world, listed, contact, people } = hubspotWorld()
const does = (command: string, input: Record<string, unknown> = {}): Promise<any> => world.apps.do('hubspot', command, input as never) as Promise<any>
const [EMAIL, CAMPAIGN, LIST] = ['60000000001', 'f0e1d2c3-b4a5-4968-8776-5a4b3c2d1e0f', '11']
const TEMPLATE = '@hubspot/email/dnd/welcome.html'
const [KIM, KIM2, UNA, OTTO] = ['kim@kunde.test', 'kim.kunde@northwind.test', "una.o'neill@oneill.test", 'otto@northwind.test']
const sent = () => (world.state().sent as Array<{ to: string; subject: string; email: string }>).map(({ to }) => to).sort()
const names = (shown: any): string[] => shown.parts.slice(1).map(({ to }: any) => to)
const left = (shown: any): Record<string, string> => Object.fromEntries(shown.leftOut.map(({ name, why }: any) => [name, why]))
const theirs = () => world.state().lists as Array<{ name: string; way: string; people: string[] }>

describe('sending', () => {
  test('goes to exactly the people whom somebody has seen, and the others are named with the reason', async () => {
    await does('consent', { email: OTTO, says: 'yes', kind: '1001' })
    await does('person', { email: UNA, bounced: true })
    const shown = await world.shown('send-marketing-email', { email: EMAIL })
    expect(shown).toMatchObject({ as: { name: 'Acme', handle: 'news@acme.test' }, people: 2, facts: [{ kind: 'goes_to', value: 'Newsletter' }, { kind: 'belongs_to', value: 'Frühjahr 2027' }] })
    expect(shown.parts[0]).toMatchObject({ title: 'Neue Drucker im April', text: 'Guten Tag,\n\nim April gibt es drei neue Drucker.' })
    expect(names(shown).sort()).toEqual([`Kim Kunde, ${KIM2}`, `Kim Kunde, ${KIM}`].sort())
    // a yes to another kind of mail is none to this one
    expect(left(shown)).toEqual({ [`Una O'Neill, ${UNA}`]: 'bounced', [`Otto Outside, ${OTTO}`]: 'no_consent', 'Percy 100%_*, percy@kunde.test': 'no_consent' })
    expect(await world.done('send-marketing-email', { email: EMAIL }, { agreed: shown })).toMatchObject({ email: EMAIL, state: 'sent', people: 2 })
    expect(sent()).toEqual([KIM2, KIM])
    // it went to a list of its own, so that nobody who came later can be in it
    expect(theirs().find(({ name }) => name.startsWith('Nexgile '))).toMatchObject({ way: 'MANUAL', people: [contact(KIM), contact(KIM2)].sort((a, b) => Number(a) - Number(b)) })
    await world.notDone('send-marketing-email', { email: EMAIL }, /has been sent/)
    await world.notDone('change-marketing-email', { email: EMAIL, subject: 'Neu' }, /has been sent/)
  })
  test.each([
    ['somebody has taken their yes back', () => does('consent', { email: KIM, says: 'no' }), /1 of the 3 people do not want it any more/],
    ['the address of somebody takes no mail any more', () => does('person', { email: KIM, bounced: true }), /1 of the 3 people/],
    ['the text is another one', () => world.done('change-marketing-email', { email: EMAIL, texts: [{ place: 'body', text: 'im April ist alles teurer.' }] }), /has changed the email since/],
    ['somebody is not there any more', () => world.done('delete-contact', { contact: contact(KIM) }), /./],
  ] as const)('goes to nobody when, after the yes, %s', async (_, happens, words) => {
    const agreed = await world.shown('send-marketing-email', { email: EMAIL })
    expect(agreed.people).toBe(3)
    await happens()
    const outcome: any = await world.write('send-marketing-email', { email: EMAIL }, { agreed })
    expect(outcome.kind).not.toBe('done')
    expect(outcome.message).toMatch(words)
    expect(sent()).toEqual([])
    expect(await world.read('read-marketing-email', { email: EMAIL })).toMatchObject({ state: 'draft', lists: [LIST] })
  })
  test('whoever came into the list after the yes gets nothing, and whoever left it still does: the yes was for these people', async () => {
    const agreed = await world.shown('send-marketing-email', { email: EMAIL })
    const [one] = await people(1)
    await does('list', { list: LIST, add: ['person-1@many.test'] })
    await does('consent', { email: 'person-1@many.test', says: 'yes' })
    expect(one).toBeTruthy()
    await world.done('send-marketing-email', { email: EMAIL }, { agreed })
    expect(sent()).toEqual([KIM2, KIM, UNA])
  })
  test('a list that changes while it is read counts everybody once', async () => {
    await people(600)
    for (let at = 1; at <= 600; at++) await does('consent', { email: `person-${at}@many.test`, says: 'yes' })
    // somebody leaves behind the first page, and another one comes
    await does('list', { list: LIST, take: [KIM], when: 'read' })
    const agreed = await world.shown('send-marketing-email', { email: EMAIL })
    expect(new Set(names(agreed)).size).toBe(agreed.people)
    const outcome: any = await world.write('send-marketing-email', { email: EMAIL }, { agreed })
    expect(outcome).toMatchObject({ kind: 'done', output: { people: agreed.people } })
    expect(sent()).toHaveLength(agreed.people)
    expect(new Set(sent()).size).toBe(agreed.people)
  })
  test('without consent it goes only when the step says so, and then whoever said no still gets nothing', async () => {
    await does('consent', { email: KIM, says: 'no' })
    await does('person', { email: KIM2, wants_none: true })
    const shown = await world.shown('send-marketing-email', { email: EMAIL, evenWithoutConsent: true })
    expect(names(shown)).toEqual(expect.arrayContaining([`Otto Outside, ${OTTO}`]))
    expect(left(shown)).toEqual({ [`Kim Kunde, ${KIM}`]: 'wants_none', [`Kim Kunde, ${KIM2}`]: 'wants_none' })
    await world.done('send-marketing-email', { email: EMAIL, evenWithoutConsent: true }, { agreed: shown })
    expect(sent()).toEqual([OTTO, 'percy@kunde.test', UNA])
  })
  test('nobody who can get it, nobody to whom it goes, and what only HubSpot can count, are said before anybody is asked', async () => {
    for (const email of [KIM, KIM2, UNA]) await does('consent', { email, says: 'no' })
    await world.notDone('send-marketing-email', { email: EMAIL }, /Nobody of the 5 people in these lists can get it/)
    await world.done('change-marketing-email', { email: EMAIL, leavesOutUnengaged: true })
    await world.notDone('send-marketing-email', { email: EMAIL }, /only HubSpot knows who that is.*"leavesOutUnengaged" is false/)
    await world.done('change-marketing-email', { email: EMAIL, leavesOutUnengaged: false, limitsFrequency: true })
    await world.notDone('send-marketing-email', { email: EMAIL }, /"limitsFrequency" is false/)
    await world.done('change-marketing-email', { email: EMAIL, limitsFrequency: false, lists: ['13'] , notLists: [] })
    await world.notDone('send-marketing-email', { email: EMAIL }, /Nobody is in these lists/)
    await world.notDone('send-marketing-email', { email: EMAIL, at: '2027-03-30T09:00:00Z' }, /"at" is over/)
  })
  test('an account in which no program can send gets its email back as it was', async () => {
    await does('publishing', { allowed: false })
    const before = await world.read('read-marketing-email', { email: EMAIL })
    const outcome: any = await world.write('send-marketing-email', { email: EMAIL })
    expect(outcome).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining('Marketing Hub Enterprise') })
    expect(sent()).toEqual([])
    const { changedAt: _, ...after } = await world.read('read-marketing-email', { email: EMAIL })
    expect(before).toMatchObject(after)
    expect(theirs().filter(({ name }) => name.startsWith('Nexgile '))).toEqual([])
  })
  test.each([['the list', 'POST', '/crm/lists/2026-09/'], ['the people in it', 'PUT', '/memberships/add'], ['the change of the email', 'PATCH', '/marketing/emails/2026-09/'], ['the sending', 'POST', '/publish'], ['what it reads behind it', 'GET', '/marketing/emails/2026-09/60000000001']] as const)('when the answer of %s is lost, everybody gets it once', async (_, method, path) => {
    const wants = world.call('send-marketing-email', { email: EMAIL }, { agreed: await world.shown('send-marketing-email', { email: EMAIL }) })
    world.apps.fault({ fault: 'lost_answer', service: 'hubspot', method, path, times: 3 })
    let outcome: any
    for (let tries = 0; tries < 12 && outcome?.kind !== 'done'; tries++) {
      outcome = await world.connector.write(wants)
      if (outcome.kind === 'not_known') { const found: any = await world.connector.findWrite!(wants).catch(() => null); if (found?.kind === 'found') outcome = { ...found, kind: 'done' } }
      world.later(30_000)
    }
    expect(outcome).toMatchObject({ kind: 'done' })
    expect(sent()).toEqual([KIM2, KIM, UNA])
    expect(theirs().filter(({ name }) => name.startsWith('Nexgile '))).toHaveLength(1)
  })
  test('for later it waits, and can be stopped until then', async () => {
    const at = '2027-04-01T07:00:00Z'
    expect(await world.done('send-marketing-email', { email: EMAIL, at })).toMatchObject({ state: 'planned', people: 3 })
    await world.notDone('change-marketing-email', { email: EMAIL, subject: 'Neu' }, /goes out by itself soon/)
    expect(await world.done('stop-marketing-email', { email: EMAIL })).toEqual({ email: EMAIL, state: 'draft' })
    world.later(48 * 3_600_000)
    expect(sent()).toEqual([])
    expect(await world.done('send-marketing-email', { email: EMAIL, at: '2027-04-03T07:00:00Z' })).toMatchObject({ state: 'planned' })
    world.later(48 * 3_600_000)
    expect(sent()).toHaveLength(3)
    await world.notDone('stop-marketing-email', { email: EMAIL }, /Nobody can call it back/)
  })
})

describe('writing one', () => {
  test('it is made from a template, changed text by text, copied, and taken away', async () => {
    const made = await world.done('make-marketing-email', { name: 'Newsletter Mai', subject: 'Im Mai', fromName: 'Acme', from: 'news@acme.test', lists: [LIST], subscription: '1002', campaign: CAMPAIGN, language: 'de', template: TEMPLATE })
    expect(made).toMatchObject({ name: 'Newsletter Mai', subject: 'Im Mai', state: 'draft', lists: [LIST], subscriptionName: 'Newsletter', campaignName: 'Frühjahr 2027' })
    expect(made.texts.length).toBeGreaterThan(0)
    const { place } = made.texts[0]
    const changed = await world.done('change-marketing-email', { email: made.email, subject: 'Der Mai', texts: [{ place, text: 'Guten Tag <Kim> & Co.,\nder Mai ist da.' }] })
    expect(changed.texts.find((one: any) => one.place === place).text).toBe('Guten Tag <Kim> & Co.,\nder Mai ist da.')
    await world.notDone('change-marketing-email', { email: made.email, texts: [{ place: 'nowhere', text: 'x' }] }, /no text "nowhere"/)
    const copy = await world.done('copy-marketing-email', { email: made.email, name: 'Newsletter Juni' })
    expect(copy).toMatchObject({ name: 'Newsletter Juni', subject: 'Der Mai', state: 'draft', copyOf: made.email })
    expect((await world.read('find-marketing-emails', { words: 'newsletter' })).map((one: any) => one.name)).toEqual(['Newsletter Juni', 'Newsletter Mai', 'Newsletter April'])
    expect(await world.read('find-marketing-emails', { campaign: CAMPAIGN, isOut: false })).toHaveLength(3)
    await world.done('delete-marketing-email', { email: copy.email })
    expect(await world.read('find-marketing-emails', { words: 'juni' })).toEqual([] as never)
  })
  test('a second version goes to a part of the people, and nobody gets both', async () => {
    for (const email of [OTTO, 'percy@kunde.test']) await does('consent', { email, says: 'yes' })
    const other = await world.done('make-test-version', { email: EMAIL, name: 'Newsletter April B', subject: 'Drei neue Drucker', share: 50, hours: 4, winsBy: 'clicks' })
    expect(other).toMatchObject({ isTestVersion: true, subject: 'Drei neue Drucker' })
    await world.notDone('make-test-version', { email: EMAIL, name: 'C', subject: 'x' }, /has a second version already/)
    const agreed = await world.shown('send-marketing-email', { email: EMAIL })
    expect(agreed.parts.slice(0, 2).map(({ title }: any) => title)).toEqual(['Neue Drucker im April', 'Drei neue Drucker'])
    expect(agreed.people).toBe(5)
    await world.done('send-marketing-email', { email: EMAIL }, { agreed })
    expect(sent()).toEqual([KIM2, KIM, OTTO, 'percy@kunde.test', UNA].sort())
  })
  test('a second version whose answer is lost is finished by the same try, and not taken for one of somebody else', async () => {
    const input = { email: EMAIL, name: 'Newsletter April B', subject: 'Drei neue Drucker', share: 50 }
    const { again } = await world.lost('make-test-version', input, { method: 'POST', path: '/ab-test/create-variation' })
    expect(await again()).toEqual({ kind: 'not_found', goesOn: true } as never)
    world.apps.fault({ fault: 'lost_answer', service: 'hubspot', method: 'POST', path: '/ab-test/create-variation' })
    await world.done('delete-marketing-email', { email: (await world.read('find-marketing-emails', { words: 'april b' }))[0].email })
    const { outcome } = await world.untilDone(world.call('make-test-version', input))
    expect(outcome).toMatchObject({ kind: 'done', output: { isTestVersion: true, subject: 'Drei neue Drucker' } })
  })
  test.each([
    ['make-marketing-email', { name: 'Newsletter Mai', subject: 'Im Mai', template: TEMPLATE }, 'POST'], ['copy-marketing-email', { email: EMAIL, name: 'Kopie' }, 'POST'],
    ['change-marketing-email', { email: EMAIL, subject: 'Neu', texts: [{ place: 'hello', text: 'Hallo,' }] }, 'PATCH'], ['delete-marketing-email', { email: EMAIL }, 'DELETE'],
  ] as const)('%s whose answer is lost is found', async (action, input, method) => {
    const { found } = await world.lost(action, input as never, { method })
    expect(found).toMatchObject({ kind: 'found' })
  })
  test('the numbers say what people did with it, and nothing is divided by zero', async () => {
    expect(await world.read('read-email-numbers', { email: EMAIL })).toMatchObject({ sent: 0, delivered: 0, openedPercent: null, bouncedPercent: null })
    await world.done('send-marketing-email', { email: EMAIL })
    await does('numbers', { email: EMAIL, sent: 1_000, delivered: 987, open: 412, click: 37, bounce: 13, unsubscribed: 2, spamreport: 1 })
    expect(await world.read('read-email-numbers', { email: EMAIL })).toMatchObject({ state: 'sent', sent: 1_000, delivered: 987, opened: 412, clicked: 37, bounced: 13, unsubscribed: 2, spam: 1, openedPercent: '41.7', clickedPercent: '3.7', bouncedPercent: '1.3' })
  })
})

describe('campaigns', () => {
  test('are made, found, changed and taken away', async () => {
    const made = await world.done('make-campaign', { name: 'Sommer 2027', startsOn: '2027-06-01', endsOn: '2027-08-31', state: 'planned', audience: 'Bestandskunden', notes: 'Mit Drucker', currency: 'EUR' })
    expect(made).toMatchObject({ name: 'Sommer 2027', startsOn: '2027-06-01', endsOn: '2027-08-31', state: 'planned', audience: 'Bestandskunden', currency: 'EUR' })
    expect(await world.done('change-campaign', { campaign: made.campaign, state: 'active', notes: null })).toMatchObject({ state: 'active', notes: null, audience: 'Bestandskunden' })
    expect((await world.read('find-campaigns', { words: '2027' })).map(({ name }: any) => name).sort()).toEqual(['Frühjahr 2027', 'Sommer 2027'])
    expect(await world.read('read-campaign', { campaign: CAMPAIGN })).toMatchObject({ name: 'Frühjahr 2027' })
    await world.done('delete-campaign', { campaign: made.campaign })
    expect(await world.read('find-campaigns', { words: 'sommer' })).toEqual([] as never)
    await world.notDone('make-campaign', { name: 'X', startsOn: '2027-06-02', endsOn: '2027-06-01' }, /ends before it begins/)
    await world.notDone('make-campaign', { name: 'X', currency: 'euro' }, /./)
  })
  test('the numbers of one, with its deals and what it brought in', async () => {
    expect(await world.read('read-campaign-numbers', { campaign: CAMPAIGN, since: '2027-03-01', until: '2027-03-31' })).toMatchObject({ campaign: CAMPAIGN, visits: expect.any(Number), contacts: expect.any(Number), currency: 'EUR' })
  })
  test('one that was made while its answer was lost is there once', async () => {
    expect((await world.lost('make-campaign', { name: 'Sommer' }, { method: 'POST' })).found).toMatchObject({ kind: 'found' })
    expect(listed('campaigns')).toHaveLength(2)
  })
})

describe('lists', () => {
  test('are found and read, and people are put in and taken out', async () => {
    expect(await world.read('find-lists', {})).toMatchObject([{ list: '11', name: 'Newsletter', way: 'by_hand', size: 5 }, { list: '12', way: 'by_rules' }, { list: '13', size: 0 }])
    expect(await world.read('find-lists', { words: 'mitarb' })).toMatchObject([{ list: '13' }])
    expect(await world.read('read-list', { list: '11' })).toHaveLength(5)
    const [kim, una] = [contact(KIM), contact(UNA)]
    expect(await world.done('add-to-list', { list: '13', records: [kim, una, kim, '99999999999'] })).toMatchObject({ added: [kim, una].sort((a, b) => Number(a) - Number(b)), notThere: ['99999999999'] })
    expect(await world.done('take-from-list', { list: '13', records: [kim, contact(OTTO)] })).toMatchObject({ taken: [kim] })
    expect(await world.read('read-list', { list: '13' })).toMatchObject([{ record: una }])
    await world.notDone('add-to-list', { list: '12', records: [kim] }, /rules/)
  })
  test('a thousand people go into a list with few requests', async () => {
    const ids = await people(1_000, '11')
    const answer = await world.done('add-to-list', { list: '13', records: ids })
    expect(answer.added).toHaveLength(1_000)
    expect(await world.read('read-list', { list: '13' }, { limit: 1_000 })).toHaveLength(1_000)
  })
})
