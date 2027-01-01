/** Files of scanners as they are written today, made up here in the forms that the tools use: what the list reads out of them (SCN-1). */
import { describe, expect, test } from 'bun:test'
import { readSarif, sarifFile } from '../sarif.ts'
import type { FileRow } from '../store.ts'
import { titleOfKind } from '../csv.ts'
import { withCode } from '../code.ts'

const bytes = (value: unknown) => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value))
const read = (run: object) => readSarif(bytes({ version: '2.1.0', runs: [run] }))[0]!
const one = (result: object, run: object = {}) => read({ tool: { driver: { name: 'Tool' } }, results: [{ message: { text: 'Something is wrong. Here.' }, ...result }], ...run }).findings[0]!

describe('what is no file of ours', () => {
  test('says why', () => {
    const why = (value: unknown) => {
      try {
        readSarif(bytes(value))
        return null
      } catch (error) {
        return ((error as { details?: Array<{ message: string }> }).details ?? [])[0]?.message ?? String(error)
      }
    }
    expect(why('not json')).toBe('is not JSON in UTF-8')
    expect(why('')).toBe('is not JSON in UTF-8')
    expect(why('[]')).toContain('has no "runs"')
    expect(why('null')).toContain('has no "runs"')
    expect(why({ version: '2.0.0', runs: [] })).toContain('must be SARIF 2.1.0, and this file says "2.0.0"')
    expect(why({ runs: [] })).toContain('must be SARIF 2.1.0')
    expect(why({ version: '2.1.0', runs: [] })).toBeNull()
    // what no tool should write is read as nothing, and not as a broken file
    expect(why({ version: '2.1.0', runs: [null, 3, {}, { results: [null, 5, {}] }] })).toBeNull()
    expect(why({ version: '2.1.0', runs: [{ results: [] }, { results: 'x' }] })).toBe('runs[1].results must be a list')
    expect(() => readSarif(new Uint8Array([0xff, 0xfe, 0x7b]))).toThrow()
  })
})

describe('the severity', () => {
  const of = (result: object, rule: object = {}) => one({ ruleId: 'r', ...result }, { tool: { driver: { name: 'T', rules: [{ id: 'r', ...rule }] } } }).severity
  test('by the number, by a word, and only then by the level', () => {
    expect(['9.8', '9.0', '8.9', '7.0', '6.9', '4.0', '3.9', '0.0'].map((n) => of({}, { properties: { 'security-severity': n } }))).toEqual(['critical', 'critical', 'high', 'high', 'medium', 'medium', 'low', 'low'])
    expect(of({ properties: { 'security-severity': 5 } }, { properties: { 'security-severity': '9.8' } })).toBe('medium')
    expect(of({ level: 'error' }, { properties: { severity: 'CRITICAL' } })).toBe('critical')
    expect(of({ level: 'error', properties: { issue_severity: 'LOW' } })).toBe('low')
    expect([of({ level: 'error' }), of({ level: 'warning' }), of({ level: 'note' }), of({ level: 'none' }), of({})]).toEqual(['high', 'medium', 'low', 'low', 'medium'])
    expect(of({}, { defaultConfiguration: { level: 'error' } })).toBe('high')
    expect(of({ level: 'nonsense' })).toBe('medium')
    // as zizmor and gosec say it; a tag that is a topic is no severity
    expect(of({ level: 'error', properties: { 'zizmor/confidence': 'High', 'zizmor/severity': 'Low' } })).toBe('low')
    expect(of({ level: 'warning' }, { properties: { tags: ['security', 'LOW'] } })).toBe('low')
    expect(of({ level: 'warning' }, { properties: { tags: ['security', 'error', 'info'] } })).toBe('medium')
  })
})

