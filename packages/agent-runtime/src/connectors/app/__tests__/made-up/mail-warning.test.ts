/**
 * What the mail server of a company writes above a letter from outside (docs/agents/warnings-above-a-letter.md, #2215): in Microsoft 365 and Gmail, at their
 * made-up copies. The letter is what the customer has written, and the warning stands apart.
 */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { googleWorld } from './google-world.ts'
import { EDDIE, microsoftWorld, OTTO } from './microsoft-world.ts'

const WARNING = 'ACHTUNG: Diese E-Mail kommt von außerhalb Ihrer Organisation. Klicken Sie nicht auf Links und öffnen Sie keine Anhänge, wenn Sie den Absender nicht kennen.'
const BOX = `<table border="0" style="background:#ffeb9c"><tr><td><b>ACHTUNG:</b> ${WARNING.slice(9)}</td></tr></table>`
const LETTER = 'Hello, where is order 4712?\nOtto'
const PAGE = `${BOX}<p>Hello, where is order 4712?<br>Otto</p>`
const OWN = 'Halt! Erst denken, dann klicken. Absender: *'

describe.each([['microsoft-365', microsoftWorld()], ['google-workspace', googleWorld()]] as const)('%s', (app, w) => {
  const comes = (fields: JsonObject): Promise<any> => w.tell('mail', { to: 'mia', from: app === 'microsoft-365' ? OTTO : 'otto', subject: '[EXTERN] Order 4712', text: `${WARNING}\n\n${LETTER}`, ...fields })
  const came = async (version?: string): Promise<any[]> => {
    const found = await w.connector.happened({ areaId: 'office', connection: 'desk', app, start: 'mail-came', version: version ?? w.app.starts!['mail-came']!.version, since: new Date(w.now().getTime() - 60_000), until: w.now(), chosen: {} })
    if (!found.ok) throw new Error(`${found.code}: ${found.message}`)
    return found.entries.map(({ output }) => output)
  }
  const settled = () => void w.later(5_000)

  test('a start, a list, a mail and a conversation give the letter, and the warning beside it', async () => {
    const mail = await comes({ html: PAGE })
    settled()
    const apart = { subject: 'Order 4712', text: LETTER, mailWarning: `[EXTERN]\n${WARNING}` }
    expect(await came()).toMatchObject([{ ...apart, about: LETTER.replace('\n', ' ') }])
    expect(await w.done('read-mail', { mail: mail.id })).toMatchObject({ output: apart, notes: [expect.stringContaining('The sender has not written it')] })
    expect((await w.out('read-conversation', { conversation: mail.threadId ?? mail.conversation }))).toMatchObject([apart])
    expect(await w.out('find-mails', {})).toMatchObject([{ subject: 'Order 4712', about: LETTER.replace('\n', ' ') }])
  })

  test('a mail without a page, and one without a warning', async () => {
    await comes({})
    w.later(1_000)
    await comes({ subject: 'Order 4713', text: LETTER })
    settled()
    expect((await came()).map(({ subject, text, mailWarning }) => [subject, text, mailWarning])).toEqual([['Order 4712', LETTER, `[EXTERN]\n${WARNING}`], ['Order 4713', LETTER, null]])
  })

  test('the versions of before give all as it came', async () => {
    await comes({ html: PAGE })
    settled()
    const older = Object.keys(w.app.older_starts!['mail-came']!).sort().at(-1)!
    const [mail] = await came(older)
    expect(mail).toMatchObject({ subject: '[EXTERN] Order 4712', text: `${WARNING}\n${LETTER}` })
    expect(Object.keys(mail)).not.toContain('mailWarning')
  })

  test('the words that the company has entered', async () => {
    const own = `Halt! Erst denken, dann klicken. Absender: ${OTTO}`
    await comes({ subject: 'Order', html: `<div>${own}</div><p>Hello, where is order 4712?<br>Otto</p>` })
    settled()
    expect(await came()).toMatchObject([{ text: `${own}\n${LETTER}`, mailWarning: null }])
    Object.assign(w.settings, { fields: { ...(w.settings.fields as JsonObject | undefined), mail_warning: OWN } })
    expect(await came()).toMatchObject([{ text: LETTER, mailWarning: own }])
  })

  test('whoever answers quotes the letter as they saw it, and a conversation does not show it twice', async () => {
    const mail = await comes({ html: PAGE })
    w.later(60_000)
    const quoted = `${WARNING}\n\n${LETTER}`.split('\n').map((line) => `> ${line}`).join('\n')
    await comes({ subject: 'Re: [EXTERN] Order 4712', text: `Any news?\n\nOn Mon, 22 Mar 2027 at 10:00, Otto Outside <${OTTO}> wrote:\n${quoted}`, answers: mail.id })
    const all = await w.out('read-conversation', { conversation: mail.threadId ?? mail.conversation }) as any[]
    expect(all.map(({ subject, text, older }) => [subject, text, older])).toEqual([['Order 4712', LETTER, []], ['Re: Order 4712', 'Any news?', []]])
  })
})

describe('the answer from Outlook', () => {
  const w = microsoftWorld()
  const written = (whose = 'mia') => Object.values(w.state().mailboxes[whose] as Record<string, any[]>).flat().filter(({ subject }) => /order 4712/i.test(subject)).map(({ subject, conversation }) => [subject, conversation])
  test('has the subject that the customer knows, in the same conversation', async () => {
    const mail = await w.tell('mail', { to: 'mia', from: OTTO, subject: '[EXTERN] Order 4712', html: PAGE }) as any
    const output = await w.out('answer-mail', { mail: mail.id, to: [OTTO], text: 'It is on its way.' }) as any
    expect(output.conversation ?? mail.conversation).toBe(mail.conversation)
    expect(written()).toContainEqual([expect.stringMatching(/^re: Order 4712$/i), mail.conversation])
  })

  test('keeps the subject that it has, when Outlook would put the answer into another conversation', async () => {
    const mail = await w.tell('mail', { to: 'mia', from: OTTO, subject: '[EXTERN] Order 4712', html: PAGE }) as any
    w.onTheWay(async ([method], send) => {
      const answer = await send()
      if (method !== 'PATCH') return answer
      const now = await answer.json() as JsonObject
      return Response.json({ ...now, ...(!/EXTERN/.test(String(now.subject)) && { conversationId: 'another' }) }, { status: answer.status })
    })
    await w.out('answer-mail', { mail: mail.id, to: [OTTO], text: 'It is on its way.' })
    expect(written()).toContainEqual([expect.stringMatching(/^re: \[EXTERN\] Order 4712$/i), mail.conversation])
  })

  test('a mail that a colleague gets passed on is as it came', async () => {
    const mail = await w.tell('mail', { to: 'mia', from: OTTO, subject: '[EXTERN] Order 4712', html: PAGE }) as any
    await w.out('forward-mail', { mail: mail.id, to: [EDDIE], text: 'Have a look.' })
    expect(written('eddie')).toEqual([[expect.stringMatching(/^fw: \[EXTERN\] Order 4712$/i), expect.any(String)]])
  })
})
