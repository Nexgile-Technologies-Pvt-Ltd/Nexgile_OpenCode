/**
 * The areas of the browser tests for the page that says where code and browsers of agents run, and lets somebody try a search (APP-4, #2149): with the
 * made-up E2B and Browserbase of infra/dev/fake-places.ts, and the searches of the made-up web. No browser of this machine is behind the made-up Browserbase
 * here: a trial of it says so, and the real one is in outside-browsers.integration.ts.
 */
import { type FakePlaces, PLACE_KEYS, startFakePlaces, TEMPLATES } from '../../../../infra/dev/fake-places.ts'
import { KEYS, SEARCH_AT } from '../../../../infra/dev/fake-web/searches.ts'
import type { FakeWeb } from '../../../../infra/dev/fake-web.ts'

/** The first is for tests and has three searches; the buttons are pressed in the second. In `offsite` nobody has set up a search, and `hinterland` is for real work. */
export const PLACE_AREAS = ['outback', 'overseas', 'offsite', 'hinterland', 'faraway', 'longshore']
export const PLACE_PARTS = ['computers', 'connections', 'sealed_box', 'settings', 'web']
/** Those in which somebody tries a search. */
export const SEARCH_AREAS = ['outback', 'overseas', 'longshore']

export class PlacesBench {
  readonly places: FakePlaces = startFakePlaces()
  readonly env = { SEARCH_BRAVE: KEYS.brave, SEARCH_PERPLEXITY: KEYS.perplexity }

  constructor(readonly web: FakeWeb) {}

  /** The connections of an area, as its lines in the settings file. */
  connections(area: string): string {
    if (!PLACE_AREAS.includes(area) || area === 'offsite') return ''
    const line = (name: string, service: 'brave' | 'perplexity', more: object = {}) =>
      `      ${name}: ${JSON.stringify({ kind: 'web', settings: { sites: ['customs.example.test', 'post.example.test'], browser: true, search: service, url: `${this.web.url}${SEARCH_AT[service]}`, tls: 'off', ...more }, ...(name !== 'live' && { test: true }), secret: { env: `SEARCH_${service.toUpperCase()}` } })}\n`
    return `${line('answers', 'perplexity')}${line('press', 'brave', { country: 'DE' })}${line('live', 'brave')}`
  }

  /** What a test needs to connect them. */
  known = () => ({ e2b: { address: this.places.e2bUrl, key: PLACE_KEYS.e2b[0], template: TEMPLATES.box, bare: TEMPLATES.base }, browserbase: { address: this.places.browserbaseUrl, key: PLACE_KEYS.browserbase[0] } })
  /** How they are from now on. Without anything, all of it works. */
  are({ isBlocked = false, away = 0, search }: { isBlocked?: boolean; away?: number; search?: Parameters<FakeWeb['web']['searches']['order']> }): void {
    this.places.e2b.works()
    for (const one of this.places.e2b.accounts) one.isBlocked = isBlocked
    if (away > 0) this.places.e2b.fail('away', away)
    this.web.web.searches.settle()
    if (search) this.web.web.searches.order(...search)
  }

  stop = (): Promise<void> => this.places.close()
}
