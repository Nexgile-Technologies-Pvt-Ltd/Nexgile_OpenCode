/** The test of a connection to a service with HTTP (CNX-1, #2009): one GET without the sign-in, and the same one with it. */
import { type ConnectionTest, notAsked, notTested, type Said, saidNo, saidYes, type TestAsked } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { aboutSignIn, type Door, type Found, oldOf, orFailure, signInAt, TEST_MS, testOverHttp, type Uses } from '../test-over-http.ts'
import { isPage } from './answer.ts'
import { checked, type HttpRequest } from './request.ts'
import { HttpSettingsSchema } from './settings.ts'
import { HttpWay, type HttpWayOptions } from './way.ts'

const NAME_ONE = ' Name in "test_path" what only the account can read, such as "/customers?limit=1".'
/** Without a path that somebody has named, these say only that nothing stands at the address itself. */
const SAYS_NOTHING = new Set(['not_found', 'server_refused', 'not_allowed', 'redirected'])

export async function testHttp(options: HttpWayOptions, { signal, forPerson, ...of }: TestAsked): Promise<ConnectionTest> {
  // a way of its own: what others have learned about a token or a secret does not count, and the test shows what holds now
  const way = new HttpWay(HttpSettingsSchema, options)
  const system = `the system "${of.connection}"`
  const known = await orFailure(way.lookedUp({ ...of, forPerson: null }))
  if (known instanceof CallFailure) return notAsked(known)
  const { settings } = known
  const isOfPeople = typeof settings.sign_in === 'object' && 'person' in settings.sign_in
  const asked = { ...of, forPerson: isOfPeople ? forPerson : null }
  const path = settings.test_path ?? (settings.openapi?.startsWith('/') ? settings.openapi : null)
  const url = path === null ? settings.url : checked(settings.url.replace(/\/+$/, '') + path, settings.url)
  const request = (): HttpRequest => ({ method: 'GET', url, headers: new Headers({ accept: 'application/json, */*;q=0.5', 'user-agent': 'Nexgile-Agents' }), body: null })

  async function look(uses: Uses, door: Door): Promise<Found> {
    if (typeof settings.sign_in === 'object' && 'soap_header' in settings.sign_in) return { signIn: notTested('This sign-in stands inside of a SOAP message, and a test sends none. The first read of an agent shows whether the server takes it.', 'in_message'), canRead: notTested('Can it read? Not tested: a test sends no SOAP message.', 'no_message') }
    /** The service that gives the tokens has given one, whatever the system says to it. */
    let hasToken = false
    let gotPage = false
    const outcome = await way.run('read', { ...asked, uses, timeoutMs: TEST_MS }, async (service) => {
      if (typeof settings.sign_in === 'object' && 'oauth' in settings.sign_in) {
        await service.scope()
        hasToken = true
      }
      return service.ask(request(), async ({ body, headers }, at) => {
        gotPage = isPage(headers)
        await body?.cancel()
        return { kind: 'done', output: null, at: at.toISOString(), version: null, more: false, notes: [] }
      })
    }, signal)
    const failure = outcome.kind === 'done' ? null : outcome
    if (settings.sign_in === 'none' && settings.client_certificate !== true) return { signIn: failure?.code === 'sign_in_needed' ? saidNo({ code: failure.code, message: 'The server wants a sign-in, and the settings say that it needs none.' }) : saidYes('The server needs no sign-in.'), canRead: readWith(failure) }
    return (failure && aboutSignIn(failure)) ?? { signIn: hasToken ? saidYes('The service that signs in took the account.') : signInAt(door, { isIn: failure === null && !gotPage, more: path === null ? NAME_ONE : '' }), canRead: readWith(failure) }

    function readWith(failure: { code: string; message: string } | null): Said {
      if (path === null && (failure ? SAYS_NOTHING.has(failure.code) : gotPage || door.status !== 401)) return notTested(`Can it read? Not tested: nobody has said what.${NAME_ONE}`, 'no_test_path')
      if (failure) return saidNo(failure)
      if (gotPage) return saidNo({ code: 'bad_answer', message: `The server answers "${path}" with a page. Often this is a page to sign in.` })
      return saidYes(path === null ? 'It can read what stands at its address.' : `It can read "${path}".`)
    }
  }

  return testOverHttp({
    system, address: url, fetch: options.fetch ?? globalThis.fetch, ca: settings.ca, shows: settings.client_certificate === true, look,
    lacksPerson: isOfPeople && forPerson === null,
    old: () => oldOf(way.lookedUp(asked)),
  }, signal)
}
