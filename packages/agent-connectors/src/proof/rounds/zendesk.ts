import type { Round } from '../round.ts'
import { always, customersFiles, has, neededFields } from './help.ts'

export const zendesk: Round = {
  there: {
    'find-customers': (_, { account }) => ({ name: account.name }),
    'read-customer': (_, { account }) => ({ person: account.id }),
    'find-articles': [{ words: 'a' }, { words: 'e' }],
    'find-macros': [{ words: 'a' }, { words: 'e' }],
    'try-macro': ({ ticket }, { any }) => ({ ticket, macro: any('macro') }),
  },
  back: { 'make-ticket': ({ ticket }) => ['delete-ticket', { ticket }] },
  async run(here) {
    const { account, read, make, change, start, fields, pick, part, name } = here
    const kind = await fields('ticket')
    await read('find-customers', { name: account.name })
    await read('read-customer', { person: account.id })
    await part(async () => {
      const { article } = pick(await read('find-articles', { words: 'a' }), always, 'an article')
      await read('read-article', { article })
    })

    // without a customer it belongs to the account itself, so nobody gets a mail
    const { ticket } = await make('make-ticket', { subject: name('a ticket'), text: 'Please help.', priority: 'low', kind: 'question', more: neededFields(kind, here) })
    await read('read-ticket', { ticket }, { has: { subject: name('a ticket'), priority: 'low' } })
    await change('change-ticket', { ticket, priority: 'high', status: 'pending' })
    await read('read-ticket', { ticket }, { has: { priority: 'high', status: 'pending' } })
    await change('write-note', { ticket, text: name('a note') })
    await change('answer-customer', { ticket, text: name('an answer') })
    await read('read-conversation', { ticket }, { has: (all: any[]) => all.some(({ text }) => text.includes(name('an answer'))) })
    await read('read-files', { ticket }, { has: { files: (all: any[]) => all.length === 0 } })
    await part(async () => customersFiles(here, 'ticket', (await read('find-tickets', { madeSince: here.at(-60 * 1_440) }, { limit: 15 })).map((one: any) => one.ticket)))
    await part(async () => {
      const macros: any[] = []
      const found = [...(await read('find-macros', { words: 'a' })), ...(await read('find-macros', { words: 'e' }))].map(({ macro }: any) => macro)
      for (const macro of [...new Set(found)].slice(0, 10)) macros.push({ macro, ...(await read('try-macro', { ticket, macro })) })
      const isAnswer = ({ text, isPublic }: any) => text !== undefined && isPublic !== false
      await change('answer-with-macro', { ticket, macro: pick(macros, isAnswer, 'a macro that answers').macro })
      await change('use-macro', { ticket, macro: pick(macros, (one) => !isAnswer(one), 'a macro that writes nothing').macro })
    })
    await start('ticket-made', {}, { ticket }, { within: '3m' })
    await start('ticket-changed', {}, { ticket }, { within: '3m' })
    await read('find-tickets', { words: name('a ticket') }, { within: '3m', has: has('ticket', ticket) })
  },
}
