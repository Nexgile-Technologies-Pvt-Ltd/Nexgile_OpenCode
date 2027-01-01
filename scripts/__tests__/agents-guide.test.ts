/**
 * The guide for each role (docs/agents/guide, SHP-6 #1442) names the buttons and pages of Studio and of the Console. Somebody who works with
 * the guide alone looks for exactly these words, so each of them has to be in the product. The same holds for what the other pages tell somebody
 * to press, to open or to choose. And each link in docs/agents has to lead somewhere.
 */
import { expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { APPS } from '@nexgile/agent-connectors/all'
import SUMMARIES from '../../packages/agent-connectors/src/catalogue/files/summaries.ts'
import { GUIDE_AREA_PARTS, GUIDE_GROUPS } from '../../infra/acceptance/first-week-parts.ts'
import { AREA_PARTS, STUDIO_GROUPS } from '../../packages/agent-spec/src/parts/index.ts'
import { z } from 'zod'

const ROOT = join(import.meta.dir, '../..')
const DOCS = join(ROOT, 'docs/agents')
const pagesIn = (folder: string) => readdirSync(folder).filter((name) => name.endsWith('.md')).map((name) => ({ name, folder, text: readFileSync(join(folder, name), 'utf8') }))
const GUIDE = pagesIn(join(DOCS, 'guide'))

/** "Take {{count}} of {{all}} files" and "Take 2 of 8 files" are the same words. */
const form = (text: string) => text.replaceAll(/\{\{[^}]+\}\}|\d+(?:[.,]\d+)*/g, '…').trim().toLowerCase()
const wordsOf = (path: string) => Object.values(JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as Record<string, string>).map(form)
const all = new Set(['packages/shared/src/i18n/locales/en.json', 'apps/agent-console/src/i18n/locales/en.json'].flatMap(wordsOf))
/** The names of the new parts, and of what the ready connections do. Studio and the Console show both from their own lists, not from their texts. */
for (const { title } of Object.values(AREA_PARTS)) all.add(form(title.en))
for (const { title } of Object.values(STUDIO_GROUPS)) all.add(form(title))
for (const app of SUMMARIES) for (const { title } of app.actions) all.add(form(title.en))
/** What stands on it, also when it says a size or a number in brackets behind that. */
const isInTheProduct = (name: string) => all.has(form(name)) || all.has(`${form(name)} (…)`)

