/** SCP-10: the reading view, the fields of a rule, the list of the settings and the test case's variants, drawn with the real English texts. */
import { describe, expect, test } from 'bun:test'
import type { SpecVariantStates, TestCase } from '@nexgile/platform-client'
import { variantView } from '@nexgile/spec-model/variant-view'
import { en, render, textOf } from '../../__tests__/fixtures'
import { CaseVariants, variantLines } from '../../tests/CaseVariants'
import { MarkFields, markFormOf, markOfForm, VariantSelects } from '../fields'
import { formOf, listOfForm, newDimension } from '../model'
import { ruleVariantsVisible } from '../open-state'
import { newTypedValue, ruleAt, withTypedPlaces } from '../rule-model'
import { RuleFields } from '../RuleVariantsDialog'
import { hasVariantTexts } from '../kinds'
import { VariantBar, VariantStage } from '../VariantReading'
import { VariantsForm, VariantsList, VariantsState } from '../VariantsSettings'
import { COUNTRIES, EDITIONS, RETURNS, stateAt } from './fixtures'

const noop = () => {}
const SOURCE = { orgId: 'o', projectId: 'p', documentId: 'd', client: { call: () => Promise.reject(new Error('no request is made to draw a text')) } }
const at = (html: string, attribute: string) => [...html.matchAll(new RegExp(`${attribute}="([^"]*)"`, 'g'))].map((m) => m[1])

describe('a choice of variants', () => {
  test('one select for each dimension, each with a name of its own; a code that is gone stays chosen', () => {
    const html = render(<VariantBar variants={EDITIONS} codes={['AT', 'PRO']} onShow={noop} />)
    expect(at(html, 'data-variant-bar')).toEqual(['AT,PRO'])
    expect(html.match(/<select/g)).toHaveLength(2)
    expect(textOf(html)).toContain('Show for Country')
    expect(textOf(html)).toContain('Germany (DE)')
    expect([...html.matchAll(/<option[^>]*selected=""[^>]*>([^<]*)/g)].map((m) => m[1])).toEqual(['Austria (AT)', 'Professional (PRO)'])
    const lost = render(<VariantSelects variants={COUNTRIES} codes={['IT']} onChange={noop} none="Choose" label="Value for" />)
    expect([...lost.matchAll(/<option[^>]*selected=""[^>]*>([^<]*)/g)].map((m) => m[1])).toEqual(['IT'])
    // with two dimensions it stands where the other code leaves a place
    const shown = (codes: string[]) => [...render(<VariantSelects variants={EDITIONS} codes={codes} onChange={noop} none="Choose" label="Value for" />).matchAll(/<option[^>]*selected=""[^>]*>([^<]*)/g)].map((m) => m[1])
    expect(shown(['IT', 'PRO'])).toEqual(['IT', 'Professional (PRO)'])
    expect(shown(['DE', 'XXL'])).toEqual(['Germany (DE)', 'XXL'])
  })
  test('for whom something is: all, only some, not some; nothing ticked is said at the boxes', () => {
    const all = render(<MarkFields variants={EDITIONS} form={markFormOf(null, EDITIONS)} onChange={noop} empty={false} legend="This rule is" />)
    expect(all).not.toContain('type="checkbox"')
    const only = render(<MarkFields variants={EDITIONS} form={markFormOf({ kind: 'only', codes: ['pro', 'IT'] }, EDITIONS)} onChange={noop} empty={false} legend="This rule is" />)
    // six of the project, and one it does not have any more
    expect(only.match(/type="checkbox"/g)).toHaveLength(7)
    expect(textOf(only)).toContain(en('specs.variants.for.lost', { code: 'IT' }))
    expect(only.match(/type="checkbox"[^>]*checked=""/g)).toHaveLength(2)
    const empty = render(<MarkFields variants={COUNTRIES} form={{ kind: 'not', codes: [] }} onChange={noop} empty legend="This rule is" />)
    expect(empty.match(/aria-invalid="true"/g)).toHaveLength(4)
    expect(textOf(empty)).toContain(en('specs.variants.for.empty'))
    expect(markOfForm({ kind: 'not', codes: [] })).toBeUndefined()
    expect(markOfForm({ kind: 'all', codes: ['DE'] })).toBeNull()
  })
})

