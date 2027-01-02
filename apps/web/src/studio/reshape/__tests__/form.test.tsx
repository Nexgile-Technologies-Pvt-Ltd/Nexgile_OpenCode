/** The form of a step that reshapes data (FLW-3), as HTML: what stands there for each result, what a recipe asks, and what it says about mistakes. What happens with a press is in e2e/studio/reshape.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { OnlyRows, RowsRead } from '@nexgile/agent-spec/data-step'
import type { ExprType, Json } from '@nexgile/agent-spec/expr'
import { lookAt, readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { resultsNow } from '@nexgile/agent-spec/forms'
import type { FileTable } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { pictureOf } from '@nexgile/agent-picture'
import { contextOf } from '../../canvas/facts'
import { example } from '../../edit/__tests__/examples'
import type { Editing } from '../../edit/use-editing'
import { columnsOf, Outcome } from '../Outcome'
import { nameIn, RecipeForm, type Draft } from '../RecipeForm'
import { answerExample, EXAMPLE, type ExampleQuestion } from '../example-file'
import { NEW, recipeOf, tableOf, type Rows } from '../recipes'
import type { ExampleFile, Examples } from '../use-examples'
import type { ValuesHere } from '../use-values'
import { orderFile } from './made-up-order'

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
const NO_EXAMPLES: Examples = { files: new Map(), refused: null, take: async () => {}, alsoFor: () => {}, drop: () => {} }
function formOf(draft: Draft, { files = orders, values = VALUES, examples = NO_EXAMPLES, at = [FLOW, 'together'] }: { files?: PackageFiles; values?: ValuesHere; examples?: Examples; at?: [flow: string, step: string] } = {}) {
  const [FILE, id] = at
  const picture = pictureOf(FILE, lookAt(files, FILE)?.value, [])
  const step = picture.steps.find((one) => one.id === id)!
  const context = contextOf(i18n.t, readPackage(files).package.model, picture, files)
  const html = renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <RecipeForm editing={{ files, findings: [], isLocked: false, groupsOn: new Set() } as unknown as Editing} context={context} file={FILE} path={step.path} step={step.id} results={step.value.results as Record<string, unknown>} values={values} examples={examples} draft={draft} onDraft={() => {}} onDone={() => true} onClose={() => {}} />
    </I18nextProvider>,
  )
  return { html, text: textOf(html), missing: html.split(`>${i18n.t('studio.form.isMissing')}<`).length - 1 }
}
const results = (lookAt(orders, FLOW)!.value as { steps: { results: Record<string, unknown> }[] }).steps[2]!.results
const changing = (name: string): Draft => ({ was: name, name, from: JSON.stringify(results[name]), recipe: recipeOf(results[name])! })

describe('the form of a recipe', () => {
  test('begins with nothing chosen, and says of each part that it is missing', () => {
    for (const [kind, missing] of [['merge', 5], ['sums', 4], ['share', 4], ['days', 4]] as const) {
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

describe('the form that shares out an amount', () => {
  const files = new Map(orders).set(FLOW, new TextEncoder().encode(new TextDecoder().decode(orders.get(FLOW)).replace('  required: [orderId]', '    freight: { type: string, format: decimal, currency: EUR }\n    pallets: { type: integer }\n  required: [orderId, freight, pallets]')))
  const lines = [{ part: 'P-10', plant: 'Kiel', quantity: 4, delivery: '2027-01-05T07:30:00Z' }, { part: 'P-20', plant: 'Ulm', quantity: 1, delivery: '2027-01-05T07:30:00Z' }, { part: 'P-10', plant: 'Ulm', quantity: 1, delivery: '2027-01-05T07:30:00Z' }]
  const values: ValuesHere = { ...VALUES, now: { ...VALUES.now!, input: { orderId: 'A-1', freight: '100.00', pallets: 7 }, steps: { order: { output: { remarks: '{}', lines } }, prices: { output: [] } } } }
  const share = (more: object): Draft => ({ was: null, name: 'freight', from: null, recipe: { ...NEW.share, ...more } })
  const LIST = '${steps.order.output.lines}'

  test('offers the amounts that are known here, and only numbers as a share', () => {
    const { html, missing } = formOf(share({ list: LIST }), { files, values })
    expect([...html.split('data-choose-list="amount"')[1]!.split('</select>')[0]!.matchAll(/<option value="([^"]+)"/g)].map(([, value]) => value)).toEqual(['${steps.together.output.without_price}', '${steps.together.output.remarks.discount}', '${input.freight}', '${input.pallets}'])
    expect([...html.split('data-choose-field=""')[1]!.split('</select>')[0]!.matchAll(/<option value="([^"]*)"/g)].map(([, value]) => value)).toEqual(['', 'quantity'])
    // the amount and the name of the field. That all parts are the same is an answer, and so are the digits of the currency
    expect(missing).toBe(2)
    const none = new Map(orders).set(FLOW, new TextEncoder().encode('id: price-order\ntitle: Price\ninput: { type: object, properties: {} }\nsteps:\n  - { id: together, title: T, kind: data, results: {} }\n'))
    expect(formOf(share({}), { files: none }).text).toContain(i18n.t('studio.reshape.share.noAmounts'))
  })

  test('shows the parts with every cent, by a share and as whole pieces', () => {
    const shown = (more: object) => formOf(share({ list: LIST, amount: '${input.freight}', field: 'freight', ...more }), { files, values })
    const { html, text, missing } = shown({})
    expect([missing, [...text.matchAll(/EUR (\d+\.\d\d)/g)].map(([, part]) => part)]).toEqual([0, ['33.34', '33.33', '33.33']])
    expect(html).not.toContain(i18n.t('studio.reshape.share.shareAbout'))
    expect([...shown({ share: 'quantity' }).text.matchAll(/EUR (\d+\.\d\d)/g)].map(([, part]) => part)).toEqual(['66.67', '16.67', '16.66'])
    expect(shown({ share: 'quantity' }).text).toContain(i18n.t('studio.reshape.share.shareAbout'))
    const pallets = shown({ amount: '${input.pallets}', field: 'pallets', share: 'quantity', digits: '0' })
    expect(pallets.html.split('<tbody>')[1]!.split('</tbody>')[0]!.split('</tr>').slice(0, 3).map((row) => textOf(row).trim().split(' ')[0])).toEqual(['5', '1', '1'])
  })

  test('says what is wrong with the name of the field', () => {
    const named = (field: string) => formOf(share({ list: LIST, amount: '${input.freight}', field }), { files, values })
    expect(named('quantity').text).toContain(i18n.t('studio.form.nameTaken', { name: 'quantity' }))
    expect(named('my part').text).toContain(i18n.t('studio.form.nameForm.field_name'))
    expect(named('<b>').html).not.toContain('<b>')
    expect(named('freight').html).not.toContain('aria-invalid="true"')
  })
})

describe('the form for the rows of a file', () => {
  const bulk = example('bulk-order')
  const at: [string, string] = ['workflows/take-order.yaml', 'order']
  const table = (lookAt(bulk, at[0])!.value as { steps: { results: Record<string, unknown> }[] }).steps[0]!.results
  const draft = (recipe: Partial<Rows>, was: string | null = null): Draft => ({ was, name: 'rows', from: JSON.stringify(table[was ?? '']), recipe: { ...NEW.rows, ...recipe } })
  /** An example that was read already. */
  const examplesOf = (bytes: Uint8Array, expression = '${input.file}', name = 'order.xlsx'): Examples => {
    const answered = (question: ExampleQuestion) => answerExample(new Map([[EXAMPLE, bytes]]), question)
    const looked = (sheet: string | number, header?: number) => {
      const answer = answered({ do: 'look', name, sheet, ...(header !== undefined && { header }) })
      return answer.do === 'look' ? { is: 'there', look: answer.look } : { is: 'failed', why: (answer as { why: string }).why }
    }
    const rows = (wanted: FileTable, timeZone: string, only?: OnlyRows) => (answered({ do: 'rows', name, table: wanted, timeZone, ...(only && { only }) }) as { read: RowsRead }).read
    return { ...NO_EXAMPLES, files: new Map([[expression, { name, look: looked, rows, countOf: () => 6_000 } as unknown as ExampleFile]]) }
  }

  test('offers the files that are known here and nothing else, and says when there is none', () => {
    const { html, missing } = formOf(draft({}), { files: bulk, at })
    expect([...html.split('data-choose-list="file"')[1]!.split('</select>')[0]!.matchAll(/<option value="([^"]+)"/g)].map(([, value]) => value)).toEqual(['${input.file}'])
    // the file and the columns: the name is there already
    expect(missing).toBe(2)
    expect(formOf(draft({})).text).toContain(i18n.t('studio.reshape.rows.noFiles'))
    expect(formOf(draft({}), { files: bulk, at }).html).not.toContain('data-no-lists')
  })

  test('says what is in the example, offers its sheets, and shows the rows that a run would take', () => {
    const { html, text } = formOf(draft(recipeOf(table.lines) as Rows, 'lines'), { files: bulk, at, examples: examplesOf(orderFile()) })
    expect(text).toContain('order.xlsx — 2 sheets, 3 rows')
    expect([...html.split('data-choose-sheet=""')[1]!.split('</select>')[0]!.matchAll(/<option value="([^"]*)"( selected="")?/g)].map(([, value, chosen]) => [value, chosen !== undefined])).toEqual([['', false], ['named:Order', true], ['named:Prices', false], ['name', false], ['number', false]])
    expect(text).toContain('part is the column “Part number”, a text')
    expect(text).toContain('remark is the column “Remark”, a text, and may be empty')
    expect(html).toContain('data-outcome-count="3"')
    expect(text).toContain('00471 1,200')
    expect(text).toContain(i18n.t('studio.reshape.rows.first', { shown: 5_000, count: 6_000 }))
    // the names are those of the person and not of the proposal
    expect(html).toContain('data-take-proposed')
    expect(text).not.toContain(i18n.t('studio.reshape.rows.proposed'))
  })

  test('takes only the rows with a value: a column, and the values that fit its kind', () => {
    const lines = recipeOf(table.lines) as Rows
    const none = formOf(draft(lines, 'lines'), { files: bulk, at })
    expect(none.html).toContain('data-add-where')
    expect(none.html).not.toContain('data-where-field')
    // no column, no condition
    expect(formOf(draft({}), { files: bulk, at }).html).not.toContain('data-parts="where"')
    const valuesFor = (field: string) => {
      const { html } = formOf(draft({ ...lines, where: [{ field, is: '' }] }), { files: bulk, at })
      return [...html.split('data-where-value=""')[1]!.split('</select>')[0]!.matchAll(/<option value="([^"]+)"/g)].map(([, value]) => value!.replaceAll('&quot;', '"'))
    }
    expect(valuesFor('part')).toContain('${input.number}')
    expect(valuesFor('part')).toContain('pick(${steps.order.output.prices}, "number")')
    expect(valuesFor('pieces')).toContain('pick(${steps.order.output.prices}, "price")')
    expect(valuesFor('pieces')).not.toContain('${input.number}')
    expect(valuesFor('needed')).toEqual(['pick(${steps.order.output.lines}, "needed")', 'pick(${steps.order.output.priced}, "needed")'])
    const some = formOf(draft({ ...lines, where: [{ field: 'part', is: '"00999"' }] }, 'lines'), { files: bulk, at, examples: examplesOf(orderFile()) })
    expect(some.html).toContain('data-outcome-count="1"')
    expect(some.missing).toBe(0)
    expect(formOf(draft({ ...lines, where: [{ field: 'part', is: '' }] }), { files: bulk, at }).missing).toBe(1)
  })

  test('says of an example what is wrong with it, and of a sheet that it does not have', () => {
    const broken = examplesOf(new TextEncoder().encode('no workbook'))
    expect(formOf(draft({ file: '${input.file}' }), { files: bulk, at, examples: broken }).text).toContain(i18n.t('studio.reshape.rows.why.damaged', { name: 'order.xlsx' }))
    expect(formOf(draft({ file: '${input.file}' }), { files: bulk, at, examples: { ...NO_EXAMPLES, refused: { name: 'big.xlsx', why: 'too_large' } } }).text).toContain('big.xlsx is larger than 20.0 MB')
    expect(formOf(draft({ file: '${input.file}', sheetBy: 'name', sheet: 'June' }), { files: bulk, at, examples: examplesOf(orderFile()) }).text).toContain(i18n.t('studio.reshape.rows.why.sheet', { name: 'order.xlsx' }))
  })

  test('keeps the name of a file and of a column from outside as a text', () => {
    const bytes = new TextEncoder().encode('<img src=x onerror=alert(1)>;b\n1;2\n')
    const recipe = tableOf((answerExample(new Map([[EXAMPLE, bytes]]), { do: 'look', name: 'a.csv', sheet: 1 }) as { look: { proposed: Parameters<typeof tableOf>[0] } }).look.proposed)
    const { html, text } = formOf(draft({ file: '${input.file}', ...recipe }), { files: bulk, at, examples: examplesOf(bytes, '${input.file}', '<b>.csv') })
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;b&gt;.csv — 1 row')
    expect(text).toContain(i18n.t('studio.reshape.rows.proposed'))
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
    expect([columnsOf(null, [{ x: 1, y: 2, z: 3 }], 'z'), columnsOf(null, [{ x: 1 }], 'z')]).toEqual([['z', 'x', 'y'], ['x']])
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
