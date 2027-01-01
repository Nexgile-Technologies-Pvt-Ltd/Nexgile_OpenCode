import { describe, expect, test } from 'bun:test'
import { AI_PERMISSION_MODES, PREVIEW_REACHES, READY_SET_RULES, RESOURCE_CLASS_NAMES, RULE_APPROVALS, RULE_KINDS, SetRules } from '@nexgile/platform-client'
import { PERMISSION_MODE_ORDER } from '../../agent/mode-types.ts'
import { BOTH, isMcpServerAllowed, isModelAllowed, matchesGlob } from '../../managed-settings/match.ts'
import { APPROVAL_ORDER, bothHosts, bothLists, HELD_KINDS, heldRules, type HeldRules, joinRules, SHARING_ORDER, SIZE_ORDER, whoSaysSo } from '../join.ts'

/** The same numbers each time. */
function random(seed: number) {
  let s = seed
  const next = () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
  const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]!
  const some = <T>(from: readonly T[], most = from.length): T[] => {
    const count = Math.floor(next() * (Math.min(most, from.length) + 1))
    return [...new Set(Array.from({ length: count }, () => pick(from)))]
  }
  return { next, pick, some }
}

const MODELS = ['claude-opus-5', 'claude-haiku-5', 'gpt-6', 'gpt-6-mini', 'local/llama', 'gemini-3']
const MODEL_PATTERNS = [...MODELS, '*', 'claude-*', '*-mini', 'gpt-*', '*5', 'c*5', 'g?t-6', '*opus*', 'none-of-them']
const SERVERS = [{ slug: 'tickets', name: 'Tickets', url: 'https://tickets.example.test/mcp' }, { slug: 'files', command: 'npx', args: ['files'] }, { slug: 'wiki', url: 'https://wiki.example.test/mcp/' }]
const SERVER_PATTERNS = ['*', 'tickets', 'name:wiki', 'url:https://*.example.test/*', 'command:npx *', 'files', '*wiki*', 'w*', 'nothing']
const HOSTS = ['example.com', 'api.example.com', 'a.b.example.com', 'npm.test', 'npm.test:8443', 'other.org']
const HOST_PATTERNS = [...HOSTS, '*.example.com', '*.b.example.com', '*.org', '*.test', '*.test:8443']
const NAMES = ['NPM_TOKEN', 'DB_URL', 'review', 'house-style']
const NAME_PATTERNS = [...NAMES, '*', 'NPM_*', '*_URL', 'house-*', '*e*']

function anyRules({ next, pick, some }: ReturnType<typeof random>): HeldRules {
  const maybe = <T>(value: () => T): T | undefined => (next() < 0.5 ? value() : undefined)
  const all: { [K in keyof Required<HeldRules>]: HeldRules[K] } = {
    models: maybe(() => some(MODEL_PATTERNS, 4)),
    mode: maybe(() => pick(PERMISSION_MODE_ORDER)),
    approvals: maybe(() => some(RULE_APPROVALS)),
    network: maybe(() => some(HOST_PATTERNS, 5)),
    sources: maybe(() => some(SERVER_PATTERNS, 4)),
    skills: maybe(() => some(NAME_PATTERNS, 3)),
    plugins: maybe(() => some(NAME_PATTERNS, 3)),
    givenPlugins: maybe(() => some(['review', 'house-style'])),
    secrets: maybe(() => some(NAME_PATTERNS, 3)),
    threadsAtOnce: maybe(() => Math.floor(next() * 6)),
    threadsADay: maybe(() => Math.floor(next() * 60)),
    mergeWhenReady: maybe(() => false as const),
    sharing: maybe(() => pick(SHARING_ORDER)),
    size: maybe(() => pick(SIZE_ORDER)),
  }
  return JSON.parse(JSON.stringify(all)) as HeldRules
}

const letsHost = (list: readonly string[] | undefined, host: string) =>
  list === undefined || list.some((entry) => entry === host || (entry.startsWith('*.') && entry.split(':')[1] === host.split(':')[1] && (`.${host.split(':')[0]}`.endsWith(entry.split(':')[0]!.slice(1)))))
const listed = (list: readonly string[] | undefined, name: string) => list === undefined || list.some((entry) => matchesGlob(entry, name))
const upTo = <T>(order: readonly T[], most: T | undefined, value: T) => most === undefined || order.indexOf(value) <= order.indexOf(most)

/** Everything that can be asked of rules, each with its answer: what is allowed, one word for each. */
function allows(rules: HeldRules): Record<string, boolean> {
  const of = <T>(kind: string, values: readonly T[], may: (value: T) => boolean, name: (value: T) => string = String) => Object.fromEntries(values.map((value) => [`${kind} ${name(value)}`, may(value)]))
  return {
    ...of('models', MODELS, (id) => isModelAllowed({ allowedModels: rules.models }, id)),
    ...of('mode', PERMISSION_MODE_ORDER, (mode) => upTo(PERMISSION_MODE_ORDER, rules.mode, mode)),
    ...of('approvals', RULE_APPROVALS, (one) => !rules.approvals?.includes(one)),
    ...of('network', HOSTS, (host) => letsHost(rules.network, host)),
    ...of('sources', SERVERS, (server) => isMcpServerAllowed({ allowedMcpServers: rules.sources }, server), (server) => server.slug),
    ...of('skills', NAMES, (name) => listed(rules.skills, name)),
    ...of('plugins', NAMES, (name) => listed(rules.plugins, name)),
    // A plugin that is always there is something more that holds
    ...of('work without the plugin', ['review', 'house-style'], (name) => !rules.givenPlugins?.includes(name)),
    ...of('secrets', NAMES, (name) => listed(rules.secrets, name)),
    ...of('threadsAtOnce', [1, 2, 3, 4, 5, 6], (n) => n <= (rules.threadsAtOnce ?? 1_000)),
    ...of('threadsADay', [1, 10, 30, 50, 60], (n) => n <= (rules.threadsADay ?? 1_000)),
    ...of('mergeWhenReady', ['yes'], () => rules.mergeWhenReady !== false),
    ...of('sharing', SHARING_ORDER, (reach) => upTo(SHARING_ORDER, rules.sharing, reach)),
    ...of('size', SIZE_ORDER, (size) => upTo(SIZE_ORDER, rules.size, size)),
  }
}

