/** The made-up Telegram (BAS-3, #1982, and ACT-11, #2145). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/telegram.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { DEV_TELEGRAM_BOT, PEOPLE, startFakeApps, telegramUser, type FakeApps } from '../../fake-apps.ts'
import { GROUP, parseMarkup } from '../../fake-apps/telegram.ts'
import { ask, form, LONG_TEXT, notRefused, startApp, type TestApp, type Wrong } from './help.ts'

const SECRET = 'made-up_webhook-secret'
const HEADER = 'x-telegram-bot-api-secret-token'
let apps: FakeApps
let app: TestApp
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  app = startApp()
})
afterAll(async () => {
  app.stop()
  await apps.stop()
})
beforeEach(async () => {
  apps.reset()
  app.answers = null
  await bot('setWebhook', { url: `${app.url}/telegram`, secret_token: SECRET })
  app.seen.length = 0
})

const id = (key: string) => telegramUser(PEOPLE.find(p => p.key === key)!)
const bot = (method: string, body: unknown = {}, token: string = DEV_TELEGRAM_BOT.token) => ask(`${apps.at('api.telegram.org')}/bot${token}/${method}`, 'POST', body)
const say = (input: Record<string, unknown>) => apps.do('telegram', 'say', { person: 'mia', ...input })
const mia = () => ({ chat_id: id('mia') })
/** An answer of Telegram that refuses: the number and the text. */
const no = async (answer: ReturnType<typeof bot>) => {
  const { status, body } = await answer
  expect(body.ok).toBe(false)
  expect(body.error_code).toBe(status)
  return [status, body.description] as const
}
const messages = () => apps.state('telegram').messages.filter((m: any) => !m.deleted)

