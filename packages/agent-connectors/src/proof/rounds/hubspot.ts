import { about, type Here, type Round } from '../round.ts'
import { always, customersFiles, has, neededFields } from './help.ts'

type Ids = Readonly<Record<'contact' | 'company' | 'deal' | 'ticket', any>>

/** A product, its line in the deal, and a quote that the customer could read for a moment. */
async function offers({ read, make, change, choices, pick, part, name, day }: Here, { deal, contact, company }: Ids): Promise<void> {
  const { product } = await make('make-product', { name: name('a product'), price: '100.00', number: name('1') })
  await read('read-product', { product }, { has: { name: name('a product') } })
  await change('change-product', { product, about: name('changed') })
  await part(async () => {
    const { taxRate } = pick(await read('list-tax-rates', {}), (one: any) => one.isUsed, 'a tax rate')
    await choices('tax-rate', {}, { has: has('value', taxRate) })
    const { lineItem } = await make('make-line-item', { deal, product, name: name('a line'), quantity: '1', price: '100.00' })
    await change('change-line-item', { lineItem, quantity: '2', discountPercent: '10' })
    await read('read-line-item', { lineItem }, { has: { deal, net: (net: string) => Number(net) === 180 } })
    await change('change-line-item', { lineItem, taxRate })
    await read('read-line-item', { lineItem }, { has: { taxRate } })
    await read('find-line-items', { deal }, { has: has('lineItem', lineItem) })
    // an account without a tax rate has only lines like this one
    await make('make-line-item', { deal, product, name: name('a line without a tax'), quantity: '1', price: '20.00' })
  })
  await part(async () => {
    const templates = await read('list-quote-templates', {})
    const [first] = Array.isArray(templates) ? templates : []
    if (first) await choices('quote-template', {}, { has: has('value', first.template) })
    // whoever only clicks signs nothing, so nobody has to be named for it
    const { quote } = await make('make-quote-for-deal', { deal, title: name('a quote'), expiresOn: day(30), contacts: [contact], company, acceptedBy: 'clickwrap', ...(first && { template: first.template }) })
    await change('change-quote', { quote, comments: name('changed') })
    await read('read-quote', { quote }, { has: { deal, state: 'draft', lines: (all: any[]) => all.length === 2, net: (net: string) => Number(net) === 200, people: has('contact', contact) } })
    await change('share-quote', { quote })
    await read('read-quote', { quote }, { has: { state: 'shared', link: (link: string) => link.startsWith('https://') } })
    await change('take-quote-back', { quote })
    await read('find-quotes', { words: name('a quote') }, { within: '2m', has: has('quote', quote) })
  })
  await read('find-products', { words: name('a product') }, { within: '2m', has: has('product', product) })
}

/** A campaign, and an email for a list of our own with one person in it. It is planned for in five days and stopped at once, so nobody ever gets it. */
async function campaigns({ read, make, change, choices, pick, part, name, day, at }: Here, { contact }: Ids, sender: any): Promise<void> {
  const { list } = await make('make-list', { name: name('a list') })
  await part(async () => {
    await change('add-to-list', { list, records: [contact] })
    await read('read-list', { list }, { within: '1m', has: has('record', contact) })
    await read('find-lists', { words: name('a list') }, { within: '2m', has: has('list', list) })
    await choices('list', {}, { has: has('value', list) })
  })
  const { campaign } = await make('make-campaign', { name: name('a campaign'), startsOn: day(1), endsOn: day(8), state: 'planned' })
  await part(async () => {
    await change('change-campaign', { campaign, notes: name('changed') })
    await read('read-campaign', { campaign }, { has: { notes: name('changed') } })
    await read('find-campaigns', { words: name('a campaign') }, { within: '1m', has: has('campaign', campaign) })
    await read('read-campaign-numbers', { campaign })
    await choices('campaign', {}, { has: has('value', campaign) })
  })
  await part(async () => {
    // which kinds of mail there are says no program but an email that has one
    const { subscription } = pick(await read('find-marketing-emails', {}), (one: any) => one.subscription, 'a marketing email with a kind of mail')
    const { email, texts } = await make('make-marketing-email', { name: name('an email'), subject: name('a subject'), fromName: 'Nexgile check', from: sender, lists: [list], leavesOutUnengaged: false, limitsFrequency: false, template: '@hubspot/email/dnd/welcome.html' })
    await change('change-marketing-email', { email, subject: name('another subject') })
    await part(async () => {
      const { place } = pick(texts, always, 'a text in this email')
      await change('change-marketing-email', { email, texts: [{ place, text: name('a text') }] })
      await read('read-marketing-email', { email }, { has: { subject: name('another subject'), texts: (all: any[]) => all.some((one) => one.place === place && one.text.includes(name('a text'))) } })
    })
    await read('find-marketing-emails', { words: name('an email') }, { within: '1m', has: has('email', email) })
    await read('read-email-numbers', { email }, { has: { sent: 0 } })
    await part(async () => {
      const copy = await make('copy-marketing-email', { email, name: name('a copy') })
      const { email: version } = await make('make-test-version', { email: copy.email, name: name('a second version'), subject: name('a third subject') })
      await read('read-marketing-email', { email: copy.email }, { has: { testVersion: version } })
    })
    await part(async () => {
      await change('change-marketing-email', { email, subscription })
      const planned = await change('send-marketing-email', { email, at: at(5 * 1_440), evenWithoutConsent: true }, { elseMissing: 'somebody who may get marketing emails' })
      await change('stop-marketing-email', { email: planned.email })
    })
  })
  await change('take-from-list', { list, records: [contact] })
}

