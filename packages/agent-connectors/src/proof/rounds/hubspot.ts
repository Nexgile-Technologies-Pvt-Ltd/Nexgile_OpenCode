import type { Round } from '../round.ts'
import { always, has, neededFields } from './help.ts'

export const hubspot: Round = {
  finds: { 'make-ticket': async ({ read, mark }) => (await read('find-tickets', { words: mark })).filter(({ subject }: any) => subject === mark).map(({ ticket }: any) => ({ ticket })) },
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
  },
  async run(here) {
    const { read, make, change, start, fields, pick, part, person, name, mail, at, mark } = here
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

    await start('contact-made', {}, { contact }, { within: '2m' })
    await start('deal-made', {}, { deal }, { within: '2m' })
    await start('deal-changed', {}, { deal }, { within: '2m' })
    await start('ticket-made', {}, { ticket }, { within: '2m' })
    await start('ticket-changed', {}, { ticket }, { within: '2m' })
    await read('find-contacts', { mail: mail('customer') }, { within: '2m', has: has('contact', contact) })
    await read('find-companies', { words: name('a company') }, { within: '2m', has: has('company', company) })
    await read('find-deals', { words: name('a deal') }, { within: '2m', has: has('deal', deal) })
    await read('find-tickets', { words: name('a ticket') }, { within: '2m', has: has('ticket', ticket) })

    await part(async () => {
      const words = { en: `Write a mail with the subject "${mark}" to your help desk address in HubSpot.`, de: `Schreiben Sie eine Mail mit dem Betreff „${mark}“ an die Adresse Ihres Helpdesks in HubSpot.` }
      const { ticket: of } = await person('make-ticket', { words })
      await read('read-conversation', { ticket: of }, { has: (all: unknown[]) => all.length > 0 })
      await change('answer-customer', { ticket: of, text: name('an answer'), user: pick(colleagues, (one: any) => one.user !== null, 'a colleague').user })
    })
  },
}