describe('what a person says', () => {
  it('arrives with the secret of the webhook', async () => {
    expect(await say({ text: 'Is invoice 4711 paid?' })).toMatchObject({ sent: true, answer: { status: 200 } })
    const [seen] = app.seen
    expect(seen!.headers.get(HEADER)).toBe(SECRET)
    expect(seen!.body).toMatchObject({ update_id: expect.any(Number), message: { from: { id: id('mia'), is_bot: false, first_name: 'Mia' }, chat: { id: id('mia'), type: 'private' }, text: 'Is invoice 4711 paid?' } })
    apps.fault({ fault: 'wrong_signature' })
    await say({ text: 'not from Telegram' })
    expect(app.seen[1]!.headers.get(HEADER)).not.toBe(SECRET)
  })

  it('with a link that carries a code, as a command', async () => {
    await apps.do('telegram', 'start', { person: 'mia', payload: 'link_Ab-1' })
    expect(app.seen[0]!.body.message).toMatchObject({ text: '/start link_Ab-1', entities: [{ type: 'bot_command', offset: 0, length: 6 }] })
    await expect(apps.do('telegram', 'start', { person: 'mia', payload: 'a b' })).rejects.toThrow('payload')
  })

  it('in a group only when the bot is meant, as long as it has privacy mode', async () => {
    await expect(say({ text: 'hi', in_group: true })).rejects.toThrow('not in the group')
    await apps.do('telegram', 'group', { person: 'mia', add: true })
    expect(app.seen.at(-1)!.body.my_chat_member).toMatchObject({ chat: { type: 'supergroup' }, new_chat_member: { status: 'member' } })
    app.seen.length = 0
    expect(await say({ text: 'lunch?', in_group: true })).toMatchObject({ sent: false })
    await say({ text: `@${DEV_TELEGRAM_BOT.username} is it paid?`, in_group: true })
    await say({ text: '/help', in_group: true })
    const group = app.seen[0]!.body.message.chat.id
    const answer = await bot('sendMessage', { chat_id: group, text: 'Yes', reply_parameters: { message_id: app.seen[0]!.body.message.message_id } })
    expect(answer.body.result.reply_to_message.text).toContain('is it paid?')
    await say({ text: 'thanks', in_group: true, reply_to: answer.body.result.message_id })
    expect(app.seen.map(s => s.body.message.text)).toEqual([`@${DEV_TELEGRAM_BOT.username} is it paid?`, '/help', 'thanks'])
    await apps.do('telegram', 'privacy', { on: false })
    expect(await say({ text: 'lunch?', in_group: true })).toMatchObject({ sent: true })
  })

  it('a long message with emoji, right-to-left text and a file comes as it was written, cut into 4,096 as Telegram does', async () => {
    const text = LONG_TEXT.slice(0, 4095)
    await say({ text, files: [{ name: 'دليل 📄.txt', text: 'the file שלום' }] })
    const { message } = app.seen[0]!.body
    expect(message.caption).toBe(text)
    expect(message.document).toMatchObject({ file_name: 'دليل 📄.txt', mime_type: 'text/plain' })
    const { file_path } = (await bot('getFile', { file_id: message.document.file_id })).body.result
    const got = await ask(`${apps.at('api.telegram.org')}/file/bot${DEV_TELEGRAM_BOT.token}/${file_path}`)
    expect([got.status, got.text]).toEqual([200, 'the file שלום'])
    await apps.forward(3600_000)
    expect((await ask(`${apps.at('api.telegram.org')}/file/bot${DEV_TELEGRAM_BOT.token}/${file_path}`)).status).toBe(404)
    await expect(say({ text: LONG_TEXT })).rejects.toThrow('4,096')
  })

  it('waits for getUpdates when no webhook is set', async () => {
    await bot('deleteWebhook')
    expect(await say({ text: 'one' })).toMatchObject({ sent: false })
    await say({ text: 'two' })
    const first = (await bot('getUpdates', { limit: 1 })).body.result
    expect(first.map((u: any) => u.message.text)).toEqual(['one'])
    expect((await bot('getUpdates', { offset: first[0].update_id + 1 })).body.result.map((u: any) => u.message.text)).toEqual(['two'])
    expect((await bot('getWebhookInfo')).body.result).toMatchObject({ url: '', pending_update_count: 1 })
  })

  it('waits while the bot does not take it, and comes to the webhook or by getUpdates', async () => {
    const waits = async () => (await bot('getWebhookInfo')).body.result.pending_update_count
    app.answers = () => new Response(null, { status: 503 })
    await say({ text: 'one' })
    await apps.forward(1000)
    expect(app.seen).toHaveLength(2)
    expect(apps.log.filter(e => e.way === 'send').map(e => e.attempt)).toEqual([1, 2])
    expect(await waits()).toBe(1)
    // Hours later
    for (const ms of [5000, 30_000, 120_000, 600_000]) await apps.forward(ms)
    expect(app.seen).toHaveLength(6)
    app.answers = null
    await apps.forward(3_600_000)
    expect(await waits()).toBe(0)
    expect(new Set(app.seen.map(s => s.body.update_id)).size).toBe(1)

    // Without the webhook it waits for getUpdates, and a new webhook takes what still waits, once
    app.answers = () => new Response(null, { status: 503 })
    await say({ text: 'two' })
    await say({ text: 'three' })
    await bot('deleteWebhook')
    await apps.forward(1000)
    const updates = (await bot('getUpdates')).body.result
    expect(updates.map((u: any) => u.message.text)).toEqual(['two', 'three'])
    await bot('getUpdates', { offset: updates[1].update_id })
    app.seen.length = 0
    app.answers = null
    await bot('setWebhook', { url: `${app.url}/hook`, secret_token: SECRET })
    await apps.settle()
    expect(app.seen.map(s => s.body.message.text)).toEqual(['three'])
    expect(await waits()).toBe(0)
  })

  it('is thrown away after a day', async () => {
    await bot('deleteWebhook')
    await say({ text: 'nobody asks' })
    await apps.forward(86_400_000)
    expect((await bot('getUpdates')).body.result).toEqual([])
  })

  it('may be an album: a message for each photo, and the words stand under the first', async () => {
    const said = await say({ text: 'Both sides', files: ['front', 'back'].map((name) => ({ name: `${name}.jpg`, type: 'image/jpeg', text: name })) })
    const [first, second] = app.seen.map(({ body }) => body.message)
    expect(first).toMatchObject({ message_id: said.message_id, caption: 'Both sides', photo: expect.any(Array), media_group_id: expect.any(String) })
    expect(second).toMatchObject({ photo: expect.any(Array), media_group_id: first.media_group_id })
    expect([app.seen.length, second.caption]).toEqual([2, undefined])
    await expect(say({ files: Array.from({ length: 11 }, () => ({ name: 'a.jpg', text: 'a' })) })).rejects.toThrow('at most 10')
  })

  it('may be no text and no file, and can be changed later', async () => {
    for (const other of ['sticker', 'location', 'contact', 'video', 'animation']) {
      await say({ other })
      expect(app.seen.at(-1)!.body.message[other]).toBeObject()
    }
    await expect(say({ other: 'smell' })).rejects.toThrow('other is one of sticker')
    const { message_id } = await say({ text: 'Is it payed?' })
    await apps.do('telegram', 'edit', { person: 'mia', message_id, text: 'Is it paid?' })
    expect(app.seen.at(-1)!.body).toMatchObject({ edited_message: { message_id, text: 'Is it paid?', edit_date: expect.any(Number) } })
    await expect(apps.do('telegram', 'edit', { person: 'eddie', message_id, text: 'No' })).rejects.toThrow('no such message')
  })

  it('says in which language the person has the app', async () => {
    await apps.do('telegram', 'language', { person: 'mia', code: 'de' })
    await say({ text: 'Hallo' })
    expect(app.seen.at(-1)!.body.message.from.language_code).toBe('de')
  })

  it('may be a voice message, whose sound the bot loads', async () => {
    await say({ files: [{ name: 'voice.ogg', text: 'made-up sound' }], voice: 4 })
    const { message } = app.seen[0]!.body
    expect(message.voice).toMatchObject({ duration: 4, mime_type: 'audio/ogg', file_size: 13 })
    expect(message).not.toHaveProperty('document')
    const { file_path } = (await bot('getFile', { file_id: message.voice.file_id })).body.result
    expect((await ask(`${apps.at('api.telegram.org')}/file/bot${DEV_TELEGRAM_BOT.token}/${file_path}`)).text).toBe('made-up sound')
    await expect(say({ text: 'x', voice: 4 })).rejects.toThrow('voice')
  })

  it('may be answered in the answer to the webhook itself', async () => {
    app.answers = () => Response.json({ method: 'sendMessage', chat_id: id('mia'), text: 'at once' })
    await say({ text: 'hi' })
    expect(messages().map((m: any) => m.text)).toEqual(['hi', 'at once'])
  })
})

