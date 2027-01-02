/**
 * The scripted model plays the agents of the examples, so that somebody without a key can try them from the letter to the refund: the return
 * desk and its two helpers in packages/adk/examples/returned-goods, the reader of letters in packages/agent-runtime/examples/refund, the
 * help desk in packages/agent-runtime/examples/helpdesk, with which people talk, whoever sorts letters in the package of `nexgile-agents init` and
 * in the first example of each kit (packages/adk/README.md, sdks/python/README.md), and the dispatcher in packages/agent-spec/fixtures/v1/parcels,
 * who asks the agent of a freight company, the reader of bills in packages/agent-spec/fixtures/v1/bills
 * (`made-up-bill-reader.ts`), the buyer on a computer of its own (`made-up-buyer.ts`), the two of the data team who repair a delivery of files on a workbench (`made-up-data-clerk.ts`), whoever repairs the mistake of an issue in a repository (`made-up-repairer.ts`), whoever shows the turnover beside the chat (`made-up-turnover.ts`), and the writer and the bookkeeper of a shop (`made-up-shop.ts`). It also plays the help desk of the app store (`made-up-help-desk.ts`), the help of a shop for people without an account (`made-up-lamp-help.ts`), the projects "Prepare a visit" and "Answer mentions and comments"
 * (`made-up-sales.ts`), keeps the minutes of a conversation that has become long, judges (`made-up-judge.ts`), and answers questions about runs (`asked-about-runs.ts`). It is a program of a few rules and does what their instructions say, with what their tools give. Whoever asks something else gets the fixed
 * sentence.
 */
import { factsModel } from '../../apps/agent-runtime/src/__tests__/facts-model.ts'
import { playRunQuestion } from './asked-about-runs.ts'
import { readBill } from './made-up-bill-reader.ts'
import { buyer } from './made-up-buyer.ts'
import { dataTeam } from './made-up-data-clerk.ts'
import { playHelpDeskOfStore } from './made-up-help-desk.ts'
import { isRepairer, repairer } from './made-up-repairer.ts'
import { isJudge, playJudge } from './made-up-judge.ts'
import { playLampHelp } from './made-up-lamp-help.ts'
import { type Company, playCommentWriter, playVisitWriter } from './made-up-sales.ts'
import { playBookkeeper, playShopWriter } from './made-up-shop.ts'
import { asksForTopics, playMadeUpTopics } from './made-up-topics.ts'
import { playTurnover } from './made-up-turnover.ts'
import { playTranslator } from './translated-texts.ts'
import { messageText, offeredToolName, type FakeResponder, type FakeTurn } from '../../apps/electron/e2e/support/fake-llm-server.ts'

interface Message { role: string; content: unknown }

/** What the Runtime marked as data in a message, `<data-… source="…">`, read as JSON. */
export function dataIn(messages: readonly Message[]): unknown[] {
  return messages.flatMap((message) => [...messageText(message).matchAll(/<(data-[0-9a-f]+) [^>]*>\n([\s\S]*?)\n<\/\1>/g)].map(([, , inner]) => {
    try {
      return JSON.parse(inner!) as unknown
    } catch {
      return inner
    }
  }))
}
const fieldOf = (values: readonly unknown[], name: string): any => (values.findLast((value) => typeof value === 'object' && value !== null && name in value) as Record<string, unknown> | undefined)?.[name]

/** The letter of a customer. When it came as a file, its number stands in the input, and the texts of the files stand behind that. */
function letterIn(input: readonly unknown[]): string {
  const letter = String(fieldOf(input, 'letter') ?? '')
  return /^file-[0-9a-f-]{36}$/.test(letter) ? input.filter((one) => typeof one === 'string').join('\n') : letter
}

/** The words with which a customer says why something comes back, for each reason that the warehouse writes down. */
const WORDS: Record<string, RegExp> = {
  damaged: /broken|damaged|cracked|scratch|kaputt|besch\u00e4digt/i,
  'wrong item': /wrong|not what|different|another one|falsch/i,
  'not needed': /not need|no longer|too many|changed (my|our) mind|nicht mehr/i,
}

