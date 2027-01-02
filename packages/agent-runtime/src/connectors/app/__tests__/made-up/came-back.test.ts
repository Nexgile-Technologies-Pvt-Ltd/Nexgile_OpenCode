/** A mail that does not arrive (#2215), at the made-up Gmail and Outlook: their reports are mails in the same mailbox, as the mail systems write them. */
import { describe, expect, test } from 'bun:test'
import type { CameBackThen, JsonObject, SentBefore, ToolCall } from '../../../../contracts/index.ts'
import type { AppConnector } from '../../index.ts'
import { docusignWorld, KIM } from './docusign-world.ts'
import { EDDIE, googleWorld, MIA } from './google-world.ts'
import { INVOICES, microsoftWorld } from './microsoft-world.ts'

const [NOBODY, FULL, SLOW, OTTO] = ['nobody@northwind.test', 'full@northwind.test', 'slow@northwind.test', 'otto@northwind.test']
const MINUTE = 60_000

interface World { readonly connector: AppConnector; now(): Date; later(ms: number): void; callOf(action: string, input: JsonObject, more?: Partial<ToolCall>): { call: ToolCall } }

/** Sends something, and keeps what the Runtime keeps about it. */
async function sent(w: World, action: string, input: JsonObject, more: Partial<ToolCall> = {}): Promise<{ call: ToolCall; one: SentBefore }> {
  const { call } = w.callOf(action, { subject: 'Your order', ...(action !== 'send-for-signing' && { text: 'It is on its way.' }), ...input }, more)
  const at = w.now().toISOString()
  const outcome = await w.connector.write(call)
  if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
  w.later(MINUTE)
  return { call, one: { key: call.key, attemptId: call.attemptId, operation: call.operation, person: call.person, input: call.input, at, output: outcome.output } }
}
async function back(w: World, ...all: Array<{ call: ToolCall; one: SentBefore }>): Promise<CameBackThen[]> {
  const ones = all.map(({ one }) => one)
  const outcome = await w.connector.cameBack!.look(all.at(-1)!.call, { since: ones.map(({ at }) => at).sort()[0]!, sent: ones })
  if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
  return (outcome.output as unknown as { back: CameBackThen[] }).back
}
const inShort = (found: readonly CameBackThen[], all: ReadonlyArray<{ one: SentBefore }>) => found.map(({ attemptId, why, who, isLate }) => [all.findIndex(({ one }) => one.attemptId === attemptId), why, who, isLate])
/** Everything that the connector asks for while a test looks changes nothing. */
const onlyReads = (asked: readonly string[], from: number) => { expect(asked.slice(from).filter((one) => !one.startsWith('GET '))).toEqual([]) }