describe('what the bot writes', () => {
  beforeEach(() => say({ text: 'hello' }))

  it('a message with buttons, a change, a press and its answer', async () => {
    const reply_markup = { inline_keyboard: [[{ text: 'Yes', callback_data: 'yes:1' }, { text: 'Open', url: 'https://studio.example.test/x' }]] }
    const sent = (await bot('sendMessage', { ...mia(), text: '<b>Refund</b> 120 &lt; 200?', parse_mode: 'HTML', reply_markup })).body.result
    expect(sent).toMatchObject({ text: 'Refund 120 < 200?', entities: [{ type: 'bold', offset: 0, length: 6 }], reply_markup })
    expect(await apps.do('telegram', 'press', { person: 'mia', message_id: sent.message_id, data: 'yes:1' })).toMatchObject({ sent: true })
    const query = app.seen.at(-1)!.body.callback_query
    expect(query).toMatchObject({ data: 'yes:1', from: { id: id('mia') }, message: { message_id: sent.message_id } })
    expect((await bot('answerCallbackQuery', { callback_query_id: query.id, text: 'Thank you' })).body).toEqual({ ok: true, result: true })
    const changed = (await bot('editMessageText', { ...mia(), message_id: sent.message_id, text: 'Approved' })).body.result
    expect([changed.text, changed.reply_markup, typeof changed.edit_date]).toEqual(['Approved', undefined, 'number'])
    await expect(apps.do('telegram', 'press', { person: 'mia', message_id: sent.message_id, data: 'yes:1' })).rejects.toThrow('no such button')
    expect(await no(bot('answerCallbackQuery', { callback_query_id: 'x' }))).toEqual([400, 'Bad Request: query is too old and response timeout expired or query ID is invalid'])
    expect((await bot('deleteMessage', { ...mia(), message_id: sent.message_id })).body.result).toBe(true)
    expect((await no(bot('deleteMessage', { ...mia(), message_id: sent.message_id })))[0]).toBe(400)
  })

  it('takes away what a person has written, in a private chat and within two days', async () => {
    const written = async (input: object = {}) => {
      await say({ text: '/help', ...input })
      return app.seen.at(-1)!.body.message
    }
    const gone = async (chat_id: number, message_id: number) => bot('deleteMessage', { chat_id, message_id })
    const { message_id, chat } = await written()
    expect((await gone(chat.id, message_id)).body.result).toBe(true)
    expect(messages().some((one: any) => one.id === message_id)).toBe(false)

    await apps.do('telegram', 'group', { person: 'mia', add: true })
    const inGroup = await written({ in_group: true })
    const old = await written()
    const never = [400, "Bad Request: message can't be deleted"] as const
    expect(await no(gone(inGroup.chat.id, inGroup.message_id))).toEqual(never)
    await apps.forward(48 * 3_600_000)
    expect(await no(gone(old.chat.id, old.message_id))).toEqual(never)
  })

  it('takes a form, a query and JSON, and names in any letters', async () => {
    const at = `${apps.at('api.telegram.org')}/bot${DEV_TELEGRAM_BOT.token}`
    expect((await ask(`${at}/SENDMESSAGE?${form({ chat_id: String(id('mia')), text: 'query' })}`)).body.ok).toBe(true)
    expect((await ask(`${at}/sendMessage`, 'POST', form({ chat_id: String(id('mia')), text: 'form', reply_markup: '{"inline_keyboard":[[{"text":"a","callback_data":"b"}]]}' }))).body.result.reply_markup.inline_keyboard[0][0].text).toBe('a')
    const upload = new FormData()
    upload.set('chat_id', String(id('mia')))
    upload.set('caption', 'your list')
    upload.set('document', new File(['a;b'], 'list.csv', { type: 'text/csv' }))
    expect((await ask(`${at}/sendDocument`, 'POST', upload)).body.result).toMatchObject({ caption: 'your list', document: { file_name: 'list.csv', file_size: 3 } })
    expect((await bot('sendChatAction', { ...mia(), action: 'typing' })).body.ok).toBe(true)
    expect((await bot('sendMessageDraft', { ...mia(), draft_id: 7, text: 'I am wri' })).body.ok).toBe(true)
    expect((await no(bot('sendMessageDraft', { ...mia(), draft_id: 0, text: 'x' })))[0]).toBe(400)
  })
})

