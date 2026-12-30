/** A check of a bot against a made-up chat program, with a made-up person (RDY-3). */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type CheckReport, type Copy, type CopyRecord, type Heard, Recorder, type Made } from '@nexgile/agent-connectors/proof'
import { type FakeApps, startFakeApps } from '../../../infra/dev/fake-apps.ts'
import type { RawEvent } from '../../../packages/agent-runtime/src/channels/index.ts'
import { signatureOf } from '../../../packages/agent-runtime/src/channels/slack/index.ts'
import { type Fetch, networkSettings, openNetwork } from '../../../packages/agent-runtime/src/http/index.ts'
import { type Bot, CHAT_PROGRAMS } from '../chat/bots.ts'
import { ChatCheck, type Person } from '../chat/chat-check.ts'
import { type Door, openDoor } from '../chat/door.ts'
import { type Someone, SOMEONE } from './chat-person.ts'

/** What a test does with what a chat program answers and sends, before the check hears it. `line`: `sendMessage`, `event message`. */
export type Alters = (line: string, value: unknown) => unknown

export interface ChatRun {
  report: CheckReport
  /** What the chat program answered and sent, for the record of the copy. */
  record: CopyRecord
  /** What stood in the journal at the end. */
  journal: readonly Made[]
  who: Someone
}
export interface ChatHow {
  /** The chat program brings its events. Else the bot fetches them. */
  isAtAddress?: boolean
  copy?: Copy | null
  /** Changes what the person does. True: they do nothing, and press Enter. */
  leavesOut?(words: string): boolean
  yes?(words: string, right: boolean): boolean
  /** Before each thing that the person does. */
  before?(words: string): Promise<void> | void
  alters?: Alters
  /** After the bot is set up. */
  begins?(): Promise<unknown>
  /** The person says after this time that they have done it, and the check waits once more as long. */
  latestMs?: number
  signal?: AbortSignal
  recorder?: Recorder
  number?: number
}

export async function chatRun(apps: FakeApps, id: string, { alters, isAtAddress = id === 'teams-bot' || (id === 'slack-bot' && alters !== undefined), copy = null, leavesOut, yes, before, begins, latestMs, signal, recorder = new Recorder(), number = 100_000 + Math.floor(Math.random() * 899_999) }: ChatHow = {}): Promise<ChatRun> {
  const program = CHAT_PROGRAMS[id]!
  const who = SOMEONE[id]!(apps)
  const folder = mkdtempSync(join(tmpdir(), 'chat-check-'))
  const door = isAtAddress ? openDoor(0) : null
  const address = door === null ? null : `http://127.0.0.1:${door.port}/events`
  const over = new AbortController()
  let journal: readonly Made[] = []
  let check: ChatCheck | undefined
  let hasDone = true
  try {
    await who.isSetUp(address)
    await begins?.()
    const network = await openNetwork({ settings: networkSettings.parse({}), secret: () => Promise.reject(new Error('there is none')), readFile: () => Promise.reject(new Error('there is none')) })
    const bot: Bot = await program.open(who.given, {
      socket: network.socket, fetch: alters ? alteredFetch(network.fetch, alters) : network.fetch, now: () => new Date(), madeUp: apps.url, address, door: door && alters ? alteredDoor(door, alters, who.given.signingSecret) : door, before: [],
      hears: { heard: (heard: Heard) => { if (heard.status < 400) recorder.hears(heard); check?.heard(heard) }, took: (ms) => check?.took(ms) },
    })
    const person: Person = {
      does(words) {
        const { promise, resolve } = Promise.withResolvers<void>()
        void (async () => {
          await before?.(words)
          hasDone = !leavesOut?.(words) && signal?.aborted !== true
          if (!hasDone) return resolve()
          await who.does(words)
          if (latestMs !== undefined) setTimeout(resolve, latestMs)
        })().catch((error: unknown) => { console.error(error); resolve() })
        return { left: promise, done: () => {} }
      },
      yes: async (words) => (yes ?? ((_, right) => right))(words, words.startsWith('Have you done it') ? hasDone : who.yes(words)),
    }
    check = new ChatCheck({
      id, program, bot, copy, number, ...(latestMs !== undefined && { latestMs }), person, knowsPeople: true, signal: signal ?? new AbortController().signal,
      journal: { write: async (made) => { journal = structuredClone(made) as Made[] } },
      gives(name, bytes) {
        writeFileSync(join(folder, name), bytes)
        return join(folder, name)
      },
      ...(process.env.SAYS && { tell: (said) => { console.log(JSON.stringify(said)) } }),
    })
    await bot.about()
    if (address !== null) await check.keepsAddress()
    await bot.hear(check.take, over.signal)
    const report = await check.run()
    for (const { name, state, differences } of report.results) recorder.ended(name, state === 'works' ? 'done' : state === 'differs' ? differences.map(({ what }) => what).join() : state)
    return { report, record: recorder.record, journal, who }
  } finally {
    over.abort()
    await door?.stop()
    rmSync(folder, { recursive: true, force: true })
  }
}

const alteredFetch = (fetch: Fetch, alters: Alters): Fetch => async (address, init) => {
  const answer = await fetch(address, init)
  if (!answer.headers.get('content-type')?.includes('json')) return answer
  const line = new URL(String(address)).pathname.split('/').at(-1)!
  const value = (await answer.json()) as { result?: unknown }
  // Telegram gives its news as an answer
  const next = line === 'getUpdates' && Array.isArray(value.result) ? { ...value, result: value.result.map((one) => alters('update', one)) } : value
  return Response.json(next, { status: answer.status })
}
/** The signature is made anew, because it stands for the body. */
function alteredDoor(door: Door, alters: Alters, signingSecret: string | undefined): Door {
  const altered = ({ headers, body }: RawEvent): RawEvent => {
    const text = new TextDecoder().decode(body)
    const form = text.startsWith('{') ? null : new URLSearchParams(text)
    const said = JSON.parse(form?.get('payload') ?? (form ? '{}' : text)) as { event?: { type?: string } }
    const line = form?.has('payload') ? 'press block_actions' : said.event ? `event ${said.event.type}` : 'activity'
    const next = form && !form.has('payload') ? text : form ? new URLSearchParams({ payload: JSON.stringify(alters(line, said)) }).toString() : JSON.stringify(alters(line, said))
    const own = new Headers(headers)
    if (signingSecret !== undefined) own.set('x-slack-signature', signatureOf(signingSecret, headers.get('x-slack-request-timestamp') ?? '', new TextEncoder().encode(next)))
    return { headers: own, body: new TextEncoder().encode(next) }
  }
  return {
    ...door,
    get take() { return door.take },
    set take(take) { door.take = take && ((raw) => take(altered(raw))) },
  }
}

/** What a made-up chat program answers and sends in both ways in which its events come: what stands in `chat/copies`. */
export async function recordOfBot(id: string): Promise<CopyRecord> {
  const recorder = new Recorder()
  for (const isAtAddress of id === 'teams-bot' ? [true] : [false, true]) {
    const apps = await startFakeApps({ port: 0 })
    await chatRun(apps, id, { isAtAddress, recorder })
    await apps.stop()
  }
  return recorder.record
}
