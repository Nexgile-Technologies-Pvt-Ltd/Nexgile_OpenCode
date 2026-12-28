/** The test of a connection to ServiceNow (CNX-1, #2009): what every read needs, which is the list of the columns. */
import { type ConnectionTest, notAsked, saidNo, saidYes, type TestAsked } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { HttpWay, type HttpWayOptions } from '../http/way.ts'
import { aboutSignIn, oldOf, orFailure, signInAt, TEST_MS, testOverHttp } from '../test-over-http.ts'
import { Instance } from './instance.ts'
import { ServiceNowSettingsSchema } from './settings.ts'

const COLUMNS = 'sys_dictionary'

export async function testServiceNow(options: HttpWayOptions, { signal, ...asked }: TestAsked): Promise<ConnectionTest> {
  const way = new HttpWay(ServiceNowSettingsSchema, options)
  const known = await orFailure(way.lookedUp({ ...asked, forPerson: null }))
  if (known instanceof CallFailure) return notAsked(known)
  const { settings } = known
  return testOverHttp({
    system: `the system "${asked.connection}"`,
    address: `${settings.url.replace(/\/+$/, '')}/api/now/table/${COLUMNS}?sysparm_limit=1&sysparm_fields=element`,
    fetch: options.fetch ?? globalThis.fetch,
    async look(uses, door) {
      let isReadable = false
      const outcome = await way.run('read', { ...asked, forPerson: 'person' in settings.sign_in ? asked.forPerson : null, uses, timeoutMs: TEST_MS }, async (system) => {
        const { records, at } = await new Instance(system).page(COLUMNS, 'name=task^elementISNOTEMPTY', { columns: ['element'], isShown: false }, { limit: 1, offset: 0 })
        isReadable = records.some(({ stored }) => stored.element !== undefined)
        return { kind: 'done', output: null, at: at.toISOString(), version: null, more: false, notes: [] }
      }, signal)
      const failure = outcome.kind === 'done' ? null : outcome
      const canRead = failure ?? (isReadable ? null : { code: 'no_dictionary', message: `The account may not read which tables and columns there are ("sys_db_object" and "${COLUMNS}"), and every read needs them. An administrator of ServiceNow gives it that right.` })
      return (failure && aboutSignIn(failure)) ?? { signIn: signInAt(door, { isIn: failure === null }), canRead: canRead ? saidNo(canRead) : saidYes('It can read which tables and columns there are, which every read needs.') }
    },
    lacksPerson: 'person' in settings.sign_in && asked.forPerson === null,
    old: () => oldOf(way.lookedUp(asked)),
  }, signal)
}
