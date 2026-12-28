/** Changes from the Console go into the text of a settings file, and everything else in it stays (docs/agents/area-settings.md). */
import { describe, expect, test } from 'bun:test'
import { parse } from 'yaml'
import { placeInFile, putIntoFile } from '../area-settings/write-file.ts'
import { readSettingsCommand } from '../settings-command.ts'

const FILE = `# our Runtime
models:
  areas:
    finance:
      # the small one was too weak in March
      main: { connection: house, model: large } # since 2026
areas:
  finance:
    name: Finance   # as in the letterhead
    observationDays: 90 # the works council asked for it
    content:
      places:
        to_model: { email: hide }
  sales:
    name: "Sales"
`

describe('a settings file', () => {
  test('without a change it is the same, byte by byte', () => {
    expect(putIntoFile(FILE, [])).toBe(FILE)
  })

  test('has the new values, and keeps every comment, order and way of writing', () => {
    const text = putIntoFile(FILE, [
      { areaId: 'finance', name: 'observationDays', value: 30 },
      { areaId: 'finance', name: 'models.main', value: { connection: 'house', model: 'small' } },
      { areaId: 'sales', name: 'pageOwners', value: ['sales-lead'] },
      { areaId: 'sales', name: 'models.judge', value: { connection: 'house', model: 'small' } },
    ])
    expect(text).toBe(`# our Runtime
models:
  areas:
    finance:
      # the small one was too weak in March
      main: { connection: house, model: small } # since 2026
    sales:
      judge:
        connection: house
        model: small
areas:
  finance:
    name: Finance # as in the letterhead
    observationDays: 30 # the works council asked for it
    content:
      places:
        to_model: { email: hide }
  sales:
    name: "Sales"
    pageOwners:
      - sales-lead
`)
  })

  test('a group with nothing behind it, or one that is missing, is made', () => {
    for (const models of ['', 'models:\n', 'models:\n  areas:\n', 'models:\n  areas:\n    finance:\n', 'models: {}\n', 'models: { areas: { finance: {} } }\n']) {
      const text = putIntoFile(`${models}areas:\n  finance:\n    observationDays:\n`, [{ areaId: 'finance', name: 'models.main', value: { model: 'x' } }, { areaId: 'finance', name: 'observationDays', value: 5 }])
      expect(parse(text)).toEqual({ models: { areas: { finance: { main: { model: 'x' } } } }, areas: { finance: { observationDays: 5 } } })
    }
  })

  test('what two areas share behind an anchor is changed for one of them alone', () => {
    const text = `words: &words [Bluebird]\nareas:\n  finance: &all\n    content: &rules\n      own: [{ name: Project, words: *words, then: hide }]\n    observationDays: 90\n  sales: *all\n  more:\n    content: *rules\n`
    const before = parse(text) as { areas: Record<string, object> }
    const after = parse(putIntoFile(text, [{ areaId: 'sales', name: 'observationDays', value: 7 }, { areaId: 'finance', name: 'content', value: {} }])) as typeof before
    expect(after).toEqual({ ...before, areas: { finance: { ...before.areas.finance, content: {} }, sales: { ...before.areas.sales, observationDays: 7 }, more: before.areas.more! } })
  })

  test('texts that look like something else, long ones and foreign letters come back as they were', () => {
    const value = { own: [{ name: 'no', words: ['on', '007', 'null', '~', '- a', '# b', 'x: y', '"', "it's", 'Überweisung 🧾', 'שלום', '<b>', 'line\nline', ' space ', 'a'.repeat(500), '&x', '*x', '!t', '%'], then: 'refuse' }] }
    const text = putIntoFile(FILE, [{ areaId: 'finance', name: 'content', value }])
    expect((parse(text) as any).areas.finance.content).toEqual(value)
  })

  test('an area whose name looks like a number is the same area', () => {
    const text = putIntoFile('areas:\n  "2024":\n    name: Y\n', [{ areaId: '2024', name: 'observationDays', value: 5 }, { areaId: '2024', name: 'models.main', value: { model: 'x' } }])
    expect(parse(text)).toEqual({ areas: { 2024: { name: 'Y', observationDays: 5 } }, models: { areas: { 2024: { main: { model: 'x' } } } } })
    const bare = putIntoFile('areas:\n  2024:\n    name: Y\n', [{ areaId: '2024', name: 'observationDays', value: 5 }])
    expect(parse(bare)).toEqual({ areas: { 2024: { name: 'Y', observationDays: 5 } } })
  })

  test('a setting has one place', () => {
    expect([placeInFile({ areaId: 'finance', name: 'content' }), placeInFile({ areaId: 'finance', name: 'models.judge' }), placeInFile({ areaId: 'finance', name: 'connections.tools' })]).toEqual([['areas', 'finance', 'content'], ['models', 'areas', 'finance', 'judge'], ['areas', 'finance', 'connections', 'tools']])
  })
})

test('the command says no to what it does not know', () => {
  const good: Array<[string[], object]> = [
    [['list'], { what: 'list' }], [['list', '--area', 'finance', '--settings', 'a.yaml'], { what: 'list', area: 'finance', settings: 'a.yaml' }], [['write', '--to', 'b.yaml'], { what: 'write', to: 'b.yaml' }],
  ]
  for (const [args, command] of good) expect(readSettingsCommand(args)).toEqual(command as never)
  for (const args of [[], ['set'], ['list', '--to', 'b.yaml'], ['write', '--to', ''], ['write', '--to'], ['write', 'b.yaml'], ['list', '--area']]) expect([args, readSettingsCommand(args)]).toEqual([args, null])
})