describe('several sets of rules', () => {
  test('what comes out allows exactly what each of them allows, in 10,000 random cases of three', () => {
    const numbers = random(20261231)
    let looser = 0
    let stricter = 0
    for (let n = 0; n < 10_000; n++) {
      const three = [anyRules(numbers), anyRules(numbers), anyRules(numbers)]
      const together = allows(joinRules(three))
      const each = three.map(allows)
      for (const [what, may] of Object.entries(together)) {
        const all = each.every((one) => one[what])
        if (may && !all) looser++
        if (!may && all) stricter++
      }
    }
    expect({ looser, stricter }).toEqual({ looser: 0, stricter: 0 })
  })

  test('the order and saying it twice change nothing', () => {
    const numbers = random(7)
    for (let n = 0; n < 500; n++) {
      const [a, b, c] = [anyRules(numbers), anyRules(numbers), anyRules(numbers)]
      const answer = allows(joinRules([a, b, c]))
      expect(allows(joinRules([c, a, b]))).toEqual(answer)
      expect(allows(joinRules([joinRules([a, b]), c]))).toEqual(answer)
      expect(allows(joinRules([a, b, c, a, b]))).toEqual(answer)
    }
  })

  test('without any rule everything stays as it is', () => {
    expect(joinRules([])).toEqual({})
    expect(joinRules([{}, {}])).toEqual({})
  })

  test('lists: names, patterns that overlap, and none', () => {
    expect(bothLists(['claude-*', 'gpt-6'], ['claude-opus-5', 'gpt-*'])).toEqual(['claude-opus-5', 'gpt-6'])
    expect(bothLists(['claude-*'], ['*-5'])).toEqual([`claude-*${BOTH}*-5`])
    expect(bothLists(['claude-*'], ['gpt-*'])).toEqual([])
    expect(bothLists(['*'], ['a', 'b*'])).toEqual(['a', 'b*'])
    expect(bothLists([], ['*'])).toEqual([])
    expect(bothLists(['Claude-5'], ['claude-5'])).toEqual(['Claude-5'])
    expect(bothHosts(['*.example.com', 'npm.test'], ['api.example.com', '*.a.example.com', 'npm.test:8443'])).toEqual(['*.a.example.com', 'api.example.com'])
  })

  test('who makes a rule what it is', () => {
    expect(whoSaysSo('mode', [{ mode: 'guarded' }, { mode: 'ask' }, {}])).toEqual([1])
    expect(whoSaysSo('mode', [{ mode: 'ask' }, { mode: 'ask' }, { mode: 'allow-all' }])).toEqual([0, 1])
    expect(whoSaysSo('models', [{ models: ['a', 'b'] }, { models: ['b', 'c'] }])).toEqual([0, 1])
    expect(whoSaysSo('models', [{ models: ['a', 'x'] }, { models: ['b', 'x'] }, { models: ['c', 'x'] }])).toEqual([0, 1, 2])
    expect(whoSaysSo('approvals', [{ approvals: ['push'] }, { approvals: ['push', 'web'] }])).toEqual([1])
    expect(whoSaysSo('size', [{}, { size: 'small' }])).toEqual([1])
    expect(whoSaysSo('size', [{}, {}])).toEqual([])
  })

  test('the words for models and the packages become names', () => {
    const about = { modelsOf: (words: readonly string[]) => words.map((word) => `model-${word}`), packages: ['registry.npmjs.org'] }
    expect(heldRules({ models: { words: ['recommended', 'quick'], names: ['own-*'] }, network: { packages: true, hosts: ['example.com'] }, mode: 'ask' }, about)).toEqual({
      models: ['model-recommended', 'model-quick', 'own-*'], network: ['registry.npmjs.org', 'example.com'], mode: 'ask',
    })
    expect(heldRules({ network: { packages: false, hosts: [] }, models: { words: [], names: [] } }, about)).toEqual({ models: [], network: [] })
  })

  test('the two ready sets are sets, and Strict is never looser than Trying things out', () => {
    for (const rules of Object.values(READY_SET_RULES)) expect(SetRules.parse(rules)).toEqual(rules)
    const [strict, trying] = [READY_SET_RULES.strict, READY_SET_RULES.trying].map((rules) => allows(heldRules(rules, { modelsOf: () => [], packages: ['npm.test'] })))
    // Trying things out has fewer threads and a smaller machine, because it costs less
    for (const [what, may] of Object.entries(strict!)) if (may && !['threads', 'size'].some((kind) => what.startsWith(kind))) expect([what, trying![what]]).toEqual([what, true])
  })

  test('the kinds and the orders are those of the platform', () => {
    expect(HELD_KINDS).toEqual([...RULE_KINDS])
    expect(Object.keys(SetRules.shape)).toEqual([...RULE_KINDS])
    expect(PERMISSION_MODE_ORDER as readonly string[]).toEqual([...AI_PERMISSION_MODES])
    expect(SHARING_ORDER).toEqual([...PREVIEW_REACHES])
    expect(SIZE_ORDER).toEqual([...RESOURCE_CLASS_NAMES])
    expect(APPROVAL_ORDER).toEqual([...RULE_APPROVALS])
  })
})
