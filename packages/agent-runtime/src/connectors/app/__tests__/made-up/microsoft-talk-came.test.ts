/** What starts when somebody writes in a channel of the made-up Teams, and what happens in online meetings (ACT-2). */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, APP, EDDIE, MIA, OTTO } from './microsoft-world.ts'
import { INVOICES_CHANNEL as invoices, type Talk, teamsWorld } from './teams-world.ts'

const w = teamsWorld()
const MINUTE = 60_000
/** The look at the last minutes, as the Runtime makes it each minute. */
const look = async (chosen: JsonObject, minutes = 10) => {
  w.later(2_000)
  return w.connector.happened({ areaId: 'office', connection: 'desk', app: APP, start: 'message-came', version: '1', since: new Date(w.now().getTime() - minutes * MINUTE), until: w.now(), chosen } as never)
}
const came = async (chosen: JsonObject, minutes?: number): Promise<any[]> => {
  const found = await look({ channel: invoices, ...chosen }, minutes)
  if (!found.ok) throw new Error(JSON.stringify(found))
  return found.entries.map(({ output }) => output)
}
const texts = async (chosen: JsonObject, minutes?: number) => (await came(chosen, minutes)).map(({ text }) => text)
/** So many minutes ago. */
const ago = (minutes: number) => new Date(w.now().getTime() - minutes * MINUTE).toISOString()
const named = (name: string, kind: 'channel' | 'team') => ({ id: 0, mentionText: name, mentioned: { conversation: { id: kind === 'channel' ? invoices.split('/')[1]! : invoices.split('/')[0]!, displayName: name, conversationIdentityType: kind } } })

