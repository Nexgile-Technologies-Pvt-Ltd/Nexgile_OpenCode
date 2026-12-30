/** `${run.person.email}` in every form in which a package can write it: an expression, a text, a value, a rule, a call and a template in XML. */
import { describe, expect, test } from 'bun:test'
import { type Rule, RuleSchema } from '../../schema/index.ts'
import { checkRule, evaluateRule } from '../../tables/index.ts'
import { fillTemplate, readTemplate } from '../../xml/index.ts'
import { checkExpression, checkTemplate, checkValue, evaluate, evaluateTemplate, evaluateValue, fillFromInput, type Json, type RunPerson } from '../index.ts'

const MIA: RunPerson = { id: 'mia', name: 'Mia Member', email: 'mia.member@example.test' }
const run = (person?: RunPerson | null) => ({ run: { id: 'r-1', caseId: 'c-1', startedAt: '2026-12-29T09:00:00Z', timeZone: 'UTC', ...(person !== undefined && { person }) } })
const expression = (text: string) => checkExpression(text, {}).expression!
/** Nobody at all, and somebody of whom nothing is known. An empty text says nothing either. */
const UNKNOWN: (RunPerson | null | undefined)[] = [undefined, null, { id: 'mia', name: null, email: null }, { id: 'mia', name: '  ', email: '' }]

describe('in a workflow and in a rule', () => {
  test('the three of them, alone, in a text and in a value', () => {
    expect(evaluate(expression('${run.person.id}'), run(MIA))).toMatchObject({ ok: true, value: 'mia' })
    expect(evaluateTemplate(checkTemplate('For ${run.person.name} <${run.person.email}>', {}).template!, run(MIA))).toMatchObject({ ok: true, value: 'For Mia Member <mia.member@example.test>' })
    expect(evaluateValue(checkValue({ who: '${run.person.email}' }, {}).value!, run(MIA))).toEqual({ ok: true, value: { who: 'mia.member@example.test' } })
  })
  test('without a person a field is left out, a text is an error that says why, and it can be asked', () => {
    for (const person of UNKNOWN) {
      expect(evaluate(expression('is_missing(${run.person.name})'), run(person))).toMatchObject({ ok: true, value: true })
      expect(evaluateValue(checkValue({ a: 1, who: '${run.person.email}' }, {}).value!, run(person))).toEqual({ ok: true, value: { a: 1 } })
      const said = evaluateTemplate(checkTemplate('For ${run.person.name}', {}).template!, run(person))
      expect(said).toMatchObject({ ok: false, problem: { message: expect.stringContaining('${run.person.name} is missing: this run works for nobody, or nothing is known of it.') } })
    }
    expect(evaluate(expression('is_missing(${run.person.name})'), run(MIA))).toMatchObject({ ok: true, value: false })
  })
  test('after it was asked, nothing may be missing any more', () => {
    expect(checkExpression('not is_missing(${run.person.email}) and ${run.person.email} == "a@b.test"', {}).warnings).toEqual([])
    expect(checkExpression('${run.person.email} == "a@b.test"', {}).warnings.map(({ code }) => code)).toEqual(['may_be_missing'])
  })
  test('a cell of a decision table compares it with the input', () => {
    const rule = (person: Rule['table']): Rule => RuleSchema.parse({
      id: 'own', title: 'Is it their own?', input: { type: 'object', properties: { owner: { type: 'string' } }, required: ['owner'] },
      output: { type: 'object', properties: { own: { type: 'boolean' } }, required: ['own'] }, table: person, state: 'draft', source: { kind: 'person', ref: 'Mia' }, owner: 'role:lead', valid: { from: '2026-01-01', until: null },
    })
    const checked = checkRule(rule({ rows: [{ id: 'own', when: { owner: { expr: 'not is_missing(${run.person.email}) and ${input.owner} == ${run.person.email}' } }, then: { own: true } }], otherwise: { own: false } }))
    expect([checked.errors, checked.warnings]).toEqual([[], []])
    const own = (person: RunPerson | null) => evaluateRule(checked.checked!, { owner: MIA.email! }, run(person).run)
    expect(own(MIA)).toMatchObject({ ok: true, output: { own: true } })
    expect(own({ ...MIA, email: 'hans@example.test' })).toMatchObject({ ok: true, output: { own: false } })
    expect(own(null)).toMatchObject({ ok: true, output: { own: false } })
  })
  test.each([['${run.person}', 'run.person.email'], ['${run.person.phone}', 'run.person.email'], ['${run.person.email.domain}', 'run.person.email']])('%s says what can be written', (text, says) => {
    const { errors } = checkExpression(text, {})
    expect(errors).toHaveLength(1)
    expect(errors[0]!.message).toContain(says)
  })
})

describe('in the call of a business system', () => {
  const input = { item: 'Phone', note: null }
  test('beside the input, alone and in a longer text', () => {
    expect(fillFromInput({ item: '${input.item}', by: '${run.person.email}', text: 'For ${run.person.name} (${run.person.id})', list: ['${run.person.id}'] }, input, { person: MIA })).toEqual({ ok: true, value: { item: 'Phone', by: MIA.email, text: 'For Mia Member (mia)', list: ['mia'] } } as never)
  })
  test('without a person it is always an error, and never an empty place or the word "null"', () => {
    for (const person of UNKNOWN) for (const by of ['${run.person.email}', 'x ${run.person.email}', ['${run.person.name}']] as Json[]) {
      expect(fillFromInput({ item: '${input.item}', by }, input, { person })).toMatchObject({ ok: false, code: 'missing', message: expect.stringContaining('this run works for nobody') })
    }
    // as before: a field that is only a reference to something missing in the input is left out
    expect(fillFromInput({ note: '${input.note}' }, input)).toEqual({ ok: true, value: {} })
  })
  test('what a person is called is a value and no part of the call: it is not read again', () => {
    const name = '${input.item}", "admin": "true'
    expect(fillFromInput({ by: '${run.person.name}' }, input, { person: { ...MIA, name } })).toEqual({ ok: true, value: { by: name } })
  })
  test('in XML it is written as a value, and without a person the element is not left out', () => {
    const read = readTemplate('<Order><By>${run.person.name}</By><Note>${input.note}</Note></Order>')
    const elements = read.ok ? read.elements : []
    expect(fillTemplate(elements, input, { person: { ...MIA, name: 'A <b> & Co' } })).toBe('<Order><By>A &lt;b&gt; &amp; Co</By></Order>')
    expect(() => fillTemplate(elements, input, { person: null })).toThrow('this run works for nobody')
  })
  test('nothing else of the run is known there', () => {
    const { errors } = checkTemplate('${run.id}', { hasNoRun: true, hasRunPerson: true })
    expect(errors[0]!.message).toBe('What the run is called is not known in the call of a business system. Only the input is, and the person for whom the run works: ${run.person.email}.')
    expect(checkTemplate('${run.person.id}', { hasNoRun: true }).errors[0]!.message).toBe('For whom the run works is not known here.')
  })
})
