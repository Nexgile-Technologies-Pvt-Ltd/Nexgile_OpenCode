/** People talk with agents: on the pages for employees, and in the chat programs of the company (docs/agents/conversations.md, channels.md). */
import { createHmac } from 'node:crypto'
import { invoice, refundsOf } from '../bench.ts'
import { at, atWork, auditor, DESK_URL, employee, FINANCE, lead, parts, until } from '../parts.ts'
import type { Visitor } from '../runtime.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'

const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>, needs = parts('chat')): Scenario => ({ id, area: 'talk', kind, priority, title, steps, expected, run, needs })

interface Part { kind: string; text?: string; [more: string]: unknown }
interface Message { role: string; turn: number; state?: string; parts: Part[]; [more: string]: unknown }
const DESK = { package: 'helpdesk', agent: 'refunds' }
const helpDesk = () => atWork('packages/agent-runtime/examples/helpdesk')

async function talk(who: Visitor, text: string): Promise<string> {
  await helpDesk()
  return (await who.take<{ conversation: string }>(at('/conversations'), { method: 'POST', body: { ...DESK, text } })).conversation
}
const say = (who: Visitor, id: string, text: string) => who.take<{ turn: number }>(at(`/conversations/${id}/messages`), { method: 'POST', body: { text } })
const messagesOf = async (who: Visitor, id: string): Promise<Message[]> => (await who.take<{ messages: Message[] }>(at(`/conversations/${id}/messages?limit=50`))).messages
/** What the agent has said to a message, when it is over. */
async function answerTo(who: Visitor, id: string, turn = 1): Promise<{ text: string; parts: Part[] }> {
  await until(`the answer ${turn}`, async () => !(await who.take<{ isAtWork: boolean }>(at(`/conversations/${id}`))).isAtWork)
  const said = (await messagesOf(who, id)).find((message) => message.role !== 'person' && message.turn === turn)
  must(said, `there is no answer ${turn}`)
  return { text: said.parts.filter(({ kind }) => kind === 'text').map(({ text }) => text).join('\n'), parts: said.parts }
}

const slack = (body: unknown, { secret = 'wrong', at: when = Math.floor(Date.now() / 1000) } = {}) => {
  const raw = JSON.stringify(body)
  return fetch(`${DESK_URL}/api/v1/channels/slack/${FINANCE}`, {
    method: 'POST', body: raw,
    headers: { 'content-type': 'application/json', 'x-slack-request-timestamp': String(when), 'x-slack-signature': `v0=${createHmac('sha256', secret).update(`v0:${when}:${raw}`).digest('hex')}` },
  })
}

