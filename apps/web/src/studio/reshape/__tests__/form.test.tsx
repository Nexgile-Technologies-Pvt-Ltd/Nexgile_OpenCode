/** The form of a step that reshapes data (FLW-3), as HTML: what stands there for each result, what a recipe asks, and what it says about mistakes. What happens with a press is in e2e/studio/reshape.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { ExprType, Json } from '@nexgile/agent-spec/expr'
import { lookAt, readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { resultsNow } from '@nexgile/agent-spec/forms'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { pictureOf } from '@nexgile/agent-picture'
import { contextOf } from '../../canvas/facts'
import { example } from '../../edit/__tests__/examples'
import type { Editing } from '../../edit/use-editing'
import { columnsOf, Outcome } from '../Outcome'
import { nameIn, RecipeForm, type Draft } from '../RecipeForm'
import { NEW, recipeOf } from '../recipes'
import type { ValuesHere } from '../use-values'

setupI18n()
const FLOW = 'workflows/price-order.yaml'
const orders = example('orders')
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replace(/\s+/g, ' ')
const VALUES: ValuesHere = {
  state: 'there', last: null, timeZone: 'Europe/Berlin', error: null, again: () => {},
  now: {
    steps: { order: { output: { remarks: '{}', lines: [{ part: 'P-10', plant: 'Kiel', quantity: 4, delivery: '2027-01-05T07:30:00Z' }] } }, prices: { output: [{ number: 'P-10', price: '1250.50', currency: 'EUR' }] } },
    run: { id: 'try', caseId: null, startedAt: '2027-01-04T10:00:00Z', timeZone: 'Europe/Berlin' },
  },
}
function formOf(draft: Draft, { files = orders, values = VALUES }: { files?: PackageFiles; values?: ValuesHere } = {}) {
  const picture = pictureOf(FLOW, lookAt(files, FLOW)?.value, [])
  const step = picture.steps.find(({ id }) => id === 'together')!
  const context = contextOf(i18n.t, readPackage(files).package.model, picture, files)
  const html = renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <RecipeForm editing={{ files, findings: [], isLocked: false } as unknown as Editing} context={context} file={FLOW} path={step.path} step={step.id} results={step.value.results as Record<string, unknown>} values={values} draft={draft} onDraft={() => {}} onDone={() => true} onClose={() => {}} />
    </I18nextProvider>,
  )
  return { html, text: textOf(html), missing: html.split(`>${i18n.t('studio.form.isMissing')}<`).length - 1 }
}
const results = (lookAt(orders, FLOW)!.value as { steps: { results: Record<string, unknown> }[] }).steps[2]!.results
const changing = (name: string): Draft => ({ was: name, name, from: JSON.stringify(results[name]), recipe: recipeOf(results[name])! })

describe('the form of a recipe', () => {
  test('begins with nothing chosen, and says of each part that it is missing', () => {
    for (const [kind, missing] of [['merge', 5], ['sums', 4], ['days', 4]] as const) {
      const { html, missing: found } = formOf({ was: null, name: '', from: null, recipe: NEW[kind] })
      expect([kind, found]).toEqual([kind, missing])
      expect(html).not.toContain('checked')
      expect(html).not.toContain('data-recipe-outcome')
    }
  })

  test('offers the lists of the steps before and of this step, each with where it is from', () => {
    const { html } = formOf({ was: null, name: '', from: null, recipe: NEW.merge })
    const groups = [...html.split('data-choose-list="other"')[0]!.matchAll(/<optgroup label="([^"]+)">(.*?)<\/optgroup>/g)].map(([, from, options]) => [from, [...options!.matchAll(/<option[^>]*>([^<]+)</g)].map(([, words]) => words)])
    expect(groups).toContainEqual([expect.stringContaining('Read the order'), ['lines']])
    expect(groups).toContainEqual([i18n.t('studio.reshape.thisStep'), expect.arrayContaining(['all', 'lines', 'plants'])])
    // a result is not made of itself
    expect(formOf(changing('all')).html).not.toContain('value="${steps.together.output.all}"')
  })

  test('of a result opens with its choices, and shows what comes out', () => {
    const { html, text, missing } = formOf(changing('all'))
    expect(missing).toBe(0)
    expect(html).toContain('checked="" value="left"')
    expect(html).toContain('<option value="part" selected="">')
    expect(html).toContain('<option value="number" selected="">')
    expect(text).toContain('P-10 Kiel 4')
    expect(text).toContain('1,250.50')
    expect(html).toContain('data-outcome-count="1"')
  })

  test('says a mistake in the words of the check, and what is wrong with a name', () => {
    const recipe = { ...changing('plants').recipe, by: ['plant'] } as Draft['recipe']
    expect(formOf({ ...changing('plants'), recipe }).text).toContain('currency')
    expect(formOf({ was: null, name: 'all', from: null, recipe: NEW.sums }).text).toContain(i18n.t('studio.form.nameTaken', { name: 'all' }))
    expect(formOf({ was: null, name: 'Lines with prices', from: null, recipe: NEW.sums }).text).toContain(i18n.t('studio.reshape.nameIn', { name: 'linesWithPrices' }))
    expect(['with_price', ' Ünique lines ', '', '名前'].map((name) => nameIn({ was: null, name, from: null, recipe: NEW.sums }, []))).toEqual(['with_price', 'uniqueLines', null, 'field'])
  })

  test('tells who changes a result that somebody else has changed or taken away', () => {
    expect(formOf({ ...changing('all'), from: '"something else"' }).html).toContain('data-changed-meanwhile')
    expect(formOf({ ...changing('all'), was: 'gone' }).text).toContain(i18n.t('studio.reshape.takenMeanwhile'))
    expect(formOf(changing('all')).html).not.toContain('data-changed-meanwhile')
  })

  test('without a list before it says where to put the step, and without a try that one is needed', () => {
    const files = new Map(orders).set(FLOW, new TextEncoder().encode('id: price-order\ntitle: Price\ninput: { type: object, properties: {} }\nsteps:\n  - { id: together, title: T, kind: data, results: {} }\n'))
    expect(formOf({ was: null, name: '', from: null, recipe: NEW.merge }, { files }).html).toContain('data-no-lists')
    expect(formOf(changing('all'), { values: { ...VALUES, state: 'none', now: null } }).text).toContain(i18n.t('studio.reshape.outcome.unknown'))
    expect(formOf(changing('all'), { values: { ...VALUES, state: 'reading', now: null } }).text).toContain(i18n.t('studio.reshape.reading'))
  })
})

describe('what comes out', () => {
  const shown = (value: Json | undefined, type: ExprType | null = null) => {
    const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><Outcome name="all" now={{ errors: [], type, outcome: { ok: true, value } }} /></I18nextProvider>)
    return { html, text: textOf(html).trim() }
  }
  test('is a table with every field that one of the first items has, and the number of all', () => {
    const { html, text } = shown([{ b: 1, a: '<b>x</b>' }, { a: 'ü', c: null }, {}, { b: 2 }, { b: 3 }, { late: 1 }], { kind: 'list', of: { kind: 'object', fields: { a: { type: { kind: 'text' } }, b: { type: { kind: 'whole' } } } } })
    expect([...html.matchAll(/<th scope[^>]*>([^<]*)</g)].map(([, name]) => name)).toEqual(['a', 'b', 'c'])
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(text).toContain(i18n.t('studio.reshape.outcome.firstOf', { shown: 5, count: 6 }))
    expect(columnsOf(null, [{ x: 1 }, { y: 2, x: 3 }])).toEqual(['x', 'y'])
  })
  test('is said in words for one value, a list of values, nothing and an empty list', () => {
    expect(shown(3).text).toBe('3')
    expect(shown(['a', 'b']).html).toContain('<ol')
    expect(shown(undefined).text).toBe(i18n.t('studio.reshape.outcome.leftOut'))
    expect(shown([]).text).toBe(i18n.t('studio.reshape.outcome.count', { count: 0 }))
    expect(shown({ total: '1000.5' }, { kind: 'object', fields: { total: { type: { kind: 'money', currency: 'EUR' } } } }).text).toBe('total EUR 1,000.5')
    expect(shown('x'.repeat(5_000)).text.length).toBeLessThan(400)
  })
  test('of a wide list has the first fields, and says so', () => {
    const { html, text } = shown([Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`f${index}`, index]))])
    expect(html.match(/<th /g)).toHaveLength(24)
    expect(text).toContain(i18n.t('studio.reshape.outcome.columns', { shown: 24, count: 40 }))
  })
})
test('the example gives the same type to the table as to the check', () => {
  expect(resultsNow(orders, FLOW, ['steps', 2]).get('all')?.type?.kind).toBe('list')
})