/** Records of any kind, one by one and many at once, and how they belong together. */
async function records({ read, make, change, before, start, choices, part, name, mail }: Here, { contact }: Ids): Promise<void> {
  const object = 'companies'
  const own = (title: string) => [{ field: 'name', is: 'same', value: name(title) }]
  await choices('kind', {}, { has: has('value', object) })
  await read('list-kinds-of-object', {}, { has: has('object', object) })
  await before('records-joined', { object: 'contacts', toObject: object })
  const { record } = await make('make-object', { object, more: { name: name('a record') } })
  await change('change-object', { object, record, more: { name: name('a record, changed') } })
  await read('read-object', { object, record }, { has: { name: name('a record, changed') } })
  await start('record-made', { object, conditions: own('a record, changed') }, { record }, { within: '2m' })
  await start('record-changed', { object, conditions: own('a record, changed') }, { record }, { within: '2m' })
  await read('find-objects', { object, conditions: own('a record, changed') }, { within: '2m', has: has('record', record) })
  await part(async () => {
    await read('list-kinds-of-join', { object: 'contacts', toObject: object }, { has: (all: any[]) => all.length > 0 })
    await change('join-records', { object: 'contacts', record: contact, toObject: object, toRecord: record })
    await read('list-joined-records', { object: 'contacts', record: contact, toObject: object }, { within: '1m', has: has('record', record) })
    await start('records-joined', { object: 'contacts', toObject: object }, { record: contact, toRecord: record }, { within: '2m' })
    await change('take-records-apart', { object: 'contacts', record: contact, toObject: object, toRecord: record })
  })
  await part(async () => {
    const { records: made } = await make('make-many', { object, records: ['one of two', 'the other one'].map((title) => ({ values: [{ field: 'name', value: name(title) }] })) })
    await change('change-many', { object, records: [0, 1].map((at) => ({ record: made[at], values: [{ field: 'name', value: name('one of both, changed') }] })) })
    await read('read-many', { object, records: [made[0], made[1]] }, { has: (all: any[]) => all.length === 2 && all.every((one) => one.isThere && one.name === name('one of both, changed')) })
  })
  await read('read-many', { object: 'contacts', by: 'email', records: [mail('customer')] }, { has: has('record', contact) })
}

/** What was and what is to do with a customer, and somebody who wants to be forgotten. */
async function events({ read, make, change, gone, part, name, mail, at }: Here, { contact }: Ids): Promise<void> {
  const done = [
    ['call', await make('write-down-call', { contact, title: name('a call'), at: at(-120), minutes: 5 }), 'a call'],
    ['meeting', await make('write-down-meeting', { contact, title: name('a meeting'), at: at(-90), endsAt: at(-60), outcome: 'took_place' }), 'a meeting'],
    ['email', await make('write-down-email', { contact, title: name('an email that was sent'), text: 'Hello', at: at(-60) }), 'an email that was sent'],
    ['task', await make('make-task', { contact, title: name('a task'), at: at(1_440) }), 'a task'],
  ] as const
  for (const [kind, { event }, title] of done) await read('read-event', { kind, event }, { has: { title: name(title), contacts: (all: string[]) => all.includes(contact) } })
  const [, , , [kind, { event }]] = done
  await change('change-event', { kind, event, isDone: true })
  await read('find-events', { contact, kinds: ['task'] }, { within: '1m', has: about(event, (all: any[]) => all.some((one) => one.event === event && one.isDone === true)) })
  await read('find-feedback', { contact }, { has: (all: any[]) => all.length === 0 })
  await part(async () => {
    const second = await make('make-contact', { mail: mail('forgotten'), firstName: 'Kim', lastName: name('somebody to forget') })
    await change('forget-person', { contact: second.contact })
    await gone(second)
  })
}

