/** The world of the tests of the allowed addresses (CTL-4): two organisations, the switch, and a request from an address. */
import type { CallerGroup, SetAddressListBody } from '@nexgile/platform-client'
import { HOME, OFFICE } from '../../../../test/helpers/address-list.ts'
import { mintToken } from '../../../../test/helpers/api-tokens.ts'
import { type Answer, type OrgsWorld, orgsWorld, type Person, type TwoOrgContext, twoOrgs, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import type { PlatformConfig } from '../../../config.ts'
import type { FlagRules } from '../../../flags/flags.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { changeFlag } from '../../../flags/store.ts'
import type { EmailMessage } from '../../../notifications/email/provider.ts'
import { ADDRESS_LISTS_FLAG } from '../address-lists.ts'

export { HOME, OFFICE }
export const OFFICE_RANGE = { range: '198.51.100.0/24', name: 'Office', for: ['people', 'tokens', 'service_tokens'] as CallerGroup[] }

export interface AddressWorld {
  w: OrgsWorld
  ctx: TwoOrgContext
  app: WorldApp
  mail: EmailMessage[]
  /** What the email provider does next. */
  provider: { fails: Error | null }
  /** A request of a person from an address. */
  from(ip: string, who: Pick<Person, 'cookie' | 'csrfToken'> | null, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Answer>
  /** Saves the list of A as its Owner, from the office, whatever it was before. */
  save(over?: Partial<SetAddressListBody>, who?: Person): Promise<Answer>
  /** Another copy of the service on the same database. */
  copy(o?: { config?: Partial<PlatformConfig>; deps?: Partial<AppDeps>; routes?: Record<string, unknown> }): Promise<WorldApp>
  token(who: Person, scopes?: string[], service?: 'admin' | 'editor' | 'viewer'): ReturnType<typeof mintToken>
  close(): Promise<void>
}

export const listOf = (orgId: string): string => `/api/v1/orgs/${orgId}/address-list`

export const setSwitch = (w: OrgsWorld, rules: FlagRules) =>
  changeFlag(w.t.db, ADDRESS_LISTS_FLAG, () => rules, { audit: createAuditSink({ db: w.t.db, env: 'test' }), operator: 'operator@nexgile.test', reason: 'integration test' })

export async function addressWorld(tag: string, config: Partial<PlatformConfig> = {}): Promise<AddressWorld> {
  const w = await orgsWorld({ config })
  const ctx = await twoOrgs(w, tag)
  await setSwitch(w, { enabled: true, percent: 0, allowOrgs: [ctx.orgA.id, ctx.orgB.id] })
  const mail: EmailMessage[] = []
  const provider: { fails: Error | null } = { fails: null }
  const copies: WorldApp[] = []
  const copy: AddressWorld['copy'] = async (o = {}) => {
    const app = w.app({
      ...o,
      config: { ...config, ...o.config },
      deps: {
        emailProvider: {
          name: 'fake',
          async send(message: EmailMessage) {
            if (provider.fails) throw provider.fails
            mail.push(message)
            return { providerMessageId: 'fake' }
          },
        },
        ...o.deps,
      },
    })
    await app.deps.flags.refresh()
    await app.deps.addressLists.start()
    copies.push(app)
    return app
  }
  const app = await copy()
  const from: AddressWorld['from'] = (ip, who, method, path, body, headers = {}) => app.call(who, method, path, body, { 'x-test-ip': ip, ...headers })
  return {
    w, ctx, app, mail, provider, from, copy,
    async save(over = {}, who = ctx.members.A.owner) {
      const { version } = (await from(OFFICE, who, 'GET', listOf(ctx.orgA.id))).body as { version: number }
      const answer = await from(OFFICE, who, 'PUT', listOf(ctx.orgA.id), { version, mode: 'on', entries: [OFFICE_RANGE], anywhere: [], ask: 'Ask the IT desk, phone 4711.', ...over })
      if (answer.status === 429) throw new Error(`The list was not saved: ${answer.text}`)
      await app.deps.addressLists.reread()
      return answer
    },
    token: (who, scopes = ['org:read'], service) => mintToken(w, ctx.orgA.id, who, scopes, service ? { service } : {}),
    async close() {
      for (const one of copies) await one.deps.addressLists.stop()
      await w.close()
    },
  }
}