describe('the rule', () => {
  test('by its number, its name, the group above it, and in a part of the tool', () => {
    const tool = {
      driver: { name: 'CodeQL', rules: [{ id: 'js/sql', shortDescription: { text: 'A query out of texts' } }] },
      extensions: [{ name: 'pack', rules: [{ id: 'CA1000', shortDescription: { text: 'The rule of the pack' }, properties: { tags: ['external/cwe/cwe-079'] } }] }],
    }
    expect(one({ ruleIndex: 0 }, { tool }).title).toBe('A query out of texts')
    expect(one({ ruleId: 'js/sql' }, { tool }).title).toBe('A query out of texts')
    expect(one({ ruleId: 'CA1000/1' }, { tool })).toMatchObject({ title: 'The rule of the pack', cwe: [79], rule: 'CA1000/1' })
    expect(one({ rule: { id: 'CA1000', index: 0, toolComponent: { index: 0 } } }, { tool })).toMatchObject({ title: 'The rule of the pack', cwe: [79] })
    expect(one({ ruleId: 'nobody-knows' }, { tool })).toMatchObject({ title: 'Something is wrong', description: 'Something is wrong. Here.', rule: 'nobody-knows' })
    expect(one({}, { tool: {} })).toMatchObject({ title: 'Something is wrong', rule: null, severity: 'medium' })
  })

  test('a title that says only the name of the rule is not one', () => {
    const tool = { driver: { name: 'Semgrep OSS', rules: [{ id: 'javascript.lang.eval', shortDescription: { text: 'Semgrep Finding: javascript.lang.eval' }, help: { text: 'Do not use eval.' } }] } }
    expect(one({ ruleId: 'javascript.lang.eval', message: { text: 'Text of a person reaches eval(). It can be any code.' } }, { tool })).toMatchObject({ title: 'Text of a person reaches eval()', proposal: 'Do not use eval.' })
  })

  test('words that are kept once, with places for what differs, and links into the file', () => {
    const tool = { driver: { name: 'T', rules: [{ id: 'r', messageStrings: { default: { text: 'The value of {0} reaches {1}, and {9} stays.' } } }] } }
    expect(one({ ruleId: 'r', message: { id: 'default', arguments: ['name', '[the query](1)'] } }, { tool }).description).toBeNull()
    expect(one({ ruleId: 'r', message: { id: 'default', arguments: ['name', '[the query](1)'] } }, { tool }).title).toBe('The value of name reaches the query, and {9} stays')
  })

  test('CWE from the tags, the classes and the properties, and known names', () => {
    const rule = { id: 'CVE-2026-12345', properties: { tags: ['CWE-89: SQL Injection', 'external/cwe/cwe-564', 'security'], cwe: 'CWE-943' }, relationships: [{ target: { id: '20', toolComponent: { name: 'CWE' } } }, { target: { id: 'A03', toolComponent: { name: 'OWASP' } } }] }
    const found = one({ ruleId: 'CVE-2026-12345', taxa: [{ id: '77', toolComponent: { name: 'cwe' } }] }, { tool: { driver: { name: 'T', rules: [rule] } } })
    expect([[...found.cwe!].sort((a, b) => a - b), found.advisories]).toEqual([[20, 77, 89, 564, 943], ['CVE-2026-12345']])
  })

  test('of a long help, the part that says what to do', () => {
    const help = { markdown: '# Query out of texts\nLong words.\n\n## Recommendation\nGive the text as a parameter.\n\n## Example\nx' }
    expect(one({ ruleId: 'r' }, { tool: { driver: { name: 'T', rules: [{ id: 'r', help }] } } }).proposal).toBe('Give the text as a parameter.')
  })
})

