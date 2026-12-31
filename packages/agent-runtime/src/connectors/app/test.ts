/** The test of a ready connection (CNX-1, #2009): it asks the system whose account this is and what it may do, and changes nothing there. */
import { type ConnectionTest, notAsked, notTested, type Said, saidNo, saidYes, type TestAsked } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { missingRights, rightsIn, rightsNeeded } from '@nexgile/agent-connectors/rights'
import { isProgram } from '@nexgile/agent-connectors/settings'
import { HttpWay, type HttpWayOptions } from '../http/way.ts'
import { aboutSignIn, oldOf, orFailure, TEST_MS, testOverHttp } from '../test-over-http.ts'
import { type AppAccount, createAppConnector, type AppConnectorOptions } from './connector.ts'
import { closedToSignIn, openAppSchema, otherWays, rightsLackingIn } from './settings.ts'

/** So many actions that need another way to sign in are named. */
const MOST_NAMED = 5

/** `account`: what the system said about the account, for whoever keeps that. */
export async function testApp(options: AppConnectorOptions, { signal, ...asked }: TestAsked): Promise<{ test: ConnectionTest; account: AppAccount }> {
  const { apps } = options
  const line = new HttpWay(openAppSchema(apps), options)
  const known = await orFailure(line.lookedUp({ ...asked, forPerson: null }))
  // no account is connected yet, or its access has ended: the settings are right, and the first thing to do is known
  if (known instanceof CallFailure) return { test: notAsked(known), account: { ok: false, code: known.code, message: known.message } }
  const { settings: open } = known
  const { app, url, sign_in: signIn, way } = open
  const isOfPeople = typeof signIn === 'object' && 'person' in signIn
  let account: AppAccount | null = null
  const test = await testOverHttp({
    system: app.name, address: url, fetch: options.fetch ?? globalThis.fetch, ca: open.ca, trusted_at: open.trusted_at, lacksPerson: isOfPeople && asked.forPerson === null,
    async look(uses) {
      const answer = await createAppConnector({ ...options, connectionOf: onlyWith(options, uses) }).account(asked.areaId, asked.connection, isOfPeople ? asked.forPerson : null, signal, { withinMs: TEST_MS, asksForEach: true })
      if (uses === 'new') account = answer
      if (!answer.ok) return aboutSignIn(answer) ?? { signIn: notTested('Does the server take the account? Not tested yet.'), canRead: saidNo(answer) }
      if (way === 'none') return { signIn: saidYes(`${app.name} needs no account, and it answers.`), canRead: rightsOf(answer) }
      return { signIn: saidYes(`${app.name} takes the account. It is "${answer.name}" (${answer.id}).`), canRead: rightsOf(answer), warnings: moreThanNeeded(answer) }
    },
    old: () => oldOf(line.lookedUp({ ...asked, forPerson: isOfPeople ? asked.forPerson : null })),
  }, signal)
  const reached = test.steps.find(({ state }) => state === 'no')
  return { test, account: account ?? { ok: false, code: reached?.code ?? 'not_tested', message: reached?.message ?? 'Nobody has asked yet.' } }

  /** Whoever gets hold of a key can do with it whatever it may do, and not only what the connection allows. */
  function moreThanNeeded({ granted }: Extract<AppAccount, { ok: true }>): string[] {
    if (way !== 'key' || granted === null) return []
    const needed = rightsNeeded(app, open.allowed)
    const more = missingRights(app, rightsIn(granted), needed)
    if (more.length === 0 || needed.length === 0) return []
    const others = more.length - MOST_NAMED
    return [`The key may do more in ${app.name} than this connection allows: ${more.slice(0, MOST_NAMED).join(', ')}${others > 0 ? ` and ${others} more` : ''}. Take one that has only this: ${needed.join(', ')}.`]
  }

  function rightsOf({ granted, without = [], withoutRights = [] }: Extract<AppAccount, { ok: true }>): Said {
    const lacks = rightsLackingIn(open, granted)
    const closed = without.map((one) => `"${one}"`).join(', ')
    if (!lacks && closed !== '') {
      return saidNo({
        code: 'people_missing',
        message: way === 'service_account'
          ? `The service account works, but not in the name of ${closed}. ${app.name} has no such person or mailbox any more, or an administrator took them out.`
          : `The account works, but it does not get into ${closed}${withoutRights.length === 0 ? '' : ` with ${withoutRights.join(' and ')}`}. ${app.name} has no such mailbox any more, or an administrator has not given the right or not opened the mailbox to this account.`,
      })
    }
    const other = closedToSignIn(open)
    if (!lacks && other) {
      const more = other.names.length - MOST_NAMED
      return saidNo({
        code: 'not_with_this_sign_in',
        message: `The account works, but ${app.name} does not take a program with a secret for ${other.names.slice(0, MOST_NAMED).map((one) => `"${one}"`).join(', ')}${more > 0 ? ` and ${more} more` : ''}. They work with ${otherWays(app, other.at)}. Or take them out of the connection.`,
      })
    }
    if (way === 'none') return saidYes(`${app.name} tells everybody the same, so nobody has to give a right.`)
    if (granted === null) return isProgram(way) && open.acts_for && app.acts_for ? saidYes(`It gets into ${open.acts_for.length === 1 ? 'the mailbox' : `each of the ${open.acts_for.length} mailboxes`} of its settings. ${app.name} does not say what else a program may do.`) : notTested(`${app.name} does not say what the account may do.`, 'not_told')
    return lacks ? saidNo({ code: 'rights_missing', message: `The account works, but it lacks rights that the connection allows: ${lacks.rights.map(({ right }) => right).join(', ')}. An administrator of ${lacks.system} gives them here: ${lacks.page}` }) : saidYes('It may do everything that the connection allows.')
  }
}

/** The same connection with one of its two secrets alone. */
const onlyWith = ({ connectionOf }: HttpWayOptions, uses: 'new' | 'old'): HttpWayOptions['connectionOf'] => async (...of) => {
  const found = await connectionOf(...of)
  return found && { ...found, old: null, ...(uses === 'old' && found.old && { secret: found.old.value }) }
}
