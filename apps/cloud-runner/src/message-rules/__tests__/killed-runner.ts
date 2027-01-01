/**
 * The rules for messages as they are wired in a runner, without its engine: chats that get a message, run a command and ask a model, for `kill.test.ts`, which kills
 * it at any moment and starts it again. What an agent writes down for itself (`agent/<chat>.jsonl`) is what its next request to the model is made of. `finish`: no
 * new messages, every agent rests, and everything is reported.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { keptUnderRules, resultUnderRules, setAskAboutTexts, setMessageRules } from '@nexgile/shared/message-rules'
import { atomicWriteJson } from '../../atomic-json.ts'
import { configureEventsOutbox, enqueueRunnerEvents, flushRunnerEvents, readOutbox } from '../../events-outbox.ts'
import type { PlatformApi } from '../../platform-api.ts'
import { createMessageRules, MESSAGE_BOOK_FILE } from '../index.ts'
import { CHATS, type Given, PEOPLE, RULES } from './killed-chats.ts'

const [dir, url, mode] = process.argv.slice(2) as [string, string, string]
const post = async <T>(path: string, body: unknown): Promise<T> => {
  const answer = await fetch(`${url}/${path}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`${path}: ${answer.status}`)
  return answer.json() as Promise<T>
}
const api = { call: ({ route, body }: { route: string; body: unknown }) => post(route, body) } as unknown as PlatformApi

mkdirSync(join(dir, 'agent'), { recursive: true })
configureEventsOutbox(dir)
const busy = new Set<string>()
const here = createMessageRules({
  configDir: dir, rulesOf: () => RULES, sessionOf: (agent) => agent, isBusy: (chat) => busy.has(chat), personOf: () => PEOPLE, emit: enqueueRunnerEvents, log: () => {}, restMs: 5,
})
setMessageRules(here.ofChat)
setAskAboutTexts((_, { about }) => post<boolean>('ask', { of: about }))
here.start()

let flushing = Promise.resolve()
const flush = () => (flushing = flushing.then(() => flushRunnerEvents(api, 'token')).then(() => undefined, () => undefined))
const flusher = setInterval(flush, 30)

/** The chat as people see it: what it kept of each message and of each command. */
interface Kept { messages: Record<string, string>; results: Record<string, string> }
const chatFile = (chat: string) => join(dir, `${chat}.json`)
const kept = (chat: string): Kept => (existsSync(chatFile(chat)) ? (JSON.parse(readFileSync(chatFile(chat), 'utf8')) as Kept) : { messages: {}, results: {} })
const agentFile = (chat: string) => join(dir, 'agent', `${chat}.jsonl`)
/** As the engine for all models writes it down; to a model a result goes as `tool`. */
interface Line { role: 'user' | 'toolResult'; of: string; content: string }
/** A line that a kill cut off is none. */
const linesOf = (chat: string): Line[] => (existsSync(agentFile(chat)) ? readFileSync(agentFile(chat), 'utf8').split('\n').flatMap((line) => { try { return [JSON.parse(line) as Line] } catch { return [] } }) : [])
const agentWrites = (chat: string, line: Line) => {
  const isCutOff = existsSync(agentFile(chat)) && !/(^|\n)$/.test(readFileSync(agentFile(chat), 'utf8'))
  appendFileSync(agentFile(chat), `${isCutOff ? '\n' : ''}${JSON.stringify(line)}\n`)
}

async function askModel(chat: string): Promise<void> {
  const messages = linesOf(chat).map(({ role, content }) => ({ role: role === 'user' ? role : 'tool', content }))
  const body = new TextEncoder().encode(JSON.stringify({ model: 'm', messages })).buffer
  const pass = await here.look({ sessionId: chat, method: 'POST', body, encoding: null }, new AbortController().signal)
  if (pass?.state === 'refused') throw new Error(pass.message)
  await post('model', { chat, body: new TextDecoder().decode(pass?.body ?? body) })
}

async function turn(chat: string, { id, text, command }: Given): Promise<void> {
  const rules = here.ofChat(chat)!
  const chatNow = kept(chat)
  if (chatNow.messages[id] === undefined) {
    const [looked] = await rules.look(chat, [text], { place: 'message', of: id, isGiven: true })
    chatNow.messages[id] = looked!.then === 'refuse' ? '' : looked!.text
    atomicWriteJson(chatFile(chat), chatNow)
    // The turn begins: whoever is there is asked, and what they let through goes on as it was written
    if (looked!.asked.length > 0 && (await post<boolean>('ask', { of: id }))) {
      rules.letThrough(chat, id, looked!.asked)
      chatNow.messages[id] = (await rules.look(chat, [text], { place: 'message', of: id, isGiven: true }))[0]!.text
      atomicWriteJson(chatFile(chat), chatNow)
    }
  }
  // Killed before the agent got it: the chat has it still
  if (!linesOf(chat).some(({ of }) => of === id)) agentWrites(chat, { role: 'user', of: id, content: chatNow.messages[id]! })
  await post('kept', { id })
  await askModel(chat)

  const call = { tool: 'Bash', id: command.id, input: { command: command.id } }
  if (command.isFailed) {
    // The engine writes this down before anybody can change it
    agentWrites(chat, { role: 'toolResult', of: command.id, content: command.output })
    chatNow.results[command.id] = await keptUnderRules(chat, call, command.output)
  } else {
    const { stdout } = await resultUnderRules(chat, call, { stdout: command.output }, { asks: true })
    agentWrites(chat, { role: 'toolResult', of: command.id, content: stdout })
    chatNow.results[command.id] = stdout
  }
  atomicWriteJson(chatFile(chat), chatNow)
  await askModel(chat)
}

async function work(chat: string): Promise<void> {
  for (;;) {
    const next = await post<Given | null>('next', { chat, isLast: mode === 'finish' })
    if (!next) return
    busy.add(chat)
    here.ofChat(chat)!.writesTo(chat, agentFile(chat))
    try {
      await turn(chat, next)
    } finally {
      busy.delete(chat)
      here.ofChat(chat)!.rests(chat)
    }
    if (Math.random() < 0.3) await Bun.sleep(Math.random() * 30)
  }
}

await Promise.all(CHATS.map(work))
await Promise.all(CHATS.map(askModel))
clearInterval(flusher)
const places = () => Object.values((JSON.parse(readFileSync(join(dir, MESSAGE_BOOK_FILE), 'utf8')) as { chats: Record<string, { places: string[] }> }).chats).flatMap((one) => one.places)
// What the agents wrote before a kill is looked at as well (the book is written a second later)
while (places().length > 0) await Bun.sleep(20)
here.stop()
while (readOutbox().length > 0) await flush()
await post('finished', { chats: CHATS.map((chat) => ({ chat, ...kept(chat), lines: linesOf(chat) })) })
process.exit(0)
