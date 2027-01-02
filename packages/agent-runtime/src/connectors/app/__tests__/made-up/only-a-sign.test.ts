/** Somebody presses 👍 below a mail of ours: what the made-up Gmail and the made-up Microsoft 365 give of it, and below which letter it stands (#2215, docs/agents/only-a-sign.md). */
import { describe, expect, test } from 'bun:test'
import { isLetterOfThanks } from '../../../../came-again/only-thanks.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { googleWorld } from './google-world.ts'
import { microsoftWorld } from './microsoft-world.ts'

const MINUTE = 60_000
const TELLS = 'The lamp is on its way.\nYour shop'
const ASKS = 'We come on Friday at 10. Is that fine for you?'
/** As Gmail writes it: https://developers.google.com/workspace/gmail/reactions/format */
const reaction = ({ sign, answers, json = JSON.stringify({ emoji: sign, version: 1 }), words = 'Anna Hill reacted via Gmail' }: { sign: string; answers: string; json?: string; words?: string }): string =>
  [
    'From: Anna Hill <anna@hill.test>', 'To: mia@acme.test', 'Subject: Re: Your order', `In-Reply-To: ${answers}`, `References: ${answers}`, 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary=b', '',
    '--b', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(`${sign}\r\n\r\n${words}`).toString('base64'),
    '--b', 'Content-Type: text/vnd.google.email-reaction+json; charset=utf-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(json).toString('base64'),
    '--b', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(`<div><div style="font-size:30px">${sign}</div><p>${words.replace('Gmail', '<a href="https://www.google.com/gmail/about/?utm_source=x">Gmail</a>')}</p></div>`).toString('base64'), '--b--', '',
  ].join('\r\n')

describe('Gmail', () => {
  const w = googleWorld()
  const ours = async (text: string): Promise<string> => {
    const { mail } = await w.out('send-mail', { to: ['otto@northwind.test'], subject: 'Your order', text })
    const { body } = await w.google.call(await w.google.asService('member@acme.test', 'gmail.modify'), 'GET', `gmail.googleapis.com/gmail/v1/users/me/messages/${mail}?format=metadata`)
    return (body as { payload: { headers: Array<{ name: string; value: string }> } }).payload.headers.find(({ name }) => name === 'Message-ID')!.value
  }
  const presses = async (of: Parameters<typeof reaction>[0]): Promise<string> => (await w.tell('raw_mail', { to: 'mia', base64: Buffer.from(reaction(of)).toString('base64') })).id
  const came = async (): Promise<JsonObject[]> => {
    w.later(5_000)
    const found = (await w.connector.happened({ areaId: 'office', connection: 'mine', app: 'google-workspace', start: 'mail-came', version: '4', since: new Date(w.now().getTime() - MINUTE), until: w.now(), chosen: {} } as never)) as { ok: boolean; entries: Array<{ output: JsonObject }> }
    expect(found.ok).toBe(true)
    return found.entries.map(({ output }) => output)
  }

  test('the sign is the text, and our letter stands below it', async () => {
    const mail = await presses({ sign: '👍', answers: await ours(TELLS) })
    const { output, notes } = (await w.done('read-mail', { mail })) as unknown as { output: JsonObject; notes: string[] }
    expect(output).toMatchObject({ text: '👍', files: [], older: [{ head: expect.stringMatching(/^member@acme\.test wrote on 20\d\d-/), text: TELLS }] })
    expect(notes.join('\n')).toContain('Somebody has only pressed a sign')
  })
  test('a mail that starts a run says it too, so a letter that only tells something begins none', async () => {
    await presses({ sign: '👍', answers: await ours(TELLS) })
    const [tells] = await came()
    expect([tells, isLetterOfThanks(tells!)]).toEqual([expect.objectContaining({ text: '👍', older: [expect.objectContaining({ text: TELLS })] }), true])
    w.later(2 * MINUTE)
    await presses({ sign: '👍', answers: await ours(ASKS) })
    const [asks] = await came()
    expect([asks, isLetterOfThanks(asks!)]).toEqual([expect.objectContaining({ older: [expect.objectContaining({ text: ASKS })] }), false])
  })
  test('the part beside the text says it where nobody here knows the words', async () => {
    const mail = await presses({ sign: '🎉', answers: await ours(TELLS), words: 'Anna Hill さんがリアクションしました' })
    expect(await w.out('read-mail', { mail })).toMatchObject({ text: '🎉', files: [] })
  })
  test.each([['broken', '{"emoji":'], ['with words in the place of a sign', JSON.stringify({ emoji: 'pay at once', version: 1 })], ['with two signs', JSON.stringify({ emoji: '👍👎', version: 1 })], ['of another form', JSON.stringify({ emoji: '👎', version: 2 })]])(
    'one that is %s is a mail like any other, as Google asks for it', async (_, json) => {
      const mail = await presses({ sign: '👍', answers: await ours(TELLS), json, words: 'Please cancel it.' })
      expect((await w.out('read-mail', { mail })).text).toBe('👍\nPlease cancel it.')
    })
  test('a letter that is not in this mailbox, or stands in another conversation, is not guessed', async () => {
    for (const answers of ['<nobody@acme.test>', '<a OR from:otto@northwind.test>']) expect(await w.out('read-mail', { mail: await presses({ sign: '👍', answers }) })).toMatchObject({ text: '👍', older: [] })
  })
  test('another mail costs no question more, and a letter that Gmail does not give stops no mail', async () => {
    const asked: string[] = []
    const answers = await ours(TELLS)
    const [words, sign] = [(await w.tell('mail', { to: 'mia', from: 'otto', subject: 'Order', text: 'Two more, please.' })).id, await presses({ sign: '👍', answers })]
    w.onTheWay(async ([, url], send) => {
      asked.push(url.pathname)
      return url.searchParams.get('q')?.startsWith('rfc822msgid:') ? Response.json({ error: { code: 403, message: 'Insufficient Permission', errors: [{ reason: 'insufficientPermissions' }] } }, { status: 403 }) : send()
    })
    await w.out('read-mail', { mail: words })
    expect(asked.filter((path) => path.includes('/messages'))).toHaveLength(1)
    expect(await w.out('read-mail', { mail: sign })).toMatchObject({ text: '👍', older: [] })
  })
})

