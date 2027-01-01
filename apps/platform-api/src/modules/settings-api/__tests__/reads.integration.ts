/** Every kind of setting is read by a token, of a person and of the organisation (CLI-10), against PostgreSQL. */
import { expect, test } from 'bun:test'
import { SETTINGS_KIND_NAMES } from '@nexgile/platform-client'
import { thereFor } from './outside.ts'
import { A, app, ask, ctx, EVERYTHING, every, everything, openSettingsWorld, read, token, tryChange, w } from './settings-world.ts'

openSettingsWorld()

test('every kind can be read by a token of an owner, and by one of the organisation', async () => {
  const [mine, ours] = [await token(ctx.members.A.owner, EVERYTHING), await token(ctx.members.A.owner, EVERYTHING, { role: 'admin' })]
  const problems: string[] = []
  for (const who of [mine, ours]) {
    for (const kind of SETTINGS_KIND_NAMES) {
      try {
        await every(who, kind)
      } catch (err) {
        problems.push(`${who === mine ? 'person' : 'service'} ${kind}: ${(err as Error).message.slice(0, 400)}`)
      }
    }
  }
  // a token of the organisation is an admin at most, and how people sign in through the company is an owner's
  expect(problems.map((p) => [p.split(':')[0], p.includes('"right":"org.sso.manage"')])).toEqual([['service company-domain', true], ['service single-sign-on', true]])
}, 120_000)

test('the sign-in through the company can be read and not set, without the text that proves a domain and without what a test said about a person', async () => {
  const [who, owner] = [await everything(), await app.signIn(ctx.members.A.owner.email)]
  const made = await app.call(owner, 'POST', `/api/v1/orgs/${A()}/domains`, { domain: `read-${Date.now().toString(36)}.a.test` })
  expect(made.status).toBe(201)
  const { providerId } = await thereFor('sso.providers.get')
  const test = { at: new Date(w.clock.now).toISOString(), outcome: 'succeeded', reason: null, attributes: { email: 'who-tried-it@acme.test' } }
  await w.t.admin`update org_identity_providers set last_test = ${JSON.stringify(test)}::text::jsonb, last_test_expires_at = ${new Date(w.clock.now + 600_000)} where id = ${providerId!}`

  const is = await read(who, 'single-sign-on')
  expect(is.value).toEqual({})
  const { domains, providers } = is.about as { domains: unknown[]; providers: { displayName: string }[] }
  expect(domains).toContainEqual({ domain: made.body.domain, state: 'pending', verifiedAt: null, missingSince: null })
  const provider = await app.call(owner, 'GET', `/api/v1/orgs/${A()}/sso/providers/${providerId}`)
  expect(provider.body.lastTest.attributes).toEqual(test.attributes)
  const { displayName, kind, state, oidc } = provider.body
  expect(providers.find((p) => p.displayName === displayName)).toMatchObject({ kind, state, oidc: { issuer: oidc.issuer, clientId: oidc.clientId } })
  const said = JSON.stringify(is)
  expect([made.body.record.value, 'who-tried-it@acme.test'].filter((text) => said.includes(text))).toEqual([])

  expect((await tryChange(who, 'single-sign-on', 'org', {})).status).toBe(405)
  const { not } = (await ask(who, 'GET', '')).body as { not: { name: string; readAs: string | null }[] }
  expect(not.filter((n) => n.readAs !== null).map((n) => [n.name, n.readAs])).toEqual([['Single sign-on, the domains of the organisation and the link to its directory', 'single-sign-on']])
})
