/** Who has signed the certificate of a server of the company (`ca`): for which hosts it counts, and what the settings say when it cannot count at all. */
import { expect, test } from 'bun:test'
import { trusting } from '../../http/sign-ins/certificate.ts'
import { trustOf } from '../../sign-in.ts'
import { appSettingsProblem, openApp } from '../settings.ts'

const CA = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----'
const n8n = (more: object = {}, fields: Record<string, string> = { host: 'flows.acme.example' }) => ({ app: 'n8n', sign_in: 'key', fields, ...more })

/** Which of these addresses are asked with the authority of the connection. */
async function withIt(settings: object, addresses: string[]): Promise<boolean[]> {
  const seen: boolean[] = []
  const fetch = trusting(async (_, init) => (seen.push((init as { tls?: { ca?: string } } | undefined)?.tls?.ca === CA), new Response()), trustOf(settings as never)!)
  for (const address of addresses) await fetch(address, {})
  return seen
}

test('it counts for each host that a field names, and for no other one', async () => {
  const hosts = ['https://flows.acme.example/api/v1/workflows', 'https://hooks.acme.example:8443/webhook/a', 'https://n8n.io/', 'https://flows.acme.example.evil.test/']
  expect(await withIt(n8n({ ca: CA }, { host: 'flows.acme.example/n8n', webhooks: 'hooks.acme.example:8443' }), hosts)).toEqual([true, true, false, false])
  expect(await withIt(n8n({}, { host: 'flows.acme.example', webhooks: 'hooks.acme.example:8443' }), hosts)).toEqual([false, false, false, false])
  expect(await withIt({ app: 'github', sign_in: 'key', ca: CA, fields: { host: 'git.acme.example' } }, ['https://git.acme.example/api/v3/user', 'https://api.github.com/user'])).toEqual([true, false])
  // of a system without a description, the host of its address
  expect(await withIt({ url: 'https://ledger.acme.example/v1', ca: CA }, ['https://ledger.acme.example/v1/a', 'https://sign-in.acme.example/token'])).toEqual([true, false])
})

test('where people agree on the server itself, the service for their access is behind the same certificate', async () => {
  const settings = { app: 'github', sign_in: { person: { client_id: 'c' } }, ca: CA, fields: { host: 'git.acme.example' } }
  const { sign_in } = openApp(settings)!
  expect(await withIt(settings, [(sign_in as { person: { token_url: string } }).person.token_url])).toEqual([true])
})

test('it is refused where no server of the company is meant, and when it is no certificate', () => {
  expect(appSettingsProblem(n8n({ ca: CA }))).toBeNull()
  expect(appSettingsProblem(n8n({ ca: 'MIIB' }))).toStartWith('"ca": Paste the certificate of the authority as PEM.')
  expect(appSettingsProblem({ app: 'github', sign_in: 'key', ca: CA })).toBe('"ca": is for a server of the company, and "fields.host" names none.')
  expect(appSettingsProblem({ app: 'todoist', sign_in: 'key', ca: CA })).toBe('"ca": Todoist runs at its maker and not on a server of the company, so there is no certificate of the company to name here.')
  // a system that only its maker runs says nothing of "ca" when its certificate is not trusted
  expect([openApp({ app: 'todoist', sign_in: 'key' })!.trusted_at, openApp(n8n())!.trusted_at]).toEqual([[], ['flows.acme.example']])
})
