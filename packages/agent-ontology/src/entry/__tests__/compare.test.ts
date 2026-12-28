/** A newer file of a service, before anybody takes it over: what would change, and taking over one entry after the other. */
import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../__tests__/random.ts'
import { createLedgerly } from '../../../../../infra/dev/fake-business/ledgerly.ts'
import { draftsOf, fileOf, answers, group, takes, type Part } from '../../from-openapi/__tests__/api.ts'
import { changeContent, compareDrafts, EMPTY_MAP, keyOf, mergeDrafts, removeEntry, type BusinessMap, type Find, type MapEntry } from '../index.ts'
import { AT, done, FINDER, LATER, TOM } from './helpers.ts'

const text = { type: 'string' }
const id = { parameters: [{ name: 'id', in: 'path', required: true, schema: text }] }
const REFUND = { id: text, amount: text }
const CUSTOMER = { id: text, name: text }
const paths = (refund: Part = REFUND, customer: Part = CUSTOMER): Record<string, Part> => ({
  '/refunds': { post: { summary: 'Book a refund', ...takes(group({ invoice: text, amount: text })), ...answers(group(refund)) } },
  '/refunds/{id}': { get: { summary: 'Read a refund', ...id, ...answers(group(refund)) } },
  '/customers/{id}': { get: { summary: 'Read a customer', ...id, ...answers(group(customer)) } },
})
const findsOf = async (all: Record<string, Part>): Promise<Find[]> => (await draftsOf(fileOf(all))).finds
const start = async (finds: readonly Find[]): Promise<BusinessMap> => (await mergeDrafts(EMPTY_MAP, finds, FINDER, AT)).map
const at = (map: BusinessMap, key: string): MapEntry => map.entries.find((entry) => keyOf(entry) === key)!
const put = (map: BusinessMap, entry: MapEntry): BusinessMap => ({ ...map, entries: map.entries.map((one) => (keyOf(one) === keyOf(entry) ? entry : one)) })
const says = async (map: BusinessMap, finds: readonly Find[]) => Object.fromEntries((await compareDrafts(map, finds, FINDER, LATER)).map((one, index) => [`${finds[index]!.kind}/${one!.id}`, one!.becomes]))
const positions = (finds: readonly Find[], ...keys: string[]) => new Set(keys.map((key) => { const found = finds.findIndex(({ kind, content }) => `${kind}/${content.id}` === key); if (found === -1) throw new Error(key); return found }))

describe('the comparison', () => {
  test('says for each entry what would happen, and changes nothing', async () => {
    const before = await findsOf(paths())
    let map = await start(before)
    expect(new Set(Object.values(await says(map, before)))).toEqual(new Set(['unchanged']))
    map = put(map, done(changeContent(at(map, 'read/get-customer'), { ...at(map, 'read/get-customer').content, title: 'Who is it?' }, TOM, AT)))
    const gone = removeEntry(map, 'object', 'customer', TOM, AT)
    if (!gone.ok) throw new Error(gone.message)
    const copy = structuredClone(gone.map)
    const after = await findsOf({ ...paths({ ...REFUND, currency: text }, { ...CUSTOMER, city: text }), '/invoices/{id}': { get: { summary: 'Read an invoice', ...id, ...answers(group({ id: text })) } } })
    expect(await says(gone.map, after)).toEqual({
      'object/refund': 'updated', 'read/get-refund': 'updated', 'action/create-refund': 'updated', 'read/get-customer': 'proposed', 'object/customer': 'stayRemoved', 'object/invoice': 'added', 'read/get-invoice': 'added',
    })
    expect(gone.map).toEqual(copy)
    const compared = await compareDrafts(gone.map, after, FINDER, LATER)
    const read = compared[[...positions(after, 'read/get-invoice')][0]!]!
    expect(read).toMatchObject({ before: null, content: { title: 'Read an invoice', object: 'invoice' }, with: [...positions(after, 'object/invoice')] })
    const changed = compared[[...positions(after, 'read/get-customer')][0]!]!
    expect([changed.before!.content.title, changed.content.title]).toEqual(['Who is it?', 'Read a customer'])
  })

  test('a find without a source, and one that comes twice, have no answer', async () => {
    const [one] = await findsOf(paths())
    expect(await compareDrafts(EMPTY_MAP, [one!, one!, { kind: 'object', content: { title: 'x' } }], FINDER, AT)).toMatchObject([{ becomes: 'added' }, null, null])
  })
})