/** The same for the reader of letters, who has other words for it. */
const REASONS: Array<[string, RegExp]> = [
  ['broken', /broken|damaged|cracked|scratch|kaputt|besch\u00e4digt|zerbrochen/i],
  ['late', /\blate\b|weeks? after|versp\u00e4tet|zu sp\u00e4t/i],
  ['wrong-item', /wrong|not what|falsch/i],
]
/** What a letter is about, for the first package that somebody makes: `nexgile-agents init`, and the first example of each kit. */
const TOPICS: Array<[string, RegExp]> = [
  ['refund', /money back|refund|broken|damaged|geld zur\u00fcck|erstatt|kaputt|besch\u00e4digt|zerbrochen/i],
  ['delivery', /deliver|parcel|arriv|where is|liefer|paket|wo ist|wo bleibt/i],
]
/** Why the person of a conversation wants it: what they said last counts more than what they said about something else before. */
const reasonIn = (said: readonly string[]): string => said.toReversed().map((words) => REASONS.find(([, one]) => one.test(words))?.[0]).find((reason) => reason !== undefined) ?? 'other'

interface InvoiceOfList { id: string; total: string; description: string }

/** "120", "1,200.50" and "1.200,50" as the Runtime writes an amount. */
function amountIn(letter: string): string | undefined {
  const written = /(\d[\d.,]*\d|\d) ?(?:euros?\b|eur\b|\u20ac)/i.exec(letter)?.[1]
  if (!written) return undefined
  const [, whole, cents = ''] = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(written)!
  return `${whole!.replace(/[.,]/g, '')}.${cents.padEnd(2, '0')}`
}

/** What a help desk hears: what the person has said in this conversation, and what its tools have answered to the last message. `older`: what stands before a long one in place of its first messages. */
interface Talk { said: string[]; before: string[]; answers: string[]; older: string }
const INVOICE = /\binv-\d+\b/gi
const invoicesIn = (texts: readonly string[]): string[] => [...new Set(texts.flatMap((text) => text.match(INVOICE) ?? []).map((id) => id.toLowerCase()))]
const signIn = (text: string | undefined): string => /\[source \d+\]/.exec(text ?? '')?.[0] ?? ''

/** The invoice that a message is about. "It" is the last one of the conversation, and "the other one" one that the last answer was not about. */
function invoiceOf({ said, before }: Talk): string | undefined {
  const [last, all] = [said.at(-1)!, invoicesIn(said)]
  const [named] = invoicesIn([last])
  if (named) return named
  if (/\b(other|andere\w*)\b/i.test(last)) return all.findLast((id) => !before.at(-1)?.toLowerCase().includes(id))
  return /\b(it|that|this|them|sie|die|diese|davon|daf\u00fcr)\b/i.test(last) ? all.at(-1) : undefined
}

/** The Runtime puts it before the first message that the agent hears word for word. */
const OLDER = /^(?:<(data-[0-9a-f]+) source="(?:summary of the earlier messages|from messages that are left out)[^"]*">\n[\s\S]*?\n<\/\1>\s+)*(?:\[(?:This conversation is long|Messages? \d|The messages \d)[^\]]*\]\s+)+/
/** What the Runtime writes behind each message: who has written it, when the agent may know that, and when it was sent. */
const WHO_AND_WHEN = /\n+(?:<(data-[0-9a-f]+) source="the person who has written this[^"]*">\n(.*)\n<\/\1>\s*)?\[Sent on [^\]]*\]\s*$/
const FIRST = /\b(first|erste[nrms]?)\b/i
const DECIDED = /\bwhat (?:did|have) we (?:decide|agree|do)|\bwhat became of|\bwas (?:haben|hatten) wir\b.*\b(?:entschieden|beschlossen|vereinbart|gemacht)|\bwas wurde aus/i