describe('somebody writes in a channel', () => {
  test('each message once, with where to answer, and with a word as a whole one', async () => {
    await w.talk('Finance/Invoices',
      { person: 'eddie', text: 'An order for paper', subject: 'Paper', at: ago(9), answers: [{ person: 'adam', text: 'Which ORDER?', at: ago(4) }] },
      { person: 'eddie', text: 'The border is closed', at: ago(8) }, { person: 'eddie', text: 'Bestellung: 5 Stück', at: ago(7) }, { event: { '@odata.type': '#microsoft.graph.membersAddedEventMessageDetail' }, at: ago(6) })
    expect(await texts({})).toEqual(['An order for paper', 'The border is closed', 'Bestellung: 5 Stück', 'Which ORDER?'])
    const [first, second] = await came({ words: 'order' })
    expect(first).toMatchObject({ subject: 'Paper', writtenBy: 'Eddie Editor', isBot: false, answerTo: null, channel: invoices })
    expect([first.talk, second.talk, second.answerTo]).toEqual([first.message, first.message, first.message])
    // with this number the workflow answers in the right talk
    await w.done('answer-in-thread', { channel: invoices, message: second.talk, text: 'For paper' })
    expect(w.said(invoices).at(-1).root).toBe(first.message)
    expect(await texts({ words: 'paper' })).toEqual(['An order for paper'])
    expect(await texts({ words: '5 bestellung' })).toEqual(['Bestellung: 5 Stück'])
    expect(await texts({ words: 'or.er' })).toEqual([])
    expect(await texts({ answers: false })).toEqual(['An order for paper', 'The border is closed', 'Bestellung: 5 Stück'])
    // the numbers are the same with every look, so the Runtime knows what it has started
    const found = await look({ channel: invoices, words: 'order' })
    expect(found.ok && found.entries.map(({ name }) => name)).toEqual((await look({ channel: invoices, words: 'order' }) as any).entries.map(({ name }: any) => name))
  })
  test('by who writes and who is named', async () => {
    const mention = { id: 0, mentionText: 'Mia Member', mentioned: { user: { id: '61533a9f-ced7-4f1b-a36d-8f0ce14f5500', displayName: 'Mia Member', userIdentityType: 'aadUser' } } }
    await w.talk('Finance/Invoices', { person: 'eddie', html: '<p><at id="0">Mia Member</at> look</p>', mentions: [mention], at: ago(9) }, { person: 'adam', text: 'Mia Member, look', at: ago(8) }, { person: 'adam', html: '<p><at id="0">Invoices</at> hear</p>', mentions: [named('Invoices', 'channel')], at: ago(7) }, { person: 'adam', html: '<p><at id="0">Finance</at> hear</p>', mentions: [named('Finance', 'team')], at: ago(6) })
    expect(await texts({ from: ADAM })).toHaveLength(3)
    expect(await texts({ names: MIA })).toEqual(['@Mia Member look'])
    expect(await texts({ names: 'channel' })).toEqual(['@Invoices hear'])
    expect(await texts({ names: 'team' })).toEqual(['@Finance hear'])
    expect(await texts({ names: MIA, from: ADAM })).toEqual([])
    for (const chosen of [{ from: 'eddie' }, { names: 'everybody' }, { from: OTTO }, { channel: 'Invoices' }] as JsonObject[]) expect(await look({ channel: invoices, ...chosen })).toMatchObject({ ok: false, code: 'bad_input' })
  })
  test('one who is no mail address is said by name, before anybody asks Teams', async () => {
    w.asked.length = 0
    expect(await look({ channel: invoices, from: MIA, names: 'Mia Member' })).toMatchObject({ ok: false, code: 'bad_input', message: expect.stringContaining('"Mia Member" is no mail address') })
    expect(w.asked).toEqual([])
  })
  test('the own ones start nothing, or a workflow that writes there would start itself again', async () => {
    await w.done('post-in-channel', { channel: invoices, text: 'Mine' })
    expect(await texts({})).toEqual([])
    expect(await texts({ own: true })).toEqual(['Mine'])
  })
  test('one that was taken back before the look starts nothing, and one that was only changed is not new', async () => {
    await w.talk('Finance/Invoices', { person: 'mia', text: 'Old', at: ago(60) }, { person: 'mia', text: 'Gone', at: ago(3) })
    const [old, gone] = w.said(invoices)
    await w.done('change-message', { channel: invoices, message: old.id, text: 'Old, but changed' })
    await w.done('take-message-back', { channel: invoices, message: gone.id })
    expect(await texts({ own: true })).toEqual([])
    expect(await texts({ own: true }, 120)).toEqual(['Old, but changed'])
  })
  test('700 at once are all there, in their order, also when nobody has looked for a day', async () => {
    await w.talk('Finance/Invoices', ...Array.from({ length: 700 }, (_, one): Talk => ({ person: 'eddie', text: `${one}`, at: new Date(w.now().getTime() - 20 * 60 * MINUTE + one * 1000).toISOString() })))
    const all: string[] = []
    let since = new Date(w.now().getTime() - 24 * 60 * MINUTE)
    for (let looks = 0; looks < 20; looks++) {
      w.later(5_000)
      const found = await w.connector.happened({ areaId: 'office', connection: 'desk', app: APP, start: 'message-came', version: '1', since, until: w.now(), chosen: { channel: invoices } } as never)
      if (!found.ok) throw new Error(JSON.stringify(found))
      all.push(...found.entries.map(({ output }) => (output as { text: string }).text).filter((text) => !all.includes(text)))
      if (!found.more) break
      since = found.entries.at(-1)!.at
    }
    expect(all).toEqual(Array.from({ length: 700 }, (_, one) => `${one}`))
  }, 60_000)
  test('more than 3,000 talks since the last look: it says so with a way out, and no message is left out in silence', async () => {
    await w.talk('Finance/Invoices', ...Array.from({ length: 3_001 }, (_, one): Talk => ({ person: 'eddie', text: `${one}`, at: new Date(w.now().getTime() - 60 * MINUTE + one * 1000).toISOString() })))
    expect(await look({ channel: invoices }, 90)).toMatchObject({ ok: false, code: 'server_refused', message: expect.stringMatching(/^More than 3,000 talks of this channel have moved .+ begins anew\.$/) })
    // up to there it goes on
    expect(await look({ channel: invoices }, 60)).toMatchObject({ ok: true })
  }, 60_000)
  test('a channel that the account may not see is a refusal, and not silence', async () => {
    await w.signIn('nora')
    expect(await look({ channel: invoices })).toMatchObject({ ok: false, code: 'not_allowed' })
    await w.signIn('mia', [], 'User.ReadBasic.All')
    expect(await look({ channel: invoices })).toMatchObject({ ok: false, code: expect.stringMatching(/^(right_missing|not_allowed)$/) })
  })
  test('a quiet channel costs one request, and a chosen person one more', async () => {
    await w.talk('Finance/Invoices', { person: 'eddie', text: 'Old', at: ago(600) })
    await look({ channel: invoices })
    w.asked.length = 0
    await look({ channel: invoices })
    expect(w.asked.filter((one) => !one.endsWith('/me'))).toHaveLength(1)
  })
})

