/**
 * What a description says about the fields that an action fills by itself (`filled`), held against its function: whoever chooses fields in Studio is
 * not offered those, because the function refuses one that comes twice. What nothing fills is in the list of those here, so that no field is forgotten.
 */
import { describe, expect, test } from 'bun:test'
import { APPS } from '../../all/index.ts'
import type { JsonObject } from '../../json.ts'
import type { AppDescription } from '../../schema/index.ts'
import { attemptOf } from '../../testing/index.ts'
import { FUNCTIONS, PREPARES, type FunctionParts } from '../index.ts'
import { NO_FILES } from './no-files.ts'

/** Something that each system takes as the number of a record, and as any other value. */
const VALUES: Readonly<Record<string, string>> = { salesforce: '500000000000001AAA', dynamics: '00000000-0000-4000-8000-000000000001', hubspot: '1' }
/** What says which record it is, what stands beside a field, and what is no field of the record but a link to another one. */
const NO_FIELDS: Readonly<Record<string, readonly string[]>> = {
  salesforce: ['object', 'case', 'contact', 'company', 'lead', 'opportunity', 'campaign', 'item', 'priceBook', 'task', 'event', 'record', 'allowDouble', 'byRules'],
  dynamics: ['object', 'case', 'contact', 'company', 'opportunity', 'record', 'allowDouble', 'ownerKind'],
  hubspot: ['contact', 'company', 'deal', 'ticket', 'product', 'lineItem', 'quote', 'lines', 'contacts', 'signers', 'template'],
}
/** What a function wants to know first, beside what every call has to say: a line belongs to a deal or to a quote. */
const FIRST: Readonly<Record<string, JsonObject>> = { 'hubspot make-line-item': { deal: '1' } }
/** A field that takes no other text than one of its own form. */
const OF_A_FORM: Readonly<Record<string, string>> = { 'hubspot lasts': 'P12M' }
const partsOf = (input: JsonObject): FunctionParts => ({
  input, own: [], run: { attempt: attemptOf(1, '2027-03-30T10:00:00Z'), since: '2027-03-30T10:00:00Z' }, now: () => new Date('2027-03-30T11:00:00Z'), ...NO_FILES, note: () => {},
  fields: async (kind: string) => ({ kind, title: kind, fields: [] }),
  ask: async ({ path }: { path: string }) => { throw new Error(`nobody answers ${path}`) },
} as unknown as FunctionParts)
const withOwn = (app: AppDescription) => Object.entries(app.actions).flatMap(([id, action]) => (action.own_fields?.input === undefined ? [] : [{ id, action, own: action.own_fields }]))

for (const [id, value] of Object.entries(VALUES)) {
  describe(APPS[id]!.name, () => {
    for (const { id: name, action, own } of withOwn(APPS[id]!)) {
      if ('field' in own.of) continue
      test(`"${name}" says every field over there that its own input fills`, async () => {
        const work = action.prepare === undefined ? FUNCTIONS[id]![action.code!]! : PREPARES[id]![action.prepare]!
        const record = { ...FIRST[`${id} ${name}`], ...Object.fromEntries((action.input.required ?? []).filter((one) => NO_FIELDS[id]!.includes(one)).map((one) => [one, value])) }
        for (const [field, there] of Object.entries(own.filled ?? {})) {
          const twice = partsOf({ ...record, [field]: OF_A_FORM[`${id} ${field}`] ?? value, [own.input!]: { [there]: value } })
          await expect(async () => work(twice), `${field}: ${there}`).toThrow(`"${there}" stands in the input twice.`)
        }
        const others = Object.keys(action.input.properties).filter((one) => one !== own.input && !Object.hasOwn(own.filled ?? {}, one))
        // at HubSpot a link to another record is no field. Elsewhere it is one, so only the record itself is none
        const isNone = (one: string) => NO_FIELDS[id]!.includes(one) && (id === 'hubspot' || one in record || /^(?:(?:allow|by|owner)[A-Z]|priceBook$)/.test(one))
        expect(others.filter((one) => !isNone(one))).toEqual([])
      })
    }
  })
}

test('an action that makes a record says so, and one that changes a record does not', () => {
  for (const [id, app] of Object.entries(APPS)) for (const { id: name, own } of withOwn(app)) expect([id, name, own.is_new === true]).toEqual([id, name, /^(?:make|add)-/.test(name)])
})
