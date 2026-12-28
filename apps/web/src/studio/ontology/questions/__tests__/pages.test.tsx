/** The cards and forms of tables and numbers without a browser (DAT-4). In the browser: apps/web/e2e/studio/tables-meaning.e2e.ts. */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { StudioAsked, StudioMapEntry } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { ChangeForm } from '../../ChangeForm'
import { EntryView, type EntryViewProps } from '../../EntryView'
import { AskedList } from '../AskedList'
import { AskedForm, drawnFields } from '../AskedForm'
import { SALES, shown } from './made-up'

setupI18n()
beforeAll(async () => void (await i18n.changeLanguage('en')))
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const RAW = /studio\.(changes|words|map|form)\.|\{\{|\}\}|undefined|\[object|NaN/
const CLIENT = { call: () => new Promise<never>(() => {}) }
const PARAMS = { orgId: 'o', projectId: 'p' }
const NO_MODEL = {} as EntryViewProps['model']
const view = (entry: StudioMapEntry, over: Partial<EntryViewProps> = {}) => html(
  <EntryView client={CLIENT} params={PARAMS} entry={entry} was={null} refused={null} busy={false} mayDecide model={NO_MODEL} hrefOf={({ kind, id }) => `#${kind}/${id}`} asked={SALES} onDecide={() => {}} onSeen={() => {}} {...over} />,
)
const DIGEST = `sha256:${'a'.repeat(64)}`

describe('an entry about questions', () => {
  test('a table is drawn with its columns, its numbers and its roles, and can be approved at its name', () => {
    const page = view(shown('object', 'order', { digest: DIGEST }))
    const text = textOf(page)
    expect(text).toMatch(/Orders sales\.orders in the connection “warehouse”/)
    expect(text).toMatch(/ctry_cd Region The country to which we deliver\..* Show, group/)
    expect(text).toMatch(/iban Bank account Personal data\. Never/)
    expect(text).toMatch(/Turnover Number with one meaning sum\(Net amount\) of Orders where State is not “cancelled”/)
    expect(text).toMatch(/Who Rows sales-de Region is “DE” .*finance-lead All rows Everybody else None/)
    expect(page.match(/data-decide="approve"/g)).toHaveLength(1)
    expect(text).not.toMatch(RAW)
  })
  test('nobody without the right is shown the button, and nobody at all while something is in the way', () => {
    expect(view(shown('object', 'order', { digest: DIGEST }), { mayDecide: false })).not.toContain('data-decide')
    expect(view(shown('object', 'order', { digest: DIGEST, blocks: ['open'] as unknown as StudioMapEntry['blocks'] }))).not.toContain('data-decide="approve"')
  })
  test('while this part of Studio is off, the entry looks as any other', () => {
    const page = html(<EntryView client={CLIENT} params={PARAMS} entry={shown('object', 'order')} was={null} refused={null} busy={false} mayDecide model={NO_MODEL} hrefOf={() => '#'} onDecide={() => {}} onSeen={() => {}} />)
    expect(page).not.toContain('data-asked-table')
    expect(textOf(page)).not.toMatch(RAW)
  })
  test('signs that turn or hide words are written out, and markup is text', () => {
    const page = view(shown('object', 'order', { title: 'Orders <b>\u202E' }, { title: 'Orders <b>\u202E', table: '<script>x</script>' }))
    expect(page).not.toMatch(/<b>|<script>|\u202E/)
  })
  test('a table without a number and without a role says so', () => {
    const text = textOf(view(shown('object', 'order', {}, { questions: { connection: 'warehouse', rows: [] } }), { asked: { ...SALES, numbers: [] } }))
    expect(text).toContain('No number is worked out from these rows yet.')
    expect(text).toMatch(/Rows Everybody None/)
  })
})

describe('the list', () => {
  const list = (asked: StudioAsked | null, error: unknown = null) => html(<AskedList snapshot={{ asked, error, reading: false }} open={{ kind: 'object', id: 'order' }} hrefOf={({ kind, id }) => `#${kind}/${id}`} onOpen={() => {}} onRetry={() => {}} />)
  test('has both groups, the open entry, and what no longer holds', () => {
    const page = list({ ...SALES, numbers: SALES.numbers.map((one, at) => ({ ...one, checks: at === 0 ? 'failed' : 'passed' })) })
    expect(textOf(page)).toMatch(/Tables that agents may ask .*Orders.*Numbers with one meaning/)
    expect(page.match(/data-asked-failed/g)).toHaveLength(1)
    expect(page).toMatch(/aria-current="(true|page)"[^>]*href="#object\/order"|href="#object\/order"[^>]*aria-current="(true|page)"/)
    expect(textOf(page)).not.toMatch(RAW)
  })
  test('without anything says what to do first', () => {
    expect(textOf(list({ tables: [], numbers: [], links: [], others: 3, more: false }))).toContain('Agents may not ask any table yet.')
    expect(list(null, new Error('gone'))).toMatch(/role="alert"|Try again/)
  })
})

describe('the form', () => {
  const form = (entry: StudioMapEntry, asked: StudioAsked | undefined = SALES) => html(<ChangeForm entry={entry} busy={false} asked={asked} client={CLIENT} params={PARAMS} onSave={() => {}} onCancel={() => {}} />)
  test('of a table has every column with its rights, and never offers what a kind cannot do', () => {
    const page = form(shown('object', 'order'))
    expect(page.match(/data-change-column=/g)).toHaveLength(12)
    const boxes = (column: string) => [...page.slice(page.indexOf(`data-change-column="${column}"`)).split('</fieldset>')[0]!.matchAll(/<input[^>]*data-column-may="([a-z_]+)"[^>]*>/g)].map(([all, right]) => `${right}${/ checked=/.test(all) ? '+' : ''}${/ disabled=/.test(all) ? '-' : ''}`)
    expect(boxes('region')).toEqual(['show+', 'group+', 'add_up-', 'join', 'never'])
    expect(boxes('net_amount')).toEqual(['show+', 'group', 'add_up+', 'join', 'never'])
    expect(boxes('bank_account')).toEqual(['show', 'group', 'add_up-', 'join', 'never+'])
    expect(page.match(/data-role-form=/g)).toHaveLength(3)
    expect(textOf(page)).not.toMatch(RAW)
  })
  test('of a number has its formula and its known answer', () => {
    const page = form(shown('number', 'turnover'))
    expect(page).toContain('data-number-fields')
    expect(page).toContain('value="4812330.10"')
    // the columns are not read yet: the one of the formula stands there by its name, and nothing is lost
    expect(page).toMatch(/<option value="net_amount"[^>]*>net_amount</)
    expect(textOf(page)).not.toMatch(RAW)
  })
  test('of an object that agents may not ask offers to let them, and of a rule nothing of this', () => {
    const plain = shown('object', 'order')
    const { questions: _questions, ...content } = plain.content
    expect(form({ ...plain, content })).toContain('data-let-ask')
    expect(html(<AskedForm kind="rule" content={{ table: 'x' }} disabled={false} asked={SALES} client={CLIENT} params={PARAMS} onChange={() => {}} />)).toBe('')
    expect([...drawnFields('object', content, true)]).toEqual([])
    expect([...drawnFields('object', plain.content, false)]).toEqual([])
    expect([...drawnFields('object', plain.content, true)]).toEqual(['questions', 'fields'])
  })
  test('while this part is off has the single values of before', () => {
    const page = html(<ChangeForm entry={shown('object', 'order')} busy={false} onSave={() => {}} onCancel={() => {}} />)
    expect(page).not.toContain('data-change-column')
    expect(page).toContain('data-change-value="fields.region.title"')
  })
})