describe('Gmail', () => {
  const w = googleWorld()
  const write = (to: string[], more: JsonObject = {}) => sent(w, 'send-mail', { person: MIA, to, ...more })

  test('of several mails only the one that did not arrive is named, with the reason, and each time the same', async () => {
    const all = [await write([OTTO]), await write([NOBODY]), await write([FULL])]
    const from = w.asked.length
    const found = await back(w, ...all)
    expect(inShort(found, all)).toEqual([[1, 'no_address', [NOBODY], false], [2, 'full', [FULL], false]])
    expect(found[0]!.said).toContain('does not exist')
    expect(await back(w, ...all)).toEqual(found)
    onlyReads(w.asked, from)
  })
  test('of two addresses in one mail the one that it did not reach is named', async () => {
    const mail = await write([OTTO, NOBODY])
    expect(inShort(await back(w, mail), [mail])).toEqual([[0, 'no_address', [NOBODY], false]])
  })
  test('a mail that waits for now is late, and not lost', async () => {
    const mail = await write([SLOW])
    expect(inShort(await back(w, mail), [mail])).toEqual([[0, 'not_reached', [SLOW], true]])
  })
  test('a report about a mail that a person wrote to the same address is none of ours, and ours to it in the same minute is', async () => {
    const before = await write([OTTO])
    await w.out('send-mail', { person: MIA, to: [NOBODY], subject: 'By hand', text: 'Hello' })
    w.later(MINUTE)
    expect(await back(w, before)).toEqual([])
    const ours = await write([NOBODY])
    expect(inShort(await back(w, before, ours), [before, ours])).toEqual([[1, 'no_address', [NOBODY], false]])
  })
  test('an answer in a conversation is found as well', async () => {
    const { id } = await w.tell('mail', { to: 'mia', from: NOBODY, subject: 'Order', text: 'Where is it?' })
    const answer = await sent(w, 'answer-mail', { person: MIA, mail: id, to: [NOBODY] })
    expect(inShort(await back(w, answer), [answer])).toEqual([[0, 'no_address', [NOBODY], false]])
  })
  test('each mailbox is a place of its own, and what sends nothing has none', () => {
    const place = (action: string, input: JsonObject) => w.connector.cameBack!.letterOf(w.callOf(action, { ...(action !== 'delete-draft' && { to: [OTTO], subject: 'x', text: 'x' }), ...input }).call)?.place ?? null
    expect(place('send-mail', { person: MIA, to: [OTTO] })).toBe(place('answer-mail', { person: MIA, mail: 'x', to: [NOBODY] }))
    expect(place('send-mail', { person: MIA, to: [OTTO] })).not.toBe(place('send-mail', { person: EDDIE, to: [OTTO] }))
    expect([place('draft-mail', { person: MIA, to: [OTTO] }), place('delete-draft', { person: MIA, draft: 'x' })]).toEqual([null, null])
  })
  test('who gets it is told in the words of the system, whatever the package calls its fields', () => {
    const { call } = w.callOf('send-mail', {})
    const own = { ...call, operation: { ...call.operation, values: { person: MIA, to: ['${input.customer_mail}'], cc: '${input.others}', subject: 'Your order', text: '${input.sentence}' } }, input: { customer_mail: OTTO, others: [FULL], sentence: 'Hello' } }
    expect(w.connector.cameBack!.letterOf(own)!.to).toEqual([[OTTO], [FULL]])
    expect(w.connector.cameBack!.letterOf(own)!.place).toBe(w.connector.cameBack!.letterOf(w.callOf('send-mail', { person: MIA, to: [OTTO], subject: 'x', text: 'x' }).call)!.place)
  })
  test('without the right to read mails that is said, and not that nothing came back', async () => {
    const mail = await write([NOBODY])
    await w.signIn(MIA, 'gmail.send')
    const outcome = await w.connector.cameBack!.look(mail.call, { since: mail.one.at, sent: [mail.one] })
    expect(outcome.kind).not.toBe('done')
  })
})

describe('Outlook', () => {
  const w = microsoftWorld()
  const write = (to: string[], more: JsonObject = {}) => sent(w, 'send-mail', { to, ...more })

  test('of several mails only the one that did not arrive is named, with the reason, and each time the same', async () => {
    const all = [await write([OTTO]), await write([NOBODY]), await write([FULL]), await write([SLOW])]
    const from = w.asked.length
    const found = await back(w, ...all)
    expect(inShort(found, all)).toEqual([[1, 'no_address', [NOBODY], false], [2, 'full', [FULL], false], [3, 'not_reached', [SLOW], true]])
    expect(await back(w, ...all)).toEqual(found)
    onlyReads(w.asked, from)
  })
  test('what a team sends comes back to the mailbox of the team, and is looked for there', async () => {
    const [team, own] = [await write([NOBODY], { mailbox: INVOICES }), await write([OTTO])]
    expect(w.connector.cameBack!.letterOf(team.call)!.place).not.toBe(w.connector.cameBack!.letterOf(own.call)!.place)
    expect(inShort(await back(w, team), [team])).toEqual([[0, 'no_address', [NOBODY], false]])
    expect(await back(w, own)).toEqual([])
  })
  test('an answer and a mail that was passed on are found as well', async () => {
    const { immutable_id: mail } = await w.tell('mail', { to: 'mia', from: NOBODY, subject: 'Order', text: 'Where is it?' })
    const all = [await sent(w, 'answer-mail', { mail, to: [NOBODY] }), await sent(w, 'forward-mail', { mail, to: [FULL] })]
    expect(inShort(await back(w, ...all), all)).toEqual([[0, 'no_address', [NOBODY], false], [1, 'full', [FULL], false]])
  })
  test('a mail of somebody who only writes about such a report is none', async () => {
    const mail = await write([OTTO])
    await w.tell('mail', { to: 'mia', from: 'otto', subject: 'Undeliverable: Your order', text: `Your message to ${OTTO} could not be delivered.` })
    expect(await back(w, mail)).toEqual([])
  })
})