/** What the bot says in Slack, Teams and Telegram, with its cards and its page. */
const ofTheBot = new Set(['packages/agent-runtime/src/channels/words.ts', 'packages/agent-runtime/src/chat/words.ts', 'apps/agent-runtime/src/inbox/cards/words.ts', 'apps/agent-runtime/src/sign-in/channel-pages.ts']
  .flatMap((path) => [...readFileSync(join(ROOT, path), 'utf8').matchAll(/'([^'\n]+)'/g)].map(([, text]) => text!)))
/** Names with a value, such as "Make the app in {{channel}}". Without enough words of its own, one would fit everything. */
const withValues = [...all].filter((text) => text.includes('…') && text.replaceAll(/[^a-z]/g, '').length >= 8)
  .map((text) => new RegExp(`^${text.split('…').map((part) => part.replaceAll(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`)).join('.+')}$`))
/** The first words of a long one: "Start with the example “{{title}}”". */
const begins = (name: string) => name.split(' ').length > 2 && [...all].some((text) => text.startsWith(form(name)) && /^(?: ?[“"…(]|[.,:](?: |$))/.test(text.slice(form(name).length)))
/** "Settings → Data" is two names. */
const isThere = (name: string) => name.split(' → ').every((one) => isInTheProduct(one) || ofTheBot.has(one) || begins(one) || withValues.some((text) => text.test(form(one))))

/** On the pages of other companies, where one of their systems is connected, and in the made-up projects. */
const OF_OTHERS = new Set([
  'Accounts in this organizational directory only', 'Add New Webhook', 'Admin SDK API', 'API permissions', 'App Manifest', 'App registrations', 'App Tenant ID', 'Apps', 'Artifacts',
  'Authorized client applications', 'Bot', 'Built for your org', 'C#', 'Certificates & secrets', 'Change a delivery day', 'Cognitive Services Language Reader', 'Copy Channel ID',
  'Copy Role ID', 'Copy Server ID', 'Copy User ID', 'Create a resource', 'Create New App', 'Domain-wide delegation', 'Expose an API', 'External', 'Find a shipment', 'From a manifest', 'From Text/CSV', 'Google Drive API', 'Grant admin consent',
  'Include HMAC Signature', 'Incoming Webhooks', 'Indexed columns', 'Install App', 'Instagram app secret', 'JWT Auth', 'List settings', 'Manage apps', 'Manifest', 'OAuth & Permissions', 'OAuth 2.0',
  'Orders', 'Re-run failed jobs', 'Read Message History', 'Scoped access', 'Send on behalf', 'Sharing and permissions', 'Single Tenant', 'Teams apps', 'Turnover', 'Upload file',
  'Upload new app', 'YouTube Analytics API', 'YouTube Data API v3',
])

test('"Your first week" says to turn on exactly the parts that the walk of company G works with', () => {
  const { text } = GUIDE.find(({ name }) => name === 'first-week.md')!
  const namesIn = (begin: string) => [...text.split('\n').find((line) => line.startsWith(`| ${begin}`))!.split('|')[1]!.matchAll(/\*\*([^*]+)\*\*/g)].map(([, name]) => name!).sort()
  expect(namesIn('Five new parts of Studio')).toEqual(GUIDE_GROUPS.map((group) => STUDIO_GROUPS[group].title).sort())
  expect(namesIn('In the area for real work')).toEqual(GUIDE_AREA_PARTS.map((part) => AREA_PARTS[part].title.en).sort())
})

/** As GitHub makes the address of a heading. */
const anchors = (markdown: string) => new Set([...markdown.matchAll(/^#+ (.+)$/gm)].map(([, title]) => title!.toLowerCase().replaceAll(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-')))

test.each(GUIDE)('docs/agents/guide/$name: every button and page that it names is there under this name', ({ text }) => {
  // bold words that end like a sentence begin a paragraph
  const names = [...text.matchAll(/\*\*([^*\n]+)\*\*/g)].map(([, name]) => name!).filter((name) => !/[.:?]$/.test(name))
  expect(names.length).toBeGreaterThan(0)
  expect(names.filter((name) => !isInTheProduct(name))).toEqual([])
})

/** A name in bold behind "press", "under", "then" or the like, and those that follow it: **Settings**, **API** and **Keys**. */
const NAME = String.raw`\*\*[^*\n]+\*\*`
const TOLD = new RegExp(String.raw`\b(?:or|and|then|with|through|by|has|press|open|choose|select|tick|under|turn on|switch on|button|box|tab|page)(?: the| then|,|:)* ${NAME}(?:(?:,|,? and|,? or|,? then) ${NAME})*`, 'gi')

test.each(pagesIn(DOCS))('$name: what it tells somebody to press, to open or to choose is there under this name', ({ text }) => {
  const names = [...text.replaceAll(/```[\s\S]*?```/g, '').matchAll(TOLD)].flatMap(([told]) => [...told.matchAll(/\*\*([^*]+)\*\*/g)]).map(([, name]) => name!).filter((name) => /^\p{Lu}/u.test(name))
  expect(names.filter((name) => !isThere(name) && !OF_OTHERS.has(name))).toEqual([])
})

test.each([...pagesIn(DOCS), ...GUIDE])('$name: every link to a page and to its headings leads somewhere', ({ folder, text }) => {
  const broken = [...text.replaceAll(/```[\s\S]*?```/g, '').matchAll(/\]\((?!https?:|user:|mention:)([^)#\s]*)(?:#([^)]+))?\)/g)].filter(([, path, anchor]) => {
    const file = path ? join(folder, path) : null
    if (file && !existsSync(file)) return true
    return anchor !== undefined && !anchors(file ? readFileSync(file, 'utf8') : text).has(anchor)
  })
  expect(broken.map(([link]) => link)).toEqual([])
})

/** `{area}`, `<area>` and `:area` are the same place of an address. */
const places = (address: string) => address.split('?')[0]!.replace(/[.:;/]+$/, '').split('/').map((part) => (/^(?:\{.*\}|<.*>|:.*|…)$/.test(part) ? null : part))
const requests = ['docs/agents/runtime-openapi.json', 'apps/platform-api/test/__snapshots__/openapi.json']
  .flatMap((path) => Object.entries((JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as { paths: Record<string, object> }).paths))
  .flatMap(([address, methods]) => Object.keys(methods).map((method) => ({ method: method.toUpperCase(), parts: places(address) })))
const isARequest = (method: string, address: string) => {
  const parts = places(address)
  return requests.some((one) => one.method === method && one.parts.length === parts.length && one.parts.every((part, at) => part === parts[at] || part === null || parts[at] === null))
}
/** `GET`, `POST /api/v1/areas/<area>/runs`: every method in front of an address, with the address. */
const NAMED = /((?:\b(?:GET|POST|PUT|PATCH|DELETE)\b(?:[`,]| and| or| )*)+)(\/api\/v1\/[^\s`|)"',]+)/g

test.each([...pagesIn(DOCS), ...GUIDE])('$name: every request that it names is there', ({ text }) => {
  const named = [...text.matchAll(NAMED)].flatMap(([, methods, address]) => methods!.match(/[A-Z]+/g)!.map((method) => [method, address!] as const))
  // what a Runtime asks Studio is no interface for others: runtimes.integration.ts of platform-api has the list
  expect(named.filter(([method, address]) => !address.startsWith('/api/v1/studio-link/') && !isARequest(method, address)).map((one) => one.join(' '))).toEqual([])
})

/** The rows of the page about the command line, which has every command with every option (page.test.ts of the kit). */
const COMMANDS = Map.groupBy(readFileSync(join(DOCS, 'command-line.md'), 'utf8').match(/^\| `[a-z][^\n]*/gm)!, (row) => /[a-z-]+/.exec(row)![0])
const OF_THE_RUNTIME = new Set(/const COMMANDS = '([^']+)'/.exec(readFileSync(join(ROOT, 'apps/agent-runtime/src/main.ts'), 'utf8'))![1]!.split(', '))
const TYPED = /(nexgile-agents|nexgile-agent-runtime|agent-runtime\/src\/main\.ts) ([a-z][a-z-]*)([^`|&#\n]*)/g

test.each([...pagesIn(DOCS), ...GUIDE])('$name: every command that somebody types is there, with its options', ({ text }) => {
  // a command stands in a line of its own or in code; in a sentence, "nexgile-agents" is only the name
  const code = [...text.matchAll(/^ *```[\s\S]*?^ *```|`[^`\n]+`/gm)].map(([one]) => one).join('\n')
  const wrong = [...code.matchAll(TYPED)].filter(([, program, name, rest]) => {
    if (program !== 'nexgile-agents') return !OF_THE_RUNTIME.has(name!)
    // `map` has a row for each of its parts
    const rows = COMMANDS.get(name!)?.join()
    return rows === undefined || (rest!.match(/--[a-z][a-z-]*/g) ?? []).some((option) => !['--help', '--json'].includes(option) && !rows.includes(option))
  })
  expect(wrong.map(([line]) => line)).toEqual([])
})