describe('a text whose looks the bot gives beside it', () => {
  beforeEach(() => say({ text: 'hello' }))

  it('stands there as it was given, and no sign in it means anything', async () => {
    const entities = [{ type: 'bold', offset: 0, length: 4 }, { type: 'text_link', offset: 5, length: 4, url: 'https://acme.test/' }]
    expect((await bot('sendMessage', { ...mia(), text: '*so* here <b>', entities })).body.result).toMatchObject({ text: '*so* here <b>', entities })
  })

  it.each([
    ['no list', {}], ['a look that is not there', [{ type: 'loud', offset: 0, length: 1 }]], ['one that ends behind the text', [{ type: 'bold', offset: 0, length: 99 }]],
    ['one without a length', [{ type: 'bold', offset: 0, length: 0 }]], ['a link that is none', [{ type: 'text_link', offset: 0, length: 1, url: 'javascript:alert(1)' }]],
  ])('refuses %s', async (_, entities) => {
    expect((await no(bot('sendMessage', { ...mia(), text: 'words', entities })))[0]).toBe(400)
  })
})

describe('it refuses', () => {
  it('a wrong token and an unknown method', async () => {
    expect(await no(bot('getMe', {}, '1:made-up'))).toEqual([401, 'Unauthorized'])
    expect(await no(bot('dance'))).toEqual([404, 'Not Found'])
    expect((await ask(`${apps.at('api.telegram.org')}/`)).status).toBe(404)
    apps.fault({ fault: 'token_ended' })
    expect((await bot('getMe')).status).toBe(401)
    expect((await bot('getMe')).status).toBe(401)
  })

  it('a text above 4,096 characters after the markup, a caption above 1,024, and nothing at all', async () => {
    await say({ text: 'hello' })
    expect(await no(bot('sendMessage', { ...mia(), text: 'x'.repeat(4097) }))).toEqual([400, 'Bad Request: message is too long'])
    expect((await bot('sendMessage', { ...mia(), text: `<b>${'x'.repeat(4096)}</b>`, parse_mode: 'HTML' })).body.ok).toBe(true)
    expect(await no(bot('sendMessage', { ...mia(), text: ' ' }))).toEqual([400, 'Bad Request: message text is empty'])
    const file = app.seen
    await say({ files: [{ name: 'a.txt', text: 'a' }] })
    const { file_id } = file.at(-1)!.body.message.document
    expect((await no(bot('sendDocument', { ...mia(), document: file_id, caption: 'x'.repeat(1025) })))[1]).toContain('caption is too long')
    expect((await bot('sendDocument', { ...mia(), document: file_id, caption: 'x'.repeat(1024) })).body.ok).toBe(true)
  })

  it('markup that is not right', () => {
    for (const text of ['<b>open', '<b>x</i>', '</b>', '<script>x</script>', 'a < b', '<br>']) expect(() => parseMarkup(text, 'HTML'), text).toThrow("can't parse entities")
    expect(() => parseMarkup('*a _b* c_', 'MarkdownV2')).toThrow("Can't find end of Italic entity at byte offset 3")
    for (const text of ['Done.', '1+1', 'a-b', '*open', '_x', '[a](b', '(x)', '#1', 'a!']) expect(() => parseMarkup(text, 'MarkdownV2'), text).toThrow("can't parse entities")
    expect(parseMarkup('*Paid* 120\\.50 \\(`a.b-c`\\) [here](https://x.test/a\\)b)', 'MarkdownV2')).toEqual({
      text: 'Paid 120.50 (a.b-c) here',
      entities: [{ type: 'bold', offset: 0, length: 4 }, { type: 'code', offset: 13, length: 5 }, { type: 'text_link', offset: 20, length: 4 }],
    })
    expect(parseMarkup('<i>🧾 a</i> &amp; <code>x &lt; y</code>', 'HTML')).toEqual({ text: '🧾 a & x < y', entities: [{ type: 'italic', offset: 0, length: 4 }, { type: 'code', offset: 7, length: 5 }] })
    expect(parseMarkup('1. a-b *c*', undefined).text).toBe('1. a-b *c*')
    expect(() => parseMarkup('x', 'Html5')).toThrow('unsupported parse_mode')
  })

  it('a message to a person who never wrote, who blocked the bot, or who is not there', async () => {
    expect(await no(bot('sendMessage', { chat_id: id('adam'), text: 'hi' }))).toEqual([403, "Forbidden: bot can't initiate conversation with a user"])
    await say({ text: 'hi' })
    await apps.do('telegram', 'block', { person: 'mia' })
    expect(app.seen.at(-1)!.body.my_chat_member.new_chat_member.status).toBe('kicked')
    expect(await no(bot('sendMessage', { ...mia(), text: 'hi' }))).toEqual([403, 'Forbidden: bot was blocked by the user'])
    await apps.do('telegram', 'block', { person: 'mia', blocked: false })
    expect((await bot('sendMessage', { ...mia(), text: 'hi' })).body.ok).toBe(true)
    await apps.do('telegram', 'delete_account', { person: 'mia' })
    expect(await no(bot('sendMessage', { ...mia(), text: 'hi' }))).toEqual([403, 'Forbidden: user is deactivated'])
    await expect(say({ text: 'x' })).rejects.toThrow('no account')
    expect(await no(bot('sendMessage', { chat_id: 1, text: 'hi' }))).toEqual([400, 'Bad Request: chat not found'])
    expect(await no(bot('sendMessage', { text: 'hi' }))).toEqual([400, 'Bad Request: chat_id is empty'])
  })

  it('a webhook elsewhere, one with a wrong secret, and getUpdates beside it', async () => {
    expect((await no(bot('setWebhook', { url: 'http://example.com/x' })))[1]).toContain('HTTPS')
    expect((await no(bot('setWebhook', { url: 'https://example.com/x' })))[0]).toBe(400)
    expect((await no(bot('setWebhook', { url: 'nothing' })))[0]).toBe(400)
    expect((await no(bot('setWebhook', { url: app.url, secret_token: 'with a space' })))[1]).toContain('unallowed characters')
    expect((await no(bot('setWebhook', { url: app.url, secret_token: 'x'.repeat(257) })))[0]).toBe(400)
    expect((await no(bot('getUpdates')))[0]).toBe(409)
    expect((await bot('getWebhookInfo')).body.result.url).toBe(`${app.url}/telegram`)
  })

  it('a file above 20 MB to load, a photo above 10 MB, and an empty one', async () => {
    await say({ text: 'hi' })
    const send = async (field: string, bytes: number) => {
      const upload = new FormData()
      upload.set('chat_id', String(id('mia')))
      upload.set(field, new File([new Uint8Array(bytes)], 'a.bin'))
      return await ask(`${apps.at('api.telegram.org')}/bot${DEV_TELEGRAM_BOT.token}/send${field === 'photo' ? 'Photo' : 'Document'}`, 'POST', upload)
    }
    const MB = 1024 * 1024
    expect((await send('photo', 10 * MB + 1)).status).toBe(413)
    expect((await send('document', 0)).body.description).toContain('non-empty')
    const large = await send('document', 20 * MB + 1)
    expect(large.body.ok).toBe(true)
    expect(await no(bot('getFile', { file_id: large.body.result.document.file_id }))).toEqual([400, 'Bad Request: file is too big'])
    expect((await send('document', 50 * MB + 1)).status).toBe(413)
    expect((await no(bot('sendDocument', { ...mia(), document: 'x' })))[0]).toBe(400)
  })

  it('a button with more than 64 bytes, without an effect, or with a wrong address', async () => {
    await say({ text: 'hi' })
    const button = (of: unknown) => bot('sendMessage', { ...mia(), text: 'x', reply_markup: { inline_keyboard: [[of]] } })
    // 33 letters of two bytes each
    expect((await no(button({ text: 'a', callback_data: 'é'.repeat(33) })))[1]).toBe('Bad Request: BUTTON_DATA_INVALID')
    expect((await button({ text: 'a', callback_data: 'é'.repeat(32) })).body.ok).toBe(true)
    for (const wrong of [{ text: 'a' }, { text: '', callback_data: 'b' }, { text: 'a', url: 'studio' }, 'a']) expect((await no(button(wrong)))[0]).toBe(400)
  })

  it('a change that changes nothing, and one of a message of the person', async () => {
    const { message_id: theirs } = await say({ text: 'hi' })
    const { message_id } = (await bot('sendMessage', { ...mia(), text: 'same' })).body.result
    expect((await no(bot('editMessageText', { ...mia(), message_id, text: 'same' })))[1]).toContain('message is not modified')
    expect((await no(bot('editMessageText', { ...mia(), message_id: theirs, text: 'x' })))[1]).toContain("can't be edited")
    expect((await no(bot('editMessageText', { ...mia(), message_id: 999_999, text: 'x' })))[1]).toContain('not found')
  })

  it('more than one message a second in a chat after a burst, and 20 a minute in a group', async () => {
    await say({ text: 'hi' })
    const many = async (chat_id: number, n: number) => (await Promise.all(Array.from({ length: n }, () => bot('sendMessage', { chat_id, text: 'x' })))).filter(a => a.status === 429)
    const refused = await many(id('mia'), 6)
    expect(refused.length).toBe(1)
    expect(refused[0]!.body.parameters).toEqual({ retry_after: 1 })
    await apps.do('telegram', 'group', { person: 'mia', add: true })
    apps.limits(true)
    const inGroup = await many(apps.signIns('telegram').group.id, 21)
    expect(inGroup.length).toBe(1)
    expect(inGroup[0]!.body.parameters.retry_after).toBeGreaterThan(1)
  })
})

