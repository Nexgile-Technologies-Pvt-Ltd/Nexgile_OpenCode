/**
 * The checks of a company (SAF-7) in two places: the page of the Console builds the value of the setting, and says before anybody presses "Save"
 * whether a second administrator has to agree. The Runtime decides both, so it is asked itself here. The Console imports only types of the Runtime.
 */
import { describe, expect, test } from 'bun:test'
import { AWAYS, changedIn, type Checks, checksIn, type CompanyCheck, isLooser, PLACES, switched, valueOf } from '../../apps/agent-console/src/pages/own-checks.ts'
import { AREA_VALUES, readValue } from '../../apps/agent-runtime/src/settings.ts'
import { type AreaChecks, joinChecks, looserChecks, NO_CHECKS, writeChecks } from '../../packages/agent-runtime/src/company-checks/index.ts'

const SERVERS = [
  { id: 'export-control', name: 'Export control', kind: 'http', isAsked: false, places: [], away: 'stop' },
  { id: 'prices', name: 'Who may see prices', kind: 'opa', isAsked: false, places: [], away: 'stop' },
] as const satisfies readonly CompanyCheck[]
const read = (value: Record<string, unknown>): AreaChecks => {
  const answer = readValue(AREA_VALUES.checks, value)
  if ('problems' in answer) throw new Error(JSON.stringify(answer.problems))
  return answer.value
}
/** As the Runtime sends it. */
const sent = (checks: AreaChecks): unknown => writeChecks(checks, (id) => id !== 'prices')

const SOME_PLACES = Array.from({ length: 2 ** PLACES.length - 1 }, (_, n) => PLACES.filter((_place, i) => ((n + 1) >> i) & 1))
const HTTP: Checks[] = [{}, ...SOME_PLACES.flatMap((places) => AWAYS.map((away): Checks => ({ 'export-control': { places, away } })))]
const OPA: Checks[] = [{}, ...AWAYS.map((away): Checks => ({ prices: { places: ['to_system'], away } }))]
const ALL: Checks[] = HTTP.flatMap((http) => OPA.map((opa) => ({ ...http, ...opa })))

describe('the value that the page sends', () => {
  test('the Runtime takes each one, and it comes back as the same', () => {
    for (const checks of ALL) expect(changedIn(checksIn(sent(read(valueOf(checks, SERVERS)))), checks)).toEqual([])
  })

  test('a server that is switched on begins as the Runtime begins with it, and one that is switched off is gone', () => {
    for (const { id } of SERVERS) {
      const on = switched({}, id, true, {})
      expect(read(valueOf(on, SERVERS))).toEqual(read({ [id]: {} }))
      expect(read(valueOf(switched(on, id, false, {}), SERVERS))).toEqual(NO_CHECKS)
    }
  })
})

describe('what lets more through', () => {
  test('the page asks for a second administrator where the Runtime does', () => {
    for (const was of ALL) {
      for (const is of ALL) {
        const looser = looserChecks(read(valueOf(was, SERVERS)), read(valueOf(is, SERVERS))).length > 0
        if (isLooser(was, is) !== looser) throw new Error(`From ${JSON.stringify(was)} to ${JSON.stringify(is)}: the Runtime says ${looser}`)
      }
    }
  })

  test('what is not looser than the settings file stays as it was chosen when both are joined', () => {
    for (const file of ALL) {
      for (const chosen of ALL) {
        if (isLooser(file, chosen)) continue
        const joined = checksIn(sent(joinChecks(read(valueOf(file, SERVERS)), read(valueOf(chosen, SERVERS)))))
        if (changedIn(joined, chosen).length > 0) throw new Error(`${JSON.stringify(file)} with ${JSON.stringify(chosen)} is ${JSON.stringify(joined)}`)
      }
    }
  })
})
