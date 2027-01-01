import type { IncomingMessage } from 'node:http'
import { CALLS_TO_DO_WITHOUT, checkMemory, INSTEAD_OF_CALL, MEMORY_CHECKS, type MemoryAnswer, type MemoryAsk, memoryCheckLines, type MemoryCheckLine, untilTidy } from '@nexgile/agent-spec/memory-service'
import type { Command, Surroundings } from '../command.ts'
import { EXIT, wrongUse } from '../exit.ts'
import { addressOf, NoAnswer, noAnswer, sender } from '../http.ts'
import { readNamed } from '../named-file.ts'
import { headersOf } from './check-server.ts'

const KEY_VARIABLE = 'NEXGILE_MEMORY_KEY'
/** As long as a step of an agent waits when the settings say nothing else. */
const USUAL_SECONDS = 2
/** So long one answer has time, to say how slow it is. */
const PATIENCE_MS = 10_000
/** The Runtime reads no more. */
const MOST_ANSWER_BYTES = 8_000_000
/** One that no service has. */
const WRONG_KEY = 'a-key-that-nobody-has-given'

function keyOf(file: string | undefined, around: Surroundings): string {
  const key = file === undefined ? around.env[KEY_VARIABLE] || '' : new TextDecoder().decode(readNamed(file, around, 'the file of a key', 20_000).bytes).trim()
  if (key === '') throw wrongUse(`Give the key with which the Runtime signs in: --key-file <file>, or its text in the variable ${KEY_VARIABLE}.`)
  if (!/^[\x21-\x7e]+$/.test(key)) throw wrongUse('The key has blanks or signs in it that no header can hold.')
  return key
}

function secondsOf(given: string | undefined): number {
  const seconds = given === undefined ? USUAL_SECONDS : Number(given)
  if (!(seconds >= 0.2 && seconds <= 30)) throw wrongUse('--seconds needs a number from 0.2 to 30.')
  return seconds
}

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function linesOf(lines: readonly MemoryCheckLine[]): string[] {
  const said = memoryCheckLines(lines)
  const width = Math.max(...said.map(({ what }) => what.length))
  return said.map(({ what, says }) => `${what.padEnd(width)}   ${says}`)
}

export const checkMemoryService: Command = {
  name: 'check-memory',
  summary: 'Try a memory service of your company, before an administrator connects it',
  words: '<address>',
  options: {
    'key-file': { value: '<file>', says: `The key with which the Runtime signs in. Without it, its text is in the variable ${KEY_VARIABLE}.` },
    header: { value: '<name: value>', many: true, says: 'Send this with each request, too, as a gateway before the service may want it.' },
    seconds: { value: '<number>', says: `How long a step of an agent waits for an answer ("memory.waitSeconds" of the area). Without it: ${USUAL_SECONDS}.` },
  },
  more: 'It writes, finds, reads, changes, deletes and lists made-up entries of made-up owners in an area of its own, and deletes them at the end. It also\nasks with a wrong key and with none. docs/agents/own-memory-service.md says what a service gets and what it answers.',
  examples: [
    { line: 'nexgile-agents check-memory https://memory.acme.example --key-file memory.key', says: 'A service of your company.' },
    { line: 'nexgile-agents check-memory http://localhost:8080 --json', says: `One on this machine, with its key in ${KEY_VARIABLE}.` },
  ],
  exits: { 0: 'The service does what it should. A line with "missing" says what the Runtime does in its place.', 1: 'Something is wrong. The lines with WRONG say what.', 2: 'Wrong use, no key, or a file that does not exist.', 4: 'Nobody answers at this address.' },
  async run({ words, options, lists }, around) {
    if (words[0] === undefined) throw wrongUse('Say where the service is: nexgile-agents check-memory <address>.')
    const address = addressOf(words[0], 'The address of the service', { address: 'https://memory.acme.example', key: 'the key and what agents remember', how: `give the key with --key-file or ${KEY_VARIABLE}`, what: 'a service' })
    const key = keyOf(options['key-file'], around)
    const waitMs = secondsOf(options.seconds) * 1000
    const headers = headersOf(lists.header)
    const send = sender(address, around.env)
    const signal = around.untilStopped()
    const ending = untilTidy(signal)
    let last: unknown = null

    const ask: MemoryAsk = async ({ method, path, body }, which): Promise<MemoryAnswer> => {
      const sent = body === null ? null : JSON.stringify(body)
      const began = performance.now()
      const took = (): number => performance.now() - began
      const until = ending()
      try {
        const response = await new Promise<IncomingMessage>((resolve, reject) => {
          const request = send(path, {
            method, signal: AbortSignal.any([until, AbortSignal.timeout(PATIENCE_MS)]),
            headers: { ...headers, accept: 'application/json', 'user-agent': 'nexgile-agent-runtime', ...(which !== 'none' && { authorization: `Bearer ${which === 'right' ? key : WRONG_KEY}` }), ...(sent !== null && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(sent) }) },
          }, resolve)
          request.on('error', reject)
          request.end(sent ?? undefined)
        })
        const parts: Buffer[] = []
        let bytes = 0
        for await (const part of response as AsyncIterable<Buffer>) {
          bytes += part.byteLength
          if (bytes > MOST_ANSWER_BYTES) return { status: null, why: 'gives an answer larger than 8 MB', ms: took() }
          parts.push(part)
        }
        return { status: response.statusCode!, json: parsed(Buffer.concat(parts).toString('utf8')), ms: took() }
      } catch (error) {
        until.throwIfAborted()
        const isLate = ['TimeoutError', 'AbortError'].includes((error as Error).name)
        last = isLate ? new NoAnswer() : error
        return { status: null, why: isLate ? `gives no answer within ${PATIENCE_MS / 1000} seconds` : `breaks the connection (${(error as NodeJS.ErrnoException).code ?? 'unknown error'})`, ms: took() }
      }
    }
    const { lines, stopped, slowestMs } = await checkMemory(ask, { waitMs, signal, now: () => Date.now(), pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) })
    if (stopped?.because === 'away') throw noAnswer(last, 'the service', around.env)
    const wrong = lines.filter(({ is }) => is === 'wrong').length + (stopped ? 1 : 0)
    const missing = CALLS_TO_DO_WITHOUT.filter((call) => lines.some(({ id, is }) => id === call && is === 'missing'))
    return {
      exit: wrong === 0 ? EXIT.ok : EXIT.problem,
      json: { checked: lines.map(({ id, is, problem }) => ({ id, what: MEMORY_CHECKS[id], is, problem })), key: stopped ? 'refused' : 'taken', wrong, missing: missing.map((call) => ({ call, instead: INSTEAD_OF_CALL[call] })), slowest_ms: Math.round(slowestMs) },
      lines: stopped ? [stopped.problem] : [...linesOf(lines), '', wrong === 0 ? `The service does what it should. Its slowest answer took ${Math.round(slowestMs)} ms.` : `${wrong} ${wrong === 1 ? 'thing is' : 'things are'} wrong. No area can use the service like this.`],
      notes: [],
    }
  },
}