it('says what is wrong in a call', async () => {
  apps.limits(false)
  const row = (what: string, method: string, body: unknown, says: string, status = 400): Wrong => [what, () => bot(method, body), status, says]
  await apps.do('telegram', 'start', { person: 'mia' })
  await apps.do('telegram', 'group', { person: 'mia', add: true })
  const keyboard = { inline_keyboard: [[{ text: 'Yes', callback_data: 'yes' }]] }
  const text = (await bot('sendMessage', { ...mia(), text: 'x', reply_markup: keyboard })).body.result.message_id
  const sent = new FormData()
  sent.set('chat_id', String(id('mia')))
  sent.set('document', new Blob(['a']), 'a.txt')
  const file = (await bot('sendDocument', sent)).body.result.message_id
  await apps.do('telegram', 'press', { person: 'mia', message_id: text, data: 'yes' })
  const press = app.seen.at(-1)!.body.callback_query.id
  const group = (apps.state('telegram').group as any).id
  expect(await notRefused([
    row('buttons that are a text', 'sendMessage', { ...mia(), text: 'x', reply_markup: 'yes or no' }, "can't parse reply keyboard markup JSON object"),
    row('buttons that are no list', 'sendMessage', { ...mia(), text: 'x', reply_markup: { inline_keyboard: { text: 'x' } } }, "can't parse inline keyboard button"),
    row('one row in place of rows', 'sendMessage', { ...mia(), text: 'x', reply_markup: { inline_keyboard: [{ text: 'x' }] } }, "can't parse inline keyboard button"),
    row('a message to answer that is a text', 'sendMessage', { ...mia(), text: 'x', reply_parameters: 'the last one' }, "can't parse reply parameters JSON object"),
    row('no file', 'sendDocument', mia(), 'there is no document in the request'),
    row('kinds of news that are a text', 'setWebhook', { url: `${app.url}/telegram`, allowed_updates: 'message' }, "can't parse allowed_updates"),
    row('a draft in a group', 'sendMessageDraft', { chat_id: group, draft_id: 1, text: 'x' }, 'private chats only'),
    row('a change into nothing', 'editMessageText', { ...mia(), message_id: text, text: ' ' }, 'message text is empty'),
    row('a new text for a file', 'editMessageText', { ...mia(), message_id: file, text: 'x' }, 'there is no text in the message to edit'),
    row('the same buttons again', 'editMessageReplyMarkup', { ...mia(), message_id: text, reply_markup: keyboard }, 'message is not modified'),
    row('an answer to a message that is not there', 'sendMessage', { ...mia(), text: 'x', reply_parameters: { message_id: 999_999 } }, 'message to be replied not found'),
    row('a sign of dancing', 'sendChatAction', { ...mia(), action: 'dancing' }, 'wrong parameter action'),
    row('a file that is not there', 'getFile', { file_id: 'none' }, 'invalid file_id'),
    row('201 characters after a press', 'answerCallbackQuery', { callback_query_id: press, text: 'x'.repeat(201) }, 'MESSAGE_TOO_LONG'),
    row('to leave a chat with one person', 'leaveChat', mia(), "can't be changed in private chats"),
    row('a command with a space', 'setMyCommands', { commands: [{ command: 'open invoices', description: 'x' }] }, 'BOT_COMMAND_INVALID'),
    ['a body that is no JSON', () => ask(`${apps.at('api.telegram.org')}/bot${DEV_TELEGRAM_BOT.token}/getMe`, 'POST', '[]', { 'content-type': 'application/json' }), 400, "can't parse JSON object"],
    ['a call with DELETE', () => ask(`${apps.at('api.telegram.org')}/bot${DEV_TELEGRAM_BOT.token}/getMe`, 'DELETE'), 404, 'Not Found'],
  ])).toEqual([])
  expect(() => parseMarkup('*a _b* c_', 'MarkdownV2')).toThrow()
  await apps.do('telegram', 'group', { person: 'mia', add: false })
  expect(await no(bot('sendMessage', { chat_id: group, text: 'x' }))).toEqual([403, 'Forbidden: bot is not a member of the supergroup chat'])
})

