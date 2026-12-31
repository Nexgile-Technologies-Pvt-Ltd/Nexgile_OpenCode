import type { Round } from '../round.ts'
import { has } from './help.ts'

/** One mail goes out, to the address that the person has named and reads. Everybody else in the campaign is made up, and is taken out before it starts. */
export const instantly: Round = {
  asks: {
    sender: { title: { en: 'The address of a mailbox that is connected with Instantly', de: 'Die Adresse eines Postfachs, das mit Instantly verbunden ist' }, example: 'mia@example.com', pattern: '^\\S+@\\S+$' },
    reader: { title: { en: 'Another address of yours. It gets one mail from this mailbox, which you answer', de: 'Eine andere Adresse von Ihnen. Sie bekommt eine Mail aus diesem Postfach, die Sie beantworten' }, example: 'me@example.org', pattern: '^\\S+@\\S+$' },
    credit: { title: { en: 'Write "yes" when the check may have this second address checked too. That costs one credit', de: 'Schreiben Sie „yes“, wenn die Prüfung diese zweite Adresse auch prüfen lassen darf. Das kostet einen Credit' }, example: 'yes', pattern: '^yes$' },
  },
  // a person has a mail address, which is called the same
  there: { 'read-mail': ({ mail }) => (/^[0-9a-f-]{36}$/.test(String(mail)) ? { mail } : null) },
  lasts: ['answer-mail', 'check-address'],
  back: {
    'make-campaign': ({ campaign }) => ['delete-campaign', { campaign }],
    // no program deletes a mail
    answer: () => null,
  },
  finds: {
    answer: async ({ read, mark }) => (await read('find-mails', { what: 'came_in' })).filter((one: any) => one.subject.includes(mark) || one.text.includes(mark)),
  },
  async run({ given, read, make, change, person, start, choices, refused, part, name, mail, mark, day }) {
    const sender = given('sender')
    await read('list-senders', { words: sender }, { has: has('sender', sender) })
    await choices('campaign')
    await choices('list')
    await choices('sender')
    await read('find-lead-lists', {})
    await read('count-unread', {}, { has: ({ unread }) => unread >= 0 })

    const mails = [{ subject: name('a mail to {{firstName}}'), text: 'Hello {{firstName}},\n\nplease answer this mail & write <anything> you like.' }, { text: 'This one never goes out.', after: 5 }]
    const { campaign } = await make('make-campaign', { name: name('a campaign'), mails, senders: [sender], days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'], from: '00:00', to: '23:59', zone: 'Europe/Berlin' })
    await read('read-campaign', { campaign }, { has: { name: name('a campaign'), state: 'draft', mails: [{ text: mails[0]!.text }, { text: mails[1]!.text, after: 5, afterIn: 'days' }], senders: [sender], when: [{ from: '00:00', to: '23:59', zone: 'Europe/Berlin' }] } })
    const { before, now } = await change('change-campaign', { campaign, mailsADay: 7, lastDay: day(30) })
    await read('read-campaign', { campaign }, { has: { mailsADay: 7, lastDay: day(30) } })
    await change('put-campaign-back', { campaign, before, now })
    await read('find-campaigns', { name: mark }, { within: '1m', has: has('campaign', campaign) })

    const { added } = await change('add-leads', { campaign, people: [{ mail: mail('customer'), firstName: 'A customer', company: name('a company'), fields: [{ name: 'lamp', value: 'Desk' }] }] })
    const [{ lead }] = added
    await read('find-leads', { campaign }, { within: '1m', has: has('lead', lead) })
    const changed = await change('change-lead', { lead, title: 'Tester', fields: [{ name: 'lamp', value: 'Floor' }], interest: 'interested' })
    await change('put-lead-back', { lead, before: changed.before, now: changed.now })
    // from here on nobody is in it but the person who sits there
    await change('delete-lead', { lead })

    await part(async () => {
      const reader = given('reader')
      await change('add-leads', { campaign, people: [{ mail: reader, firstName: 'You' }], evenInOthers: true })
      await change('start-campaign', { campaign })
      const { mail: came } = await person('answer', {
        words: { en: `Instantly sends a mail with the subject "${mark} …" to your second address within a few minutes. Answer it with any words. The check answers you once, and that mail stays.`, de: `Instantly schickt in den nächsten Minuten eine Mail mit dem Betreff „${mark} …“ an Ihre zweite Adresse. Beantworten Sie sie mit beliebigen Worten. Die Prüfung antwortet einmal, und diese Mail bleibt.` },
      })
      await start('answer-came', { campaign }, { mail: came })
      const { talk } = await read('read-mail', { mail: came }, { has: { kind: 'came_in', campaign } })
      await make('answer-mail', { mail: came, text: name('an answer') }, { unnamed: 'it answers the mail that the person has written' })
      await read('find-mails', { talk }, { within: '2m', has: (all) => all.some((one: any) => one.kind === 'by_hand' && one.text.includes(mark)) })
      await read('read-numbers-of-campaign', { campaign }, { within: '5m', has: { people: 1, answered: 1 } })
    })
    await change('pause-campaign', { campaign })
    await part(async () => {
      if (given('credit')) await make('check-address', { mail: given('reader') }, { unnamed: 'it asks what is known of an address, and leaves nothing there', isUnseen: true, has: { mail: given('reader') } })
    })
    await refused('read-campaign', { campaign: '00000000-0000-7000-8000-000000000001' }, 'not_found')
  },
}
