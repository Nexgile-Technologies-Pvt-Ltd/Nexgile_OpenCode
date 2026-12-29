/**
 * RPL-7: the states as CSV (`GET …/places/export.csv`): a row for each feature, a column for each place. The names of the
 * places can be those of customers, so the file has numbers in their stead ("Place 1") unless somebody asked for the names.
 * UTF-8 with a byte order mark and CRLF line ends, each cell through `csvCell`, as the other exports.
 */
import type { Places } from '@nexgile/platform-client'
import type { PlaceState } from '@nexgile/spec-model/places'
import { csvFile, type CsvSeparator } from '@nexgile/shared/audit/csv'
import { englishWords, type Words } from '../work-items/export-csv.ts'

const STATE_KEYS: Readonly<Record<PlaceState, string>> = {
  not_yet: 'specs.places.state.not_yet',
  pilot: 'specs.places.state.pilot',
  live: 'specs.places.state.live',
  off: 'specs.places.state.off',
  not_planned: 'specs.places.state.not_planned',
}

export function placesCsv(answer: Pick<Places, 'places' | 'features'>, names: boolean, words: Words = englishWords, separator?: CsvSeparator): string {
  const head = answer.places.map((p, n) => (names && p.name !== null ? (p.group ? `${p.name} (${p.group})` : p.name) : words('specs.places.numbered').replace('{{number}}', String(n + 1))))
  const rows = [[words('specs.places.feature'), ...head]]
  for (const f of answer.features) {
    const cells = answer.places.map(() => words(STATE_KEYS.not_yet))
    for (const s of f.states) for (const n of s.places) cells[n] = s.since ? `${words(STATE_KEYS[s.state])} ${s.since}` : words(STATE_KEYS[s.state])
    rows.push([f.title, ...cells])
  }
  return csvFile(rows, separator)
}
