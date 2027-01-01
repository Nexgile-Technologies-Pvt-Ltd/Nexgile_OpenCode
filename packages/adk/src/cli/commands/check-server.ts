import type { CheckRequest, OpaInput } from '@nexgile/agent-spec/company-checks'
import { CHECK_PLACES, type CheckPlace } from '@nexgile/agent-spec/company-checks'
import { type CheckServer, type Tried, tryOpa, tryOverHttp } from '../ask-check-server.ts'
import type { Command, Surroundings } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { addressOf, noAnswer } from '../http.ts'
import { readNamed } from '../named-file.ts'

const SECRET_VARIABLE = 'NEXGILE_CHECK_SECRET'
const TOKEN_VARIABLE = 'NEXGILE_OPA_TOKEN'
/** As long as the Runtime waits when its settings say nothing else. */
const USUAL_SECONDS = 3
const LEAST_SECRET_BYTES = 24

/** The text of a file, or of a variable. */
function secretOf(file: string | undefined, variable: string, around: Surroundings, what: string): string | undefined {
  if (file === undefined) return around.env[variable] || undefined
  return new TextDecoder().decode(readNamed(file, around, what, 10_000).bytes).trim()
}

function keyOf(secret: string | undefined): Uint8Array {
  if (secret === undefined) throw wrongUse(`Give the secret with which the Runtime signs: --secret-file <file>, or its text in the variable ${SECRET_VARIABLE}.`)
  const key = secret.startsWith('whsec_') ? Buffer.from(secret.slice('whsec_'.length), 'base64') : Buffer.from(secret, 'utf8')
  if (key.byteLength < LEAST_SECRET_BYTES) throw wrongUse(`The secret has ${key.byteLength} bytes. The Runtime takes none with fewer than ${LEAST_SECRET_BYTES}.`)
  return key
}

function jsonOf(file: string, around: Surroundings): unknown {
  const { bytes, name } = readNamed(file, around, 'a file with the value', 4 * 1024 * 1024)
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new CommandError(EXIT.wrongUse, 'wrong_use', `${name} is no JSON. A text alone stands in quotes there.`)
  }
}

export function headersOf(given: readonly string[] | undefined): Record<string, string> {
  return Object.fromEntries(
    (given ?? []).map((one) => {
      const match = /^([A-Za-z0-9-]+):\s*(\S.*)$/.exec(one)
      if (!match) throw wrongUse('--header needs a name and a value, such as --header "X-Tenant: acme".')
      return [match[1]!.toLowerCase(), match[2]!]
    }),
  )
}

function secondsOf(given: string | undefined): number {
  const seconds = given === undefined ? USUAL_SECONDS : Number(given)
  if (!(seconds >= 0.1 && seconds <= 30)) throw wrongUse('--seconds needs a number from 0.1 to 30.')
  return seconds
}