/** The words of a line for a shell, with the values that a guide leaves open: `$KEY`, `"$RUNTIME/…"`, `$(cat body.json)`. */
function wordsOfShell(line: string): string[] {
  const words = line.replaceAll(/\\\n\s*/g, ' ').match(/(?:'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\[\s\S]|[^\s'"\\])+/g) ?? []
  return words.map((word) => word.replaceAll(/'([^']*)'|"((?:\\[\s\S]|[^"\\])*)"|\\([\s\S])/g, (_, exact?: string, open?: string, one?: string) => exact ?? open?.replaceAll(/\\(["\\$`])/g, '$1') ?? one!))
}
const operations = (path: string) => Object.entries((JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as { paths: Record<string, Record<string, Operation>> }).paths)
  .flatMap(([address, methods]) => Object.entries(methods).map(([method, one]) => ({ method: method.toUpperCase(), parts: places(address), one })))
interface Operation { description?: string; requestBody?: { content?: Record<string, { schema?: object }> } }
const OPERATIONS = [...operations('docs/agents/runtime-openapi.json'), ...operations('apps/platform-api/test/__snapshots__/openapi.json')]
const operationOf = (method: string, address: string) => {
  const parts = places(address)
  return OPERATIONS.find((one) => one.method === method && one.parts.length === parts.length && one.parts.every((part, at) => part === parts[at] || part === null || parts[at]!.startsWith('$')))?.one
}
/** What is wrong with a call that somebody copies out of a guide. */
function wrongIn(call: string): string[] {
  const words = wordsOfShell(call)
  const after = (...names: string[]) => words.flatMap((word, at) => (names.includes(words[at - 1]!) ? [word] : []))
  const address = words.find((word) => word.includes('/api/v1/') && /^(?:https?:|\$)/.test(word))
  if (!address) return []
  const data = after('-d', '--data', '--data-binary', '--json')
  const method = after('-X', '--request')[0] ?? (data.length > 0 ? 'POST' : 'GET')
  const its = operationOf(method, address.slice(address.indexOf('/api/v1/')))
  if (!its) return [`no request ${method} ${address}`]
  const headers = after('-H', '--header').map((one) => one.toLowerCase())
  const wrong: string[] = []
  // a session is a cookie, and what changes something says from where it comes
  if (/Not with an access key/.test(its.description ?? '') && !headers.some((one) => one.startsWith('cookie:')) && !words.includes('-b')) wrong.push('needs the cookie of a session')
  if (method !== 'GET' && (headers.some((one) => one.startsWith('cookie:')) || words.includes('-b')) && !headers.some((one) => one.startsWith('origin:'))) wrong.push('needs the header Origin')
  const kinds = Object.keys(its.requestBody?.content ?? {})
  if (data.length > 0) {
    const kind = headers.find((one) => one.startsWith('content-type:'))?.slice(13).trim()
    if (!kind || !kinds.includes(kind)) wrong.push(`says ${kind ?? 'no content type'}, and it takes ${kinds.join(', ')}`)
  }
  const body = data.find((one) => one.startsWith('{'))
  const schema = its.requestBody?.content?.['application/json']?.schema
  if (body && schema) {
    // zod reads a pattern without the flag that `\p{…}` and `\P{…}` need
    const plain = JSON.parse(JSON.stringify(schema), (key, value) => (key === 'pattern' && /\\p\{/i.test(String(value)) ? undefined : value))
    const read = z.fromJSONSchema(plain).safeParse(JSON.parse(body.replaceAll(/\$\([^)]*\)|\$[A-Z]+/g, 'x')))
    if (!read.success) wrong.push(...read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`))
  }
  return wrong
}

/** A system whose guide says what cannot be taken back, and why. */
const NO_WAY_BACK = '### What has no way back, and why'
const parted = pagesIn(DOCS).flatMap(({ name, text }) => text.split(/^## /m).filter((part) => part.includes(NO_WAY_BACK)).map((part) => ({ name, system: part.split('\n')[0]!, table: part.split(NO_WAY_BACK)[1]!.split(/^#/m)[0]! })))
test('the systems with many ways to change something say which of them cannot be taken back', () => expect(parted.map(({ system }) => system)).toEqual(expect.arrayContaining(['Asana', 'Jira', 'Trello'])))
test.each(parted)('$name: $system names each action that cannot be taken back, and no other one', ({ system, table }) => {
  const app = Object.values(APPS).find((one) => one.name === system)!
  const titles = Object.values(app.actions).filter(({ changes, undo }) => changes && undo === null).map(({ title }) => title.en)
  const named = [...table.matchAll(/^\| ([^|]+) \|/gm)].slice(1).map(([, cell]) => cell!).filter((cell) => !cell.startsWith('---')).flatMap((cell) => cell.split(/, (?=\p{Lu})/u))
  expect(named.toSorted()).toEqual(titles.toSorted())
})

test('what is wrong with a call is found', () => {
  const mark = 'https://agents.example.com/api/v1/areas/finance/runs/$RUN/mark'
  expect(wrongIn(`curl -X PUT -H "Authorization: Bearer $SESSION" -d '{"good": "no"}' \\\n  ${mark}`)).toEqual(['needs the cookie of a session', 'says no content type, and it takes application/json', expect.stringContaining('good: ')])
  expect(wrongIn(`curl -X PUT -H "Cookie: $SESSION" -H "Origin: $RUNTIME" -H 'Content-Type: application/json' -d '{"good": false}' ${mark}`)).toEqual([])
  expect(wrongIn('curl -X PUT https://agents.example.com/api/v1/areas/finance/nothing')).toEqual(['no request PUT https://agents.example.com/api/v1/areas/finance/nothing'])
})

test.each([...pagesIn(DOCS), ...GUIDE])('$name: every call that somebody can copy is taken as it stands', ({ text }) => {
  const calls = [...text.matchAll(/^( *)```sh\n([\s\S]*?)^\1```/gm)].flatMap(([, , block]) => block!.match(/\bcurl (?:'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\\n|[^\n'"|])+/g) ?? [])
  expect(calls.flatMap((call) => wrongIn(call).map((wrong) => `${wrong}: ${call.slice(0, 120)}`))).toEqual([])
})
