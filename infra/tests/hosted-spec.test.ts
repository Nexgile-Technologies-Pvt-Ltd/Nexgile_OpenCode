/**
 * What the platform sends to the machine of a hosted Runtime (RDY-6; `specOf` in apps/platform-api) is what the machine takes (`Spec` in apps/agent-runtime), and what a customer allows it to reach is what its
 * gateway reads (`parseAllowEntry` in apps/cloud-runner). Neither of the three programs may import another one, so this holds them together.
 */
import { describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { AREA_FEATURES } from '../../apps/agent-runtime/src/features.ts'
import { CHECK_AREA, hostedSettings, SECRET_NAME, Spec } from '../../apps/agent-runtime/src/hosted/settings.ts'
import { parseAllowEntry } from '../../apps/cloud-runner/src/egress-allow-list.ts'
import { readAddress } from '../../apps/platform-api/src/studio/hosted/real/addresses.ts'
import { newSecrets, withNewKey } from '../../apps/platform-api/src/studio/hosted/real/keys.ts'
import { areaIdOf, firstSettings, HOSTED_FEATURES, specOf } from '../../apps/platform-api/src/studio/hosted/real/spec.ts'
import { StudioHostedSecretName } from '../../packages/platform-client/src/index.ts'

const HERE = { folder: '/data', port: 8080, databaseUrl: 'postgres://a:b@127.0.0.1:5432/x', ownerUrl: 'postgres://o:b@127.0.0.1:5432/x', objectsFolder: '/data/objects' }
const PUBLIC_KEY = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }) as string
const at = new Date('2027-01-04T08:00:00Z')
const REGION = { buckets: { address: 'https://s3.eu.example.net', region: 'eu-west', access: { accessKeyId: 'admin', secretAccessKey: 'x' }, usersAddress: 'https://iam.eu.example.net' } }
const signIn = { issuer: 'https://login.acme.test', clientId: 'agents', hasSecret: true, groupsClaim: 'groups', hosts: ['login.acme.test'], scopes: ['openid', 'groups'], askedAt: null }
const row = (settings: string, more: object = {}) => ({ id: '01a2273d-97a2-7000-9e62-918f72541c91', generation: 3, signIn, settings, trusted: [{ name: 'Builds', publicKey: PUBLIC_KEY }], ...more })
const of = { address: 'https://abc.eu.hosted.example.com', isPaused: false, region: REGION, studioAddress: 'https://app.example.com', code: 'a-code' }

describe('what the machine is told', () => {
  test('is taken as it is sent, in each state of a Runtime', () => {
    const settings = firstSettings({ area: { name: 'Süd: "Service"', timeZone: 'Europe/Berlin' }, administrators: { groups: ['agents-admins', 'IT: "Leads"'], people: ['olivia@acme.test'] } })
    const full = { ...withNewKey(newSecrets(at), at), bucket: { accessKeyId: 'id', secretAccessKey: 'key' }, signIn: 'secret', settings: { ERP_KEY: 'x' } }
    for (const spec of [specOf(row(settings), full, of), specOf(row(settings, { signIn: null }), newSecrets(at), { ...of, region: { buckets: null }, code: null, isPaused: true }), specOf(row(settings, { signIn: { ...signIn, scopes: null } }), full, of)]) {
      expect(Spec.parse(JSON.parse(JSON.stringify(spec)))).toEqual(spec)
    }
  })

  test('begins with the first settings of an order, whatever somebody calls their area', () => {
    for (const name of ['Service', 'Süd: "Service"', '# not a comment', '{ x: y }', '北京', 'a\u2028b', '&anchor *alias', 'Größe 2'.repeat(4), '123']) {
      const settings = firstSettings({ area: { name, timeZone: 'Europe/Berlin' }, administrators: { groups: ['agents-admins'], people: ['olivia@acme.test'] } })
      const spec = Spec.parse(specOf(row(settings), { ...newSecrets(at), signIn: 'secret', bucket: { accessKeyId: 'id', secretAccessKey: 'key' } }, of))
      const { settings: read } = hostedSettings(spec, HERE)
      // the one in which Nexgile looks whether the Runtime works stands last
      expect(read.areas.map(({ id, name }) => [id, name])).toEqual([[areaIdOf(name), name], [CHECK_AREA, 'Does this Runtime work? (Nexgile)']])
      expect(read.areas[0]!.features).toEqual([...HOSTED_FEATURES])
      // whoever administers it can also install the first release, and confirm there a new key of the organisation
      const who = { groups: ['agents-admins'], people: ['olivia@acme.test'] }
      expect(read.areas[0]!.roles).toMatchObject({ administrator: who, operator: who })
      expect(read.studio).toMatchObject({ onPages: true })
    }
  })

  test('names parts of an area that there are', () => {
    for (const one of HOSTED_FEATURES) expect(AREA_FEATURES as readonly string[]).toContain(one)
  })

  test('has secrets with names that both take', () => {
    for (const name of ['ERP_KEY', 'A', 'A1_', 'erp', '1A', 'NEXGILE_KEY', 'A'.repeat(64), 'A'.repeat(65), 'A-B', '']) expect([name, StudioHostedSecretName.safeParse(name).success]).toEqual([name, SECRET_NAME.test(name)])
  })
})

test('an address that a customer allows is one that the gateway reads in the same way', () => {
  for (const text of ['crm.example.com', '*.example.com', 'db.example.com:5432', 'https://CRM.Example.com/', 'münchen.example', 'sap_prod.acme.test', 'a.b.c.example.co.uk']) {
    const read = readAddress(text)
    expect([text, 'address' in read]).toEqual([text, true])
    const entry = parseAllowEntry((read as { address: string }).address)
    expect([text, 'problem' in entry]).toEqual([text, false])
  }
  // and nothing that the gateway would read as something else
  for (const text of ['10.0.0.1', '169.254.169.254', '[::1]', '0x7f.1', '2130706433', '*', '*.', '*.com', '*.co.uk', 'localhost', 'a..b', '-a.test', 'a.test/x', 'a.test:0', 'a.test:99999', 'user@a.test', 'a.test,b.test', 'a.test b.test', 'a.test\nb.test']) expect([text, 'problem' in readAddress(text)]).toEqual([text, true])
})
