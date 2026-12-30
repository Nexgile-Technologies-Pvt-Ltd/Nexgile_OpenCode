/** Writing in the made-up Teams (ACT-2): an answer in the right talk, people, cards and files in a message, what becomes of an own message, and all of it once. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, EDDIE, MIA, OTTO } from './microsoft-world.ts'
import { at, idAt, INVOICES_CHANNEL as invoices, TEAM, teamsWorld } from './teams-world.ts'

const w = teamsWorld()
const EDDIES_NUMBER = '030b79d1-b3b9-4769-a4de-9a1c328e31a6'
const start = () => w.talk('Finance/Invoices', { person: 'eddie', subject: 'Double', text: 'Invoice 4711 is paid twice', at: at('08:00'), answers: [{ person: 'adam', text: 'I look', at: at('08:05') }] }, { person: 'eddie', text: 'Lunch?', at: at('09:00') })
const standing = (place = invoices) => w.said(place).filter(({ deleted }) => !deleted)
const refund = () => w.chatNamed('Refunds')

describe('an answer', () => {
  test('stands in the right talk, also when an answer in it or an address is named', async () => {
    await start()
    const [, answer] = w.said(invoices)
    const [{ link }] = (await w.out('read-answers', { channel: invoices, message: idAt('08:00') }))
    for (const [one, message] of [idAt('08:00'), link].entries()) {
      const made = await w.out('answer-in-thread', { channel: invoices, message, text: `It goes back **today** ${one}` })
      expect(made).toEqual({ message: expect.stringMatching(/^\d+$/), channel: invoices, answerTo: idAt('08:00'), writtenBy: 'Mia Member', writtenAt: expect.any(String), text: `It goes back **today** ${one}`, files: [], link: expect.stringContaining(`parentMessageId=${idAt('08:00')}`) })
    }
    expect(answer.root).toBe(idAt('08:00'))
    expect(w.said(invoices).map(({ from, root, text }) => [from, root === idAt('08:00'), text]).slice(3)).toEqual([['mia', true, 'It goes back today 0'], ['mia', true, 'It goes back today 1']])
  })
  test('to a message that is not there, and in another channel', async () => {
    await start()
    expect(await w.ask('answer-in-thread', { channel: invoices, message: '1700000000000', text: 'x' })).toMatchObject({ kind: 'refused', code: 'not_found' })
    await w.refused('answer-in-thread', { channel: invoices, message: 'first', text: 'x' }, /number of a message/)
    await w.refused('answer-in-thread', { channel: invoices, message: idAt('08:00'), text: ' ' }, /./)
    expect(w.said(invoices)).toHaveLength(3)
  })
})

describe('what a message carries', () => {
  test('people by mail address or number, the channel or the team, and only with the yes of a person', async () => {
    const input = { channel: invoices, subject: 'Month end', text: `Done, [@Eddie](mention:${EDDIE}) and [@E](mention:${EDDIES_NUMBER})`, call: 'channel' }
    expect(await w.shown('post-in-channel', input)).toMatchObject({ parts: [{ title: 'Month end', text: '@Invoices\n\nDone, @Eddie Editor and @Eddie Editor' }] })
    expect(await w.agreed('post-in-channel', input)).toMatchObject({ text: '@Invoices\n\nDone, @Eddie Editor and @Eddie Editor' })
    expect(await w.agreed('post-in-channel', { channel: invoices, text: 'All', call: 'team' })).toMatchObject({ text: '@Finance\n\nAll' })
    const { mentions } = await w.out('read-message', { channel: invoices, message: w.said(invoices)[0].id })
    expect(mentions.map(({ name, kind }: any) => `${kind} ${name}`).sort()).toEqual(['channel Invoices', 'person Eddie Editor', 'person Eddie Editor'])
    // a name that looks like a mark stays a name
    expect((await w.out('post-in-channel', { channel: invoices, text: '@channel <at id="0">Eddie</at> & @Eddie' })).text.replaceAll('\\', '')).toBe('@channel <at id="0">Eddie</at> & @Eddie')
    await w.refused('post-in-channel', { channel: invoices, text: 'x', call: 'chat' }, /./)
    await w.refused('post-in-channel', { channel: invoices, text: `[@Otto](mention:${OTTO})` }, /Nobody in the company/)
    await w.refused('post-in-channel', { channel: invoices, text: '[@X](mention:0b8a2c1e-0000-4000-8000-000000000000)' }, /./)
  })
  test('a card with facts and a link, whose words are no marks', async () => {
    const card = { title: '*March* [x](https://evil.example.test)', facts: [{ name: 'Open', value: '1. 0 €' }], link: 'https://books.acme.test/march', linkTitle: 'Open the books' }
    await w.out('post-in-channel', { channel: invoices, card })
    const [{ attachments: [{ contentType, content }] }] = w.said(invoices)
    expect(contentType).toBe('application/vnd.microsoft.card.adaptive')
    const shown = JSON.parse(content)
    expect(shown).toMatchObject({ type: 'AdaptiveCard', body: [{ type: 'TextBlock' }, { type: 'FactSet' }], actions: [{ type: 'Action.OpenUrl', title: 'Open the books', url: card.link }] })
    expect(shown.body[0].text).toBe(String.raw`\*March\* \[x\]\(https://evil.example.test\)`)
    for (const [wrong, words] of [[{}, /says nothing/], [{ title: 'x', link: 'http://books.acme.test' }, /https/], [{ title: 'x', link: 'javascript:alert(1)' }, /https|kind/], [{ title: 'x', linkTitle: 'y' }, /no link/]] as const) await w.refused('post-in-channel', { channel: invoices, card: wrong as JsonObject }, words)
    await w.refused('post-in-channel', { channel: invoices }, /empty/)
    await w.refused('post-in-channel', { channel: invoices, text: 'ä'.repeat(60_000) }, /too long|at most/)
  })
  test('files of the case: into the folder of the channel, and for a chat into the own OneDrive, readable for the people in it', async () => {
    const files = [w.file('Müller & Söhne.pdf', 'The invoice'), w.file('4711.csv', 'a;b', 'text/csv')]
    const made = await w.out('post-in-channel', { channel: invoices, text: 'Here', files })
    expect(made.files).toEqual(['Müller & Söhne.pdf', '4711.csv'])
    const { files: named } = await w.out('read-message', { channel: invoices, message: made.message })
    const read = async (address: string) => (await w.done('read-file', { address }) as any).files.map(({ name }: any) => name)
    expect(await read(named[0].address)).toEqual(['Müller & Söhne.pdf'])
    const said = await w.out('write-in-chat', { chat: refund(), text: 'For you', files: [files[0]!] })
    const { files: [inChat] } = await w.out('read-message', { chat: refund(), message: said.message })
    // Eddie is in the chat and may read it, Adam is not
    await w.signIn('eddie')
    expect(await read(inChat.address)).toEqual(['Müller & Söhne.pdf'])
    await w.signIn('adam')
    expect(await w.ask('read-file', { address: inChat.address })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })
  test('a file by its address, and what is no such address', async () => {
    for (const address of ['http://fabrikam.sharepoint.com/x.pdf', 'https://example.test/x.pdf', 'https://fabrikam.sharepoint.com.example.test/x', '//x', 'x.pdf']) await w.refused('read-file', { address }, /./)
    await w.refused('read-file', { address: 'https://fabrikam.sharepoint.com/sites/finance/x.pdf', library: 'b!x' }, /library/)
    await w.refused('read-file', {}, /[Ss]ay either/)
    expect(await w.ask('read-file', { address: 'https://fabrikam.sharepoint.com/sites/finance/Shared%20Documents/nothing.pdf' })).toMatchObject({ kind: 'refused', code: expect.stringMatching(/^not_(found|allowed)$/) })
  })
})

describe('an own message', () => {
  test('gets another text and its old one back, with who is named in it', async () => {
    const { message } = await w.out('post-in-channel', { channel: invoices, subject: 'Paid', text: `Paid on **Monday**, [@Eddie](mention:${EDDIE})` })
    const changed = await w.out('change-message', { channel: invoices, message, text: 'Paid on **Tuesday**', was: 'Paid on **Monday**, @Eddie Editor' })
    expect(changed).toMatchObject({ message, channel: invoices, now: 'Paid on **Tuesday**', before: `Paid on **Monday**, [@Eddie Editor](mention:${EDDIES_NUMBER})` })
    const now = await w.out('read-message', { channel: invoices, message })
    expect([now.text, now.subject, now.changedAt !== null]).toEqual(['Paid on **Tuesday**', 'Paid', true])
    await w.done('put-message-back', { channel: invoices, message, before: changed.before, now: changed.now })
    expect(await w.out('read-message', { channel: invoices, message })).toMatchObject({ text: 'Paid on **Monday**, @Eddie Editor', mentions: [{ name: 'Eddie Editor' }] })
  })
  test('that somebody has changed in the meantime is not overwritten', async () => {
    const { message } = await w.out('write-in-chat', { chat: refund(), text: 'One' })
    const { before, now } = await w.out('change-message', { chat: refund(), message, text: 'Two' })
    await w.refused('change-message', { chat: refund(), message, text: 'Three', was: 'One' }, /in the meantime/, 'version_changed')
    await w.done('change-message', { chat: refund(), message, text: 'Three' })
    await w.refused('put-message-back', { chat: refund(), message, before, now }, /in the meantime/, 'version_changed')
    expect(await w.out('read-message', { chat: refund(), message })).toMatchObject({ text: 'Three' })
  })
  test('keeps its files and its card when the text changes', async () => {
    const { message } = await w.out('post-in-channel', { channel: invoices, text: 'Here', files: [w.file('a.pdf', 'a')], card: { title: 'March' } })
    await w.done('change-message', { channel: invoices, message, text: 'There' })
    const now = await w.out('read-message', { channel: invoices, message })
    expect(now.text).toStartWith('There')
    expect(now.text).toContain('March')
    expect(now.files).toMatchObject([{ name: 'a.pdf' }])
  })
  test('is taken back and brought back, in a channel and in a chat', async () => {
    for (const place of [{ channel: invoices }, { chat: refund() }] as JsonObject[]) {
      const { message } = await w.out('chat' in place ? 'write-in-chat' : 'post-in-channel', { ...place, text: 'Oh' })
      expect(await w.out('take-message-back', { ...place, message })).toMatchObject({ message, ...place })
      expect(await w.out('read-message', { ...place, message })).toMatchObject({ isDeleted: true, text: '' })
      await w.refused('change-message', { ...place, message, text: 'x' }, /taken back/)
      // it is gone already, so nothing happens, and it says so
      expect(((await w.done('take-message-back', { ...place, message })) as any).notes.join(' ')).toContain('before')
      await w.done('bring-message-back', { ...place, message })
      expect(await w.out('read-message', { ...place, message })).toMatchObject({ isDeleted: false, text: 'Oh' })
    }
  })
  test('of somebody else stays as it is', async () => {
    await start()
    for (const [action, more] of [['change-message', { text: 'x' }], ['take-message-back', {}], ['put-message-back', { before: 'x', now: 'Invoice 4711 is paid twice' }]] as const) await w.refused(action, { channel: invoices, message: idAt('08:00'), ...more }, /[Ss]omebody else/, 'not_allowed')
    expect(standing()).toHaveLength(3)
  })
  test('one sign for each person, and it is taken off again', async () => {
    await start()
    const place = { channel: invoices, message: idAt('08:00') }
    expect(await w.out('react-to-message', { ...place, sign: '👍' })).toEqual({ ...place, answerTo: null, sign: '👍' })
    // twice is once
    await w.done('react-to-message', { ...place, sign: '👍' })
    expect((await w.out('read-message', place)).reactions).toEqual([{ sign: '👍', times: 1 }])
    await w.done('take-reaction-back', { ...place, sign: '👍' })
    expect((await w.out('read-message', place)).reactions).toEqual([])
    for (const sign of ['like', '👍👍', 'x', '']) await w.refused('react-to-message', { ...place, sign }, /./)
    await w.done('react-to-message', { ...place, message: idAt('08:05'), answerTo: idAt('08:00'), sign: '👩‍💻' })
    expect((await w.out('read-answers', place))[0].reactions).toEqual([{ sign: '👩‍💻', times: 1 }])
  })
})

describe('once, with the line cut at every request', () => {
  const input = { channel: invoices, subject: 'Month end', text: `Done, [@Eddie](mention:${EDDIE})` }
  const one = (place: string, text: string) => (_: unknown, where: string) => expect({ where, found: w.said(place).filter((each) => each.from === 'mia' && !each.deleted).map((each) => each.text.replaceAll(/<[^>]*>/g, '')) }).toEqual({ where, found: [text] })
  test('a message, an answer and one in a chat', async () => {
    expect(await w.broken('post-in-channel', async () => input, one(invoices, 'Done, Eddie Editor'))).toBeGreaterThanOrEqual(4)
    await w.broken('answer-in-thread', async () => { await start(); return { channel: invoices, message: idAt('08:00'), text: 'Today' } }, one(invoices, 'Today'))
    await w.broken('write-in-chat', async () => ({ chat: refund(), text: 'Today' }), (output, where) => one(output.chat, 'Today')(output, where))
    await w.broken('write-in-chat', async () => ({ person: ADAM, text: 'Hello' }), (output, where) => one(output.chat, 'Hello')(output, where))
  }, 120_000)
  test('with files: each lies there once', async () => {
    const names = () => Object.values(w.state().drives as Record<string, { items: any[] }>).flatMap(({ items }) => items).map(({ name, path }) => String(name ?? path).split('/').at(-1)!).filter((name) => /^[ab]\b.*\.pdf$/.test(name)).sort()
    await w.broken('post-in-channel', async () => ({ ...input, files: [w.file('a.pdf', 'a'), w.file('b.pdf', 'b')] }), (output, where) => {
      one(invoices, 'Done, Eddie Editor')(output, where)
      expect({ where, files: output.files, names: names() }).toEqual({ where, files: ['a.pdf', 'b.pdf'], names: ['a.pdf', 'b.pdf'] })
    })
  }, 120_000)
  test('what becomes of an own message', async () => {
    const own = async (more: JsonObject = {}, text = 'One') => {
      const { message } = await w.out('post-in-channel', { channel: invoices, text })
      return { channel: invoices, message, ...more }
    }
    const texts = (wanted: string[]) => (_: unknown, where: string) => expect({ where, texts: w.said(invoices).filter(({ deleted }) => !deleted).map(({ text }) => text) }).toEqual({ where, texts: wanted })
    await w.broken('change-message', () => own({ text: 'Two' }), (output, where) => {
      texts(['Two'])(output, where)
      expect({ where, before: output.before }).toEqual({ where, before: 'One' })
    })
    await w.broken('put-message-back', () => own({ before: 'Two', now: 'One' }), texts(['Two']))
    await w.broken('take-message-back', () => own(), texts([]))
    await w.broken('bring-message-back', async () => { const place = await own(); await w.done('take-message-back', place); return place }, texts(['One']))
    await w.broken('react-to-message', () => own({ sign: '👍' }), texts(['One']))
    await w.broken('take-reaction-back', async () => { const place = await own({ sign: '👍' }); await w.done('react-to-message', place); return place }, texts(['One']))
  }, 120_000)
  test('the same words written twice on purpose stand there twice', async () => {
    for (let one = 0; one < 2; one++) await w.done('post-in-channel', { channel: invoices, text: 'Reminder' })
    expect(standing().map(({ text }) => text)).toEqual(['Reminder', 'Reminder'])
  })
  test('nobody may read there: it says that it cannot see it, and does not write again', async () => {
    await w.signIn('mia', [], 'ChannelMessage.Send', 'User.ReadBasic.All')
    w.onTheWay(async ([method], send) => { const answer = await send(); if (method === 'POST') throw new TypeError('The line broke.'); return answer })
    const { call, written } = w.callOf('post-in-channel', { channel: invoices, text: 'x' })
    expect((await w.connector.write(call)).kind).toBe('not_known')
    w.onTheWay((_, send) => send())
    w.later(60_000)
    const again = await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })
    expect(again).toMatchObject({ kind: 'not_known' })
    expect((again as { message: string }).message).toContain('may not read there')
    expect(w.said(invoices)).toHaveLength(1)
  })
  test('too fast: it waits its time and then goes, and nothing goes twice', async () => {
    w.apps.fault({ fault: 'limit_429', service: 'microsoft', times: 1 } as never)
    const outcome = await w.ask('post-in-channel', { channel: invoices, text: 'x' })
    expect(outcome.kind === 'done' ? 1 : 0).toBe(w.said(invoices).length)
  })
})

describe('who may', () => {
  test('only where the area allows it, for each action', async () => {
    await start()
    const [message, place] = [idAt('08:00'), `${TEAM}/19:x@thread.tacv2`]
    for (const [action, more] of [['read-channel-messages', {}], ['read-answers', { message }], ['read-message', { message }], ['answer-in-thread', { message, text: 'x' }], ['change-message', { message, text: 'x' }], ['take-message-back', { message }], ['react-to-message', { message, sign: '👍' }], ['delete-channel', {}]] as Array<[string, JsonObject]>) {
      Object.assign(w.settings, { only: { [action]: { channel: [place] } } })
      const asked = w.asked.length
      expect({ action, ...(await w.ask(action, { channel: invoices, ...more })) }).toMatchObject({ action, kind: 'not_sent', code: 'value_not_allowed' })
      // and by its chat nobody comes around the list
      if (['read-message', 'change-message', 'take-message-back', 'react-to-message'].includes(action)) expect({ action, ...(await w.ask(action, { chat: refund(), ...more })) }).toMatchObject({ action, kind: 'not_sent', code: 'value_not_allowed' })
      expect(w.asked).toHaveLength(asked)
    }
  })
  test('each action says which right is missing, and a program is told that a person is needed', async () => {
    await w.signIn('mia', [], 'User.ReadBasic.All')
    const actions = Object.entries(w.app.actions).filter(([, one]) => ['talks', 'messages', 'teams'].includes(one.part ?? ''))
    expect(actions.length).toBeGreaterThan(33)
    const inputs: JsonObject = { chat: '19:0123456789abcdef0123456789abcdef@thread.v2', channel: invoices, team: TEAM, message: idAt('08:00'), text: 'x', sign: '👍', before: {}, now: {}, name: 'x', people: [EDDIE, ADAM], person: EDDIE, picture: 'aWQ9', words: 'x', meeting: 'MSo1', title: 'x', start: '2027-03-23T09:00:00Z', end: '2027-03-23T10:00:00Z' }
    for (const [action, one] of actions) {
      const { properties = {}, required = [] } = one.input as { properties?: Record<string, { type: string }>; required?: string[] }
      const input = Object.fromEntries(Object.keys(properties).filter((name) => required.includes(name) || name === 'channel' || (name === 'chat' && !('channel' in properties) && !('person' in properties)) || (name === 'team' && !('channel' in properties)) || (name === 'person' && !('chat' in properties && !('channel' in properties)))).map((name) => [name, properties[name]!.type === 'string' && typeof inputs[name] === 'object' ? 'x' : inputs[name]!]))
      const outcome = await w.ask(action, input)
      expect({ action, code: (outcome as { code?: string }).code, input }).toEqual({ action, code: 'right_missing', input })
      expect((outcome as { message: string }).message).toMatch(/\([A-Z][\w.]+\)/)
    }
    await w.asProgram([], 'User.Read.All')
    const asked = w.asked.length
    for (const [action, one] of actions) if (one.person_only) expect({ action, ...(await w.ask(action, { channel: invoices, text: 'x' })) }).toMatchObject({ action, kind: expect.stringMatching(/^(refused|not_sent)$/) })
    expect(w.asked).toHaveLength(asked)
  })
  test('for a chat of others and for one who left, nobody writes', async () => {
    const { chat } = await w.out('write-in-chat', { person: EDDIE, text: 'x' })
    await w.signIn('adam')
    expect(await w.ask('write-in-chat', { chat, text: 'x' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    await w.refused('write-in-chat', { person: ADAM, text: 'x' }, /the account itself/)
    await w.refused('write-in-chat', { person: MIA, chat, text: 'x' }, /[Ss]ay either/)
    await w.refused('write-in-chat', { chat, text: 'x', call: 'team' }, /./)
  })
})
