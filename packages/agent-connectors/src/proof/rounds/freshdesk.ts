import type { Round } from '../round.ts'
import { always, customersFiles, has, neededFields } from './help.ts'

export const freshdesk: Round = {
  back: {
    'make-ticket': ({ ticket }) => ['delete-ticket', { ticket }],
    'make-customer': ({ customer }) => ['delete-customer', { customer }],
    'make-company': ({ company }) => ['delete-company', { company }],
  },
  ownNames: ['custom_fields'],
  async run(here) {
    const { read, make, change, start, fields, pick, part, name, mail } = here
    const [ticketFields, customerFields, companyFields] = [await fields('ticket'), await fields('contact'), await fields('company')]
    await read('find-colleagues', {})
    await read('list-groups', {})
    await read('find-prepared-answers', {})
    await part(async () => {
      const { article } = pick(await read('find-articles', { words: 'a' }), always, 'an article')
      await read('read-article', { article })
    })

    const { company } = await make('make-company', { name: name('a company'), about: 'Made by a check.', more: neededFields(companyFields, here) })
    await read('read-company', { company }, { has: { name: name('a company') } })
    await change('change-company', { company, note: 'Changed by a check.' })
    await read('find-companies', { name: name('a company') }, { within: '4m', has: has('company', company) })
    const { customer } = await make('make-customer', { name: name('a customer'), mail: mail('customer'), jobTitle: 'Tester', company, more: neededFields(customerFields, here) })
    await read('read-customer', { customer }, { has: { name: name('a customer'), mail: mail('customer') } })
    await change('change-customer', { customer, jobTitle: 'Head of tests' })
    await read('find-customers', { mail: mail('customer') }, { within: '4m', has: has('customer', customer) })
    await read('find-customers-by-name', { name: name('a customer') }, { within: '4m', has: has('customer', customer) })

    const { ticket } = await make('make-ticket', { customer: mail('customer'), subject: name('a ticket'), text: 'Please help.', priority: 'low', tags: [name('a tag').slice(0, 32)], more: neededFields(ticketFields, here) })
    await read('read-ticket', { ticket }, { has: { subject: name('a ticket'), priority: 'low' } })
    await change('change-ticket', { ticket, priority: 'high' })
    await read('read-ticket', { ticket }, { has: { priority: 'high' } })
    await change('write-note', { ticket, text: name('a note') })
    const { message } = await change('answer-customer', { ticket, text: name('an answer') })
    await read('read-conversation', { ticket }, { has: has('message', message) })
    await read('find-tickets-of-customer', { mail: mail('customer') }, { has: has('ticket', ticket) })
    await read('find-tickets', { priority: 'high' }, { limit: 100 })
    await read('read-files', { ticket }, { has: { files: (all: any[]) => all.length === 0 } })
    await part(async () => customersFiles(here, 'ticket', (await read('find-tickets', { madeSince: here.day(-60) }, { limit: 15 })).map((one: any) => one.ticket)))
    await start('ticket-made', {}, { ticket }, { within: '4m' })
    await start('ticket-changed', {}, { ticket }, { within: '4m' })
    await change('delete-ticket', { ticket })
    await change('restore-ticket', { ticket })
    await change('delete-customer', { customer })
    await change('restore-customer', { customer })
  },
}