/** A field and a stage of our own. */
async function setup({ read, make, change, choices, name, mark }: Here, pipeline: any, after: any): Promise<void> {
  const { field } = await make('make-field', { object: 'companies', title: name('a field'), type: 'choice', choices: [{ value: 'one', title: 'One' }] })
  await change('change-field', { object: 'companies', field, addChoices: [{ value: 'two', title: 'Two' }] })
  await read('list-fields', { object: 'companies', words: mark }, { has: about(field, (all: any[]) => all.some((one) => one.field === field && one.choices.length === 2)) })
  const { stage } = await make('make-stage', { object: 'deals', pipeline, title: name('a stage'), percent: '50', after })
  await change('change-stage', { object: 'deals', pipeline, stage, title: name('a stage, changed') })
  await read('list-pipelines', { object: 'deals' }, { has: about(stage, (all: any[]) => all.some(({ stages }) => stages.some((one: any) => one.stage === stage && one.title === name('a stage, changed')))) })
  await choices('pipeline', { kind: 'deals' }, { has: has('value', pipeline) })
  await choices('stage', { kind: 'deals', pipeline }, { has: has('value', stage) })
}

const [TITLE, ID] = [{ type: 'string', maxLength: 200 }, { type: 'string', maxLength: 30 }] as const
/** Whoever fills in a form at our word does it with this address. */
const formMail = (mark: string): string => `${mark.toLowerCase().replaceAll(' ', '-')}-form@example.com`