describe('Docusign', () => {
  const w = docusignWorld()
  const order = (signers: Array<{ name: string; mail: string; turn?: number }>, more: JsonObject = {}): JsonObject => ({ files: [w.file('contract.pdf', '%PDF-1.4 made up')], signers, subject: 'Service contract', ...more })
  const signs = (signers: Array<{ name: string; mail: string; turn?: number }>, more: JsonObject = {}) => sent(w, 'send-for-signing', order(signers, more))
  const envelopeOf = ({ one }: { one: SentBefore }) => (one.output as { envelope: string }).envelope

  test('an envelope whose mail to a signer did not arrive is named, with the address and what the other side said, and nothing is changed', async () => {
    const all = [await signs([KIM]), await signs([{ name: 'Nora Nobody', mail: NOBODY }]), await signs([{ name: 'Fred Full', mail: FULL }])]
    const from = w.asked.length
    const found = await back(w, ...all)
    expect(inShort(found, all)).toEqual([[1, 'no_address', [NOBODY], false], [2, 'full', [FULL], false]])
    expect(found[0]!.said).toContain('does not exist')
    expect(w.asked.length).toBe(from + 1)
    onlyReads(w.asked, from)
  })
  test('the second signer and who gets a copy are written to later, and count then', async () => {
    const envelope = await signs([KIM, { name: 'Nora Nobody', mail: NOBODY, turn: 2 }], { copies: [{ name: 'Fred Full', mail: FULL }] })
    expect(await back(w, envelope)).toEqual([])
    await w.tell('sign', { envelope: envelopeOf(envelope), who: KIM.mail })
    expect(inShort(await back(w, envelope), [envelope])).toEqual([[0, 'no_address', [NOBODY], false]])
  })
  test('nobody waits for one that is voided or declined', async () => {
    const all = [await signs([{ name: 'Nora Nobody', mail: NOBODY }]), await signs([KIM, { name: 'Fred Full', mail: FULL }])]
    expect(await back(w, ...all)).toHaveLength(2)
    await w.tell('void', { envelope: envelopeOf(all[0]!), reason: 'Wrong address' })
    await w.tell('decline', { envelope: envelopeOf(all[1]!), who: KIM.mail, reason: 'No' })
    expect(await back(w, ...all)).toEqual([])
  })
  test('who signs and who gets a copy is told as who gets it, and all of a connection are asked at once', async () => {
    const letter = (signers: Array<{ name: string; mail: string }>, more: JsonObject = {}) => w.connector.cameBack!.letterOf(w.callOf('send-for-signing', order(signers, more)).call)!
    const [one, other] = [letter([KIM], { copies: [{ name: 'Otto Outside', mail: OTTO }] }), letter([{ name: 'Nora Nobody', mail: NOBODY }])]
    expect(JSON.stringify(one.to)).toContain(KIM.mail)
    expect(JSON.stringify(one.to)).toContain(OTTO)
    expect(other.place).toBe(one.place)
    expect(w.connector.cameBack!.letterOf(w.callOf('void-envelope', { envelope: 'x', reason: 'x' }).call)).toBeNull()
  })
})