describe('the group, its polls and its invitations (ACT-11)', () => {
  const there = { chat_id: GROUP.id }
  const bad = (what: string) => [400, `Bad Request: ${what}`] as const
  beforeEach(async () => {
    await apps.do('telegram', 'group', { person: 'adam', add: true })
  })
  const POLL = { ...there, question: 'When shall the lorry come?', options: [{ text: 'At eight' }, { text: 'At ten' }], is_anonymous: false }

  it('tells who has voted what, until the poll is over', async () => {
    const { message_id, poll } = (await bot('sendPoll', POLL)).body.result
    await apps.do('telegram', 'vote', { person: 'mia', message_id, choices: [1] })
    expect(app.seen.at(-1)!.body.poll_answer).toMatchObject({ poll_id: poll.id, user: { id: id('mia') }, option_ids: [1] })
    await apps.do('telegram', 'vote', { person: 'eddie', message_id, choices: [0] })
    await apps.do('telegram', 'vote', { person: 'eddie', message_id, choices: [] })
    expect((await bot('stopPoll', { ...there, message_id })).body.result).toMatchObject({ is_closed: true, total_voter_count: 1, options: [{ voter_count: 0 }, { voter_count: 1 }] })
    expect(await no(bot('stopPoll', { ...there, message_id }))).toEqual(bad('poll has already been closed'))
    await expect(apps.do('telegram', 'vote', { person: 'olivia', message_id, choices: [0] })).rejects.toThrow('the poll is over')
  })
  it('says nothing about who has voted in a poll without names', async () => {
    const { message_id } = (await bot('sendPoll', { ...POLL, is_anonymous: true })).body.result
    app.seen.length = 0
    await apps.do('telegram', 'vote', { person: 'mia', message_id, choices: [1] })
    expect(app.seen.map(({ body }) => Object.keys(body).filter((key) => key !== 'update_id'))).toEqual([['poll']])
  })
  it('refuses a poll with too much in it, or with an end that is too near or too far', async () => {
    for (const [more, what] of [
      [{ question: 'x'.repeat(301) }, 'poll question must be 1-300 characters'], [{ options: Array.from({ length: 13 }, (_, index) => ({ text: `${index}` })) }, 'poll must have at least 1 and at most 12 options'],
      [{ options: [{ text: 'x'.repeat(101) }] }, 'poll options must be 1-100 characters'], [{ close_date: Math.floor(Date.now() / 1000) + 2 }, 'wrong poll close date specified'], [{ close_date: Math.floor(Date.now() / 1000) + 2_700_000 }, 'wrong poll close date specified'],
    ] as const) expect(await no(bot('sendPoll', { ...POLL, ...more }))).toEqual(bad(what))
    const text = (await bot('sendMessage', { ...there, text: 'x' })).body.result.message_id
    expect(await no(bot('stopPoll', { ...there, message_id: text }))).toEqual(bad('message with poll to stop not found'))
  })
  it('names its new number for the one that it had before', async () => {
    expect((await bot('sendMessage', { chat_id: -700_000_001, text: 'x' })).body).toMatchObject({ error_code: 400, parameters: { migrate_to_chat_id: GROUP.id } })
  })
  it('lets only an administrator pin and invite', async () => {
    const { message_id } = (await bot('sendMessage', { ...there, text: 'The new plan' })).body.result
    for (const [method, more] of [['pinChatMessage', { message_id }], ['unpinChatMessage', { message_id }], ['createChatInviteLink', {}], ['revokeChatInviteLink', { invite_link: 'x' }]] as const) expect((await no(bot(method, { ...there, ...more })))[1]).toContain('not enough rights')
    await apps.do('telegram', 'admin', {})
    expect((await bot('pinChatMessage', { ...there, message_id })).body.result).toBe(true)
    expect((await bot('getChat', there)).body.result.pinned_message).toMatchObject({ message_id })
    await bot('unpinChatMessage', { ...there, message_id })
    expect((await bot('getChat', there)).body.result.pinned_message).toBeUndefined()
    const { invite_link } = (await bot('createChatInviteLink', { ...there, name: 'Drivers', member_limit: 1 })).body.result
    expect((await bot('revokeChatInviteLink', { ...there, invite_link })).body.result).toMatchObject({ invite_link, is_revoked: true })
    for (const [more, what] of [[{ name: 'x'.repeat(33) }, 'invite link name is too long'], [{ member_limit: 100_000 }, 'wrong member limit specified'], [{ member_limit: 1, creates_join_request: true }, "member limit can't be specified for links requiring administrator approval"]] as const) expect(await no(bot('createChatInviteLink', { ...there, ...more }))).toEqual(bad(what))
    expect(await no(bot('createChatInviteLink', mia()))).toEqual([403, "Forbidden: bot can't initiate conversation with a user"])
  })
  it('counts its members and names its administrators', async () => {
    const count = (await bot('getChatMemberCount', there)).body.result as number
    expect(count).toBe(PEOPLE.filter(({ email }) => email.endsWith('@acme.test')).length + 1)
    const admins = async () => (await bot('getChatAdministrators', there)).body.result.map((one: { user: { id: number } }) => one.user.id)
    expect(await admins()).toEqual([id('olivia'), id('adam')])
    await apps.do('telegram', 'admin', { may: ['can_pin_messages'] })
    expect(await admins()).toEqual([id('olivia'), id('adam'), DEV_TELEGRAM_BOT.id])
  })
  it('gives a message to another chat, a place, and changes the words below a file', async () => {
    await say({ text: 'hello' })
    const { message_id } = (await bot('sendMessage', { ...mia(), text: 'Gate 4 is open' })).body.result
    expect((await bot('forwardMessage', { ...there, from_chat_id: id('mia'), message_id })).body.result).toMatchObject({ text: 'Gate 4 is open', chat: { id: GROUP.id }, forward_origin: { type: 'user' } })
    expect((await no(bot('forwardMessage', { ...there, from_chat_id: id('mia'), message_id: 999_999 })))[0]).toBe(400)
    expect((await bot('sendLocation', { ...there, latitude: 52.5, longitude: 13.4 })).body.result.location).toMatchObject({ latitude: 52.5, longitude: 13.4 })
    expect((await bot('sendVenue', { ...there, latitude: 52.5, longitude: 13.4, title: 'Gate 4', address: 'Hafenstr. 1' })).body.result.venue).toMatchObject({ title: 'Gate 4', address: 'Hafenstr. 1' })
    expect((await no(bot('sendLocation', { ...there, latitude: 91, longitude: 13.4 })))[0]).toBe(400)
    const sent = (caption: string, bytes = 10) => {
      const upload = new FormData()
      for (const [name, value] of Object.entries({ chat_id: String(GROUP.id), caption })) upload.set(name, value)
      upload.set('photo', new Blob([new Uint8Array(bytes)]), 'gate.png')
      return ask(`${apps.at('api.telegram.org')}/bot${DEV_TELEGRAM_BOT.token}/sendPhoto`, 'POST', upload)
    }
    const photo = (await sent('Gate 4')).body.result
    expect((await bot('editMessageCaption', { ...there, message_id: photo.message_id, caption: 'Gate 5' })).body.result.caption).toBe('Gate 5')
    expect(await no(bot('editMessageCaption', { ...there, message_id: photo.message_id, caption: 'x'.repeat(1025) }))).toEqual(bad('message caption is too long'))
    expect((await sent('x'.repeat(1025))).status).toBe(400)
    expect((await sent('Gate 4', 10 * 1024 * 1024 + 1)).status).toBe(413)
  })
  it('gives the news to one program at a time, and to none while they are sent to an address', async () => {
    expect((await no(bot('getUpdates')))[0]).toBe(409)
    await bot('deleteWebhook')
    const { message_id } = (await bot('sendPoll', POLL)).body.result
    for (const [person, choice] of [['mia', 0], ['eddie', 1]] as const) await apps.do('telegram', 'vote', { person, message_id, choices: [choice] })
    const news = async (more = {}) => (await bot('getUpdates', { allowed_updates: ['poll', 'poll_answer'], ...more })).body.result as Array<{ update_id: number }>
    const all = await news()
    // whoever asks without a number leaves everything there
    expect(await news()).toEqual(all)
    // "All previous updates will be forgotten"
    expect(await news({ offset: -1 })).toEqual(all.slice(-1))
    expect(await news()).toEqual(all.slice(-1))
    await apps.do('telegram', 'elsewhere', { times: 1 })
    expect((await no(bot('getUpdates')))[0]).toBe(409)
    expect((await bot('getUpdates')).body.ok).toBe(true)
  })
})
