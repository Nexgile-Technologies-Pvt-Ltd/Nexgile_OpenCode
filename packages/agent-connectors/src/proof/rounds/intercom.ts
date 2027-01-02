import type { Round } from '../round.ts'
import { always, customersFiles, has, neededFields, ownField } from './help.ts'

/** Only a customer begins a conversation. So a person writes one before, as a visitor of their own page. */
export const intercom: Round = {
  there: { 'find-articles': [{ words: 'a' }, { words: 'e' }] },
  back: {
    'make-ticket': ({ ticket }) => ['delete-ticket', { ticket }],
    'make-customer': ({ customer }) => ['delete-customer', { customer }],
    'make-company': ({ company }) => ['delete-company', { company }],
  },
  finds: { conversation: async ({ read, mark }) => (await read('find-conversations', { words: mark })).map(({ conversation }: any) => ({ conversation })) },
  ownNames: ['custom_attributes', 'ticket_attributes'],
  async run(here) {
    const { read, make, change, start, fields, person, pick, part, name, mail, mark } = here
    await fields('kinds')
    const colleagues = await read('list-colleagues', {})
    const { colleague } = pick(colleagues, always, 'a colleague')
    await read('list-teams', {})
    await read('find-prepared-answers', {})
    await part(async () => {
      const { article } = pick(await read('find-articles', { words: 'a' }), always, 'an article')
      await read('read-article', { article })
    })

    const ourNumber = name('a company')
    const { company } = await make('make-company', { ourNumber, name: name('a company'), industry: 'Tests', employees: 3 })
    await read('read-company', { company }, { has: { name: name('a company'), employees: 3 } })
    await change('change-company', { company, employees: 4 })
    await read('read-company-by-our-number', { ourNumber }, { has: { employees: 4 } })
    const { customer } = await make('make-customer', { name: name('a customer'), mail: mail('customer') })
    await read('read-customer', { customer }, { has: { name: name('a customer') } })
    await change('change-customer', { customer, name: name('a customer, changed') })
    await change('add-customer-to-company', { customer, company })
    await read('find-companies', { name: name('a company') }, { within: '2m', has: has('company', company) })
    await change('take-customer-from-company', { customer, company })
    await read('find-customers', { mail: mail('customer') }, { within: '2m', has: has('customer', customer) })

    await part(async () => {
      const { type } = pick(await read('list-ticket-types', {}), (one: any) => one.for === 'customer' && one.isArchived !== true, 'a kind of ticket for customers')
      const kind = await fields(type)
      const { ticket } = await make('make-ticket', { type, title: name('a ticket'), text: 'Please help.', customer, more: neededFields(kind, here) })
      await read('read-ticket', { ticket, type }, { has: { title: name('a ticket') } })
      await change('change-ticket', { ticket, type, title: name('a ticket, changed'), colleague })
      await change('write-note-to-ticket', { ticket, text: name('a note'), colleague })
      await change('answer-ticket', { ticket, text: name('an answer'), colleague })
      await read('read-ticket-files', { ticket }, { has: { files: (all: any[]) => all.length === 0 } })
      await start('ticket-made', { type }, { ticket }, { within: '2m' })
      await start('ticket-changed', { type }, { ticket }, { within: '2m' })
      await read('find-tickets', { title: name('a ticket'), type }, { within: '2m', has: has('ticket', ticket) })
    })

    const words = { en: `Write "${mark}" to your company as a visitor, in the messenger of Intercom, and send a picture with it.`, de: `Schreiben Sie Ihrer Firma als Besucher „${mark}“, im Messenger von Intercom, und schicken Sie ein Bild mit.` }
    const { conversation } = await person('conversation', { words })
    await read('read-conversation', { conversation })
    await part(() => customersFiles(here, 'conversation', [conversation]))
    await change('write-note', { conversation, text: name('a note'), colleague })
    await change('answer-customer', { conversation, text: name('an answer'), colleague })
    await change('assign-conversation', { conversation, assignee: colleague, colleague })
    await part(async () => {
      const { tag } = pick(await read('list-tags', {}), always, 'a tag')
      await change('tag-conversation', { conversation, tag, colleague })
      await change('untag-conversation', { conversation, tag, colleague })
    })
    await change('change-conversation', { conversation, more: ownField(await fields('conversation'), here) })
    await change('close-conversation', { conversation, colleague })
    await change('open-conversation', { conversation, colleague })
    await start('conversation-made', {}, { conversation }, { within: '2m' })
    await start('conversation-changed', {}, { conversation }, { within: '2m' })
  },
}
