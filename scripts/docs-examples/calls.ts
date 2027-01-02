/** The calls with curl in the guides: whether their route is there, and takes what they bring. */
import { ROUTES as STUDIO } from '@nexgile/platform-client'
import { ROUTES as RUNTIME } from '../../apps/agent-runtime/src/routes/index.ts'
import { Places, saidOf } from './fits.ts'
import type { Example } from './pages.ts'

interface Taker {
  method: string
  path: RegExp
  /** Without it, the route takes nothing, or reads by itself what comes, such as the messages of a protocol. */
  body: unknown
}
const pathOf = (path: string): RegExp => new RegExp(`^${path.split('/').map((part) => (part.startsWith(':') ? '[^/]+' : part.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/')}$`)
const takers: Taker[] = [...RUNTIME, ...(Object.values(STUDIO) as Array<{ method: string; path: string; body?: unknown }>)].map(({ method, path, body }) => ({ method, path: pathOf(path), body }))

/** The words of a command as a shell reads them: "a b", 'a b', and a variable in the middle of a text. */
const wordsOf = (line: string): string[] => [...line.matchAll(/(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s"'])+/g)].map(([word]) => word.replaceAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g, (_, double: string | undefined, single: string | undefined) => double?.replaceAll(/\\(["\\$`])/g, '$1') ?? single ?? ''))

const DATA = new Set(['-d', '--data', '--data-raw', '--json', '--data-binary'])
/** Options with a value that says nothing about the call. */
const WITH_VALUE = new Set(['-H', '--header', '-o', '-u', '--max-time', '-w', '--cacert', '--cert', '--key', '-F', '--form', '--form-string'])

export function callsOf({ at, text }: Example): Array<{ at: string; wrong: string[] }> {
  const lines = text.replaceAll(/\\\n\s*/g, ' ')
  return [...lines.matchAll(/\bcurl /g)].flatMap(({ index: begin }) => {
    // the body of a call can go over several lines, so it is not cut off at the end of the first one
    const words = wordsOf(lines.slice(begin + 'curl '.length))
    let [method, data, address]: [string | null, string | null, string | null] = [null, null, null]
    for (let index = 0; index < words.length; index++) {
      const word = words[index]!
      if (word === '-X' || word === '--request') method = words[++index]!
      else if (DATA.has(word)) data = words[++index]!
      else if (WITH_VALUE.has(word)) {
        if (word.startsWith('-F') || word.startsWith('--form')) method ??= 'POST'
        index++
      } else if (address === null && !word.startsWith('-')) address = word
      else if (address !== null && !word.startsWith('-')) break
    }
    const path = /\/api\/v1\/[^?\s]*/.exec(address ?? '')?.[0].replaceAll(/<[^>]*>|\$\{?\w+\}?/g, 'x')
    // a made-up system of the local stack, or an address that is a variable as a whole
    if (path === undefined) return []
    const called = method ?? (data === null ? 'GET' : 'POST')
    const taker = takers.find((one) => one.method === called && one.path.test(path))
    if (!taker) return [{ at, wrong: [`there is no route ${called} ${path}`] }]
    if (data === null || taker.body === undefined || data.startsWith('@') || data.startsWith('$')) return [{ at, wrong: [] }]
    const value: unknown = JSON.parse(data)
    const fit = new Places().add('the call', taker.body).fitOf(value)
    return [{ at, wrong: fit.wrong.length > 0 ? [`${called} ${path} ${saidOf(fit)}`] : [] }]
  })
}