describe('the text of one variant', () => {
  const stage = (markdown: string, code: string) =>
    textOf(render(<VariantStage view={variantView(markdown, 'requirements', COUNTRIES, [code], { language: 'en' })} kind="requirements" name={code} title="Returns" codes={[code]} downloadHref={`/x?variant=${code}`} source={SOURCE} onBack={noop} />))
  test('says what was left out, and that it is to read', () => {
    expect(stage(RETURNS, 'CH')).toContain(en('specs.variants.show.left_one', { count: '1' }))
    expect(stage(RETURNS, 'DE')).toContain(en('specs.variants.show.leftNone'))
    expect(stage(RETURNS, 'DE')).toContain(en('specs.variants.show.readOnly'))
  })
  test('a value that is missing, and a variant nobody knows, stand above it', () => {
    const text = stage(RETURNS.replace('24; DE, AT: 12', 'DE: 12').replace('not CH', 'not CH, IT'), 'FR')
    expect(text).toContain('A value is missing for this variant: Hours to answer in 1.2.')
    expect(text).toContain('IT')
    // a rule without an id is named by its words: one full stop, not two
    const words = stage('# Requirements\n\n- Answer within {Hours} hours.\n\n  _Value: Hours: DE: 12_\n', 'FR')
    expect(words).toContain('Hours in Answer within {Hours} hours.')
    expect(words).not.toContain('hours..')
  })
  test('is offered for the documents that have rules, to people who may read the list', () => {
    expect(['requirements', 'bugfix', 'feature', 'product', 'system_design'].map(hasVariantTexts)).toEqual([true, true, true, true, true])
    expect(['contract', 'skill', 'knowledge'].map(hasVariantTexts)).toEqual([false, false, false])
  })
})

describe('the button of the dialog', () => {
  const ctx = { orgId: 'o', mode: 'editing', editor: { isEditable: true }, allowed: ['document.edit', 'document.suggest'], shared: false, guest: false, part: false } as unknown as Parameters<typeof ruleVariantsVisible>[0]
  const on = () => true
  test('is there for somebody who may write now, and for nobody else', () => {
    expect(ruleVariantsVisible(ctx, on)).toBe(true)
    expect(ruleVariantsVisible({ ...ctx, mode: 'suggesting' }, on)).toBe(true)
    // a Commenter in Suggesting: the server takes words of a line from them, not lines
    expect(ruleVariantsVisible({ ...ctx, mode: 'suggesting', allowed: ['document.comment', 'document.suggest'] }, on)).toBe(false)
    for (const no of [{ mode: 'viewing' }, { allowed: ['document.comment'] }, { shared: true }, { guest: true }, { part: true }, { editor: null }, { editor: { isEditable: false } }]) expect(ruleVariantsVisible({ ...ctx, ...no } as typeof ctx, on)).toBe(false)
    expect(ruleVariantsVisible(ctx, () => false)).toBe(false)
  })
})

