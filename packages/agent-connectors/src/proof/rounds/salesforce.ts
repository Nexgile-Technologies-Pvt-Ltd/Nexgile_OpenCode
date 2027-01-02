import { about, type Round } from '../round.ts'
import { always, has, neededFields, ownField, TEXT } from './help.ts'

/** A mail of a customer needs a mailbox, so that start is only asked. */
export const salesforce: Round = {
  there: { 'ask-in-soql': { kinds: ['Contact'], question: 'SELECT Id, LastName FROM Contact LIMIT 5' } },
  back: {
    'make-case': (made) => ['delete-case', { case: made.case }],
    'make-contact': ({ contact }) => ['delete-contact', { contact }],
    'make-company': ({ company }) => ['delete-company', { company }],
    'make-lead': ({ lead }) => ['delete-lead', { lead }],
    // the lead goes by itself, as it was made
    'turn-lead-into-customer': ({ opportunity, contact, company }) => [...(opportunity ? [['delete-opportunity', { opportunity }] as const] : []), ['delete-contact', { contact }], ['delete-company', { company }]],
    'make-opportunity': ({ opportunity }) => ['delete-opportunity', { opportunity }],
    'copy-opportunity': ({ opportunity }) => ['delete-opportunity', { opportunity }],
    'make-record': ({ record }, { object }) => ['delete-record', { object, record }],
    'make-task': ({ task }) => ['delete-task', { task }],
    'write-down-call': ({ task }) => ['delete-task', { task }],
    'write-down-email': (made) => ['delete-written-email', { mail: made.mail }],
    'make-event': ({ event }) => ['delete-event', { event }],
    'make-note': ({ note }) => ['delete-note', { note }],
    'make-campaign': ({ campaign }) => ['delete-campaign', { campaign }],
  },
  async run(here) {
    const { read, make, change, start, fields, refused, pick, part, account, name, mail, day, at, file } = here
    const kinds = await read('list-kinds-of-record', {})
    await fields('kinds')
    const colleagues = await read('find-colleagues', {})
    const me = pick(colleagues, (one: any) => one.mail === account.name || one.name === account.name, 'the account of the connection among the colleagues').colleague
    const other = pick(colleagues, (one: any) => one.mail !== account.name && one.name !== account.name, 'a second colleague').colleague
    await read('list-queues', {})
    const { form } = pick(await read('list-forms', { object: 'Case' }), (one: any) => one.isUsual, 'a usual form for cases')

    const { company } = await make('make-company', { name: name('a company'), city: 'Köln', more: neededFields(await fields('Account'), here, ['Name']) })
    await read('read-company', { company }, { has: { name: name('a company') } })
    await change('change-company', { company, about: name('changed') })
    await read('find-companies', { name: name('a company') }, { has: has('company', company) })
    const { contact } = await make('make-contact', { firstName: 'Kim', lastName: name('a customer'), mail: mail('customer'), company, more: neededFields(await fields('Contact'), here, ['LastName']) })
    await read('read-contact', { contact }, { has: { lastName: name('a customer'), company } })
    await change('change-contact', { contact, jobTitle: name('changed') })
    await read('find-contacts', { mail: mail('customer') }, { has: has('contact', contact) })
    await start('contact-made', {}, { contact })
    await part(async () => {
      const second = await make('make-company', { name: name('a second company') })
      const { relation } = await change('join-contact-and-company', { contact, company: second.company, startsOn: day(0) })
      await read('list-relations', { contact }, { has: has('relation', relation) })
      await change('separate-contact-and-company', { relation })
    })

    const { opportunity } = await make('make-opportunity', { name: name('an opportunity'), company, amount: '1200', closesOn: day(30), stage: pick((await fields('Opportunity')).fields, (field: any) => field.name === 'StageName', 'the stage of an opportunity').choices[0]?.value, more: neededFields(await fields('Opportunity'), here, ['Name', 'StageName', 'CloseDate']) })
    await read('read-opportunity', { opportunity }, { has: { name: name('an opportunity'), company } })
    await change('change-opportunity', { opportunity, amount: '1300' })
    await read('find-opportunities', { name: name('an opportunity') }, { has: has('opportunity', opportunity) })
    await read('read-stage-history', { opportunity }, { has: (all: any[]) => all.length > 0 })
    await start('opportunity-made', {}, { opportunity })
    await start('opportunity-changed', {}, { opportunity })
    await part(async () => {
      const { priceBook } = pick(await read('list-price-books', {}), (one: any) => one.isStandard, 'a standard price book')
      const { product } = pick(await read('find-products', { priceBook }), (one: any) => one.price, 'a product that has a price')
      const { item } = await change('add-line-item', { opportunity, product, quantity: '2', priceBook })
      await read('list-line-items', { opportunity }, { has: has('item', item) })
      await change('change-line-item', { item, quantity: '3' }, { has: { quantity: '3', before: { quantity: '2' } } })
      const copy = await make('copy-opportunity', { opportunity, name: name('a copy of the opportunity'), closesOn: day(40) }, { has: { products: 1 } })
      await read('list-line-items', { opportunity: copy.opportunity }, { has: about([copy, item], (all: any[]) => all.length === 1) })
      await change('take-line-item-out', { item })
      await read('list-line-items', { opportunity }, { has: about(item, (all: any[]) => all.length === 0) })
    })

    const { lead } = await make('make-lead', { firstName: 'Lee', lastName: name('a lead'), companyName: name('a new company'), mail: mail('lead'), more: neededFields(await fields('Lead'), here, ['LastName', 'Company']) })
    await read('read-lead', { lead }, { has: { lastName: name('a lead'), isConverted: false } })
    await change('change-lead', { lead, about: name('changed') })
    await read('find-leads', { mail: mail('lead') }, { has: has('lead', lead) })
    await start('lead-made', {}, { lead })

    const { case: one } = await make('make-case', { subject: name('a case'), text: 'Please help.', customer: contact, form, more: neededFields(await fields('Case'), here) })
    await read('read-case', { case: one }, { has: { subject: name('a case'), customer: contact } })
    await change('change-case', { case: one, text: name('changed') })
    await part(async () => void (await change('change-case', { case: one, more: ownField(await fields('Case'), here, ({ name }) => name.endsWith('__c')) })))
    await read('find-cases', { customer: contact }, { has: has('case', one) })
    await start('case-made', {}, { case: one })
    await start('case-changed', {}, { case: one })
    await change('write-note-on-case', { case: one, text: name('a note') })
    await change('comment-for-customer', { case: one, text: name('a comment') })
    await part(async () => {
      await change('answer-case', { case: one, text: name('an answer'), subject: name('an answer') })
      await read('read-case-messages', { case: one }, { within: '1m', has: { messages: (all: any[]) => all.length > 0 } })
    })
    await part(async () => {
      await change('add-file', { record: one, content: file('Nexgile check.txt', TEXT, name('a file')), title: name('a file') })
      const put = pick(await read('list-files', { record: one }, { has: has('title', name('a file')) }), (one: any) => one.title === name('a file'), 'the file').file
      await read('read-file', { file: put }, { holds: name('a file') })
    })
    await start('mail-came', {}, null)
    // a check puts no two records together: nobody could take them apart again
    await start('records-merged', { object: 'Contact' }, null)

    const { task } = await make('make-task', { title: name('a task'), dueOn: day(3), about: one })
    await read('read-task', { task }, { has: { title: name('a task'), isDone: false } })
    await read('find-tasks', { about: one }, { has: has('task', task) })
    await change('change-task', { task, text: name('changed') })
    await change('finish-task', { task })
    await read('read-task', { task }, { has: { isDone: true } })
    const { event } = await make('make-event', { title: name('an event'), startsAt: at(1_440), endsAt: at(1_500), about: opportunity })
    await read('read-event', { event }, { has: { title: name('an event') } })
    await change('change-event', { event, place: 'Room 2' })
    await read('find-events', { about: opportunity }, { has: has('event', event) })
    const { note } = await make('make-note', { about: opportunity, title: name('a note'), text: 'First.' })
    await part(async () => {
      const before = await change('change-note', { note, text: 'Second.' })
      await read('read-note', { note }, { has: { text: 'Second.' } })
      await change('put-note-back', { note, title: before.title, page: before.page })
      await read('read-note', { note }, { has: { text: 'First.' } })
      await read('find-notes', { about: opportunity }, { has: has('note', note) })
    })
    await part(async () => void (await make('write-down-call', { title: name('a call'), calledOn: day(0), seconds: 60, person: contact, about: opportunity })))
    await part(async () => void (await make('write-down-email', { people: [contact], subject: name('a mail'), text: 'As we said.', at: at(-30), about: opportunity })))

    await part(async () => {
      const { campaign } = await make('make-campaign', { name: name('a campaign'), isActive: true, startsOn: day(0), endsOn: day(5) })
      await read('read-campaign', { campaign }, { has: { name: name('a campaign') } })
      await change('change-campaign', { campaign, about: name('changed') })
      await read('find-campaigns', { name: name('a campaign') }, { has: has('campaign', campaign) })
      await change('add-to-campaign', { campaign, people: [contact, lead] })
      const people = await read('list-people-in-campaign', { campaign }, { has: has('person', contact) })
      await change('change-state-in-campaign', { campaign, people: [contact], state: pick(people, always, 'somebody in the campaign').state })
      await change('take-out-of-campaign', { campaign, people: [contact, lead] })
    })
    await part(async () => {
      await change('send-email', { to: [contact], subject: name('a mail'), text: 'This is only a check.', about: opportunity }, { has: { sent: (all: any[]) => all.length === 1 } })
      const all = await read('list-email-templates', {})
      let ready: any = null
      for (const { template } of all.slice(0, 10)) {
        const read1 = await read('read-email-template', { template })
        if (read1.canBeSent === true) ready ??= template
      }
      await change('send-email-from-template', { template: ready ?? pick([], always, 'a template for mails that can be sent'), to: [contact], about: opportunity }, { has: { sent: (all: any[]) => all.length === 1 }, unnamed: 'the words of a template of the company, to a customer of the check' })
    })

    await part(async () => {
      const { report } = pick(await read('list-reports', {}), always, 'a report')
      await read('read-report-setup', { report }, { has: { report } })
      await read('run-report', { report, rows: 5 }, { within: '2m', has: { isReady: true } })
    })
    await part(async () => {
      const { dashboard } = pick(await read('list-dashboards', {}), always, 'a dashboard')
      await read('read-dashboard', { dashboard }, { has: { dashboard } })
    })
    await read('ask-in-soql', { kinds: ['Contact'], question: `SELECT Id, LastName FROM Contact WHERE Id = '${contact}'` }, { has: { rows: (all: any[]) => all.length === 1 } })
    await read('find-by-words', { words: name('a company') }, { within: '10m', has: has('record', company) })

    await part(async () => {
      const { handedOver } = await change('hand-over-records', { records: [{ record: opportunity, owner: other }] })
      await change('give-records-back', { handedOver })
      await read('read-opportunity', { opportunity }, { has: { owner: me } })
    })
    await change('assign-lead-by-rules', { leads: [lead] })
    await part(async () => {
      await read('find-customer-for-lead', { lead }, { has: { isConverted: false } })
      const turned = await make('turn-lead-into-customer', { lead, newCompany: true, newContact: true, opportunityName: name('a second opportunity') })
      await read('read-company', { company: turned.company }, { has: { name: name('a new company') } })
      await start('lead-became-customer', {}, { lead })
    })

    await part(async () => {
      const { object } = pick(kinds, (kind: any) => kind.isOwn, 'a kind of record that the company has added')
      const kind = await fields(object)
      const more = { ...neededFields(kind, here), ...ownField(kind, here, ({ type }) => type === 'text') }
      const { record } = await make('make-record', { object, more })
      await read('read-record', { object, record }, { has: { record } })
      await change('change-record', { object, record, more })
      await read('find-records', { object, madeSince: at(-60) }, { has: has('record', record) })
      await start('record-made', { object }, { record })
      await start('record-changed', { object }, { record })
    })
    const gone = await make('make-contact', { lastName: name('one that goes at once') })
    await change('delete-contact', { contact: gone.contact })
    await refused('read-contact', { contact: gone.contact }, 'not_found')
  },
}