/** What became of a refund that was wanted, in English and German. A newer answer says it itself, and of an older one the record in the summary does. */
function decidedAbout({ said, before, older }: Talk): [string, string] {
  const [last, all] = [said.at(-1)!, invoicesIn([older, ...said])]
  const invoiceId = invoicesIn([last])[0] ?? (FIRST.test(last) ? all[0] : all.at(-1))
  if (invoiceId === undefined) return ['We have not talked about an invoice yet.', 'Wir haben noch \u00fcber keine Rechnung gesprochen.']
  const answer = before.findLast((text) => invoicesIn([text]).includes(invoiceId) && /is booked|ist gebucht/.test(text))
  if (answer) return [`We decided this: ${answer}`, `Das haben wir entschieden: ${answer}`]
  const act = [...older.matchAll(/^- (\d+): book-(?:large-)?refund \((.*)\): (.*)\.$/gm)].findLast(([, , input]) => invoicesIn([input!]).includes(invoiceId))
  if (!act) return [`We have decided nothing about ${invoiceId} yet.`, `Zu ${invoiceId} haben wir noch nichts entschieden.`]
  const [, turn, input, state] = act
  const amount = /\bamount: ([\d.]+)/.exec(input!)?.[1]
  const [english, german] = BECAME[state!] ?? ['did not come to its end', 'kam nicht zu Ende']
  return [`About ${invoiceId}, in your message ${turn}: the refund of ${amount} EUR ${english}.`, `Zu ${invoiceId}, in Ihrer Nachricht ${turn}: Die Erstattung von ${amount} EUR ${german}.`]
}
/** By the words of the Runtime (`STATES` in packages/agent-runtime/src/agent-step/older-messages.ts). */
const BECAME: Record<string, [string, string]> = {
  'it was done': ['was booked', 'wurde gebucht'], 'a person has refused it': ['was refused by a person', 'wurde von einem Menschen abgelehnt'], 'a person has not decided yet': ['still waits for a person', 'wartet noch auf einen Menschen'],
}

/** The minutes of a conversation that has become long, as the Runtime asks for them (docs/agents/conversations.md): one line for each message. */
function playMinutes(text: string): FakeTurn {
  const short = (words: string, most: number): string => {
    const line = words.replace(/\[source \d+\]/g, '').replace(/\s+/g, ' ').replace(/ ([.,])/g, '$1').trim()
    return line.length <= most ? line : `${line.slice(0, line.lastIndexOf(' ', most)).trim()} \u2026`
  }
  const messages = new Map<number, { said?: string; answer?: string }>()
  for (const [, , before, ofPerson, ofAgent, words] of text.matchAll(/<(data-[0-9a-f]+) source="(?:(the minutes until now)|message (\d+) of the person|the answer of the agent to message (\d+))">\n([\s\S]*?)\n<\/\1>/g)) {
    if (before) continue
    const turn = Number(ofPerson ?? ofAgent)
    messages.set(turn, { ...messages.get(turn), [ofPerson ? 'said' : 'answer']: words! })
  }
  const lines = [...messages].map(([turn, { said = '', answer }]) => `- "${short(said, 160)}"${answer === undefined ? '' : ` The agent answered: "${short(answer, 160)}"`} (message ${turn})`)
  return { content: lines.length === 0 ? 'NOTHING' : lines.join('\n') }
}