describe('the fields of a rule', () => {
  test('every input has a label; each fault stands at its field', () => {
    const found = ruleAt(stateAt(RETURNS, 'customer asks'), 'requirements', COUNTRIES)
    if (found.status !== 'ready') throw new Error(found.status)
    const form = { ...found.form, values: [{ key: 700, name: '', base: '', rows: [{ key: 701, codes: [], text: '' }], old: null, place: found.places[0]!, also: [], typed: null }] }
    const html = render(
      <RuleFields variants={COUNTRIES} form={form} places={found.places} faults={[{ field: 'name700', key: 'specs.variants.rule.nameMissing' }, { field: 'codes701', key: 'specs.variants.rule.whom' }]} onChange={noop} onAdded={noop} />,
    )
    const labelled = new Set(at(html, 'for'))
    for (const input of html.match(/<(?:input|select)[^>]*>/g)!) expect(/type="(?:radio|checkbox)"|aria-label=/.test(input) || labelled.has(/ id="([^"]*)"/.exec(input)![1]!)).toBe(true)
    expect(at(html, 'data-variant-fault')).toEqual(['specs.variants.rule.nameMissing', 'specs.variants.rule.whom'])
    // 14 is taken: 5 is left
    expect(at(html, 'data-variant-place')).toEqual(['5'])
    expect(textOf(html)).toContain('In the place of: 14')
  })
  test('a number that stands there twice: the words around tell which one, and a value of it takes both unless one is unticked', () => {
    const found = ruleAt(stateAt(RETURNS.replace('within 14 days', 'within 14 days, "at most 14 days"'), 'customer asks'), 'requirements', COUNTRIES)
    if (found.status !== 'ready') throw new Error(found.status)
    const fields = (form: typeof found.form) => render(<RuleFields variants={COUNTRIES} form={form} places={found.places} faults={[]} onChange={noop} onAdded={noop} />)
    const before = fields(found.form)
    expect(at(before, 'data-variant-place')).toEqual(['14', '14', '5'])
    expect(at(before, 'aria-label').filter((l) => l.startsWith('Make a value'))).toEqual(['Make a value of back within 14 days, &quot;at', 'Make a value of &quot;at most 14 days&quot; for', 'Make a value of 5'])
    const withValue = (also: typeof found.places) => fields({ ...found.form, values: [{ key: 700, name: 'Days', base: '14', rows: [], old: null, place: found.places[0]!, also, typed: null }] })
    expect(textOf(withValue([found.places[1]!]))).toContain('Also here: "at most 14 days" for')
    expect(at(withValue([found.places[1]!]), 'data-variant-place')).toEqual(['5'])
    expect(/data-variant-also="\d+"[^>]*checked/.test(withValue([found.places[1]!])) || /checked=""[^>]*data-variant-also/.test(withValue([found.places[1]!]))).toBe(true)
    // unticked, it can become a value of its own
    expect(at(withValue([]), 'data-variant-place')).toEqual(['14', '5'])
  })
  test('a value whose words were typed says where they stand in the rule, or that they do not', () => {
    const found = ruleAt(stateAt(RETURNS, 'customer asks'), 'requirements', COUNTRIES)
    if (found.status !== 'ready') throw new Error(found.status)
    const fields = (base: string) => render(<RuleFields variants={COUNTRIES} form={withTypedPlaces({ ...found.form, values: [{ ...newTypedValue(), name: 'Goods', base }] }, found.rule)} places={found.places} faults={[]} onChange={noop} onAdded={noop} />)
    expect(textOf(fields('goods'))).toContain('In the place of: goods')
    expect(fields('goods')).not.toContain('data-variant-nowhere')
    expect(textOf(fields('gifts'))).toContain('Write {Goods} into it, at the place where the value belongs.')
    // nothing typed yet: nothing to say
    expect(fields('')).not.toContain('data-variant-nowhere')
  })
})

