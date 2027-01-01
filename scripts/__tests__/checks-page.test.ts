/**
 * The checks of a company (SAF-7) and of its cloud (SAF-6) in two places: the page of the Console builds the value of the setting, and says before anybody presses "Save"
 * whether a second administrator has to agree. The Runtime decides both, so it is asked itself here. The Console imports only types of the Runtime.
 */
import { describe, expect, test } from 'bun:test'
import { AWAYS, changedIn, type Checks, checksIn, type CompanyCheck, FOUNDS, isLooser, PLACES, switched, valueOf } from '../../apps/agent-console/src/pages/own-checks.ts'
import { AREA_VALUES, readValue } from '../../apps/agent-runtime/src/settings.ts'
import { type AreaChecks, joinChecks, looserChecks, NO_CHECKS, writeChecks } from '../../packages/agent-runtime/src/company-checks/index.ts'

const SERVERS = [
  { id: 'export-control', name: 'Export control', kind: 'http', isAsked: false, isForbidden: false, finds: [], places: [], away: 'stop', found: null, ms: null },
  { id: 'prices', name: 'Who may see prices', kind: 'opa', isAsked: false, isForbidden: false, finds: [], places: [], away: 'stop', found: null, ms: null },
  { id: 'content-safety', name: 'Content Safety', kind: 'azure-content-safety', isAsked: false, isForbidden: false, finds: [], places: [], away: 'stop', found: 'ask', ms: null },
] as const satisfies readonly CompanyCheck[]
const read = (value: Record<string, unknown>): AreaChecks => {
  const answer = readValue(AREA_VALUES.checks, value)
  if ('problems' in answer) throw new Error(JSON.stringify(answer.problems))
  return answer.value
}
/** As the Runtime sends it. */
const sent = (checks: AreaChecks): unknown => writeChecks(checks, (id) => SERVERS.find((one) => one.id === id)?.kind ?? null)

const SOME_PLACES = Array.from({ length: 2 ** PLACES.length - 1 }, (_, n) => PLACES.filter((_place, i) => ((n + 1) >> i) & 1))
const HTTP: Checks[] = [{}, ...SOME_PLACES.flatMap((places) => AWAYS.map((away): Checks => ({ 'export-control': { places, away, found: 'ask' } })))]
const OPA: Checks[] = [{}, ...AWAYS.map((away): Checks => ({ prices: { places: ['to_system'], away, found: 'ask' } }))]
const CLOUD: Checks[] = SOME_PLACES.flatMap((places) => AWAYS.flatMap((away) => FOUNDS.map((found): Checks => ({ 'content-safety': { places, away, found } }))))
/** Those of the company with each other, and the service of the cloud with itself: no server changes what is set for another one. */
const EACH: Checks[][] = [HTTP.flatMap((http) => OPA.map((opa) => ({ ...http, ...opa }))), [{}, ...CLOUD]]

describe('the value that the page sends', () => {
  test('the Runtime takes each one, and it comes back as the same', () => {
    for (const checks of EACH.flat()) expect(changedIn(checksIn(sent(read(valueOf(checks, SERVERS)))), checks)).toEqual([])
  })

  test('a server that is switched on begins as the Runtime begins with it, and one that is switched off is gone', () => {
    for (const server of SERVERS) {
      const on = switched({}, server, true, {})
      // which texts go to a service of a cloud, the Runtime wants to be told, so the page says it
      expect(read(valueOf(on, SERVERS))).toEqual(read({ [server.id]: server.kind === 'azure-content-safety' ? { places: ['input', 'from_outside', 'to_system'], found: 'ask' } : {} }))
      expect(read(valueOf(switched(on, server, false, {}), SERVERS))).toEqual(NO_CHECKS)
    }
  })
})

describe('what lets more through', () => {
  test('the page asks for a second administrator where the Runtime does', () => {
    for (const all of EACH) {
      const known = all.map((checks) => ({ checks, value: read(valueOf(checks, SERVERS)) }))
      for (const was of known) {
        for (const is of known) {
          const looser = looserChecks(was.value, is.value).length > 0
          if (isLooser(was.checks, is.checks) !== looser) throw new Error(`From ${JSON.stringify(was.checks)} to ${JSON.stringify(is.checks)}: the Runtime says ${looser}`)
        }
      }
    }
  })

  test('what is not looser than the settings file stays as it was chosen when both are joined', () => {
    for (const all of EACH) {
      const known = all.map((checks) => ({ checks, value: read(valueOf(checks, SERVERS)) }))
      for (const file of known) {
        for (const chosen of known) {
          if (isLooser(file.checks, chosen.checks)) continue
          const joined = checksIn(sent(joinChecks(file.value, chosen.value)))
          if (changedIn(joined, chosen.checks).length > 0) throw new Error(`${JSON.stringify(file.checks)} with ${JSON.stringify(chosen.checks)} is ${JSON.stringify(joined)}`)
        }
      }
    }
  })
})
