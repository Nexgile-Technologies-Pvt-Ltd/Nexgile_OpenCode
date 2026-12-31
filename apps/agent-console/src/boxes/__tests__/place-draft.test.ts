/** What an administrator writes to connect a place outside: what is missing is said before anything is sent, and what is sent is the setting as docs/agents/outside-places.md has it. */
import { describe, expect, test } from 'bun:test'
import { missingIn, type PlaceDraft, placeDraft, placeValue } from '../place-draft.ts'
import type { Place } from '../where.ts'

const E2B = { id: 'e2b', address: 'https://api.e2b.app', regions: [], now: null } as unknown as Place
const BROWSERBASE = { id: 'browserbase', address: 'https://api.browserbase.com', regions: ['eu-central-1', 'us-west-2'], now: null } as unknown as Place
const filled = (place: Place, more: Partial<PlaceDraft> = {}): PlaceDraft => ({ ...placeDraft(place), keyIn: 'named', keyAt: ' their-key ', template: ' box-1 ', region: 'eu-central-1', isAgreed: true, ...more })

describe('a new place', () => {
  test('nothing is chosen for the person that lets something leave the network, and everything that is missing is said at once', () => {
    expect(placeDraft(E2B)).toMatchObject({ isAgreed: false, keyIn: null, uses: 'first', atOnce: '8' })
    expect(placeDraft(BROWSERBASE)).toMatchObject({ isAgreed: false, region: '', uses: 'steps_in', atOnce: '3' })
    expect([...missingIn(E2B, placeDraft(E2B)).keys()].toSorted()).toEqual(['agreed', 'key', 'template'])
    expect([...missingIn(BROWSERBASE, placeDraft(BROWSERBASE)).keys()].toSorted()).toEqual(['agreed', 'key', 'region'])
  })
  test('with everything filled in nothing is missing, and the setting has no spaces around its values and nothing of the other place', () => {
    for (const place of [E2B, BROWSERBASE]) expect([...missingIn(place, filled(place))]).toEqual([])
    expect(placeValue(E2B, filled(E2B))).toEqual({ key: { named: 'their-key' }, template: 'box-1', uses: 'first', atOnce: 8, leavesTheNetwork: true })
    expect(placeValue(BROWSERBASE, filled(BROWSERBASE, { project: ' p-1 ', address: ' https://browsers.acme.test ' }))).toEqual({
      address: 'https://browsers.acme.test', key: { named: 'their-key' }, project: 'p-1', region: 'eu-central-1', uses: 'steps_in', atOnce: 3, leavesTheNetwork: true,
    })
  })
  test('how many at the same time is a whole number from 1 to 100', () => {
    for (const atOnce of ['', '0', '-1', '1.5', '101', '1000', 'many', '1e2']) expect([atOnce, missingIn(E2B, filled(E2B, { atOnce })).has('atOnce')]).toEqual([atOnce, true])
    for (const atOnce of ['1', ' 8 ', '100']) expect([atOnce, missingIn(E2B, filled(E2B, { atOnce })).has('atOnce')]).toEqual([atOnce, false])
  })
})

test('a place that is connected comes back as it is set, and the yes is asked again', () => {
  const now = { key: { in: 'vault', at: 'kv/places#key' }, template: null, project: 'p-1', region: 'us-west-2', uses: 'first', atOnce: 12, address: 'https://browsers.acme.test' }
  const draft = placeDraft({ ...BROWSERBASE, now } as unknown as Place)
  expect(draft).toEqual({ keyIn: 'vault', keyAt: 'kv/places#key', template: '', project: 'p-1', region: 'us-west-2', uses: 'first', atOnce: '12', address: 'https://browsers.acme.test', isAgreed: false })
  // the public address is not written into the setting, so that a later version can know a newer one
  expect(placeDraft({ ...BROWSERBASE, now: { ...now, address: BROWSERBASE.address } } as unknown as Place).address).toBe('')
})