describe('the list in the settings', () => {
  test('to read: names and codes, no fields', () => {
    const html = render(<VariantsList dimensions={EDITIONS as never} />)
    expect(textOf(html)).toContain('Germany DE')
    expect(html).not.toContain('<input')
  })
  test('to change: labels, faults at their fields, and no more lists or rows than a project can have', () => {
    const form = formOf(EDITIONS)
    form[0]!.variants[1]!.code = 'DE'
    const { faults } = listOfForm(form)
    const html = render(<VariantsForm form={form} faults={faults} disabled={false} onChange={noop} onFocus={noop} />)
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(1)
    expect(textOf(html)).toContain(en('specs.variants.form.repeatedCode'))
    expect(html).toContain(`aria-label="${en('specs.variants.list.removeVariant', { name: 'Austria' })}"`)
    const labelled = new Set(at(html, 'for'))
    for (const id of at(html, '<input id')) expect(labelled.has(id!)).toBe(true)
    const full = newDimension('Customer')
    full.variants = Array.from({ length: 60 }, (_, i) => ({ key: 8000 + i, code: `C${i}`, name: `Customer ${i}` }))
    expect(render(<VariantsForm form={[full]} faults={[]} disabled={false} onChange={noop} onFocus={noop} />)).toContain('data-variants-full')
  })
  test('two lists that have no name yet are told apart by their number', () => {
    const named = (...names: string[]) => [...render(<VariantsForm form={names.map((name) => newDimension(name))} faults={[]} disabled={false} onChange={noop} onFocus={noop} />).matchAll(/<legend[^>]*>([^<]*)</g)].map(([, name]) => name)
    expect(named('Country', '')).toEqual(['Country', 'New list'])
    expect(named('Country', '', ' ')).toEqual(['Country', 'New list 2', 'New list 3'])
  })
  test('what each variant has, and the documents with differences', () => {
    const tests = { cases: 0, pass: 0, fail: 0, other: 0, untested: 0 }
    const state: SpecVariantStates = {
      items: [
        { code: 'DE', rulesOnly: 2, rulesNot: 0, missing: 1, tests: { cases: 3, pass: 1, fail: 1, other: 0, untested: 1 } },
        { code: 'AT', rulesOnly: 0, rulesNot: 2, missing: 0, tests },
      ],
      documents: [{ id: '00000000-0000-4000-8000-000000000001', kind: 'requirements', title: '<b>Returns</b>', name: null, specSlug: 'returns', rules: 2, errors: 1 }, { id: '00000000-0000-4000-8000-000000000002', kind: 'product', title: 'Product Overview', name: 'product', specSlug: null, rules: 1, errors: 0 }],
      unread: 0,
    }
    const html = render(<VariantsState state={state} dimensions={COUNTRIES as never} place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} />)
    expect(at(html, 'data-state-tests')).toEqual(['1/3', '0/0'])
    expect(textOf(html)).toContain('1 of 3 · 1 failed')
    expect(textOf(html)).toContain('2 rules differ · 1 error')
    expect(at(html, 'href')).toEqual(['/o/acme-dev/specs/NEX/s/returns/requirements', '/o/acme-dev/specs/NEX/product/product'])
    // a spec has several documents: which of them it is
    expect(textOf(html)).toMatch(/Returns.*: Requirements/)
    expect(textOf(html)).toContain('Product Overview 1 rule differs')
    expect(html).not.toContain('<b>')
  })
})

describe('the variants of a test case', () => {
  const testCase = (over: Partial<TestCase>) => ({ variants: null, variantResults: [], ...over }) as TestCase
  const passed = { variant: ['DE'], result: 'pass' as const, runId: '00000000-0000-4000-8000-000000000009', runName: 'Germany, build 4', finishedAt: '2026-12-22T10:00:00.000Z' }
  test('its results, and each variant it is for that nobody tested', () => {
    expect(variantLines(testCase({ variantResults: [passed] }), COUNTRIES).map((l) => [...l.codes, l.latest?.result ?? '-'])).toEqual([['DE', 'pass'], ['AT', '-'], ['FR', '-'], ['CH', '-']])
    expect(variantLines(testCase({ variants: { kind: 'not', codes: ['CH', 'FR'] }, variantResults: [passed] }), COUNTRIES).map((l) => l.codes[0])).toEqual(['DE', 'AT'])
    // a result for a pair says something of both
    expect(variantLines(testCase({ variants: { kind: 'only', codes: ['DE', 'PRO'] }, variantResults: [{ ...passed, variant: ['DE', 'PRO'] }] }), EDITIONS).map((l) => l.codes.join())).toEqual(['DE,PRO'])
  })
  test('a person who may only read sees for whom it is, and no button', () => {
    const draw = (canEdit: boolean) => render(<CaseVariants orgSlug="acme-dev" projectKey="NEX" testCase={testCase({ variants: { kind: 'only', codes: ['DE'] }, variantResults: [passed] })} variants={COUNTRIES} canEdit={canEdit} saving={false} fault={undefined} now={Date.parse('2026-12-23T10:00:00.000Z')} onSave={noop} />)
    expect(textOf(draw(false))).toContain('Only Germany')
    expect(draw(false)).not.toContain('data-case-edit')
    expect(draw(true)).toContain('data-case-edit="variants"')
    expect(at(draw(false), 'data-case-variant-result')).toEqual(['pass'])
  })
})
