/** What the three steps of "Bring in a model that you have" show, without a browser (DRF-4). In the browser: apps/web/e2e/company-map-models.e2e.ts. */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { INSTEAD, NOTES, PART_KINDS, REASONS } from '@nexgile/agent-ontology/from-models'
import { COMPANY_MODEL_FORMATS, COMPANY_MODEL_NOT_TRIED } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { platform } from '../../../shell/platform'
import { useStanding } from '../../../studio/ontology/DraftsStanding'
import { MapWords } from '../../../studio/ontology/map-text'
import { COMPANY_WORDS } from '../../words'
import { CompareStep } from '../CompareStep'
import { FilesStep } from '../FilesStep'
import { pairsOf, type ModelStore } from '../model-store'
import { formatWord, insteadWords, notTriedWords, noteWords, partWords, refusedWords, whyWords } from '../model-words'
import { TriedStep, valueWords } from '../TriedStep'
import { CUSTOMERS, fileOf, ModelsService, ofLumina, OLD_ORDERS, ORDERS, ours, Refused, SHOP, storeOf } from './models-service'

setupI18n()
const t = i18n.t.bind(i18n)
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><MapWords.Provider value={COMPANY_WORDS}>{node}</MapWords.Provider></I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
/** A key instead of its words, or a value that is none. */
const RAW = /(?:companyMap|studio)\.[a-z]+\.?[a-zA-Z]*|\{\{|\}\}|undefined|\[object|NaN/
const ORG = { orgId: '00000000-0000-4000-8000-0000000000a1', slug: 'acme' }

let service: ModelsService
let store: ModelStore
beforeEach(() => { service = new ModelsService(); store = storeOf(service) })
const first = () => html(<FilesStep store={store} snapshot={store.getSnapshot()} client={platform} org={ORG} heading={null} first={null} onNext={() => {}} />)
function Compare({ connectHref }: { connectHref: string | null }) {
  const standing = useStanding(() => {}, { to: { to: 'person', role: '', person: 'me' }, days: { from: '2027-01-04', until: '' } })
  return <CompareStep store={store} snapshot={store.getSnapshot()} client={platform} orgId={ORG.orgId} roles={[]} standing={standing} heading={null} hrefOf={({ kind, id }) => `/map/${kind}/${id}`} onWrite={() => {}} writeHref="/map/new" connectHref={connectHref} onTake={() => {}} onBack={() => {}} />
}
const second = (connectHref: string | null = '/map/sources') => html(<Compare connectHref={connectHref} />)
const third = () => html(<TriedStep store={store} snapshot={store.getSnapshot()} heading={null} hrefOf={({ kind, id }) => `/map/${kind}/${id}`} lookHref="/map/entries" onAnother={() => {}} />)
const read = async (text = SHOP) => { await store.readFiles([fileOf('shop.yml', text)]); await store.look() }
const MINE = { object: 'order', formula: 'sum(total)', where: 'total > 10' }

describe('the words', () => {
  test('each code of the readers and of the service has its sentence, in plain words', () => {
    const said = [
      ...Object.keys(REASONS).map((code) => whyWords(t, { code: code as keyof typeof REASONS, name: 'NAME' })), ...Object.keys(NOTES).map((code) => noteWords(t, { code: code as keyof typeof NOTES, name: 'NAME' })),
      ...INSTEAD.map((one) => insteadWords(t, one)), ...PART_KINDS.map((one) => partWords(t, one)), ...COMPANY_MODEL_NOT_TRIED.map((one) => notTriedWords(t, one)), ...COMPANY_MODEL_FORMATS.map((one) => formatWord(t, one)),
    ]
    for (const text of said) expect([text, RAW.exec(text)?.[0] ?? null, text === '']).toEqual([text, null, false])
  })
  test('a sentence names what its reason names, and no other one', () => {
    for (const [code, { text }] of Object.entries(REASONS)) expect([code, whyWords(t, { code: code as keyof typeof REASONS, name: 'NAME' }).includes('NAME')]).toEqual([code, text.includes('{name}')])
    for (const [code, text] of Object.entries(NOTES)) expect([code, noteWords(t, { code: code as keyof typeof NOTES, name: 'NAME' }).includes('NAME')]).toEqual([code, text.includes('{name}')])
  })
  test('a name out of a file shows its hidden signs and is never markup', () => {
    expect(whyWords(t, { code: 'macro', name: 'a\u202Eb' })).not.toContain('\u202E')
  })
  test('each reason why a file is not read', () => {
    for (const code of ['damaged', 'locked', 'too_much', 'too_many', 'other_way', 'too_large', 'too_many_files', 'leaves', 'power_bi_report', 'nothing', 'empty', 'not_readable', 'not_a_model', 'other_version'] as const) expect([code, RAW.exec(refusedWords(t, code))?.[0] ?? null]).toEqual([code, null])
  })
})

describe('the first step', () => {
  test('says what can be brought in, and that nothing leaves the browser', () => {
    const text = textOf(first())
    for (const said of ['Where is the model?', 'Power BI', 'Snowflake semantic view', 'Databricks metric view', 'stay there. Nothing in them is run.']) expect(text).toContain(said)
    expect(text).not.toMatch(RAW)
    expect(first()).not.toContain('data-model-next')
  })
  test('says what was read, and asks for a name', async () => {
    await store.readFiles([fileOf('shop.yml', SHOP)])
    const markup = first()
    expect(textOf(markup)).toContain('dbt, 1 file: 2 tables, 5 numbers')
    expect(markup).toContain('value="shop"')
    expect(markup).toContain('data-model-next')
  })
  test('says of a wrong file what is wrong and where', async () => {
    await store.readFiles([fileOf('my shop.yml', 'semantic_models:\n  - name: a\n  name: [\n')])
    const markup = first()
    expect(markup).toContain('data-model-refused="not_readable"')
    expect(textOf(markup)).toMatch(/This file has a mistake in it and cannot be read\. Line \d+ of my shop\.yml\./)
    expect(textOf(markup)).not.toMatch(RAW)
  })
  test('says once that a file is no model, and what more the reader knows', async () => {
    await store.readFiles([fileOf('notes.yml', 'hello: world\n')])
    expect(textOf(first()).split('This is no model of dbt').length).toBe(2)
    await store.readFiles([fileOf('view.yml', 'version: 1.1\nsource: a.b.c\n')])
    expect([first().includes('data-model-refused="not_a_model"'), textOf(first()).split('This is no model of dbt').length]).toEqual([true, 2])
  })
  test('says that a name came in before', async () => {
    service.models = [{ name: 'shop', format: 'dbt', from: { kind: 'files' }, takenAt: '2026-12-01T08:00:00.000Z', takenBy: null, numbers: { taken: 4, left: 1 } }]
    await store.readModels()
    await store.readFiles([fileOf('shop.yml', SHOP)])
    expect(textOf(first())).toContain('Only what changed in the file since then is proposed.')
  })
})

describe('the second step', () => {
  const counts = (markup: string) => Object.fromEntries([...markup.matchAll(/data-model-count="([a-z]+)" data-count="(\d+)"/g)].map(([, name, count]) => [name, Number(count)]))

  test('counts what comes, and lists what does not with its reason and what one can do', async () => {
    await read()
    const markup = second()
    const text = textOf(markup)
    expect(counts(markup)).toEqual({ objects: 2, links: 1, numbers: 4, left: 1 })
    expect(text).toContain('Turnover so far Why Counts up to the day of the question, or compares with an earlier time')
    expect(markup).toContain('data-model-write')
    expect(text).toContain('Everything comes in as a draft. Each number is tried against the source before somebody approves it.')
    expect(text).toContain('Take in 7 drafts')
    expect(text).not.toMatch(RAW)
  })

  test('a number that the map has says what each of both says, and waits', async () => {
    service.knows.set('number Turnover', ours('Turnover', MINE))
    await read()
    const markup = second()
    const text = textOf(markup)
    expect(text).toContain('Already in the map')
    expect(text).toContain('Only rows count where total is more than 10.')
    expect([markup.match(/data-model-choose="[a-z]+"/g)?.length, /data-choice="([^"]*)"/.exec(markup)?.[1], text.includes('Not chosen yet, so it stays out.'), /data-model-take="(\d+)"/.exec(markup)?.[1]]).toEqual([3, '', true, '6'])
    store.choose(pairsOf(store.getSnapshot())[0]!, 'both')
    expect(textOf(second())).toContain('The new one comes in beside it')
    expect(second()).toContain('data-model-take="7"')
    expect(textOf(second())).not.toMatch(RAW)
  })

  test('one that came from this model before has no "Two numbers"', async () => {
    service.knows.set('number Turnover', ours('Turnover', MINE, { isSame: true }))
    await read()
    expect([...second().matchAll(/data-model-choose="([a-z]+)"/g)].map(([, one]) => one)).toEqual(['ours', 'theirs'])
  })

  test('a table that nobody has is named once, and only whoever may connects a source', async () => {
    service.tables = [ORDERS]
    await read()
    expect(textOf(second())).toContain('1 table is in no source that you can ask: customers.')
    expect(second()).toContain('href="/map/sources"')
    expect(second(null)).not.toContain('Connect a source')
  })

  test('a table that several have is asked about', async () => {
    service.tables = [ORDERS, OLD_ORDERS, CUSTOMERS]
    await read()
    const markup = second()
    expect(markup).toContain('data-model-which="1"')
    expect([...markup.matchAll(/<option[^>]*>([^<]+)</g)].map(([, text]) => text)).toEqual(expect.arrayContaining(['Choose the table', 'sales.orders in erp', 'sales.orders in old-erp', 'None of them']))
  })

  test('the same file again says that nothing would change, and has no button', async () => {
    for (const title of ['object orders', 'object customers', 'number Turnover', 'number Number of orders', 'number Average order', 'number Customers']) service.knows.set(title, { becomes: 'unchanged' })
    await read()
    for (const { kind, title } of store.getSnapshot().compared!.entries) service.knows.set(`${kind} ${title}`, { becomes: 'unchanged' })
    await store.look()
    expect(textOf(second())).toContain('The map has all of this already. Nothing would change.')
    expect(second()).not.toContain('data-model-take')
  })

  test('how much of it is taken over is the same the next time, when its objects are in the map already', async () => {
    await read()
    const objects = store.getSnapshot().drafts!.finds.filter(({ kind }) => kind === 'object').map(({ content }) => content as Record<string, unknown>)
    expect(objects).toHaveLength(2)
    service.tables = [ORDERS, CUSTOMERS].map((one) => { const content = objects.find(({ table }) => table === `sales.${one.table.name}`)!; return { ...one, object: { content, isUntouched: true, found: content } } as never })
    await read()
    expect(store.getSnapshot().drafts!.finds.filter(({ kind }) => kind === 'object')).toEqual([])
    expect(counts(second())).toEqual({ objects: 2, links: 1, numbers: 4, left: 1 })
  })

  test('a model of a hundred numbers shows the first ones, and says how many more there are', async () => {
    const many = SHOP.replace(/metrics:[\s\S]*/, `metrics:\n${Array.from({ length: 100 }, (_, at) => `  - { name: sofar_${at}, type: cumulative, type_params: { measure: turnover } }`).join('\n')}\n`)
    await read(many)
    const markup = second()
    expect([markup.match(/data-model-left-part/g)?.length, textOf(markup).includes('Show 70 more')]).toEqual([30, true])
  })

  test('markup in a name or a formula stays a text', async () => {
    await read(SHOP.replace('label: Turnover so far', 'label: "<img src=x onerror=alert(1)>"').replace('label: Turnover,', 'label: "<script>alert(1)</script>",'))
    expect(second()).not.toMatch(/<img|<script/)
  })

  test('Lumina Lamps: both of their models read well', async () => {
    for (const file of ['dbt/models/logistics.yml', 'power-bi/model.bim']) {
      store.startAgain()
      await store.readFiles([ofLumina(file)])
      await store.look()
      expect([file, RAW.exec(textOf(second()))?.[0] ?? null]).toEqual([file, null])
    }
  })
})

describe('the third step', () => {
  const taken = async () => { await read(); await store.take({}) }

  test('says what came in, and tries nothing by itself', async () => {
    await taken()
    const markup = third()
    expect(textOf(markup)).toContain('“shop” is in the map')
    expect(textOf(markup)).toContain('Try 4 numbers')
    for (const title of ['Turnover', 'Number of orders', 'Average order', 'Customers']) expect(textOf(markup)).toContain(` ${title} `)
    expect([markup.match(/data-tried="no"/g)?.length, service.of('companyMapModels.try').length]).toEqual([4, 0])
    expect(textOf(markup)).not.toMatch(RAW)
  })

  test('says of each number what it comes to, or why not', async () => {
    await taken()
    const [one, two, three, four] = store.getSnapshot().report!.numbers.map(({ id }) => id)
    service.results.set(one!, { ownRows: true })
    service.results.set(two!, { value: null })
    service.results.set(three!, { why: 'limit', value: null, note: 'It reads 3 million rows.' })
    service.results.set(four!, { why: 'cannot', value: null })
    await store.tryAll()
    const markup = third()
    const text = textOf(markup)
    for (const said of ['12,345.5 EUR', 'Counted over the rows that you may see', 'so the result is not shown', 'Could not be tried: it would read more than the limits of the source allow It reads 3 million rows.', '4 of 4 tried, 2 can be worked out', 'Try 1 again']) expect(text).toContain(said)
    expect(text).not.toMatch(RAW)
  })

  test('a failure is said, and the rest can go on', async () => {
    await taken()
    service.failing.set('companyMapModels.try', new Refused(503, 'unavailable'))
    await store.tryAll()
    expect(third()).toContain('role="alert"')
    expect(third()).toContain('data-model-try="4"')
  })

  test('a value keeps all its digits', () => {
    expect([valueWords('1234.5', 'EUR'), valueWords('123456789012345678901.25', null), valueWords('1e30', null), valueWords('0.123456789', '%'), valueWords('-3', null)]).toEqual(['1,234.5 EUR', '123456789012345678901.25', '1e30', '0.123456789 %', '-3'])
  })
})