/** Long enough to read along, and to press Stop in the middle. */
const EVERYTHING = `This is what I can do for you.

First, I look up an invoice. Write me its number, such as inv-1, and I say over which amount it is, whether it is open, paid or cancelled, and what was paid back of it until now. You see where I have read it, and you can open that place.

Second, I read the rules for returns and refunds in the handbook. Ask me how long a customer has time to send something back, or what counts for a thing that came broken. I tell you what stands there, and in which part, so that you can read on by yourself.

Third, I book a refund. I look first whether the invoice is paid and whether nothing was paid back before. A small amount I book at once, and for a large one I ask somebody who may decide it. You see here that I wait, and who was asked. When nobody agrees, nothing is booked.

What I cannot do: change an invoice, write to a customer, or look into another system. For that, please ask a colleague.`
const ALLES = `Das kann ich f\u00fcr Sie tun.

Erstens sehe ich eine Rechnung nach. Schreiben Sie mir ihre Nummer, zum Beispiel inv-1, und ich sage, \u00fcber welchen Betrag sie ist, ob sie offen, bezahlt oder storniert ist und was davon bisher erstattet wurde. Sie sehen, wo ich es gelesen habe, und k\u00f6nnen diese Stelle \u00f6ffnen.

Zweitens lese ich die Regeln f\u00fcr R\u00fcckgaben und Erstattungen im Handbuch. Fragen Sie mich, wie lange ein Kunde Zeit hat, etwas zur\u00fcckzuschicken, oder was f\u00fcr Ware gilt, die besch\u00e4digt ankam. Ich sage Ihnen, was dort steht und in welchem Teil.

Drittens buche ich eine Erstattung. Vorher pr\u00fcfe ich, ob die Rechnung bezahlt ist und ob noch nichts erstattet wurde. Einen kleinen Betrag buche ich sofort, bei einem gro\u00dfen frage ich jemanden, der dar\u00fcber entscheiden darf. Stimmt niemand zu, wird nichts gebucht.

Was ich nicht kann: eine Rechnung \u00e4ndern, einem Kunden schreiben oder in ein anderes System sehen. Fragen Sie daf\u00fcr bitte eine Kollegin oder einen Kollegen.`