describe('taking over some of them', () => {
  test('a new entry brings what it names, under the ids that the map gives', async () => {
    // another system has a refund already
    const other = await start([{ kind: 'object', content: { id: 'refund', title: 'Refund', source: { kind: 'service', ref: 'old', place: 'GET /refund' }, key: ['id'], fields: { id: text } } }])
    const finds = await findsOf(paths())
    const { map, report } = await mergeDrafts(other, finds, FINDER, LATER, {}, positions(finds, 'action/create-refund'))
    expect(new Set(report.added)).toEqual(new Set(['object/refund-2', 'action/create-refund']))
    expect(at(map, 'action/create-refund').content['object']).toBe('refund-2')
    expect(report.placed.filter((one) => one !== null)).toHaveLength(2)
    expect(map.entries).toHaveLength(3)
  })

  test('an action brings the read that looks afterwards whether it happened, and the object of that read', async () => {
    const { finds } = await draftsOf(JSON.stringify(createLedgerly().openApi('http://ledgerly.test')))
    const chosen = positions(finds, 'action/create-refund')
    const refund = finds[[...chosen][0]!]!.content as unknown as { check: { read: string }; object: string }
    const { report } = await mergeDrafts(EMPTY_MAP, finds, FINDER, AT, {}, chosen)
    expect(new Set(report.added)).toEqual(new Set(['action/create-refund', `read/${refund.check.read}`, `object/${refund.object}`]))
    // the way back is only a guess, and it changes something: nobody gets it without choosing it
    expect(report.added).not.toContain('action/cancel-refund')
  })

  test('nothing chosen changes nothing, and everything chosen is the same as no choice', async () => {
    const finds = await findsOf(paths())
    expect((await mergeDrafts(EMPTY_MAP, finds, FINDER, AT, {}, new Set())).map).toEqual(EMPTY_MAP)
    expect(await mergeDrafts(EMPTY_MAP, finds, FINDER, AT, {}, new Set(finds.keys()))).toEqual(await mergeDrafts(EMPTY_MAP, finds, FINDER, AT))
    // a place that the list does not have
    expect((await mergeDrafts(EMPTY_MAP, finds, FINDER, AT, {}, new Set([99]))).map).toEqual(EMPTY_MAP)
  })

  test('one after the other, in any order, ends with the same entries as all at once, and each step does what was said', async () => {
    const before = await findsOf(paths())
    const after = await findsOf({ ...paths({ ...REFUND, currency: text }, { ...CUSTOMER, city: text }), '/invoices/{id}': { get: { summary: 'Read an invoice', ...id, ...answers(group({ id: text, refundId: text })) } } })
    for (let seed = 1; seed <= 60; seed++) {
      const { shuffle, below } = randomFrom(seed)
      let map = await start(before)
      for (const entry of map.entries) if (below(4) === 0) map = put(map, done(changeContent(entry, { ...entry.content, title: `By Tom ${seed}` }, TOM, AT)))
      const whole = (await mergeDrafts(map, after, FINDER, LATER)).map
      for (const index of shuffle([...after.keys()])) {
        const said = (await compareDrafts(map, after, FINDER, LATER))[index]!
        const { map: next, report } = await mergeDrafts(map, after, FINDER, LATER, {}, new Set([index]))
        expect([seed, report[said.becomes].includes(report.placed[index]!)]).toEqual([seed, true])
        expect([seed, report.added.length + report.updated.length + report.proposed.length]).toEqual([seed, said.becomes === 'unchanged' ? 0 : 1 + said.with.length])
        map = next
      }
      const byKey = ({ entries }: BusinessMap) => Object.fromEntries(entries.map((entry) => [keyOf(entry), entry]))
      expect([seed, byKey(map)]).toEqual([seed, byKey(whole)])
    }
  })
})