describe('the place', () => {
  const at = (artifactLocation: object, run: object = {}, region: object = { startLine: 3, endLine: 4 }) => one({ locations: [{ physicalLocation: { artifactLocation, region } }] }, run)
  test('names, bases, whole addresses and numbers of files', () => {
    expect(at({ uri: 'src/a%20b.ts' })).toMatchObject({ path: 'src/a b.ts', startLine: 3, endLine: 4 })
    expect(at({ uri: 'a.ts', uriBaseId: '%SRCROOT%' }, { originalUriBaseIds: { '%SRCROOT%': { uri: 'file:///home/runner/work/shop/shop/' } } }).path).toBe('a.ts')
    expect(at({ uri: 'a.ts', uriBaseId: 'WEB' }, { originalUriBaseIds: { ROOT: { uri: 'file:///x/' }, WEB: { uri: 'apps/web/' } } }).path).toBe('apps/web/a.ts')
    expect(at({ uri: 'file:///x/y/src/a.ts' }, { originalUriBaseIds: { ROOT: { uri: 'file:///x/y/' } } }).path).toBe('src/a.ts')
    expect(at({ uri: 'file:///home/runner/work/shop/shop/src/a.ts' }).path).toBe('/home/runner/work/shop/shop/src/a.ts')
    expect(at({ index: 1 }, { artifacts: [{}, { location: { uri: 'src/b.ts' } }] }).path).toBe('src/b.ts')
    expect(at({ uri: 'a.ts', uriBaseId: 'A' }, { originalUriBaseIds: { A: { uri: 'x/', uriBaseId: 'A' } } }).path).toStartWith('x/')
    expect(at({ uri: 'src/%E0%A4%A.ts' }).path).toBe('src/%E0%A4%A.ts')
    expect(one({}).path).toBeNull()
    expect(at({ uri: 'src/a.ts' }, {}, {})).toMatchObject({ startLine: null, endLine: null, code: null })
  })

  test('the lines, when the file has them', () => {
    const place = { artifactLocation: { uri: 'a.ts' }, region: { startLine: 4, snippet: { text: 'bad()\n' } }, contextRegion: { startLine: 3, snippet: { text: 'a\nbad()\nc' } } }
    expect(one({ locations: [{ physicalLocation: place }] }).code).toEqual({ startLine: 3, lines: ['a', 'bad()', 'c'] })
    expect(one({ locations: [{ physicalLocation: { ...place, contextRegion: undefined } }] }).code).toEqual({ startLine: 4, lines: ['bad()'] })
  })

  test('the way through the code, step by step', () => {
    const step = (text: string | null, line: number) => ({ location: { ...(text ? { message: { text } } : {}), physicalLocation: { artifactLocation: { uri: 'src/a.ts' }, region: { startLine: line } } } })
    expect(one({ codeFlows: [{ threadFlows: [{ locations: [step('the address', 2), step(null, 9)] }] }] }).steps).toEqual(['the address (src/a.ts:2)', '(src/a.ts:9)'])
  })
})

describe('what is left out', () => {
  test('what passed, what somebody suppressed there, and what is gone', () => {
    const run = read({
      tool: { driver: { name: 'T' } },
      results: [
        { message: { text: 'pass' }, kind: 'pass' }, { message: { text: 'review' }, kind: 'review' }, { message: { text: 'gone' }, baselineState: 'absent' }, { message: { text: 'quiet' }, suppressions: [{ kind: 'inSource' }] },
        { message: { text: 'asked' }, suppressions: [{ kind: 'external', status: 'underReview' }] }, { message: { text: 'refused' }, suppressions: [{ kind: 'external', status: 'rejected' }] }, { message: { text: 'open' }, suppressions: [] },
      ],
    })
    expect(run.findings.map((f) => f.title)).toEqual(['asked', 'refused', 'open'])
  })

  test('a tool that broke off says so, and when it ended', () => {
    const run = read({ tool: { driver: { name: ' T ' } }, invocations: [{ executionSuccessful: true, endTimeUtc: '2026-12-01T10:00:00Z' }, { executionSuccessful: false, endTimeUtc: '2026-12-01T11:00:00Z' }], versionControlProvenance: [{ repositoryUri: 'https://github.com/acme/shop', branch: 'refs/heads/feature/a', revisionId: 'abc1234' }] })
    for (const [results, isBroken] of [[[], false], [undefined, true], [null, true], [[{}, null], true]] as const) expect([results, read({ results }).isBroken]).toEqual([results, isBroken])
    expect(run).toMatchObject({ source: 'T', isBroken: true, endedAt: new Date('2026-12-01T11:00:00Z'), branch: 'feature/a', commit: 'abc1234', repositories: ['https://github.com/acme/shop'] })
  })
})

