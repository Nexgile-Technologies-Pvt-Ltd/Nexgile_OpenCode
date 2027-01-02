import type { Round } from '../round.ts'
import { always, has, neededFields, ownField, TEXT } from './help.ts'

/** A new mail of a customer needs a mailbox, so that start is only asked. */
export const dynamics: Round = {
  back: {
    'make-case': (made) => ['delete-case', { case: made.case }],
    'make-contact': ({ contact }) => ['delete-contact', { contact }],
    'make-company': ({ company }) => ['delete-company', { company }],
    'make-opportunity': ({ opportunity }) => ['delete-opportunity', { opportunity }],
    'make-record': ({ record }, { object }) => ['delete-record', { object, record }],
    'make-task': ({ task }) => ['delete-task', { task }],
  },
  // the prefix of whoever has added the field: https://learn.microsoft.com/en-us/power-apps/developer/data-platform/customize-entity-metadata
  ownFields: /^(?!_[a-z]+_value)_?[a-z][a-z0-9]{1,7}_/,
  async run(here) {
    const { read, make, change, start, fields, refused, pick, part, name, mail, day, at, file } = here
    const kinds = await read('list-kinds-of-record', {})
    await fields('kinds')
    const { colleague } = pick(await read('find-colleagues', {}), always, 'a colleague')
    const queues = await read('list-queues', {})
    await read('list-teams', {})

    const { company } = await make('make-company', { name: name('a company'), city: 'Köln', employees: 3 })
    await read('read-company', { company }, { has: { name: name('a company'), employees: 3 } })
    await change('change-company', { company, employees: 4 })
    await read('find-companies', { name: name('a company') }, { has: has('company', company) })
    const { contact } = await make('make-contact', { firstName: 'Kim', lastName: name('a customer'), mail: mail('customer'), company })
    await read('read-contact', { contact }, { has: { lastName: name('a customer'), company } })
    await change('change-contact', { contact, jobTitle: name('changed') })
    await read('find-contacts', { mail: mail('customer') }, { has: has('contact', contact) })
    await start('contact-made', {}, { contact })

    const { opportunity } = await make('make-opportunity', { name: name('an opportunity'), company, amount: '1200', closesOn: day(30) })
    await read('read-opportunity', { opportunity }, { has: { name: name('an opportunity'), company, state: 'open' } })
    await change('change-opportunity', { opportunity, about: name('changed') })
    await read('find-opportunities', { name: name('an opportunity') }, { has: has('opportunity', opportunity) })
    await start('opportunity-made', {}, { opportunity })
    await change('close-opportunity', { opportunity, isWon: false, text: name('is over') })
    await read('read-opportunity', { opportunity }, { has: { state: 'lost' } })
    await start('opportunity-changed', {}, { opportunity })

    const { case: one } = await make('make-case', { subject: name('a case'), text: 'Please help.', customer: contact, more: neededFields(await fields('incidents'), here, ['title', 'customerid']) })
    await read('read-case-messages', { case: one })
    await read('read-case', { case: one }, { has: { subject: name('a case'), state: 'open' } })
    await change('change-case', { case: one, text: name('changed') })
    await part(async () => void (await change('change-case', { case: one, more: ownField(await fields('incidents'), here, ({ name }) => /^[a-z]+_/.test(name)) })))
    await read('find-cases', { words: name('a case') }, { within: '1m', has: has('case', one) })
    await start('case-made', {}, { case: one })
    await start('case-changed', {}, { case: one })
    await change('write-note', { record: one, text: name('a note') })
    await part(async () => {
      const { file: put } = await change('add-file', { record: one, content: file('Nexgile check.txt', TEXT, name('a file')) })
      await read('list-files', { record: one }, { has: has('file', put) })
      await read('read-file', { file: put }, { holds: name('a file') })
    })
    await part(async () => {
      const queue = pick(queues, (queue: any) => queue.mail, 'a queue with a mail address')
      await change('answer-case', { case: one, text: name('an answer'), subject: name('an answer'), from: queue.queue })
      await read('read-case-messages', { case: one }, { within: '1m', has: { messages: (all: any[]) => all.length > 0 } })
    })
    const { task } = await make('make-task', { title: name('a task'), dueAt: at(1_440), owner: colleague, record: one })
    await change('delete-task', { task })
    await change('resolve-case', { case: one, subject: name('is over') })
    await read('read-case', { case: one }, { has: { state: 'resolved' } })
    await start('mail-came', {}, null)
    // a check puts no two records together: nobody could take them apart again
    await start('records-merged', { object: 'contacts' }, null)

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