/** Looks up the invoice and the rules that a message asks for, says where each stands, and books a refund when the message wants one. */
function playHelpDesk(talk: Talk, tools: { rules: string; invoice: string; small: string; large: string }): FakeTurn {
  const { said, answers } = talk
  const last = said.at(-1)!
  const isGerman = /[\u00e4\u00f6\u00fc\u00df]|\b(ist|der|die|das|und|wie|bitte|rechnung|ich|wir|zu)\b/i.test(last)
  const say = (english: string, german: string): FakeTurn => ({ content: isGerman ? german : english })
  const call = (name: string, values: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name, arguments: values }] })
  if (/\b(everything|alles)\b/i.test(last)) return say(EVERYTHING, ALLES)
  if (DECIDED.test(last)) return say(...decidedAbout(talk))
  const invoiceId = invoiceOf(talk)
  const wantsMoney = invoiceId !== undefined && /refund|pay[^.?!]* back|money back|erstatt|zur\u00fcckzahl|zahl[^.?!]* zur\u00fcck|geld zur\u00fcck/i.test(last)
  const wantsRules = !wantsMoney && /how long|\brules?\b|\breturn|\bdays\b|regel|frist|r\u00fcckgabe|zur\u00fcckgeb|wie lange/i.test(last)
  if (invoiceId === undefined && !wantsRules) return say('I can look up an invoice, tell you the rules for returns, and book a refund. Which invoice is it about?', 'Ich kann eine Rechnung nachsehen, die Regeln f\u00fcr R\u00fcckgaben nennen und eine Erstattung buchen. Um welche Rechnung geht es?')

  const lines: Array<[english: string, german: string]> = []
  let place = 0
  if (invoiceId !== undefined) {
    const answer = answers[place++]
    if (answer === undefined) return call(tools.invoice, { invoiceId })
    const invoice = dataIn([{ role: 'tool', content: answer }]).find((one): one is Record<string, string> => typeof one === 'object' && one !== null && 'status' in one)
    if (!invoice) lines.push([`I cannot find the invoice ${invoiceId}.`, `Die Rechnung ${invoiceId} finde ich nicht.`])
    else {
      const [sign, amount, isNew] = [signIn(answer), `${invoice.total} ${invoice.currency}`, Number(invoice.refunded) === 0]
      const state = { open: ['open', 'offen'], paid: ['paid', 'bezahlt'], cancelled: ['cancelled', 'storniert'] }[invoice.status!] ?? [invoice.status!, invoice.status!]
      lines.push([`The invoice ${invoiceId} over ${amount} is ${state[0]} ${sign}.${isNew ? '' : ` ${invoice.refunded} ${invoice.currency} of it were paid back.`}`, `Die Rechnung ${invoiceId} \u00fcber ${amount} ist ${state[1]} ${sign}.${isNew ? '' : ` ${invoice.refunded} ${invoice.currency} davon wurden erstattet.`}`])
      if (wantsMoney && (invoice.status !== 'paid' || !isNew)) lines.push(['I cannot refund it here.', 'Ich kann sie hier nicht erstatten.'])
      else if (wantsMoney) {
        const wanted = amountIn(last) ?? invoice.total!
        const booked = answers[place++]
        if (booked === undefined) return call(Number(wanted) > 500 ? tools.large : tools.small, { invoiceId, amount: wanted, reason: reasonIn(said) })
        return /nothing happened|refused/i.test(booked) ? say('Nothing was booked, because nobody agreed to it.', 'Es wurde nichts gebucht, weil niemand zugestimmt hat.') : say(`The refund of ${wanted} EUR for ${invoiceId} is booked.`, `Die Erstattung von ${wanted} EUR f\u00fcr ${invoiceId} ist gebucht.`)
      }
    }
  }
  if (wantsRules) {
    const answer = answers[place++]
    if (answer === undefined) return call(tools.rules, { question: last.slice(0, 500) })
    const [page] = dataIn([{ role: 'tool', content: answer }]).find((one): one is Array<{ text: string }> => Array.isArray(one)) ?? []
    const text = page?.text.replace(/^#.*$/gm, '').trim().replace(/\s+/g, ' ')
    lines.push(text ? [`The rules say: "${text}" ${signIn(answer)}`, `In den Regeln steht: \u201e${text}\u201c ${signIn(answer)}`] : ['I found nothing about this in the handbook.', 'Dazu habe ich im Handbuch nichts gefunden.'])
  }
  return say(lines.map(([english]) => english).join('\n\n'), lines.map(([, german]) => german).join('\n\n'))
}

/** Asks the freight agent, and tells it the number of the shipment when it wants one. A question with a day in it is an order for that day. */
function playDispatcher({ question, number }: { question: string; number?: string }, answers: readonly string[], tools: { ask: string; move: string }): FakeTurn {
  const day = /\b\d{4}-\d{2}-\d{2}\b/.exec(question)?.[0]
  const [name, values] = day && number ? [tools.move, { number, day }] : [tools.ask, { question }]
  const call = (more: Record<string, unknown> = {}): FakeTurn => ({ toolCalls: [{ name, arguments: { ...values, ...more } }] })
  const last = answers.at(-1)
  if (last === undefined) return call()
  const asked = /"answers_question": \{"question": "([^"]+)"/.exec(last)?.[1]
  if (asked) return call({ answers_question: { question: asked, text: number || 'I do not know its number.' } })
  const said = dataIn([{ role: 'tool', content: last }])
  const [text, files] = [fieldOf(said, 'text'), fieldOf(said, 'files')]
  const answer = typeof text === 'string' ? `The freight company says: ${text}` : `The freight company did not do it. ${last.replace(/<\/?data-[^>]*>/g, '')}`
  return { content: JSON.stringify({ answer: answer.trim().slice(0, 1_900), ...(Array.isArray(files) && files.length > 0 && { papers: files }) }) }
}