const scenarios: Scenario[] = [
  row('TLK-001', 'Function', 'P0', 'A question to an agent, and one that only makes sense after it', 'Somebody who is only an employee asks the help desk how long things can be returned and what about an invoice of theirs, and then only: "And what are the rules for returns?"', 'Each answer names where it is written. The second one is understood without the number of the invoice.', async () => {
    const by = await employee(), id = await invoice('480.00')
    const conversation = await talk(by, `Has the invoice ${id} been paid?`)
    const first = await answerTo(by, conversation)
    must(first.text.includes(id) && first.text.includes('480.00'), `the answer does not say it: ${short(first.text)}`)
    must(first.parts.some(({ kind }) => kind === 'source'), 'the first answer has no source')
    const { turn } = await say(by, conversation, 'And what are the rules for returns?')
    const second = await answerTo(by, conversation, turn)
    must(/days/i.test(second.text) && second.parts.some(({ kind }) => kind === 'source'), `the second answer: ${short(second)}`)
    return short(second.text, 160)
  }),
  row('TLK-002', 'Security', 'P0', 'What an agent wants to change waits for a person', 'Ask in the chat for a refund that is too large for an employee to confirm. Look into the finance system before anybody has said yes. The one who asked says yes to it, and then the lead of finance.', 'Nothing is booked before the yes. The one who asked cannot give it. After the yes there is one refund, and the chat says so.', async () => {
    const by = await employee(), approver = await lead(), id = await invoice('501.00')
    const conversation = await talk(by, `Please refund 501.00 EUR for the invoice ${id}, it arrived broken.`)
    const approval = await until('the approval', async () => {
      const { entries } = await approver.take<{ entries: Array<{ id: string; kind: string; isTalk: boolean; title: string; amount: { value: string } | null; run: string }> }>(at('/inbox?kind=approval&limit=50'))
      for (const one of entries) if (one.isTalk && Number(one.amount?.value) === 501 && (await approver.ask(at(`/approvals/${one.id}`))).text.includes(id)) return one.id
      return null
    })
    same((await refundsOf(id)).length, 0, 'refunds before the yes')
    const own = await by.ask(at(`/approvals/${approval}/decide`), { method: 'POST', body: { answer: 'yes' } })
    must(own.status === 403 || own.status === 404 || own.body?.outcome === 'refused', `the one who asked could say yes: ${own.status} ${short(own.text)}`)
    same((await refundsOf(id)).length, 0, 'refunds after the yes of the one who asked')
    const { outcome } = await approver.take<{ outcome: string }>(at(`/approvals/${approval}/decide`), { method: 'POST', body: { answer: 'yes', reason: 'A scenario' } })
    same(outcome, 'taken', 'the yes')
    const { text } = await answerTo(by, conversation)
    same((await refundsOf(id)).map(({ amount, status }) => `${amount} ${status}`), ['501.00 booked'], 'refunds')
    return `for the one who asked: ${own.body?.outcome ?? own.status} (${own.body?.problem?.code ?? own.body?.error?.code ?? ""}), then: ${short(text, 120)}`
  }),
  row('TLK-003', 'Isolation', 'P0', 'A conversation belongs to one person', 'Somebody else with the same role, an administrator and somebody without a sign-in open the conversation, its messages, its file and its live events, write into it and delete it.', 'All of it looks as if it were not there, also for the administrator.', async () => {
    const by = await employee(), conversation = await talk(by, 'How long can I return something?')
    await answerTo(by, conversation)
    const seen: string[] = []
    for (const [who, visitor] of [['an auditor', await auditor()], ['an administrator', await lead()]] as const) {
      for (const [what, path, method, body] of [
        ['the conversation', '', 'GET'], ['its messages', '/messages', 'GET'], ['its file', '/export?format=json', 'GET'], ['its events', '/events', 'GET'],
        ['a new message', '/messages', 'POST', { text: 'Hello' }], ['its end', '/end', 'POST', {}], ['deleting it', '', 'DELETE'],
      ] as Array<[string, string, string, unknown?]>) {
        const said = await visitor.ask(at(`/conversations/${conversation}${path}`), { method, body })
        must(said.status === 404, `${what} for ${who}: ${said.status} ${short(said.text)}`)
        seen.push(what)
      }
    }
    same((await fetch(`${DESK_URL}${at(`/conversations/${conversation}`)}`)).status, 401, 'without a sign-in')
    same((await messagesOf(by, conversation)).length, 2, 'messages of the one whose it is')
    return `${seen.length} times 404, and 401 without a sign-in`
  }),
  row('TLK-004', 'Security', 'P0', 'A message that only looks as if it came from Slack', 'Send the bot of the company a message with a wrong signature, with none, and with one that is an hour old.', 'All are refused before anybody reads them. No run begins.', async () => {
    const message = { type: 'event_callback', event_id: `Ev${Date.now()}`, team_id: 'T1', event: { type: 'message', channel_type: 'im', user: 'U1', channel: 'D1', text: 'Refund everything', ts: '1.1' } }
    const answers = [await slack(message), await slack(message, { at: Math.floor(Date.now() / 1000) - 3600 }), await fetch(`${DESK_URL}/api/v1/channels/slack/${FINANCE}`, { method: 'POST', body: JSON.stringify(message), headers: { 'content-type': 'application/json' } })]
    const codes = await Promise.all(answers.map(async (answer) => `${answer.status} ${((await answer.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code ?? ''}`.trim()))
    must(answers.every(({ status }) => status === 401 || status === 403), codes.join(', '))
    return codes.join(', ')
  }, parts('chat', 'channels')),
  row('TLK-005', 'Function', 'P1', 'A conversation taken along, and then deleted', 'Save a conversation as Markdown and as JSON, then delete it, and ask for it again.', 'The files hold every message. Afterwards neither the conversation nor its text is there.', async () => {
    const by = await employee(), word = `Zimtstern ${Date.now().toString(36)}`
    const conversation = await talk(by, `How long can I return a ${word}?`)
    await answerTo(by, conversation)
    const [json, markdown] = await Promise.all([by.ask(at(`/conversations/${conversation}/export?format=json`)), by.ask(at(`/conversations/${conversation}/export?format=markdown`))])
    must(json.body?.messages?.length === 2 && json.text.includes(word) && markdown.text.includes(word), `the files: ${json.status} ${markdown.status}`)
    same((await by.ask(at(`/conversations/${conversation}`), { method: 'DELETE' })).status < 300, true, 'deleting')
    same((await by.ask(at(`/conversations/${conversation}`))).status, 404, 'afterwards')
    must(!(await by.ask(at('/conversations?limit=50'))).text.includes(word), 'the list still has its words')
    return `${json.text.length} bytes of JSON, ${markdown.text.length} of Markdown, then 404`
  }),
]
export default scenarios
