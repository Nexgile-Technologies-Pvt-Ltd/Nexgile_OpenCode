import { describe, expect, test } from 'bun:test'
import { USE_BY, type UseKey, type UseLine, type UseSums } from '../../store/index.ts'
import { asksOf, USE_COLUMNS, useColumnsForPrograms, useCsv, useTable, type UseTableOptions, type UsageTitles, USUAL_USE_COLUMNS } from '../index.ts'

const NOTHING: UseSums = {
  runs: 0, people: 0, costUsd: '0', calls: 0, callsWithoutPrice: 0, tokensIn: 0, tokensCached: 0, tokensOut: 0, tokensThinking: null, tools: 0, ofRuns: null, firstWord: null, score: null, before: null,
}
const FULL: UseSums = {
  runs: 20, people: 3, costUsd: '12.345678901234567', calls: 41, callsWithoutPrice: 1, tokensIn: 1000, tokensCached: 300, tokensOut: 200, tokensThinking: 50, tools: 7,
  ofRuns: { all: 30, talks: 4, failed: 1, waited: 10, worked: { runs: 29, middle: 2800, mean: 3141, p95: 9200 }, savedMinutes: 100 }, firstWord: { runs: 4, middle: 640, mean: 700, p95: 900 }, score: { judged: 3, mean: 4.333_333 }, before: null,
}
const titles: UsageTitles = { package: (name) => `Package ${name}`, agent: (_, id) => (id === 'answers' ? 'Help; desk' : null), workflow: () => null, centre: (id) => (id === '4100' ? '=Service' : null), choice: (_, name, key) => ({ nameTitle: name === 'supplier' ? 'Supplier' : null, title: key === 'south' ? 'South; warm' : null }) }
const line = (key: UseKey, sums: UseSums = FULL, lines: UseLine[] = []) => ({ key, sums, lines })
const options = (more: Partial<UseTableOptions>): UseTableOptions => ({ by: 'agent', then: null, days: { from: '2026-10-01', to: '2026-12-30' }, columns: USUAL_USE_COLUMNS, titles, language: 'en', ...more })
const text = (table: ReturnType<typeof useTable>, ...how: [language: 'en' | 'de' | null, separator?: 'comma' | 'semicolon' | 'semicolon_point']) => [...useCsv(table, ...how)].join('').split('\r\n')

const KEYS: { [By in (typeof USE_BY)[number]]: UseKey } = {
  package: { by: 'package', package: 'helpdesk' }, agent: { by: 'agent', package: 'helpdesk', agent: 'answers' }, workflow: { by: 'workflow', package: 'helpdesk', workflow: 'refund' },
  release: { by: 'release', package: 'helpdesk', release: 'r1', version: '1.2.0' }, model: { by: 'model', connection: 'house', model: 'large' }, person: { by: 'person', kind: 'gone', id: '41', name: null, email: null },
  cost_centre: { by: 'cost_centre', costCentre: '4100' }, choice: { by: 'choice', package: 'orders', choices: [{ name: 'ledger', key: 'de' }, { name: 'supplier', key: 'south' }] },
  day: { by: 'day', at: '2026-12-01' }, week: { by: 'week', at: '2026-11-30' }, month: { by: 'month', at: '2026-12' },
}

describe('a table', () => {
  test('names a choice by the words of the area, for a program by its keys too, and leaves what had none empty', () => {
    const lines = [line(KEYS.choice), line({ by: 'choice', package: '', choices: [] })]
    const cells = (language: 'en' | 'de' | null): string[] => text(useTable({ total: FULL, lines }, options({ by: 'choice', language })), language, 'comma').slice(0, 3)
    expect(cells(null)[1]).toContain('orders,ledger=de supplier=south,ledger: de · Supplier: South; warm')
    expect(cells(null)[2]).toContain('2026-12-30,,,,')
    expect(cells('en')[0]).toContain('Package of the choice,Choice,Name of the choice')
    expect(cells('de')[0]).toContain('Paket der Auswahl,Auswahl,Name der Auswahl')
  })
  test('has as many cells in each row as it has headings, by everything, by any two things, in every language and for programs', () => {
    for (const by of USE_BY) {
      for (const then of [null, ...USE_BY.filter((one) => one !== by)]) {
        for (const language of ['en', 'de', null] as const) {
          const { heads, rows } = useTable({ total: FULL, lines: [line(KEYS[by], FULL, then ? [line(KEYS[then])] : [])] }, options({ by, then, language, columns: USE_COLUMNS }))
          const [row, ...others] = rows
          expect([by, then, others.length, row!.length]).toEqual([by, then, 0, heads.length])
          expect(new Set(heads.map(({ id }) => id)).size).toBe(heads.length)
          for (const [index, { kind, id }] of heads.entries()) {
            const cell = row![index]
            if (kind === 'day') expect([id, cell]).toEqual([id, expect.stringMatching(/^2026-\d\d-\d\d$/)])
            else expect([id, kind === 'number' ? typeof cell !== 'string' : typeof cell === 'string']).toEqual([id, true])
          }
        }
      }
    }
  })

  test('for a person: the columns that they chose, in their order, with shares in a hundred, seconds and hours', () => {
    const table = useTable({ total: FULL, lines: [line({ by: 'cost_centre', costCentre: '4100' })] }, options({ by: 'cost_centre', columns: ['cost', 'middle_time', 'failed', 'waited', 'time_saved', 'score', 'first_word'], language: 'de' }))
    expect(text(table, 'de')).toEqual([
      '\ufeffVon;Bis;Kostenstelle;Name der Kostenstelle;Kosten in USD;Mittlere Dauer in Sekunden;Fehlgeschlagen in %;Menschen gefragt in %;Gesparte Zeit in Stunden;Note von 1 bis 5;Erstes Wort nach Sekunden',
      "2026-10-01;2026-12-30;4100;'=Service;12,345678901234567;2,8;3,333;33,333;1,67;4,33;0,64", '',
    ])
  })

  test('by two things: a row for each line within a line, and none for what they add up to', () => {
    const lines = [line({ by: 'cost_centre', costCentre: '4100' }, FULL, [line({ by: 'agent', package: 'helpdesk', agent: 'answers' }), line({ by: 'agent', package: 'helpdesk', agent: '' }, NOTHING)])]
    const rows = text(useTable({ total: FULL, lines }, options({ by: 'cost_centre', then: 'agent', columns: ['runs', 'cost', 'middle_time', 'failed'] })), 'en', 'comma')
    expect(rows).toEqual([
      '\ufeffFrom,Until,Cost centre,Name of the cost centre,Package of the agent,Agent,Name of the agent,Runs,Cost in USD,Middle time in seconds,Failed in %',
      "2026-10-01,2026-12-30,4100,'=Service,helpdesk,answers,Help; desk,20,12.345678901234567,2.8,3.333", "2026-10-01,2026-12-30,4100,'=Service,helpdesk,,,0,0,,", '',
    ])
  })
})

