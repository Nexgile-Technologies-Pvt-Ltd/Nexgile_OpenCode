/** The words of the library of decision tables (FLW-4), and its pieces as HTML. In the browser: apps/web/e2e/studio/table-library.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { Rule } from '@nexgile/agent-spec/schema'
import { PlatformApiError, type PlatformErrorCode, type StudioDecisionTableInfo, type StudioDecisionTableVersion, type StudioProjectDecisionTable } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { matchStudioRoute, studioTableLibraryPath } from '../../paths'
import { CopyBadge } from '../CopyBadge'
import { differentPlaces, Differences } from '../Differences'
import { textOf } from '../../changes/sentences'
import { differenceWords, finds, libraryProblem, ownerWords } from '../library-words'
import { Refused } from '../parts'
import { Rows } from '../Rows'
import { versionBefore } from '../TableView'
import { hasTaken } from '../use-project-library'

setupI18n()
const t = i18n.t.bind(i18n)
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => {
  const plain = text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ').trim()
  // Every text of the page is a text, and none is the name of one
  expect(plain).not.toMatch(/\{\{|studio\.|undefined|\[object/)
  return plain
}
const ID = '01890000-0000-7000-8000-000000000001'
const info = (said: Partial<StudioDecisionTableInfo> = {}): StudioDecisionTableInfo => ({
  id: ID, name: 'key-account', title: 'Who is a key account', about: 'For letters and discounts', fits: 'first', rows: 3, inputs: 2, outputs: 1, version: 5, waiting: null, newest: 5,
  owner: { role: 'head-of-sales' }, projects: 3, older: 1, writtenBy: { id: ID, name: 'Olivia' }, writtenAt: '2027-01-01T00:00:00.000Z', ...said,
})
const integer = (title: string) => ({ type: 'integer' as const, title, minimum: 0 })
const FOUR = {
  id: 'key-account', title: 'Who is a key account', state: 'approved', source: { kind: 'person', ref: 'Cora' }, owner: 'role:head', valid: { from: '2027-01-01', until: null }, version: 4,
  input: { type: 'object', properties: { revenue: integer('Revenue in a year'), orders: integer('Orders in a year') }, required: ['revenue', 'orders'] },
  output: { type: 'object', properties: { key: { type: 'boolean', title: 'Key account' } }, required: ['key'] },
  table: { fits: 'first', rows: [{ id: 'large', when: { revenue: { at_least: 100000 } }, then: { key: true } }, { id: 'often', when: { orders: { at_least: 50 } }, then: { key: true }, note: 'As agreed in spring' }], otherwise: { key: false } },
} as Rule
type Table = NonNullable<Rule['table']>
const changed = (change: (rule: Rule & { table: Table }) => void): Rule => {
  const next = structuredClone(FOUR) as Rule & { table: Table }
  next.version = 5
  change(next)
  return next
}
const FIVE = changed(({ table }) => { table.rows[1]!.when = { orders: { at_least: 40 } } })

describe('the address', () => {
  test('leads to the list and to a table', () => {
    expect(matchStudioRoute('decision-tables')).toEqual({ page: 'tableLibrary', tableId: null })
    expect(matchStudioRoute(`decision-tables/${ID.toUpperCase()}`)).toEqual({ page: 'tableLibrary', tableId: ID })
    for (const wrong of ['decision-tables/7', 'decision-tables/new', `decision-tables/${ID}/versions`]) expect(matchStudioRoute(wrong)).toEqual({ page: 'notFound' })
    expect(studioTableLibraryPath('acme')).toBe('/o/acme/studio/decision-tables')
    expect(studioTableLibraryPath('acme', ID, { search: null, version: '4' })).toBe(`/o/acme/studio/decision-tables/${ID}?version=4`)
  })
})

describe('what is different', () => {
  test('is counted in one line', () => {
    expect(differenceWords(t, FOUR, FIVE)).toBe('1 row changed.')
    expect(differenceWords(t, FOUR, { ...FOUR, version: 9, state: 'draft', owner: 'role:other' })).toBe('')
    const much = changed((rule) => {
      const [large, often] = rule.table.rows
      rule.table.rows = [{ ...often!, then: { key: false } }, { id: 'new', when: {}, then: { key: true } }, { id: 'newer', when: {}, then: { key: true } }, large!]
      rule.table.fits = 'any'
      rule.table.otherwise = { key: true }
      rule.title = 'Who is important'
    })
    expect(differenceWords(t, FOUR, much)).toBe('1 row changed. 2 rows are new. It is different what holds when several rows fit. It is different what holds when no row fits. Its title or its description changed.')
    expect(differenceWords(t, much, FOUR)).toContain('2 rows are gone.')
    // another order says something only where the table goes by it
    const turned = (fits: Table['fits']) => changed(({ table }) => { table.fits = fits; table.rows.reverse() })
    expect(differenceWords(t, FOUR, turned('first'))).toBe('The rows stand in another order.')
    expect(differenceWords(t, FOUR, turned('any'))).toBe('It is different what holds when several rows fit.')
  })
  test('each row and column has its place, and says what changed in it', () => {
    const places = differentPlaces(t, FOUR, FIVE).map(({ place, lines }) => [place, lines.map(({ inside, sentence }) => [inside, textOf(sentence)].filter(Boolean).join(': '))])
    expect(places).toEqual([['Row 2 (often)', ['Orders in a year: The row now fits only when this field is ≥ 40. It had to be ≥ 50.']]])
    const columns = changed(({ input, output, table }) => {
      ;(input.properties.revenue as { minimum: number }).minimum = 5
      output.properties.points = { type: 'integer', title: 'Points' }
      table.rows.shift()
    })
    expect(differentPlaces(t, FOUR, columns).map(({ place }) => place)).toEqual(['Column Revenue in a year', 'Column Points', 'Row 1 (large)'])
    const page = html(<Differences before={FOUR} after={FIVE} />)
    expect(page).toContain('data-library-differences="1"')
    expect(words(page)).toStartWith('1 row changed.')
  })
  test('what each project says for itself is no difference', () => {
    const page = html(<Differences before={{ ...FOUR, state: 'draft', approved: undefined, owner: 'role:somebody', valid: { from: '2020-01-01', until: null } }} after={FOUR} />)
    expect(words(page)).toBe('Both say the same.')
    // a table that was renamed in the library before it came there says so in its title alone
    expect(differentPlaces(t, FOUR, { ...FOUR, title: 'Who matters' }).map(({ place }) => place)).toEqual([null])
  })
  test('many rows are drawn in parts', () => {
    const many = changed(({ table }) => { table.rows = Array.from({ length: 300 }, (_, at) => ({ id: `row-${at}`, when: { orders: { at_least: at } }, then: { key: true } })) })
    const page = html(<Differences before={FOUR} after={many} />)
    expect(page.match(/data-library-different=/g)).toHaveLength(20)
    expect(words(page)).toMatch(/300 rows are new\. 2 rows are gone\..*Show 28\d more places$/)
  })
})

test('a table to read has its rows, its result and what holds else', () => {
  const page = html(<Rows rule={FOUR} />)
  expect(words(page)).toMatch(/^When several rows fit: The upper row wins \(FIRST\) Who is a key account Row Revenue in a year Orders in a year → Result: Key account Note 1 large .*As agreed in spring/)
  expect([...page.matchAll(/data-library-row="([^"]+)"/g)].map(([, row]) => row)).toEqual(['large', 'often', 'otherwise'])
  expect(page).not.toMatch(/<(input|select|textarea)/)
  const long = html(<Rows rule={changed(({ table }) => { table.rows = Array.from({ length: 1_000 }, (_, at) => ({ id: `row-${at}`, when: { orders: at }, then: { key: true } })) })} />)
  expect(long.match(/data-library-row=/g)).toHaveLength(50)
  expect(words(long)).toEndWith('Show 200 more rows')
})

describe('the words of a table', () => {
  test('who answers for it', () => {
    expect([info(), info({ owner: null }), info({ owner: { person: { id: ID, name: 'Olivia' } } }), info({ owner: { person: { id: ID, name: '' } } })].map((one) => ownerWords(t, one))).toEqual(['“head-of-sales” answers for it.', 'Nobody answers for it.', 'Olivia answers for it.', expect.not.stringContaining('undefined')])
  })
  test('a search finds every word, in any order and any case', () => {
    for (const found of ['KEY account', 'account who', 'discounts sales', 'key-account', '  letters ']) expect([found, finds(found, info())]).toEqual([found, true])
    for (const not of ['key accounts', 'letters invoices']) expect([not, finds(not, info())]).toEqual([not, false])
    expect(finds('olivia', info({ owner: { person: { id: ID, name: 'Olivia' } } }))).toBe(true)
  })
  test('the badge of a copy names a newer version', () => {
    const copy = (said: Partial<StudioProjectDecisionTable>): StudioProjectDecisionTable => ({ name: 'key-account', is: 'copy', version: 4, table: info(), changed: false, ...said })
    expect(words(html(<CopyBadge of={copy({})} />))).toBe('From the library: version 4, and 5 is there')
    expect(words(html(<CopyBadge of={copy({ version: 5 })} />))).toBe('From the library, version 5')
    expect(words(html(<CopyBadge of={copy({ version: 1, table: info({ version: null, waiting: 1, newest: 1 }) })} />))).toBe('From the library, version 1')
    for (const none of [undefined, copy({ is: 'gone', table: null }), copy({ is: 'other', version: null })]) expect(html(<CopyBadge of={none} />)).toBe('')
  })
  test('a version is compared with the approved one before it', () => {
    const versions = ([[5, 'waits'], [4, 'refused'], [3, 'open'], [2, 'refused'], [1, 'refused']] as const).map(([version, state]) => ({ version, state }) as StudioDecisionTableVersion)
    expect([5, 4, 3, 2, 1].map((version) => versionBefore(versions, version)?.version ?? null)).toEqual([3, 3, 2, 1, null])
  })
})

describe('why something was refused', () => {
  const refused = (code: PlatformErrorCode, details?: Record<string, unknown>, status = 409) => new PlatformApiError({ status, code, message: 'x', details } as ConstructorParameters<typeof PlatformApiError>[0])
  test('has its own sentence for each reason of the service', () => {
    const said = ['newer_version', 'newer_table', 'older_copy', 'decided', 'own_work', 'not_approved', 'broken_rule', 'no_rule', 'no_member', 'secret', 'table', 'too_long', 'name_taken', 'other_name', 'same_place_changed'].map((reason) => {
      const problem = libraryProblem(t, refused('conflict', { reason, version: 5, name: 'key-account' }))
      expect([reason, problem.isRefusal]).toEqual([reason, true])
      return words(html(<Refused error={refused('conflict', { reason, version: 5, name: 'key-account' })} />))
    })
    expect(new Set(said).size).toBe(said.length)
    expect(said[2]).toBe('This project has an older version of the table. Take version 5 first, so that nothing of it is lost.')
  })
  test('a limit names its number, and what is gone says so', () => {
    expect(words(html(<Refused error={refused('limit_reached', { limit: 'studio_decision_tables', max: 1_000 }, 422)} />))).toStartWith('There are 1,000 tables in the library')
    expect(words(html(<Refused error={refused('not_found', undefined, 404)} />))).toContain('Somebody has taken it out of the library')
    expect(libraryProblem(t, refused('forbidden', undefined, 403)).isRefusal).toBeUndefined()
  })
})

test('after a lost answer a version counts as taken when the project has it, and after "replace" only without words of its own', () => {
  const copy = (more: Partial<StudioProjectDecisionTable>) => [{ name: 'key-account', is: 'copy', version: 3, table: { id: 'table' }, changed: false, ...more } as StudioProjectDecisionTable]
  const wish = { tableId: 'table', version: 3, conflicts: 'ask' } as const
  expect(hasTaken(copy({}), wish)).toBe(true)
  expect(hasTaken(copy({ changed: true }), { ...wish, conflicts: 'keep' })).toBe(true)
  expect(hasTaken(copy({ changed: true }), { ...wish, conflicts: 'replace' })).toBe(false)
  expect(hasTaken(copy({ version: 2 }), wish)).toBe(false)
  expect(hasTaken(copy({ is: 'other' }), wish)).toBe(false)
  expect(hasTaken(copy({ table: null }), wish)).toBe(false)
  expect(hasTaken([], wish)).toBe(false)
})
