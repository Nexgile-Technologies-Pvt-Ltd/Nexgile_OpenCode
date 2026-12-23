/**
 * RPL-7: the states as CSV (`GET …/places/export.csv`): a row for each feature, a column for each place. The names of the
 * places can be those of customers, so the file has numbers in their stead ("Place 1") unless somebody asked for the names.
 * UTF-8 with a byte order mark and CRLF line ends, each cell through `csvCell`, as the other exports.
 */
import type { Places } from '@nexgile/platform-client'
import type { PlaceState } from '@nexgile/spec-model/places'
import { csvCell } from '@nexgile/shared/audit/csv'
import { englishWords, type Words } from '../work-items/export-csv.ts'

const STATE_KEYS: Readonly<Record<PlaceState, string>> = {
  not_yet: 'specs.places.state.not_yet',
  pilot: 'specs.places.state.pilot',
  live: 'specs.places.state.live',
  off: 'specs.places.state.off',
  not_planned: 'specs.places.state.not_planned',
}
const BOM = '\uFEFF'
const EOL = '\r\n'

export function placesCsv(answer: Pick<Places, 'places' | 'features'>, names: boolean, words: Words = englishWords): string {
  const head = answer.places.map((p, n) => (names && p.name !== null ? (p.group ? `${p.name} (${p.group})` : p.name) : words('specs.places.numbered').replace('{{number}}', String(n + 1))))
  const row = (cells: readonly string[]) => cells.map((c) => csvCell(c)).join(',')
  const lines = [row([words('specs.places.feature'), ...head])]
  for (const f of answer.features) {
    const cells = answer.places.map(() => words(STATE_KEYS.not_yet))
    for (const s of f.states) for (const n of s.places) cells[n] = s.since ? `${words(STATE_KEYS[s.state])} ${s.since}` : words(STATE_KEYS[s.state])
    lines.push(row([f.title, ...cells]))
  }
  return `${BOM}${lines.join(EOL)}${EOL}`
}
