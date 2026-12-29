/** The test of a connection to the web (CNX-1, #2009): whether the search takes its key, or, without a search, whether the first site answers. */
import { type ConnectionTest, notAsked, notTested, saidNo, saidYes, type TestAsked } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { HttpWay, type HttpWayOptions } from '../http/way.ts'
import { aboutSignIn, oldOf, orFailure, signInAt, TEST_MS, testOverHttp } from '../test-over-http.ts'
import { PROVIDERS } from './providers/index.ts'
import { WebWaySchema } from './settings.ts'

export async function testWeb(options: HttpWayOptions, { signal, ...given }: TestAsked): Promise<ConnectionTest> {
  // whoever presses the button: the key of a search is that of the area
  const asked = { ...given, forPerson: null }
  const way = new HttpWay(WebWaySchema, options)
  const known = await orFailure(way.lookedUp(asked))
  if (known instanceof CallFailure) return notAsked(known)
  const { search, model, url, sites } = known.settings
  const count = sites.length
  const fetch = options.fetch ?? globalThis.fetch
  if (search === undefined) {
    const site = sites.find((one) => !one.startsWith('*.')) ?? sites[0]!.slice(2)
    return testOverHttp({
      system: `the site "${site}"`, address: `https://${site}/`, fetch,
      look: () => Promise.resolve({ signIn: notTested('Nobody signs in: pages are read as everybody sees them.'), canRead: saidYes(count === 1 ? 'One site may be opened.' : `${count} sites may be opened.`, { count }) }),
      old: () => Promise.resolve(null),
    }, signal)
  }
  return testOverHttp({
    system: `the system "${asked.connection}"`, address: url, fetch,
    async look(uses, door) {
      const outcome = await way.run('read', { ...asked, uses, timeoutMs: TEST_MS }, async (system) => {
        await PROVIDERS[search].prove(system, model)
        return { kind: 'done', output: null, at: '', version: null, more: false, notes: [] }
      }, signal)
      const failure = outcome.kind === 'done' ? null : outcome
      const canRead = failure ? saidNo(failure) : saidYes(sites.includes('*') ? 'It searches every site of the internet.' : count === 1 ? 'It searches one site.' : `It searches ${count} sites.`, { count })
      return (failure && aboutSignIn(failure)) ?? { signIn: signInAt(failure ? door : { status: 401 }, { isIn: failure === null }), canRead }
    },
    old: () => oldOf(way.lookedUp(asked)),
  }, signal)
}