describe('an online meeting', () => {
  const start = '2027-03-23T10:00:00+01:00'
  const make = (more: JsonObject = {}) => w.out('make-online-meeting', { title: 'Refund 4711', start, ...more })
  test('is made with its link, lasts half an hour, and is gone when it is cancelled', async () => {
    const made = await make({ people: [EDDIE, OTTO] })
    expect(made).toMatchObject({ title: 'Refund 4711', start: '2027-03-23T09:00:00Z', end: '2027-03-23T09:30:00Z', joinLink: expect.stringContaining('https://teams.microsoft.com/l/meetup-join/'), code: expect.any(String), passcode: expect.any(String) })
    const [{ meeting }] = w.state().meetings
    expect(w.state().meetings).toMatchObject([{ by: MIA, people: [{ upn: EDDIE, role: 'attendee' }, { upn: OTTO, role: 'attendee' }] }])
    await w.done('cancel-online-meeting', { meeting })
    expect(w.state().meetings).toEqual([])
    // twice is no harm
    await w.done('cancel-online-meeting', { meeting })
    for (const [wrong, words] of [[{ end: start }, /end after/], [{ start: 'tomorrow' }, /no moment|has to be/], [{ people: ['eddie'] }, /mail address/], [{ title: ' ' }, /title/]] as Array<[JsonObject, RegExp]>) await w.refused('make-online-meeting', { title: 'x', start, ...wrong }, words)
  })
  test('is made once, wherever the line breaks', async () => {
    const once = (output: any, where: string) => expect({ where, meetings: w.state().meetings.map(({ meeting }: any) => meeting) }).toEqual({ where, meetings: [output.meeting] })
    await w.broken('make-online-meeting', async () => ({ title: 'Refund', start }), once)
    await w.broken('cancel-online-meeting', async () => ({ meeting: (await make()).meeting }), (_, where) => expect({ where, meetings: w.state().meetings }).toEqual({ where, meetings: [] }))
  }, 60_000)
  const talked = async (says: JsonObject[], more: JsonObject = {}) => {
    const { meeting, joinLink } = await make()
    await w.tell('transcript', { meeting, says, ...more })
    return { meeting, joinLink }
  }
  test('its notes say who has said what, by its number or its link, and the ones of before are named', async () => {
    const { meeting, joinLink } = await talked([{ who: 'mia', text: 'Is &lt;4711&gt; paid?' }, { who: 'eddie', text: 'Yes,' }, { who: 'eddie', text: 'today. שלום' }], { at: '2027-03-23T09:00:00Z' })
    const notes = await w.out('read-meeting-notes', { meeting })
    expect(notes).toMatchObject({ meeting, title: 'Refund 4711', hasNames: true, text: 'Mia Member: Is <4711> paid?\nEddie Editor: Yes, today. שלום', startedAt: '2027-03-23T09:00:00Z', others: [] })
    await w.tell('transcript', { meeting, says: [{ who: 'mia', text: 'Once more' }], at: '2027-03-24T09:00:00Z' })
    const later = await w.out('read-meeting-notes', { meeting: joinLink })
    expect(later.text).toBe('Mia Member: Once more')
    expect(later.others.map(({ startedAt }: any) => startedAt)).toEqual(['2027-03-23T09:00:00Z'])
    expect((await w.out('read-meeting-notes', { meeting, note: later.others[0].note })).text).toContain('Yes, today')
    await w.refused('read-meeting-notes', { meeting, note: 'MSMx' }, /no notes with this number/)
    await w.refused('read-meeting-notes', { meeting: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0' }, /knows no meeting/)
  })
  test('nothing was written down, the names are kept back, or all of it is', async () => {
    const { meeting } = await make()
    const none = (await w.done('read-meeting-notes', { meeting })) as any
    expect([none.output.text, none.notes.join(' ')]).toEqual([null, expect.stringContaining('written down nothing')])
    await w.tell('transcript', { meeting, says: [{ who: 'mia', text: 'Is it paid?' }] })
    await w.tell('transcript', { speakers: false })
    const nameless = (await w.done('read-meeting-notes', { meeting })) as any
    expect(nameless.output).toMatchObject({ hasNames: false })
    expect(nameless.output.text).not.toContain('Mia')
    expect(nameless.notes.join(' ')).toContain('names are missing')
    await w.tell('transcript', { transcripts: false })
    await w.refused('read-meeting-notes', { meeting }, /turned it off/, 'not_allowed')
  })
  test('nobody reads notes before the area has named this action', async () => {
    const { meeting } = await talked([{ who: 'mia', text: 'Secret' }])
    const named = w.settings.actions
    delete w.settings.actions
    const asked = w.asked.length
    const outcome = await w.ask('read-meeting-notes', { meeting })
    expect(outcome).toMatchObject({ kind: 'not_sent', code: 'action_not_allowed' })
    expect(w.asked).toHaveLength(asked)
    // everything else goes on without a name
    expect(await w.out('list-teams')).toHaveLength(2)
    w.settings.actions = ['read-meeting-notes']
    expect((await w.out('read-meeting-notes', { meeting })).text).toBe('Mia Member: Secret')
    expect(await w.ask('list-teams')).toMatchObject({ kind: 'not_sent', code: 'action_not_allowed' })
    w.settings.actions = named!
  })
  test('of somebody else stays closed', async () => {
    const { meeting } = await talked([{ who: 'mia', text: 'Secret' }])
    await w.signIn('adam')
    const outcome = await w.ask('read-meeting-notes', { meeting })
    expect(outcome).toMatchObject({ kind: 'refused', code: expect.stringMatching(/^not_(found|allowed)$/) })
    expect(JSON.stringify(outcome)).not.toContain('Secret')
  })
})
