import type { Round } from '../round.ts'
import { always, has } from './help.ts'

const PAID = { unnamed: 'it asks what Apollo knows, and leaves nothing there', isUnseen: true } as const

/** A credit that is gone does not come back, and Apollo lets no program delete what is saved. So most of it lasts. */
export const apollo: Round = {
  asks: {
    domain: { title: { en: 'The domain of a company that the check may look up at Apollo. That costs five credits at most', de: 'Die Domain einer Firma, die die Prüfung bei Apollo nachschlagen darf. Das kostet höchstens fünf Credits' }, example: 'example.com', pattern: '^[^\\s@/]+\\.[a-z]{2,}$' },
    phone: { title: { en: 'Write "yes" when the check may look up a mobile phone too. That costs nine credits more', de: 'Schreiben Sie „yes“, wenn die Prüfung auch eine Handynummer nachschlagen darf. Das kostet neun Credits mehr' }, example: 'yes', pattern: '^yes$' },
    sequence: { title: { en: 'The name of a sequence. The check puts somebody made up into it, paused, and takes them out again. No mail goes out', de: 'Der Name einer Sequenz. Die Prüfung nimmt eine erfundene Person auf, angehalten, und nimmt sie wieder heraus. Es geht keine Mail hinaus' }, example: 'After the fair' },
    mailbox: { title: { en: 'The address of a mailbox that is connected with Apollo, for the same sequence', de: 'Die Adresse eines Postfachs, das mit Apollo verbunden ist, für dieselbe Sequenz' }, example: 'mia@example.com', pattern: '^\\S+@\\S+$' },
  },
  lasts: ['find-companies', 'enrich-company', 'enrich-person', 'enrich-many', 'make-contact', 'make-account', 'make-deal', 'make-task', 'write-down-call'],
  back: { 'add-to-sequence': ({ sequence, added }) => ['take-out-of-sequence', { sequence, contacts: added }] },
  async run({ given, read, make, change, start, choices, pick, part, refused, name, mail, day, at }) {
    await read('read-use', {}, { has: ({ credits }) => credits.length > 0 })
    await part(async () => {
      const [domain, phone] = [given('domain'), given('phone')]
      const people = await read('find-people', { domains: [domain] })
      const one = pick(people, (each: any) => each.hasMail, 'a person of this company whose mail address Apollo knows')
      await make('find-companies', { domains: [domain] }, { ...PAID, has: ({ companies }) => companies.some((each: any) => each.domain === domain) })
      const { company } = pick([await make('enrich-company', { domain }, { ...PAID, has: { isFound: true, domain } })], (one: any) => one.isFound, 'a company that Apollo knows')
      await read('find-people', { companies: [company], onlyWithMail: true })
      await make('enrich-person', { person: one.person }, { ...PAID, has: { isFound: true, person: one.person } })
      // the same person twice in one list is paid for once
      await make('enrich-many', { people: [{ person: one.person }, { person: one.person }] }, { ...PAID, has: ({ people: both, credits }) => credits <= 1 && both.length === 2 && both[1].wasPaidBefore })
      const { phoneRequest } = await make('enrich-person', { person: one.person, withMobilePhone: phone === 'yes' || phone }, { ...PAID, has: { isFound: true } })
      await read('read-mobile-phone', { phoneRequest: phoneRequest ?? pick([], always, 'a phone for which Apollo needs longer than three seconds') }, { within: '10m', has: { isReady: true } })
    })

    const [people, companies, deals] = [await choices('stage-of-person'), await choices('stage-of-company'), await choices('stage-of-deal')]
    await choices('list-of-people')
    await choices('list-of-companies')
    await choices('sequence')
    const first = (all: any) => pick(all, always, 'a stage').value

    const { account } = await make('make-account', { name: name('a company'), domain: `${mail('customer').split('@')[0]}.example.com`, stage: first(companies) })
    await read('read-company', { account }, { has: { name: name('a company') } })
    await change('change-account', { account, phone: '+49 228 0000001' })
    const { contact } = await make('make-contact', { firstName: name('a'), lastName: 'Customer', mail: mail('customer'), account, stage: first(people) })
    await read('read-person', { contact }, { has: { mail: mail('customer'), account } })
    await change('change-contact', { contact, title: 'Tester' })
    const { deal } = await make('make-deal', { name: name('a deal'), amount: '12.50', account, stage: first(deals), closesOn: day(5) })
    await read('read-deal', { deal }, { has: { name: name('a deal'), account } })
    await change('change-deal', { deal, amount: '13.50' })
    const { task } = await make('make-task', { contact, kind: 'other', dueAt: at(5 * 1_440), title: name('a task') })
    const { call } = await make('write-down-call', { contact, startedAt: at(-60), minutes: 1, note: name('a call') })

    await start('contact-made', {}, { contact }, { within: '2m' })
    await start('deal-changed', {}, { deal }, { within: '2m' })
    await read('find-saved-people', { words: mail('customer') }, { within: '2m', has: has('contact', contact) })
    await read('find-saved-companies', { name: name('a company') }, { within: '2m', has: has('account', account) })
    await read('find-deals', { words: name('a deal') }, { within: '2m', has: has('deal', deal) })
    await read('find-tasks', { contact }, { within: '2m', has: has('task', task) })
    await read('find-calls', { contact, from: day(-1), to: day(1) }, { within: '2m', has: has('call', call) })

    const wanted = given('sequence')
    const sequence = pick(await read('find-sequences', { name: wanted }), (one: any) => one.name === wanted, 'a sequence of this name').sequence
    await part(async () => {
      await make('add-to-sequence', { sequence, contacts: [contact], from: given('mailbox'), evenUnverified: true, isPaused: true }, { has: { added: [contact] }, unnamed: 'it names the person that the check has made' })
      await read('read-person', { contact }, { within: '1m', has: ({ sequences }) => sequences.some((one: any) => one.sequence === sequence) })
      await change('take-out-of-sequence', { sequence, contacts: [contact] })
    })
    await refused('read-deal', { deal: '000000000000000000000001' }, 'not_found')
  },
}