test('for a person: what stands beside it, the cost of a run and the part of the whole; the file for programs stays as it is', () => {
  const beside = { from: '2025-10-01', to: '2025-12-30' }
  const lines = [line(KEYS.cost_centre, { ...FULL, costUsd: '3', runs: 8, before: { costUsd: '2.5', runs: 4 } }), line(KEYS.cost_centre, { ...NOTHING, runs: null }), line(KEYS.cost_centre, { ...FULL, costUsd: '1', runs: 3, before: { costUsd: '0', runs: null } })]
  const report = { total: { ...FULL, costUsd: '4' }, lines }
  const table = (language: 'en' | 'de' | null) => text(useTable(report, options({ by: 'cost_centre', beside, language, columns: ['runs', 'people', 'cost', 'cost_per_run', 'cost_share'] })), language, 'semicolon_point')
  expect(table('en').map((row) => row.split(';').slice(4).join(';'))).toEqual([
    'Runs;Runs, 2025-10-01 to 2025-12-30;People;Cost in USD;Cost in USD, 2025-10-01 to 2025-12-30;Cost of a run in USD;Of the cost in %', '8;4;3;3;2.5;0.375;75', ';;0;0;;;0', '3;;3;1;0;0.333333;25', '',
  ])
  expect(table('de')[0]).toEndWith(';Läufe;Läufe, 2025-10-01 bis 2025-12-30;Personen;Kosten in USD;Kosten in USD, 2025-10-01 bis 2025-12-30;Kosten eines Laufs in USD;Anteil an den Kosten in %')
  expect(table(null)[0]!.split(';').slice(2)).toEqual(useColumnsForPrograms('cost_centre').slice(2))
  // a report in which nothing cost anything has no parts
  expect([...useTable({ total: NOTHING, lines: lines.slice(1, 2) }, options({ by: 'cost_centre', columns: ['cost_share'] })).rows][0]!.at(-1)).toBeNull()
})

test('the file for programs has these columns, in this order, for ever: a new one comes at the end', () => {
  const numbers = 'runs,model_calls,model_calls_without_price,tokens_in,tokens_cached,tokens_out,tokens_thinking,tool_calls,cost_usd,people,all_runs,conversations,runs_failed,runs_waited,middle_ms,average_ms,p95_ms,first_word_ms,score,saved_minutes'
  const names: Record<(typeof USE_BY)[number], string> = {
    package: 'package,package_title', agent: 'agent_package,agent,agent_title', workflow: 'workflow_package,workflow,workflow_title', release: 'release_package,release', model: 'connection,model',
    person: 'payer_kind,payer_id,payer,email', cost_centre: 'cost_centre,cost_centre_title', choice: 'choice_package,choice,choice_title', day: 'day', week: 'week', month: 'month',
  }
  for (const by of USE_BY) expect(useColumnsForPrograms(by).join()).toBe(`from,to,${names[by]},${numbers}`)
  expect(useColumnsForPrograms('month', 'person').join()).toBe(`from,to,month,${names.person},${numbers}`)
  const table = useTable({ total: FULL, lines: [line(KEYS.person)] }, options({ by: 'person', language: null, columns: ['runs'] }))
  expect(text(table, null)).toEqual([`from,to,${names.person},${numbers}`, '2026-10-01,2026-12-30,gone,41,Gone: person 41,,20,41,1,1000,300,200,50,7,12.345678901234567,3,30,4,1,10,2800,3141,9200,640,4.33,100', ''])
})

test('only what a chosen column needs is read', () => {
  expect(asksOf(['runs', 'people', 'tokens', 'cost'])).toEqual({ runs: false, firstWord: false, scores: false })
  expect(asksOf(USUAL_USE_COLUMNS)).toEqual({ runs: true, firstWord: false, scores: false })
  expect(asksOf(['score'])).toEqual({ runs: false, firstWord: false, scores: true })
  expect(asksOf(USE_COLUMNS)).toEqual({ runs: true, firstWord: true, scores: true })
})