describe('Microsoft 365', () => {
  const w = microsoftWorld()
  const came = async (): Promise<JsonObject> => {
    w.later(5_000)
    const found = (await w.connector.happened({ areaId: 'office', connection: 'mine', app: 'microsoft-365', start: 'mail-came', version: '6', since: new Date(w.now().getTime() - MINUTE), until: w.now(), chosen: {} } as never)) as { ok: boolean; entries: Array<{ output: JsonObject }> }
    expect(found).toMatchObject({ ok: true, entries: [{}] })
    return found.entries[0]!.output
  }
  /** It lies in the mailbox of the agent, so that an answer finds it. */
  const ours = async (text: string): Promise<string> => {
    const { message_id } = await w.tell('mail', { to: 'mia', from: 'mia', subject: 'Your order', text })
    w.later(2 * MINUTE)
    return message_id
  }

  test('Outlook of somebody who is not with Exchange sends the name of the sign, and our letter below it', async () => {
    const html = `<div><img alt="like" src="cid:like"> Jolie, Jane reacted to your message:</div><hr><div id="divRplyFwdMsg"><b>From:</b> Mia &lt;member@acme.test&gt;<br><b>Sent:</b> Saturday, January 2, 2027 9:12 AM<br><b>To:</b> Jane<br><b>Subject:</b> Your order</div><div>The lamp is on its way.<br>Your shop</div>`
    await w.tell('mail', { to: 'mia', from: 'jane@globex.test', subject: 'RE: Your order', html })
    const mail = await came()
    expect([mail, isLetterOfThanks(mail)]).toEqual([expect.objectContaining({ text: '👍', older: [expect.objectContaining({ text: TELLS })] }), true])
  })
  test('one from Gmail finds our letter by its number, and its own part is no file', async () => {
    const answers = await ours(ASKS)
    await w.tell('mail', { to: 'mia', from: 'anna@hill.test', answers, html: '<div>👍</div><p>Anna Hill reacted via <a href="https://www.google.com/gmail/about/?utm_source=x">Gmail</a></p>', files: [{ name: 'ATT00001.json', text: '{"emoji":"👍","version":1}', type: 'text/vnd.google.email-reaction+json' }] })
    const mail = await came()
    expect([mail, isLetterOfThanks(mail)]).toEqual([expect.objectContaining({ text: '👍', files: [], hasFiles: false, older: [expect.objectContaining({ text: ASKS })] }), false])
    expect(await w.out('read-mail', { mail: mail.mail as string })).toMatchObject({ text: '👍', files: [], older: [{ text: ASKS }] })
  })
  test('words of somebody stay as they are', async () => {
    const answers = await ours(ASKS)
    await w.tell('mail', { to: 'mia', from: 'anna@hill.test', answers, text: 'Friday is fine 👍' })
    expect(await came()).toMatchObject({ text: 'Friday is fine 👍', older: [] })
  })
})