export const hubspot: Round = {
  finds: {
    // a form that somebody sends in makes a contact
    'make-contact': async ({ read, mark }) => (await read('find-contacts', { mail: formMail(mark) })).map(({ contact, mail }: any) => ({ contact, mail })),
    'make-ticket': async ({ read, mark }) => (await read('find-tickets', { words: mark })).filter(({ subject }: any) => subject === mark).map(({ ticket }: any) => ({ ticket })),
  },
  there: { 'read-many': ({ contact }) => ({ object: 'contacts', records: contact && [contact] }) },
  tidies: {
    // https://developers.hubspot.com/docs/api-reference/latest/crm/lists/guide
    'make-list': {
      right: 'crm.lists.write', input: { type: 'object', properties: { name: TITLE }, required: ['name'] }, output: { type: 'object', properties: { list: ID }, required: ['list'] },
      request: { method: 'POST', path: '/crm/lists/2026-09', body: { name: '${input.name}', objectTypeId: '0-1', processingType: 'MANUAL' } }, answer: { fields: { list: 'list.listId' } },
    },
    'delete-list': { right: 'crm.lists.write', input: { type: 'object', properties: { list: ID }, required: ['list'] }, request: { method: 'DELETE', path: '/crm/lists/2026-09/{list}' } },
  },
  back: {
    'make-contact': ({ contact }) => ['delete-contact', { contact }],
    'make-company': ({ company }) => ['delete-company', { company }],
    'make-deal': ({ deal }) => ['delete-deal', { deal }],
    'make-ticket': ({ ticket }) => ['delete-ticket', { ticket }],
    // a note stays when its record goes
    'write-note-on-contact': ({ note }) => ['delete-note', { note }],
    'write-note-on-company': ({ note }) => ['delete-note', { note }],
    'write-note-on-deal': ({ note }) => ['delete-note', { note }],
    'write-note-on-ticket': ({ note }) => ['delete-note', { note }],
    'make-product': ({ product }) => ['archive-product', { product }],
    'make-line-item': ({ lineItem }) => ['archive-line-item', { lineItem }],
    'make-quote-for-deal': ({ quote }) => ['archive-quote', { quote }],
    'make-list': ({ list }) => ['delete-list', { list }],
    'make-campaign': ({ campaign }) => ['delete-campaign', { campaign }],
    'make-marketing-email': ({ email }) => ['delete-marketing-email', { email }],
    'copy-marketing-email': ({ email }) => ['delete-marketing-email', { email }],
    'make-test-version': ({ email }) => ['delete-marketing-email', { email }],
    'make-object': ({ record }, { object }) => ['archive-object', { object, record }],
    'make-many': ({ records }, { object }) => ['archive-many', { object, records }],
    'write-down-call': ({ kind, event }) => ['delete-event', { kind, event }],
    'write-down-meeting': ({ kind, event }) => ['delete-event', { kind, event }],
    'write-down-email': ({ kind, event }) => ['delete-event', { kind, event }],
    'make-task': ({ kind, event }) => ['delete-event', { kind, event }],
    'make-field': ({ field }, { object }) => ['delete-field', { object, field }],
    'make-stage': ({ pipeline, stage }, { object }) => ['delete-stage', { object, pipeline, stage }],
  },
  async run(here) {
    const { read, make, change, start, choices, fields, pick, part, person, name, mail, at, mark } = here
    const [contacts, companies, deals, tickets] = [await fields('contacts'), await fields('companies'), await fields('deals'), await fields('tickets')]
    const colleagues = await read('find-colleagues', {})
    const { stage: dealStage, pipeline: deals1 } = pick(await read('list-deal-stages', {}), (one: any) => !one.isClosed, 'a stage of a deal')
    const { stage: ticketStage, pipeline: tickets1 } = pick(await read('list-ticket-stages', {}), (one: any) => !one.isClosed, 'a stage of a ticket')

    const { company } = await make('make-company', { name: name('a company'), city: 'Testville', more: neededFields(companies, here) })
    await read('read-company', { company }, { has: { name: name('a company') } })
    await change('change-company', { company, about: 'Changed by a check.' })
    const { contact } = await make('make-contact', { mail: mail('customer'), firstName: name('a'), lastName: 'Customer', company, more: neededFields(contacts, here) })
    await read('read-contact', { contact }, { has: { mail: mail('customer') } })
    await change('change-contact', { contact, jobTitle: 'Tester' })
    const { deal } = await make('make-deal', { name: name('a deal'), amount: '12.50', stage: dealStage, pipeline: deals1, closesAt: at(5 * 1_440), contact, more: neededFields(deals, here) })
    await read('read-deal', { deal }, { has: { name: name('a deal'), stage: dealStage } })
    await change('change-deal', { deal, amount: '13.50' })
    const { ticket } = await make('make-ticket', { subject: name('a ticket'), text: 'Please help.', stage: ticketStage, pipeline: tickets1, contact, more: neededFields(tickets, here) })
    await read('read-ticket', { ticket }, { has: { subject: name('a ticket') } })
    await change('change-ticket', { ticket, text: 'Please help soon.' })

    for (const [kind, id] of [['contact', contact], ['company', company], ['deal', deal], ['ticket', ticket]] as const) {
      const { note } = await make(`write-note-on-${kind}`, { [kind]: id, text: name(`a note on a ${kind}`) })
      await read(`read-notes-of-${kind}`, { [kind]: id }, { within: '1m', has: has('note', note) })
    }
    const second = await make('write-note-on-ticket', { ticket, text: name('a second note') })
    await change('delete-note', { note: second.note })

    const ids: Ids = { contact, company, deal, ticket }
    await part(() => events(here, ids))
    await part(() => records(here, ids))
    await part(() => offers(here, ids))
    await part(() => campaigns(here, ids, pick(colleagues, (one: any) => one.mail, 'a colleague').mail))
    await part(() => setup(here, deals1, dealStage))

    await start('contact-made', {}, { contact }, { within: '2m' })
    await start('deal-made', {}, { deal }, { within: '2m' })
    await start('deal-changed', {}, { deal }, { within: '2m' })
    await start('ticket-made', {}, { ticket }, { within: '2m' })
    await start('ticket-changed', {}, { ticket }, { within: '2m' })
    // a check puts no two records together: nobody could take them apart again
    await start('records-merged', { object: 'contacts' }, null)
    await read('find-contacts', { mail: mail('customer') }, { within: '2m', has: has('contact', contact) })
    await read('find-companies', { words: name('a company') }, { within: '2m', has: has('company', company) })
    await read('find-deals', { words: name('a deal') }, { within: '2m', has: has('deal', deal) })
    await read('find-tickets', { words: name('a ticket') }, { within: '2m', has: has('ticket', ticket) })

    await part(async () => {
      const words = { en: `Write a mail with the subject "${mark}" and a picture in its text to your help desk address in HubSpot.`, de: `Schreiben Sie eine Mail mit dem Betreff „${mark}“ und einem Bild im Text an die Adresse Ihres Helpdesks in HubSpot.` }
      const { ticket: of } = await person('make-ticket', { words })
      await read('read-conversation', { ticket: of }, { has: (all: unknown[]) => all.length > 0 })
      await part(() => customersFiles(here, 'ticket', [of]))
      await change('answer-customer', { ticket: of, text: name('an answer'), user: pick(colleagues, (one: any) => one.user !== null, 'a colleague').user })
    })
    await part(async () => {
      const { form, name: title } = pick(await read('list-forms', {}), (one: any) => one.fields.some(({ field }: any) => field === 'email'), 'a form with a mail address')
      await choices('form', {}, { has: has('value', form) })
      const words = { en: `Open the form "${title}" of HubSpot on your website, and send it in with the mail address ${formMail(mark)}.`, de: `Öffnen Sie das Formular „${title}“ von HubSpot auf Ihrer Website und senden Sie es mit der Mailadresse ${formMail(mark)} ab.` }
      const { mail: by } = await person('make-contact', { words })
      await start('form-sent-in', { form }, { mail: by }, { within: '2m' })
    })
  },
}
