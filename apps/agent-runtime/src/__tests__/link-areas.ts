/** Areas of the browser tests in which people hand in a link to a file that stays in a made-up store (STP-7). */
import { type FakeLargeFiles, manyRows, ofBytes, startFakeLargeFiles } from '../../../../infra/dev/fake-large-files.ts'

const GB = 1024 ** 3
/** One that knows the store, looks for viruses and believes that the store does so too; one whose administrator makes a place on the page; and one where people talk with an agent. */
export const [WITH_PLACE, WITHOUT_PLACE, TALKS_WITH_LINKS] = ['theodolite', 'gravel', 'pithead'] as const
export const LINK_AREAS: readonly string[] = [WITH_PLACE, WITHOUT_PLACE, TALKS_WITH_LINKS]

export class LinkAreas {
  readonly store: FakeLargeFiles = startFakeLargeFiles()
  readonly env = { PLANS_KEY: this.store.key.replace('Bearer ', '') }

  constructor() {
    this.fill()
  }

  /** The store as it is in the beginning: a table of 3 GB, one of 60 MB, a letter, and wages that no area may see. */
  fill(): void {
    const { files } = this.store
    files.clear()
    this.store.fail([])
    files.set('plans/Hall 2/measurements.csv', manyRows(3 * GB))
    files.set('plans/Hall 2/short.csv', manyRows(60 * 1024 * 1024))
    files.set('plans/letter.txt', ofBytes(new TextEncoder().encode('Dear all'), 'text/plain'))
    files.set('wages.csv', ofBytes(new TextEncoder().encode('name;wage\n'), 'text/csv'))
  }

  settings(area: string): string {
    if (area === WITH_PLACE) return '    linkPlaces: { plans: { title: "Store · Plans", connection: plans, below: plans, looksItself: true } }\n'
    return area === TALKS_WITH_LINKS ? '    linkPlaces: { plans: { title: "Store · Plans", connection: plans, below: plans } }\n' : ''
  }

  connections(area: string): string {
    return LINK_AREAS.includes(area) ? `      plans: { kind: http, settings: { url: '${this.store.url}', sign_in: bearer }, secret: { env: PLANS_KEY } }\n` : ''
  }
}
