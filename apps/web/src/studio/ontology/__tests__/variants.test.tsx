/** A variant of a decision table as an entry of the map (STP-2): what whoever approves it reads, and what they can do. The service: studio-map-variants.integration.ts. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { readPackage } from '@nexgile/agent-spec/files'
import type { StudioMapEntry } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { platform } from '../../../shell/platform'
import { ChangeForm } from '../ChangeForm'
import { Decisions } from '../Decisions'
import { variantCode } from '../change-words'
import { changeLines, withSide } from '../entry-changes'
import { rowsOf } from '../entry-words'
import { EntryView, type EntryViewProps } from '../EntryView'
import { InFile, Uses } from '../InPackage'
import { projectMap } from '../map-calls'
import { mapProblem } from '../map-words'
import { MapList } from '../MapList'
import { keyText, NO_FILTERS, placeOf, queryOf } from '../place'
import { tableOfVariant, VariantTable } from '../VariantTable'
import { withValue } from '../change-values'
import { AT, entry, example, item, list } from './made-up'

setupI18n()
const { t } = i18n
const spoken = i18n.resolvedLanguage
beforeAll(async () => { i18n.resolvedLanguage = 'en'; await variantCode.ask() })
afterAll(() => { i18n.resolvedLanguage = spoken })
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ')

const FILE = 'countries/refund-by-country.yaml'
const RULE = example(FILE)
const variant = (id: string) => example(`${FILE}#${id}`)
const variantEntry = (id: string, over: Partial<StudioMapEntry> = {}) => entry(over, `${FILE}#${id}`)
const NO_CALLS = projectMap({ call: () => new Promise<never>(() => {}) }, { orgId: 'o', projectId: 'p' })
const EMPTY = readPackage(new Map()).package.model
const view = (one: StudioMapEntry, over: Partial<EntryViewProps> = {}) => html(<EntryView calls={NO_CALLS} entry={one} was={null} refused={null} busy={false} mayDecide uses={<Uses model={EMPTY} entry={one} />} keptIn={<InFile entry={one} />} hrefOf={(key) => `/map/${keyText(key)}`} onDecide={() => {}} onSeen={() => {}} {...over} />)
const buttonsOf = (one: StudioMapEntry) => [...html(<Decisions formOf={null} entry={one} sending={null} calls={projectMap(platform, { orgId: IDS.acme, projectId: IDS.created })} client={platform} orgId={IDS.acme} roles={[]} onDecide={() => {}} onChange={() => {}} onLater={() => {}} />).matchAll(/data-(?:decide|open)="([^"]+)"|data-(later)=""/g)].map(([, name, late]) => name ?? late)
const linesOf = (kind: StudioMapEntry['kind'], content: Record<string, unknown>) => rowsOf(t, kind, content).map(({ field, label, lines }) => [field, label, ...lines])

describe('what it says', () => {
  test('for whom it holds, which field says so, and everything that is different', () => {
    expect(linesOf('variant', variant('austria').content)).toEqual([
      ['values', 'Holds for', 'It holds for AT.', 'The field customer.region chooses the variant.'],
      ['own', 'What is different',
        'The team of Austria is small, so it looks at more of them.',
        'Row small: when amount is ≤ 300.00. When somebody last looked, the basis said: when amount is ≤ 500.00.',
        'Row medium: when amount is > 300.00 and ≤ 2,000.00, then who: head of Austria. Austria asks its own people. When somebody last looked, the basis said: when amount is > 500.00 and ≤ 2,000.00, then who: head of finance.'],
      ['owner', 'Who is responsible', 'the role austria-head'],
    ])
    expect(linesOf('variant', variant('switzerland').content)).toEqual([
      ['values', 'Holds for', 'It holds for CH and LI.', 'The field customer.region chooses the variant.'],
      ['own', 'What is different',
        'A row of its own, late-small, above the row large: when amount is ≤ 50.00 and reason is too late, then decision: pay. Cheaper than a letter.',
        'A row of its own, late-large, below all rows of the basis: when amount is > 50.00 and reason is too late, then decision: refuse.',
        'A row of its own, changed-mind, below all rows of the basis: when reason is changed mind, then decision: refuse.',
        'It leaves out these rows of the basis: other-reasons.'],
      // it names nobody, so whoever approves the table approves it
      ['owner', 'Who is responsible', 'the role finance-head, who also approves the table'],
    ])
    expect(linesOf('variant', variant('france').content)[1]).toEqual(['own', 'What is different', 'It leaves out these rows of the basis: other-reasons.', 'When no row fits: decision: ask, who: head of France.'])
  })

  test('nothing, and what only a newer version of the app knows', () => {
    const { rows: _rows, without: _without, ...head } = variant('switzerland').content
    expect(linesOf('variant', head)[1]).toEqual(['own', 'What is different', 'Nothing. It decides as the basis does.'])
    expect(linesOf('variant', { ...head, otherwise: null, colour: 'red' }).slice(1, 3)).toEqual([['own', 'What is different', 'When no row fits, it decides nothing.'], ['colour', 'colour', 'red']])
  })

  test('the page of the table says for whom there are variants and who approves each, and leads to them', () => {
    expect(linesOf('rule', RULE.content).find(([field]) => field === 'variants')).toEqual([
      'variants', 'What is different for a region, a customer or a plan',
      'The field customer.region chooses the variant.', 'When no variant fits, the basis decides.',
      'Austria (austria): It holds for AT.', 'Austria (austria): It is approved by the role austria-head.', 'Switzerland and Liechtenstein (switzerland): It holds for CH and LI.', 'France (france): It holds for FR.',
    ])
    const page = view(entry({}, FILE))
    expect([...page.matchAll(/href="([^"]+)"[^>]*data-entry-variant="([^"]+)"/g)].map(([, href, id]) => [href, id])).toEqual([
      ['/map/variant/refund-by-country.austria', 'austria'], ['/map/variant/refund-by-country.switzerland', 'switzerland'], ['/map/variant/refund-by-country.france', 'france'],
    ])
    expect(view(entry())).not.toContain('data-entry-variant')
  })
})

describe('its table', () => {
  test('has each own value beside that of the basis, and the rows that only it has', () => {
    const { rows, without } = tableOfVariant(variantEntry('austria'))!
    expect(rows.map(({ id, cells, beside }) => [id, cells, beside && [beside.isOwn, beside.basis]])).toEqual([
      ['small', ['<= 300.00', 'broken', 'any', 'pay', ''], [false, ['<= 500.00', null, null, null, null]]],
      ['medium', ['> 300.00 and <= 2000.00', 'broken', 'any', 'ask', 'head of Austria'], [false, ['> 500.00 and <= 2000.00', null, null, null, 'head of finance']]],
      ['large', ['> 2000.00', 'broken', 'any', 'ask', 'the board'], undefined],
      ['other-reasons', ['any', 'too late, changed mind', 'any', 'refuse', ''], undefined],
    ])
    expect(without).toEqual([])
    const swiss = tableOfVariant(variantEntry('switzerland'))!
    expect([swiss.rows.map(({ id, beside }) => [id, beside?.isOwn]), swiss.without]).toEqual([[['small', undefined], ['medium', undefined], ['late-small', true], ['large', undefined], ['late-large', true], ['changed-mind', true]], ['other-reasons']])
    const page = html(<VariantTable entry={variantEntry('austria')} />)
    // first only what is different, and a button for the rest
    expect([...page.matchAll(/data-variant-row="([^"]+)" data-row-is="([^"]+)"/g)].map(([, id, is]) => `${id} ${is}`)).toEqual(['small changed', 'medium changed'])
    expect(textOf(page)).toContain('<= 300.00 Basis: <= 500.00')
    expect(textOf(page)).toContain('Show the whole table with 4 rows')
    expect(page).not.toContain('data-basis-was')
  })

  test('says it when the basis has changed since somebody last looked at the value', () => {
    const one = variantEntry('austria')
    const rule = withValue(one.rule!, ['table', 'rows', 0, 'when', 'amount', 'at_most'], '400.00') as Record<string, unknown>
    expect(textOf(html(<VariantTable entry={{ ...one, rule }} />))).toContain('<= 300.00 Basis: <= 400.00 The basis changed. It was: <= 500.00')
  })

  test('is not there for a draft that is no table yet, or when its rule is gone, and the page stands', () => {
    const one = variantEntry('austria')
    for (const odd of [{ rule: null }, { rule: { id: 'x' } }, { rule: { ...one.rule, table: 5 } }, { content: { ...one.content, cells: 5 } }, { content: { ...one.content, cells: { small: { when: { amount: { about: 300 } } } } } }]) {
      expect(tableOfVariant({ ...one, ...odd })).toBeNull()
      expect(textOf(view({ ...one, ...odd }))).toContain('What is different')
    }
  })
})

describe('what changed in it', () => {
  const said = (after: Record<string, unknown>, one = variantEntry('austria')) =>
    changeLines(t, 'variant', one.content, after, one.rule).map((line) => (line.form === 'sentence' ? `${line.inside.join(' › ')}: ${line.sentence.pieces.map(({ text }) => text).join('')}` : `${line.label} (${line.before} > ${line.after})`))
  const { content } = variantEntry('austria')

  test('in the sentences of the comparison of two versions, without the name that stands above', () => {
    expect(said(content)).toEqual([])
    expect(said(withValue(content, ['cells', 'small', 'when', 'amount', 'at_most'], '350.00') as Record<string, unknown>)).toEqual(['Row small › Field amount: In this variant, the row now fits only when this field is ≤ 350.00. It had to be ≤ 300.00.'])
    expect(said({ ...content, values: ['AT', 'HU'] })).toEqual([': This variant now also holds for HU.'])
    expect(said({ ...content, without: ['large'] })).toEqual([': This variant now leaves out the row large of the basis.'])
  })

  test('since the approval, with the changes that the service sends', () => {
    const before = withSide(content, [{ path: ['cells', 'small', 'when', 'amount', 'at_most'], before: '250.00', after: '300.00' }], 'before')
    expect(changeLines(t, 'variant', before, content, variantEntry('austria').rule)).toHaveLength(1)
  })

  test('field by field when its rule is not there or it cannot be read', () => {
    expect(changeLines(t, 'variant', content, { ...content, note: 'x' }, null)).toMatchObject([{ form: 'values', before: 'The team of Austria is small, so it looks at more of them.', after: 'x' }])
  })

  test('and of the table itself: a variant more, a variant less, another value, another field that chooses', () => {
    const { content: rule } = RULE
    const of = (rule.table as { variants: { of: Record<string, unknown>[] } }).variants.of
    const withOf = (next: unknown) => changeLines(t, 'rule', rule, withValue(rule, ['table', 'variants', 'of'], next) as Record<string, unknown>).map((line) => (line.form === 'sentence' ? line.sentence.pieces.map(({ text }) => text).join('') : 'in fields'))
    expect(withOf(of.slice(0, 2))).toEqual(['This variant of the table is gone. It was: “France” for FR. For its values, the rest of the table now decides.'])
    expect(withOf([...of, { id: 'spain', title: 'Spain', values: ['ES'] }])).toEqual(['This variant of the table is new: “Spain” for ES.'])
    expect(withOf([of[0], of[1], { ...of[2], owner: 'role:france-head' }])).toHaveLength(1)
  })
})

describe('what somebody can decide', () => {
  test('everything, for whoever may approve the table', () => {
    expect(buttonsOf(variantEntry('austria'))).toEqual(['approve', 'change', 'reject', 'give', 'note', 'later'])
  })

  test('only about what it says, for whoever answers for this one: not that it is there, not for whom, not who approves it', () => {
    const mine = (over: Partial<StudioMapEntry> = {}) => variantEntry('austria', { decides: 'variant', ...over })
    expect(buttonsOf(mine())).toEqual(['approve', 'change', 'note', 'later'])
    // a change goes back to what they had approved, and that is theirs
    expect(buttonsOf(mine({ rejectMeans: 'back' }))).toEqual(['approve', 'change', 'reject', 'note', 'later'])
    const approved = { by: null, others: [], at: AT, tested: true, note: null, changes: [] }
    expect(buttonsOf(mine({ state: 'approved', approved, blocks: ['nothing_to_approve'] }))).toEqual(['change', 'stop'])
    expect(buttonsOf(mine({ state: 'removed' }))).toEqual([])
    const form = (one: StudioMapEntry) => [...html(<ChangeForm entry={one} busy={false} onSave={() => {}} onCancel={() => {}} />).matchAll(/data-change-value="([^"]+)"/g)].map(([, place]) => place!)
    expect(form(mine()).filter((place) => /^(title|values|valid|description|rule|by|owner)/.test(place))).toEqual([])
    expect(form(mine())).toContain('cells.small.when.amount.at_most')
    // and whoever may approve the table changes these here too, but never which rule it is, which field chooses, or the days, which the rule has
    expect(form(variantEntry('austria')).filter((place) => /^(title|values|valid|description|rule|by|owner)/.test(place))).toEqual(['title', 'values.0'])
  })

  test('nothing before the table is approved, and the page says why', () => {
    const blocked = variantEntry('austria', { decides: 'variant', blocks: ['rule_first'] })
    expect(buttonsOf(blocked)).toEqual(['change', 'later'])
    expect(textOf(view(blocked))).toContain('First somebody has to approve the table that it belongs to')
    expect(mapProblem(t, { details: { reason: 'variant_only' } })).toBeDefined()
  })
})

test('the list names the table of a variant, and the address leads to it', () => {
  const austria = item('refund-by-country.austria', { kind: 'variant', title: 'Austria' })
  const page = html(<MapList snapshot={{ about: list([austria]), entries: [austria], next: null, filters: NO_FILTERS, error: null, reading: false }} open={null} hrefOf={(key) => `/map/${keyText(key)}`} chosen={new Map()} onChoose={null} onOpen={() => {}} onFilters={() => {}} onMore={() => {}} onRetry={() => {}} onLookAtChosen={() => {}} />)
  expect(textOf(page)).toContain('Austria Variant of refund-by-country')
  expect(page).toContain('href="/map/variant/refund-by-country.austria"')
  const place = { ...placeOf(''), entry: { kind: 'variant' as const, id: `${'r'.repeat(64)}.${'v'.repeat(64)}` } }
  expect(placeOf(`?${new URLSearchParams(Object.entries(queryOf(place)).filter((one): one is [string, string] => one[1] !== null))}`)).toEqual(place)
})
