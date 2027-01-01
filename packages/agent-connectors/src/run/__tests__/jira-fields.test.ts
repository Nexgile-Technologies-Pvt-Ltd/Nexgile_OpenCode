/** The fields that a company has made in Jira, by the names that people see (ACT-4, #2138). */
import { describe, expect, test } from 'bun:test'
import { BadInput } from '../../calls/fill.ts'
import { allIsThere, inNames, known, type Metas, namedFields, ownFields } from '../jira/fields.ts'
import type { Way } from '../jira/shared.ts'

const TYPE = 'com.atlassian.jira.plugin.system.customfieldtypes:'
const options = (...all: string[]) => all.map((value, index) => ({ id: String(100 + index), value }))
const METAS = {
  summary: { fieldId: 'summary', name: 'Summary', required: true, schema: { type: 'string' } },
  customfield_1: { fieldId: 'customfield_1', name: 'Severity', required: true, schema: { type: 'option', custom: `${TYPE}select` }, allowedValues: options('Low', 'High') },
  customfield_2: { fieldId: 'customfield_2', name: 'Regions', required: false, schema: { type: 'array', items: 'option', custom: `${TYPE}multiselect` }, allowedValues: options('Nord', 'Süd') },
  customfield_3: { fieldId: 'customfield_3', name: 'Story points', required: false, schema: { type: 'number', custom: `${TYPE}float` } },
  customfield_4: { fieldId: 'customfield_4', name: 'Customer', required: false, schema: { type: 'string', custom: `${TYPE}textfield` } },
  customfield_5: { fieldId: 'customfield_5', name: 'customer', required: false, schema: { type: 'string', custom: `${TYPE}textfield` } },
} as unknown as Metas
const way = { system: 'Jira', isCloud: true } as Way
const nobody = { ask: () => { throw new Error('nobody is asked for this') } } as never
const sent = async (list: object[]) => ownFields(way, METAS, namedFields(METAS, list as never), nobody)

describe('own fields', () => {
  test('are found by the name that people see, however it is written, by the number, and by the name of the package', async () => {
    for (const name of ['Story points', 'story POINTS', 'Story-Points', 'customfield_3']) expect(await sent([{ field: name, value: '3' }])).toEqual({ customfield_3: 3 })
    expect(await sent([{ field: 'Severity', value: 'High' }, { field: 'Regions', value: 'Nord' }])).toEqual({ customfield_1: { id: '101' }, customfield_2: [{ id: '100' }] })
    await expect(sent([{ field: 'Regions', values: ['Süd'] }, { field: 'regions', value: 'Nord' }])).rejects.toThrow('"Regions" stands there twice')
  })
  test('two with the same name are never guessed', () => {
    expect(() => known(METAS, { Customer: 'x' })).toThrow('More than one field is called "Customer" here: "customfield_4", "customfield_5". Take the one that you mean.')
  })
  test('each value is checked by its kind before anything goes out, and the no names the field and never the value', async () => {
    const wrong: Array<[object, RegExp]> = [
      [{ field: 'Severity', value: 'secret' }, /has to be one of "Low", "High"/], [{ field: 'Story points', value: 'secret' }, /number|decimal|customfield_3/], [{ field: 'Regions', values: ['secret'] }, /has to be/],
      [{ field: 'Severity', values: ['High'] }, /takes one value/], [{ field: 'Severity' }, /with "value" or with "values"/], [{ field: 'Colour', value: 'secret' }, /no field "Colour".*It has "Severity", "Regions", "Story points", "Customer", "customer"/],
      [{ field: 'Summary', value: 'secret' }, /stands in "title" here/],
    ]
    for (const [field, words] of wrong) {
      const said = await sent([field]).then(() => null, (error: unknown) => error)
      expect(said).toBeInstanceOf(BadInput)
      expect((said as Error).message).toMatch(words)
      expect((said as Error).message).not.toContain('secret')
    }
  })
  test('one that has to be there is named with its choices', () => {
    expect(() => allIsThere(METAS, { summary: 'x' }, 'A new "Bug" in "PAY"')).toThrow('A new "Bug" in "PAY" needs "customfield_1" (Severity), one of "Low", "High".')
    expect(() => allIsThere(METAS, { summary: 'x', customfield_1: { id: '100' } }, 'x')).not.toThrow()
  })
  test('what Jira says about a field comes back under the name that people see', () => {
    expect(inNames(METAS, { errorMessages: ['No.'], errors: { summary: 'Too long.', customfield_3: 'Not now.', else: 'What?' } })).toEqual({ errorMessages: ['No.', 'title: Too long.', 'Story points: Not now.', 'else: What?'] })
    expect(inNames(METAS, null)).toBeNull()
  })
})