test('10,000 results are read at once', () => {
  const rules = Array.from({ length: 500 }, (_, i) => ({ id: `rule-${i}`, shortDescription: { text: `Rule ${i}` } }))
  const results = Array.from({ length: 10_000 }, (_, i) => ({ ruleId: `rule-${i % 500}`, message: { text: `Finding ${i}` }, locations: [{ physicalLocation: { artifactLocation: { uri: `src/${i}.ts` }, region: { startLine: i + 1 } } }] }))
  const started = performance.now()
  expect(read({ tool: { driver: { name: 'T', rules } }, results }).findings).toHaveLength(10_000)
  expect(performance.now() - started).toBeLessThan(2_000)
})

describe('our own file', () => {
  const row = (more: Partial<FileRow> = {}): FileRow => ({
    id: Bun.randomUUIDv7(), repositoryId: '01934f5e-7a1b-7c3d-8e9f-0000000000d2', repositoryName: 'acme/shop', area: 'security', kind: 'sql_injection', cwe: [89], severity: 'high', severityRank: 1, confidence: 'sure', title: 'A query out of texts',
    path: 'src/größe/a b#1.ts', startLine: 4, endLine: 5, dependency: null, amount: null, state: 'new', acceptedUntil: null, pullRequest: null, assignee: null, foundBy: [{ kind: 'own_scan', name: 'own_scan', ref: null }], openedAt: new Date(0), lastSeenAt: new Date(0), version: 1,
    description: 'Words', steps: ['first', 'second'], proposal: 'Do that', code: { startLine: 3, lines: ['a', 'b', 'c', 'd'] }, advisories: [], printExact: 'p', stateReason: null, firstSeenAt: new Date(0), closedAt: null,
    repositoryUrl: 'https://github.com/acme/shop', defaultBranch: 'main', commit: 'a'.repeat(40), ...more,
  })
  const written = (rows: FileRow[]) => sarifFile(rows, { pageOf: (id) => `https://app.example.test/o/acme/agents/security/${id}`, titleOfKind })

  test('is read again as the same findings', () => {
    const rows = [row(), row({ kind: 'secret_in_code', cwe: [], severity: 'critical', state: 'not_a_problem', stateReason: 'made up' }), row({ state: 'repaired' }), row({ path: null, startLine: null, endLine: null, code: null, steps: [] })]
    const [run] = readSarif(bytes(written(rows)))
    expect(run!.own.map(({ id, finding }) => [id, finding === null])).toEqual([[rows[0]!.id, false], [rows[1]!.id, true], [rows[2]!.id, true], [rows[3]!.id, false]])
    expect(run!).toMatchObject({ source: 'Nexgile', repositories: ['https://github.com/acme/shop'], findings: [] })
    // the title of the finding and not of its kind, and the words that explain it without the title once more
    expect(run!.own[0]!.finding).toMatchObject({ title: 'A query out of texts', description: 'Words\n\nWhat to change: Do that', cwe: [89], severity: 'high', confidence: 'sure', path: 'src/größe/a b#1.ts', startLine: 4, endLine: 5, code: { startLine: 3, lines: ['a', 'b', 'c', 'd'] }, steps: ['first', 'second'] })
  })

  test('what is not about security says so, with what was counted, and is none in the list of somebody else either', () => {
    const slow = row({ area: 'speed', kind: 'query_in_loop', cwe: [], severity: 'critical', amount: { value: 214, unit: 'questions', of: 'one page of 50 orders' } })
    const text = written([slow, row()])
    const [first, second] = JSON.parse(text).runs[0].results
    expect(first.properties).toMatchObject({ severity: 'critical', counted: { value: 214, unit: 'questions', of: 'one page of 50 orders' } })
    expect(['security-severity' in first.properties, 'security-severity' in second.properties, 'counted' in second.properties]).toEqual([false, true, false])
    expect([first.codeFlows[0].message.text, second.codeFlows[0].message.text]).toEqual(['Why it grows', 'How somebody gets in'])
    const [run] = readSarif(bytes(text))
    expect(run!.own[0]!.finding).toMatchObject({ area: 'speed', kind: 'query_in_loop', severity: 'critical', amount: { value: 214, unit: 'questions', of: 'one page of 50 orders' } })
    expect([run!.own[1]!.finding!.area, run!.own[1]!.finding!.kind]).toEqual([undefined, undefined])
    // the same rule of another tool says nothing about ours
    const [theirs] = readSarif(bytes(text.replaceAll('"Nexgile"', '"Some Linter"')))
    expect(theirs!.findings.map(({ area, kind }) => [area, kind])).toEqual([[undefined, undefined], [undefined, undefined]])
  })

  test('has one run for each repository, and each rule once', () => {
    const file = JSON.parse(written([row(), row(), row({ kind: 'speedy', area: 'speed' }), row({ repositoryId: '01934f5e-7a1b-7c3d-8e9f-0000000000d9', repositoryUrl: null })]))
    expect(file.runs.map((run: any) => [run.tool.driver.rules.map((rule: any) => rule.id), run.results.map((r: any) => r.ruleIndex)])).toEqual([[['security/sql_injection', 'speed/speedy'], [0, 0, 1]], [['security/sql_injection'], [0]]])
    expect(file.runs[0].tool.driver.rules[1].shortDescription.text).toBe('speed: speedy')
    expect(JSON.parse(written([]))).toMatchObject({ version: '2.1.0', runs: [] })
  })
})

