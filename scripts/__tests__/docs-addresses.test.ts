/**
 * The addresses of the API that the documents name (END-3, #2213). An auditor who read the guide took its command for the report about a time, and got an
 * error: the guide named a field that the route does not have. So each address in `docs/` has to be one of the platform or of the Runtime, and each
 * field behind its question mark one that the route takes.
 */
import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ROUTES } from '../../packages/platform-client/src/routes.ts'

const ROOT = resolve(import.meta.dir, '..', '..')

interface Address {
  parts: string[]
  methods: readonly string[]
  query: ReadonlySet<string>
}

const partsOf = (path: string) => path.replace(/^\/api\/v1\/?/, '').replace(/^\//, '').split('/')

/** The fields of a query: of an object, and of one that was made narrower or joined with another. */
function fieldsOf(schema: unknown): string[] {
  const { shape, def } = schema as { shape?: object; def?: { left?: unknown; right?: unknown; in?: unknown; out?: unknown; innerType?: unknown; options?: unknown[] } }
  if (shape) return Object.keys(shape)
  return [def?.left, def?.right, def?.in, def?.innerType, ...(def?.options ?? [])].filter(Boolean).flatMap(fieldsOf)
}

function ofThePlatform(): Address[] {
  return Object.values(ROUTES as Record<string, { path: string; method: string; query?: unknown }>).map(({ path, method, query }) => ({ parts: partsOf(path), methods: [method], query: new Set(query ? fieldsOf(query) : []) }))
}

function ofTheRuntime(): Address[] {
  type Field = { in: string; name: string }
  const { paths } = JSON.parse(readFileSync(join(ROOT, 'docs/agents/runtime-openapi.json'), 'utf8')) as { paths: Record<string, Record<string, { parameters?: Field[] }>> }
  return Object.entries(paths).map(([path, methods]) => ({
    parts: partsOf(path),
    methods: Object.keys(methods).map((method) => method.toUpperCase()),
    query: new Set(Object.values(methods).flatMap(({ parameters = [] }) => parameters.filter((field) => field.in === 'query').map(({ name }) => name))),
  }))
}

/** Addresses that are none of these on purpose, each with the reason. */
const NOT_IN_THE_LISTS: Array<[RegExp, string]> = [
  [/^git-person\//, 'the Git address of a repository: Git asks it, not a client of the API'],
  [/^git-relay\//, 'the same, through the relay'],
  [/^dev\/billing\//, 'pages of the made-up bank of a developer'],
  [/^dev\/objects\//, 'the object store of a developer, which is a folder'],
  [/^computers\/line$/, 'the line of a person\'s own computer: a WebSocket, which the desktop app opens (modules/computers/line.ts)'],
  [/^tunnels\/line$/, 'the line of SSH into a workspace: a WebSocket, which the nexgile program opens (modules/tunnels/line.ts)'],
  [/^sealed-files(?:\/(?:…|<token>|:token))?$/, 'a file under an organisation\'s own key, by a link as the storage gives one: no client builds it (modules/storage/sealed-files-route.ts)'],
  [/^does-not-exist$/, 'an example of an address that there is not'],
  [/^orgs\/:orgId\/things$/, 'an example of how to write a route'],
]
/** Ends of addresses, the same: `POST …/audio/transcriptions`. */
const ENDS_ELSEWHERE: Array<[RegExp, string]> = [
  [/^POST …\/audio\/transcriptions$/, 'of the service that writes down what somebody says'],
  [/^GET …\/repository\/(?:merge_base|tree|compare)$/, 'of a GitLab server'],
  [/^GET …\/config\/company-map-entries$/, 'one of the kinds of settings, which are a value of the address'],
]
/** Hosts of the examples. What stands at another one belongs to somebody else. */
const OURS = /^$|example\.com|localhost:(?:4100|5180|4150)|127\.0\.0\.1|<host>|nexgileaidynamics\.com/
const isAnyPart = (part: string) => /^[{:]/.test(part)
/** `<id>`, `{id}`, `:id`, `$ORG` and `…` stand for a value. */
const isAnyWord = (word: string) => /^[<{:$]|…/.test(word)

export function problemsIn(page: string, text: string, all: readonly Address[]): string[] {
  const problems: string[] = []
  const look = (said: string, address: string, isAtTheEnd: boolean) => {
    const [path = '', query = ''] = address.replace(/#.*$/, '').split('?')
    // the beginning of several addresses is one too: "everything under /api/v1/outside"
    const words = path.replace(/\/?(?:…|\.\.\.|\*)?$/, '').split('/').filter(Boolean)
    const fits = all.filter(({ parts }) => {
      if (query && !isAtTheEnd ? parts.length !== words.length : parts.length < words.length) return false
      const of = isAtTheEnd ? parts.slice(parts.length - words.length) : parts
      return words.every((word, at) => isAnyPart(of[at]!) || word === of[at] || isAnyWord(word))
    })
    if (fits.length === 0) return void (NOT_IN_THE_LISTS.some(([pattern]) => pattern.test(path)) || problems.push(`${page}: ${said} is no address of the API`))
    // the line of a workspace is a WebSocket, which reads its fields before there is a request of the API
    if (/(?:^|\/)rpc$/.test(path)) return
    for (const field of query.split('&').map((one) => one.split('=')[0]!)) {
      if (/^[A-Za-z][\w-]*$/.test(field) && !fits.some((one) => one.query.has(field))) problems.push(`${page}: ${said} takes no field "${field}"`)
    }
  }
  // `deals/api/v1/…` and `$PROMETHEUS/api/v1/…` are of another system
  for (const [, host = '', address = ''] of text.matchAll(/([a-z]+:\/\/[^\s"'`)]*?|(?<![\w}>…]))\/api\/v1\/([^\s"'`)|,]*)/g)) {
    if (OURS.test(host)) look(`/api/v1/${address}`, address.replace(/(?<!\.)[.;:]$/, ''), false)
  }
  // "GET …/audit-events?limit=5": only the end of the address, and only worth a look for its fields. Without a method it is a page of the app
  for (const [, said = '', address = ''] of text.matchAll(/\b(?:GET|POST|PUT|PATCH|DELETE) `?(…\/([a-z][^\s"'`)|,]*\?[a-z][^\s"'`)|,]*))/gi)) look(said, address, true)
  // "POST …/sets/:setId/change": the end of an address, with its method. Its first and its last word have to be words of the address itself: in a guide stood `…/ask`, which was none
  for (const [, methods = '', said = ''] of text.matchAll(/`((?:GET|POST|PUT|PATCH|DELETE)(?:(?:, | and | or )(?:GET|POST|PUT|PATCH|DELETE))*) …\/((?:<[^>`]*>|[^`\s?#])+)/g)) {
    const words = said.replace(/[.,]$/, '').split('/').filter(Boolean)
    for (const method of methods.split(/, | and | or /)) {
      const isOne = all.some(({ parts, methods: has }) => {
        const of = parts.slice(-words.length)
        return has.includes(method) && of.length === words.length && words.every((word, at) => word === of[at] || isAnyWord(word) || (isAnyPart(of[at]!) && ((at > 0 && at < words.length - 1) || /[<{]/.test(word))))
      })
      const whole = `${method} …/${words.join('/')}`
      if (!isOne && !ENDS_ELSEWHERE.some(([pattern]) => pattern.test(whole))) problems.push(`${page}: ${whole} is the end of no address of the API`)
    }
  }
  return problems
}

describe('the addresses of the API in the documents', () => {
  const all = [...ofThePlatform(), ...ofTheRuntime()]

  it('are addresses of the platform or of a Runtime, with fields that the route takes', () => {
    expect(all.length).toBeGreaterThan(3000)
    // what somebody wrote down on the day of a test, or decided long ago, stays as it was
    const pages = (readdirSync(join(ROOT, 'docs'), { recursive: true }) as string[]).map((path) => path.replaceAll('\\', '/')).filter((path) => path.endsWith('.md') && !/^(?:adr|test-scenarios)\//.test(path))
    expect(pages.length).toBeGreaterThan(200)
    expect(pages.flatMap((page) => problemsIn(`docs/${page}`, readFileSync(join(ROOT, 'docs', page), 'utf8'), all))).toEqual([])
  }, 60_000)

  it('finds a field that the route does not have, and an address that is gone', () => {
    const problems = (text: string) => problemsIn('a.md', text, all)
    const report = 'https://app.example.com/api/v1/orgs/<organization>/studio/content-rules/report'
    expect(problems(`curl "${report}?from=2026-10-01&to=2026-12-31&sets=pci-dss"`)).toEqual([])
    expect(problems(`curl "${report}?from=2026-10-01&set=pci-dss"`)).toEqual([expect.stringMatching(/takes no field "set"$/)])
    expect(problems('`GET /api/v1/areas/finance/runs-of-before`')).toEqual(['a.md: /api/v1/areas/finance/runs-of-before is no address of the API'])
    expect(problems('`/api/v1/orgs/:orgId/audit-events/…` and `/api/v1/me/*`')).toEqual([])
    expect(problems('`GET …/audit-events?wrong=1`')).toEqual(['a.md: …/audit-events?wrong=1 takes no field "wrong"'])
    expect(problems('https://developer.example.org/api/v1/tasks?x=1')).toEqual([])
    expect(problems('`POST …/sets/:setId/change` and `GET and POST …/try-pins`')).toEqual([])
    expect(problems('`POST …/sets/:setId/ask`')).toEqual(['a.md: POST …/sets/:setId/ask is the end of no address of the API'])
    // the address is there, and takes another method
    expect(problems('`PATCH …/sets/:setId/change`')).toEqual(['a.md: PATCH …/sets/:setId/change is the end of no address of the API'])
  })
})