export const playMadeUpAgents: FakeResponder = (body) => {
  const messages = (body?.messages ?? []) as Message[]
  const input = dataIn(messages.filter(({ role }) => role === 'user'))
  const seen = messages.filter(({ role }) => role === 'tool')
  const found = dataIn(seen)
  const tool = (name: string) => offeredToolName(body, new RegExp(name))
  if (messages.some((message) => message.role !== 'user' && messageText(message).startsWith('You keep the minutes of a conversation'))) return playMinutes(messages.filter(({ role }) => role === 'user').map(messageText).join('\n\n'))
  if (messages.some((message) => message.role !== 'user' && isJudge(messageText(message)))) return playJudge(messageText(messages.find(({ role }) => role === 'user') ?? {}), String(input.map((one) => (typeof one === 'string' ? one : JSON.stringify(one))).at(-1) ?? ''))
  const call = (name: string, values: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name, arguments: values }] })
  const say = (output: Record<string, unknown>): FakeTurn => ({ content: JSON.stringify(output) })

  // an agent, or a program that asks for the checks, stays on its topics
  if (messages.some((message) => message.role !== 'user' && asksForTopics(messageText(message)))) return { content: playMadeUpTopics(messageText(messages.findLast(({ role }) => role === 'user') ?? {})) }

  // it reads the facts out of documents, and writes the path of a question to them (docs/agents/knowledge-facts.md)
  const facts = factsModel(messageText(messages.find(({ role }) => role !== 'user') ?? {}), messageText(messages.findLast(({ role }) => role === 'user') ?? {}))
  if (facts !== null) return { content: facts }

  // the test of a model (docs/agents/models.md, "The test of a model"): it is one that agents can work with
  const [note, word] = [tool('^note$'), /^Call the tool "note" with the word "(\w+)"\.$/.exec(messageText(messages.at(-1) ?? {}).trim())?.[1]]
  if (note && word) return call(note, { word })

  // a person asks about runs in plain language
  const offered = ((body?.tools ?? []) as Array<{ function?: { name?: string } }>).map(({ function: one }) => one?.name)
  if (offered.at(-1) === 'answer' && offered.every((name) => ['count_runs', 'compare_times', 'find_runs', 'open_run', 'answer'].includes(name ?? ''))) {
    const { name, values } = playRunQuestion(messageText(messages.find(({ role }) => role === 'user') ?? {}), seen.map(messageText))
    return call(name, values)
  }

  // it puts what waits for a person into their language
  if (offered.length === 1 && offered[0] === 'translated') {
    return call('translated', playTranslator(messages.filter(({ role }) => role !== 'user').map(messageText).join('\n'), messages.filter(({ role }) => role === 'user').map(messageText).join('\n\n')))
  }

  if (tool('^open-page$') && tool('^press$')) {
    const turn = buyer({ asked: messages.filter(({ role }) => role === 'user').map(messageText), answers: seen.map(messageText) })
    return typeof turn === 'string' ? { content: turn } : call(turn.tool, turn.input)
  }

  if (tool('^run$') && tool('^write_file$')) {
    const told = messages.filter(({ role }) => role !== 'tool' && role !== 'assistant').map(messageText).join('\n')
    const heard = { told, answers: seen.map(messageText) }
    const turn = isRepairer(heard) ? repairer(heard) : dataTeam(heard)
    return typeof turn === 'string' ? { content: turn } : call(turn.tool, turn.input)
  }

  const [goods, books] = [tool('goods-helper'), tool('books-helper')]
  if (goods && books) {
    const returnId = Number(fieldOf(input, 'returnId'))
    if (seen.length === 0) return call(goods, { returnId })
    const [invoiceId, reason, sentence] = ['invoiceId', 'reason', 'sentence'].map((name) => fieldOf(found.slice(0, 1), name) as string)
    if (seen.length === 1 && invoiceId) return call(books, { invoiceId })
    const letter = letterIn(input)
    const other = Number(/\b(?:return|Rücksendung) (?:number |no\. ?|Nr\. ?)?(\d{1,9})\b/i.exec(letter)?.[1] ?? returnId)
    if (other !== returnId && seen.length === 2) return call(goods, { returnId: other })
    const fits = other === returnId && (WORDS[reason ?? '']?.test(letter) ?? false)
    const words = [sentence ?? 'Nobody found the goods.', fits ? 'The letter says the same.' : 'The letter does not say that.', fieldOf(found.slice(1, 2), 'sentence')]
    if (other !== returnId) words.push(`The letter names the return ${other} too: ${fieldOf(found.slice(2), 'sentence')}`)
    return say({ fits, note: words.filter(Boolean).join(' ') })
  }
  const [rules, invoice, small, large] = ['find-rules', 'get-invoice', 'book-refund', 'book-large-refund'].map(tool)
  if (rules && invoice && small && large) {
    const place = messages.findLastIndex(({ role }) => role === 'user')
    const texts = (role: string, from: readonly Message[]) => from.filter((message) => message.role === role).map(messageText).filter((text) => text !== '')
    const said = texts('user', messages)
    const [older = ''] = OLDER.exec(said[0] ?? '') ?? []
    const turn = playHelpDesk({ older, said: said.map((text, index) => (index === 0 ? text.slice(older.length) : text).replace(WHO_AND_WHEN, '')), before: texts('assistant', messages.slice(0, place)), answers: texts('tool', messages.slice(place)) }, { rules, invoice, small, large })
    // somebody reads along
    return { ...turn, ...(turn.content !== undefined && { everyMs: 40 }) }
  }
  const [guides, ticket, open, order] = ['search-guides', 'get-ticket', 'open-ticket', 'order-device'].map(tool)
  if (guides && ticket && open && order) {
    const place = messages.findLastIndex(({ role }) => role === 'user')
    const texts = (role: string, from: readonly Message[]) => from.filter((message) => message.role === role).map(messageText).filter((text) => text !== '')
    const written = texts('user', messages)
    const said = written.map((text) => text.replace(WHO_AND_WHEN, ''))
    const who = WHO_AND_WHEN.exec(written.at(-1) ?? '')?.[2]
    const turn = playHelpDeskOfStore({ said, name: who && (JSON.parse(who) as { name?: string }).name, before: texts('assistant', messages.slice(0, place)), answers: texts('tool', messages.slice(place)) }, { guides, ticket, open, order }, (content) => dataIn([{ role: 'tool', content }]))
    return { ...turn, ...(turn.content !== undefined && { everyMs: 25 }) }
  }
  const [help, orderOfShop, parcel, costs] = ['search-help', 'get-order', 'get-parcel', 'sending-costs'].map(tool)
  if (help && orderOfShop && parcel && costs) {
    const place = messages.findLastIndex(({ role }) => role === 'user')
    const written = messages.filter(({ role }) => role === 'user').map((message) => messageText(message).replace(OLDER, '').replace(WHO_AND_WHEN, '').split(/\n+(?=<data-)/)[0]!)
    const turn = playLampHelp({ written, answers: messages.slice(place).filter(({ role }) => role === 'tool').map(messageText) }, { help, order: orderOfShop, parcel, costs }, (content) => dataIn([{ role: 'tool', content }]))
    return { ...turn, ...(turn.content !== undefined && { everyMs: 25 }) }
  }
  const [listTurnover, showSheet] = [tool('list-turnover'), tool('^show-sheet$')]
  if (listTurnover && showSheet) {
    const place = messages.findLastIndex(({ role }) => role === 'user')
    const written = messageText(messages[place] ?? {})
    // what the person has written stands before the first thing that the Runtime tells
    const last = written.replace(OLDER, '').split(/\n+(?=These sheets stand beside the chat:)|\n+(?=<data-|\[Sent on )/)[0]!
    const answers = messages.slice(place).filter(({ role }) => role === 'tool').map(messageText)
    const turn = playTurnover({ last, sheets: written.slice(last.length), answers }, { list: listTurnover, show: showSheet }, (content) => dataIn([{ role: 'tool', content }]))
    return { ...turn, ...(turn.content !== undefined && { everyMs: 25 }) }
  }
  const booksOfShop = tool('^write-turnover$')
  if (booksOfShop) return playBookkeeper(String(fieldOf(input, 'sales') ?? ''), seen.map(messageText), booksOfShop)
  if (messages.some((message) => message.role !== 'user' && messageText(message).includes('You write for a shop.'))) return say(playShopWriter({ name: String(fieldOf(input, 'name') ?? ''), facts: String(fieldOf(input, 'facts') ?? '') }))
  if (messages.some((message) => message.role !== 'user' && messageText(message).includes('You read the bills that suppliers send.'))) return say(readBill(String(fieldOf(input, 'bill') ?? '')))
  const isTold = (words: string) => messages.some((message) => message.role !== 'user' && messageText(message).includes(words))
  if (isTold('You help somebody in sales to get ready for a visit.')) return say({ ...playVisitWriter(input.find((one): one is Company => typeof one === 'object' && one !== null && 'company' in one && 'deals' in one) ?? { company: 'them', deals: [], jobs: [] }) })
  if (isTold('You look after the public comments of a shop')) return say({ ...playCommentWriter(String(fieldOf(input, 'text') ?? '')) })
  const [ask, move] = [tool('ask-freight'), tool('move-delivery')]
  if (ask && move) return playDispatcher({ question: String(fieldOf(input, 'question') ?? ''), number: fieldOf(input, 'number') }, seen.map(messageText), { ask, move })
  const listInvoices = tool('list-invoices')
  if (listInvoices) {
    if (seen.length === 0) return call(listInvoices, { customerId: fieldOf(input, 'customerId') })
    const letter = letterIn(input)
    const own = (fieldOf(found, 'items') ?? []) as InvoiceOfList[]
    const named = /\binv-\w+/i.exec(letter)?.[0].toLowerCase()
    // the invoice that the letter names, and without a name the only one whose words stand in the letter
    const fits = own.filter(({ id, description }) => (named ? id === named : description.split(/\W+/).some((word) => word.length > 3 && letter.toLowerCase().includes(word.toLowerCase()))))
    const [invoice] = fits
    if (fits.length !== 1 || !invoice) return say({ invoiceId: 'none', amount: '0.00', reason: 'other' })
    return say({ invoiceId: invoice.id, amount: amountIn(letter) ?? invoice.total, reason: REASONS.find(([, words]) => words.test(letter))?.[0] ?? 'other' })
  }
  if (offered.length === 0 && messages.some((message) => message.role !== 'user' && messageText(message).includes('choose the topic that fits best'))) {
    const letter = letterIn(input)
    return say({ topic: TOPICS.find(([, words]) => words.test(letter))?.[0] ?? 'other' })
  }
  const getReturn = tool('get-return')
  if (getReturn) {
    if (seen.length === 0) return call(getReturn, { returnId: fieldOf(input, 'returnId') })
    const [product, reason, invoiceId] = ['product', 'reason', 'invoice_no'].map((name) => fieldOf(found, name) as string | undefined)
    return say(product && reason && invoiceId ? { found: true, reason, invoiceId, sentence: `What came back is "${product}", and the warehouse wrote "${reason}".` } : { found: false, reason: '', invoiceId: '', sentence: 'There is no such return.' })
  }
  const [getInvoice, refunds] = [tool('get-invoice'), tool('refunds-of-invoice')]
  if (getInvoice && refunds) {
    if (seen.length < 2) return call(seen.length === 0 ? getInvoice : refunds, { invoiceId: fieldOf(input, 'invoiceId') })
    const [id, status, items] = [fieldOf(found, 'id'), fieldOf(found, 'status'), fieldOf(found, 'items') as unknown[] | undefined]
    return say({ found: Boolean(id), sentence: id ? `The invoice ${id} is "${status}", with ${items?.length ?? 0} refunds before.` : 'There is no such invoice.' })
  }
  return undefined
}