const line = ({ what, ok, ms, decision, reason, hides, problem }: Tried): string =>
  `${ok ? 'right' : 'WRONG'}  ${what}${ms === null ? '' : ` (${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms)`}: ${problem ?? `${decision}${hides ? `, hides ${hides} ${hides === 1 ? 'place' : 'places'}` : ''}${reason ? `, because: ${reason}` : ''}`}`

export const checkServer: Command = {
  name: 'check-server',
  summary: 'Try a server of your company that checks texts or actions, before the Runtime asks it',
  words: '<address>',
  options: {
    'secret-file': { value: '<file>', says: `The secret with which the Runtime signs its requests. Without it, its text is in the variable ${SECRET_VARIABLE}.` },
    opa: { value: '<path>', says: 'The server is an Open Policy Agent, and this is the path of the rule, such as nexgile/agents/allow.' },
    'token-file': { value: '<file>', says: `The token for that server. Without it, its text may be in the variable ${TOKEN_VARIABLE}.` },
    header: { value: '<name: value>', many: true, says: 'Send this with each request, as "headers" in the settings of the Runtime does.' },
    seconds: { value: '<number>', says: `How long the Runtime waits for an answer. Without it: ${USUAL_SECONDS}.` },
    value: { value: '<file>', says: 'JSON to ask about, too: a value for a server over HTTP, or the whole input for an Open Policy Agent.' },
    place: { value: '<place>', says: `Where that value goes: ${CHECK_PLACES.join(', ')}. Without it: to_system.` },
  },
  more: 'It asks what the Runtime asks, and also what the server must refuse, such as a request with a wrong signature. All names in the questions are\nmade up. docs/agents/company-checks.md says what a server gets and what it answers.',
  examples: [
    { line: 'nexgile-agents check-server https://checks.acme.example/export --secret-file export.secret', says: 'A server that is asked over HTTP.' },
    { line: 'nexgile-agents check-server http://localhost:8181 --opa nexgile/agents/allow', says: 'An Open Policy Agent on this machine.' },
    { line: 'nexgile-agents check-server http://localhost:8080 --secret-file s --value order.json --json', says: 'Asks about your own value, too, and prints what it decided.' },
  ],
  exits: { 0: 'The server answers as it should.', 1: 'Something is wrong. The lines that begin with WRONG say what.', 2: 'Wrong use, no secret, or a file that does not exist.', 4: 'Nobody answers at this address.' },
  async run({ words, options, lists }, around) {
    if (words[0] === undefined) throw wrongUse('Say where the server is: nexgile-agents check-server <address>.')
    const { opa: path } = options
    const address = addressOf(words[0], 'The address of the server', { address: 'https://checks.acme.example/export', key: 'what is asked', how: 'give a token with --header or --token-file', what: 'a server' })
    const server: CheckServer = { address, headers: headersOf(lists.header), timeoutMs: secondsOf(options.seconds) * 1000 }
    const signal = around.untilStopped()
    try {
      if (path === undefined) {
        if (options['token-file'] !== undefined) throw wrongUse('--token-file is for an Open Policy Agent. Say which rule to ask: --opa <path>.')
        const place = (options.place ?? 'to_system') as CheckPlace
        if (!CHECK_PLACES.includes(place)) throw wrongUse(`--place is one of ${CHECK_PLACES.join(', ')}.`)
        const own = options.value === undefined ? undefined : { place, value: jsonOf(options.value, around) as CheckRequest['value'] }
        return said(await tryOverHttp(server, { key: keyOf(secretOf(options['secret-file'], SECRET_VARIABLE, around, 'the file of a secret')), ...(own && { own }) }, around.env, signal), {}, [])
      }
      if (options['secret-file'] !== undefined || options.place !== undefined) throw wrongUse('--secret-file and --place are for a server over HTTP. An Open Policy Agent takes a token: --token-file <file>.')
      if (!/^[\p{L}\p{N}_.-]+(?:\/[\p{L}\p{N}_.-]+)*$/u.test(path)) throw wrongUse('--opa needs the path of a rule, such as nexgile/agents/allow, without a / at its beginning.')
      const token = secretOf(options['token-file'], TOKEN_VARIABLE, around, 'the file of a token')
      if (token !== undefined) server.headers = { ...server.headers, authorization: `Bearer ${token}` }
      const own = options.value === undefined ? undefined : (jsonOf(options.value, around) as OpaInput)
      const { tried, version, answersAnybody } = await tryOpa(server, { path, ...(own !== undefined && { own }) }, around.env, signal)
      return said(tried, { version }, [
        ...(version === null ? ['The policies say no version, so the record cannot name one. Load them as a bundle with a "revision", or answer with "version" beside "allow".'] : [`The record will name the version ${version}.`]),
        ...(answersAnybody ? ['It answers without the token, too, so everybody who reaches it can ask it. "opa run --authentication=token --authorization=basic" changes that.'] : []),
      ])
    } catch (error) {
      if (error instanceof CommandError) throw error
      signal.throwIfAborted()
      throw noAnswer(error, 'the server', around.env)
    }
  },
}

function said(tried: readonly Tried[], more: Record<string, unknown>, notes: string[]) {
  const wrong = tried.filter(({ ok }) => !ok).length
  const slowestMs = Math.round(Math.max(0, ...tried.map(({ ms }) => ms ?? 0)))
  return {
    exit: wrong === 0 ? EXIT.ok : EXIT.problem,
    json: { tried: tried.map(({ ms, ...one }) => ({ ...one, ms: ms === null ? null : Math.round(ms) })), wrong, slowest_ms: slowestMs, ...more },
    lines: [...tried.map(line), '', wrong === 0 ? `The server answers as it should. Its slowest answer took ${slowestMs} ms.` : `${wrong} of ${tried.length} answers are wrong.`],
    notes,
  }
}