describe('the lines of the flagged files', () => {
  const finding = (path: string, startLine = 2, severity: 'high' | 'low' = 'high') => ({ title: 't', severity, path, startLine })
  const files: Record<string, string> = { 'src/a.ts': 'one\ntwo\nthree', 'src/b.ts': 'uno\r\ndos' }
  const host = (asked: string[]) => async (path: string) => {
    asked.push(path)
    return files[path] ?? null
  }

  test('come from the host, each file once', async () => {
    const asked: string[] = []
    const found = await withCode([finding('src/a.ts'), finding('./src/a.ts', 3), finding('src/b.ts'), finding('src/gone.ts'), finding('src/a.ts', 99)], 'acme/shop', host(asked))
    expect(found.map((f) => f.code?.lines ?? null)).toEqual([['one', 'two', 'three'], ['one', 'two', 'three'], ['uno', 'dos'], null, null])
    expect(asked.sort()).toEqual(['src/a.ts', 'src/b.ts', 'src/gone.ts'])
  })

  test('a path on a machine nobody knows is found by the files that are there', async () => {
    const found = await withCode([finding('/tmp/x9/checkout/src/a.ts'), finding('/tmp/x9/checkout/src/b.ts'), finding('/tmp/x9/checkout/src/gone.ts')], 'acme/shop', host([]))
    expect(found.map((f) => f.path)).toEqual(['src/a.ts', 'src/b.ts', expect.stringContaining('gone.ts')])
    expect((await withCode([finding('/home/runner/work/shop/shop/src/a.ts')], 'acme/shop', null)).map((f) => f.path)).toEqual(['src/a.ts'])
  })

  test('a host that gives no answer is asked no more, and nothing is lost', async () => {
    let asked = 0
    const found = await withCode(Array.from({ length: 200 }, (_, i) => finding(`src/${i}.ts`)), 'acme/shop', async () => {
      asked++
      throw new Error('away')
    })
    expect([found.length, found.every((f) => !('code' in f)), asked <= 8]).toEqual([200, true, true])
  })

  test('no longer than its time, the worst first', async () => {
    let now = 0
    const asked: string[] = []
    await withCode(Array.from({ length: 100 }, (_, i) => finding(`src/${i}.ts`, 1, i === 99 ? 'high' : 'low')), 'acme/shop', async (path) => {
      asked.push(path)
      now += 5_000
      return 'x'
    }, () => now)
    expect([asked[0], asked.length < 20]).toEqual(['src/99.ts', true])
  })
})
