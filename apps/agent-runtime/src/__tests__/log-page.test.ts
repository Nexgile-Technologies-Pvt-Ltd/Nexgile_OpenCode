/**
 * docs/agents/log.md tells whoever runs the Runtime what each warning and each error in its log means. So every line that the code can write has
 * its row, with its level, and every row has a place in the code. And no line has the text of an error in it: that can hold a secret or the data
 * of a person. Only errors whose words are all our own may say them, and they stand here one by one.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../../../..')
const files = ['apps/agent-runtime/src', 'packages/agent-runtime/src'].flatMap((folder) =>
  [...new Bun.Glob('**/*.ts').scanSync(join(ROOT, folder))]
    .map((name) => `${folder}/${name.replaceAll('\\', '/')}`)
    .filter((path) => !/__tests__|for-tests|\/testing\//.test(path)))
const textOf = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
const sources = new Map(files.map((path) => [path, textOf(path)]))

/** What stands between the brackets that open at `from`, and its first argument. */
function call(text: string, from: number): { first: string; rest: string } {
  let depth = 0
  let quote: string | null = null
  let comma = -1
  for (let at = from; at < text.length; at++) {
    const sign = text[at]!
    if (quote !== null) {
      if (sign === '\\') at++
      else if (sign === quote) quote = null
    } else if (`'"\``.includes(sign)) quote = sign
    else if ('([{'.includes(sign)) depth++
    else if (')]}'.includes(sign)) {
      if (--depth === 0) return { first: text.slice(from + 1, comma < 0 ? at : comma).trim(), rest: comma < 0 ? '' : text.slice(comma + 1, at) }
    } else if (sign === ',' && depth === 1 && comma < 0) comma = at
  }
  throw new Error('These brackets have no end.')
}

interface Written { path: string; level: string; first: string; rest: string }
const written: Written[] = [...sources].flatMap(([path, text]) => [...text.matchAll(/\blog\??\.(info|warn|error)\(/g)].map((found) => ({ path, level: found[1]!, ...call(text, found.index + found[0].length - 1) })))

const NAME = /^'([a-z][a-z0-9_.]*)'$/
/** Lines whose name is not beside the word `log`: where it is chosen, and which ones that can be. A new one of them has to get its place here. */
const all = (path: string, pattern: RegExp) => [...sources.get(path)!.matchAll(pattern)].map(([, name]) => name!)
const P = 'packages/agent-runtime/src'
const A = 'apps/agent-runtime/src'
const ELSEWHERE: Record<string, { first: string; names: string[] }> = {
  [`${A}/engine-part.ts`]: { first: `notice.needs === 'version' ? 'run_has_no_program' : 'run_has_no_release'`, names: ['run_has_no_program', 'run_has_no_release'] },
  [`${A}/interpreter-part.ts`]: { first: 'what', names: all(`${P}/agent-step/run-agent-step.ts`, /onProblem\?\.\('([a-z_]+)'/g) },
  [`${A}/program.ts`]: { first: 'CALL_INSIDE', names: all(`${A}/program.ts`, /const CALL_INSIDE = '([a-z_]+)'/g) },
  [`${A}/http/handler.ts`]: { first: 'NOT_DESCRIBED', names: all(`${A}/http/handler.ts`, /const NOT_DESCRIBED = '([a-z_]+)'/g) },
  [`${A}/routes/health.ts`]: { first: '`part_is_${state}`', names: ['part_is_down', 'part_is_full'] },
  [`${P}/box/keeper.ts`]: { first: '`${call.language}_said`', names: ['browser_said', 'computer_said', 'reader_said', 'workbench_said'] },
  [`${P}/connection-checks/checker.ts`]: { first: 'event', names: all(`${P}/connection-checks/checker.ts`, /said\(log, '([a-z_]+)'/g) },
  [`${P}/connection-proofs/prover.ts`]: { first: 'event', names: all(`${P}/connection-proofs/prover.ts`, /said\(log, '([a-z_]+)'/g) },
  [`${P}/studio-trust/live.ts`]: { first: 'event', names: all(`${P}/studio-trust/live.ts`, /tellOnce\([^,]+, '([a-z_]+)'/g) },
  [`${P}/people/clockwork.ts`]: { first: 'event', names: all(`${P}/people/clockwork.ts`, /this\.failed\('([a-z._]+)'/g) },
  // the boxes and browsers of a place outside write the same lines as those here, with the name of the place
  [`${P}/outside-places/desk.ts`]: { first: 'event', names: [] },
}
/** Where the level is chosen too: `log[…](…)`. */
const LEVEL_TOO: Record<string, string[]> = {
  [`${A}/studio-part.ts`]: [...(/log\[\[([^\]]+)\]\.includes\(event\)/.exec(sources.get(`${A}/studio-part.ts`)!)?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map(([, name]) => name!),
  [`${A}/memory-services.ts`]: ['memory_service'],
  [`${A}/engine-part.ts`]: ['engine_says'],
  [`${A}/parts.ts`]: ['part_did_not_stop'],
  [`${A}/whole-part.ts`]: ['whole_storage_full'],
  // what the program for the tests of Studio wrote goes on as it is
  [`${A}/studio-program.ts`]: [],
}

/** Each line of the page with the levels beside it. */
const rows = textOf('docs/agents/log.md').split('\n').flatMap((line) => {
  const [names, levels] = line.split(' | ')
  return levels !== undefined && /^(?:warn|error|warn, error)$/.test(levels) ? [...names!.matchAll(/`([^`]+)`/g)].map(([, name]) => ({ name: name!, levels: levels.split(', ') })) : []
})

const levels = new Map<string, Set<string>>()
const add = (name: string, level: string) => levels.set(name, (levels.get(name) ?? new Set()).add(level))
for (const { path, level, first } of written) {
  if (level === 'info') continue
  const name = NAME.exec(first)?.[1]
  for (const one of name === undefined ? (ELSEWHERE[path]?.names ?? []) : [name]) add(one, level)
}
for (const name of Object.values(LEVEL_TOO).flat()) add(name, 'warn')
add('engine_says', 'error')

test('each place that writes a warning or an error says its name there, or stands in this test', () => {
  expect(written.length).toBeGreaterThan(500)
  expect(written.filter(({ path, level, first }) => level !== 'info' && !NAME.test(first) && ELSEWHERE[path]?.first !== first)).toEqual([])
  expect([...sources].filter(([, text]) => /\blog\??\.?\[(?!level\]\(event, fields\)\n {4}add)/.test(text)).map(([path]) => path).sort()).toEqual(Object.keys(LEVEL_TOO).sort())
  for (const [path, { names }] of Object.entries(ELSEWHERE)) expect([path, names.length > 0 || path.endsWith('outside-places/desk.ts')]).toEqual([path, true])
})

test('each of them stands on the page once, and nothing else does', () => {
  const names = rows.map(({ name }) => name)
  expect(names.filter((name, at) => names.indexOf(name) !== at)).toEqual([])
  expect([...levels.keys()].filter((name) => !names.includes(name)).sort()).toEqual([])
  expect(names.filter((name) => !levels.has(name)).sort()).toEqual([])
})

test('the page says the level of each', () => {
  const wrong = rows.filter(({ name, levels: said }) => levels.has(name) && said.toSorted().join() !== [...levels.get(name)!].sort().join())
  expect(wrong).toEqual([])
})

/** Errors whose sentence is ours, from the first word to the last, and holds no value of a person. */
const OUR_WORDS = new Set([
  // which secret is missing, and where it should lie
  'connection_secret_missing', 'event_secret_missing', 'hash_key_missing', 'model_key_missing', 'kept_key_unreadable', 'file_password_unreadable', 'key_service_away',
  // what a database for a search or a graph does not do, in our own words
  'fact_graph_away', 'fact_graph_waits', 'own_index_away', 'own_index_waits', 'search_model_away',
  // what does not fit at a sign-in, which setting names a wrong certificate, which address of the made-up systems does not answer
  'sign_in_failed', 'grpc_certificate_wrong', 'try_systems_not_made',
  // only for an error that says that the program for viruses is away
  'virus_scanner_away',
])

test('no line has the text of an error in it', () => {
  const withText = written.filter(({ rest }) => /\.message\b|\bString\((?:err|error|e|cause)\)|\.stack\b/.test(rest)).map(({ first }) => NAME.exec(first)?.[1] ?? first)
  expect(withText.filter((name) => !OUR_WORDS.has(name))).toEqual([])
  expect([...OUR_WORDS].filter((name) => !withText.includes(name))).toEqual([])
})
