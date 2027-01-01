/**
 * CTL-10 (#2390): nothing of platform-api calls an address without saying to whom, so that an installation can close it (outgoing.ts, gate.ts). A file that calls
 * is found by its text, and has to name a kind, or to stand in `INSIDE` with the reason why its call does not leave the installation.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { OUTGOING_KINDS, type OutgoingKind } from '@nexgile/platform-client'
import type { PlatformConfig } from '../../../config.ts'
import { fetchOut, isClosed, leave, OutgoingClosed, setClosed } from '../gate.ts'
import { closedKinds } from '../installation.ts'
import { OUTGOING, SWITCHED } from '../outgoing.ts'
import { NO_INSTALLATION, OUR_UPDATES_URL, parseInstallation } from '../settings.ts'

const SRC = join(import.meta.dir, '..', '..', '..')
afterEach(() => setClosed([]))

const OWN_CLOUD = 'the storage, the keys or the machines of this installation, at the address of its settings'
const OWN_PROGRAM = 'another program of this installation, at the address of its settings'
const MADE_UP = 'a made-up service on the machine of a developer; the configuration refuses its address everywhere else'
const GIVEN = 'the fetch of `packagesEnv` (env.ts), which names the kind'
const INSIDE: Readonly<Record<string, string>> = {
  'code-index/hosted/search/copies.ts': OWN_PROGRAM,
  'data-connections/own-sign-in.ts': 'the way of the connection (data-connections/line.ts), which names the kind',
  'incidents/development.ts': MADE_UP,
  'knowledge/connections/development.ts': MADE_UP,
  'knowledge/embed/service.ts': OWN_PROGRAM,
  'knowledge/extractor.ts': OWN_PROGRAM,
  'knowledge/recordings/transcriber.ts': OWN_PROGRAM,
  'modules/ai-settings/made-up-model.ts': MADE_UP,
  'modules/computers/hub.ts': OWN_PROGRAM,
  'modules/gateway/upstream.ts': OWN_CLOUD,
  'modules/keys/kms-http.ts': OWN_CLOUD,
  'modules/keys/oci-vault.ts': OWN_CLOUD,
  'modules/own-machines/peers.ts': OWN_PROGRAM,
  'modules/person-sources/development.ts': MADE_UP,
  'modules/person-sources/slack.ts': 'the fetch that `safeFetch` is given (knowledge/systems/oauth.ts), so it was let out already',
  'modules/previews/door.ts': OWN_CLOUD,
  'modules/previews/socket.ts': OWN_CLOUD,
  'modules/runners/provider-contract.ts': OWN_CLOUD,
  'modules/runners/providers/fly-machines-host.ts': OWN_CLOUD,
  'modules/runners/providers/kubernetes-host.ts': OWN_CLOUD,
  'modules/runners/readiness.ts': OWN_CLOUD,
  'modules/storage/azure-blob-store.ts': OWN_CLOUD,
  'modules/storage/bucket-check-azure.ts': OWN_CLOUD,
  'modules/storage/bucket-check-oci.ts': OWN_CLOUD,
  'modules/storage/bucket-check.ts': OWN_CLOUD,
  'modules/storage/gcs-store.ts': OWN_CLOUD,
  'modules/storage/s3-store.ts': OWN_CLOUD,
  'modules/storage/store-contract.ts': OWN_CLOUD,
  'modules/tunnels/line.ts': OWN_CLOUD,
  'security/packages/advisories.ts': GIVEN,
  'studio/hosted/call.ts': OWN_CLOUD,
  'studio/hosted/door.ts': OWN_CLOUD,
  'studio/hosted/real/buckets.ts': OWN_CLOUD,
  'studio/hosted/real/call.ts': OWN_CLOUD,
  'studio/hosted/real/copies/place.ts': OWN_CLOUD,
  'studio/hosted/real/door.ts': OWN_CLOUD,
}
const ITSELF = new Set(['http/safe-fetch.ts', 'modules/installation/gate.ts'])

/** A call of its own: `fetch(`, a `fetch` that is handed on, a socket, or a library that opens one. */
const CALLS = [/(?:\bawait|\breturn|=>|[(!,?:])\s*fetch\(/, /\bnew WebSocket\(/, /(?:\?\?|[=:]\s)\s*(?:globalThis\.)?fetch\b(?!\()/, /\bfetchOut\(/, /\bsafeFetch\(/, /\bcreateTransport\(/, /\bnew OtlpExporter\(/, /\btls\.connect\(|\bnet\.connect\(|\bBun\.connect\(/]
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/^import [^\n]*$/gm, '')
/** `typeof fetch`, `fetch?: …` and the name of a field are no calls. */
const isCalling = (text: string) => CALLS.some((one) => one.test(text.replace(/typeof (?:globalThis\.)?fetch\b/g, 'F')))

const namedIn = (text: string): string[] =>
  [...text.matchAll(/\bout: '([a-z_]+)'|\b(?:fetchOut|leave|isClosed)\('([a-z_]+)'/g)].map((found) => (found[1] ?? found[2])!)

const files = (await Promise.all(
  [...new Bun.Glob('**/*.ts').scanSync(SRC)].filter((file) => !/__tests__|\.test\.|\.integration\./.test(file)).map(async (file) => ({ file, text: code(await Bun.file(join(SRC, file)).text()) })),
)).filter(({ file, text }) => !ITSELF.has(file) && isCalling(text))

describe('every call says to whom it goes', () => {
  test('a file that calls names a kind, or says why it stays inside', () => {
    expect(files.length).toBeGreaterThan(60)
    expect(files.filter(({ file, text }) => namedIn(text).length === 0 && !INSIDE[file]).map(({ file }) => file)).toEqual([])
  })

  test('nothing stands in INSIDE that calls no more, and the kinds are those of the list', () => {
    const calling = new Set(files.map(({ file }) => file))
    expect(Object.keys(INSIDE).filter((file) => !calling.has(file))).toEqual([])
    expect(files.flatMap(({ text }) => namedIn(text)).filter((kind) => !(OUTGOING_KINDS as readonly string[]).includes(kind))).toEqual([])
  })

  test('each kind of the platform is called somewhere', () => {
    const named = new Set(files.flatMap(({ text }) => namedIn(text)))
    expect(OUTGOING_KINDS.filter((kind) => OUTGOING[kind].from.includes('platform') && kind !== 'own_cloud' && !named.has(kind))).toEqual([])
  })

  test('a file with a call and no kind is found', () => {
    for (const text of ["await fetch('https://x.test')", 'const send = o.fetch ?? fetch', 'new WebSocket(url)', 'nodemailer.createTransport({})']) expect([text, isCalling(text), namedIn(text)]).toEqual([text, true, []])
    for (const text of ['fetch?: typeof fetch', 'const fetched = 1', 'prefetch(x)', 'o.fetch = undefined']) expect([text, isCalling(text)]).toEqual([text, false])
  })
})

describe('the gate', () => {
  test('refuses each kind that is closed, and no other', async () => {
    const send = fetchOut('chat', async () => new Response('ok'))
    expect(await (await send('https://chat.test')).text()).toBe('ok')
    setClosed(['chat'])
    const refused = send('https://chat.test')
    await expect(refused).rejects.toBeInstanceOf(OutgoingClosed)
    expect(() => leave('mail')).not.toThrow()
    expect([isClosed('chat'), isClosed('mail')]).toEqual([true, false])
  })

  test('where several organisations share the product only the setting closes; in an installation of its own our services are off at first', () => {
    const config = (singleOrg: boolean, closed: OutgoingKind[] = [], provider = 'smtp') => ({ singleOrg, installation: { ...NO_INSTALLATION, closed }, email: { provider } as PlatformConfig['email'] })
    expect(closedKinds(config(false), null)).toEqual([])
    expect(closedKinds(config(false, ['mail']), [{ kind: 'chat', isOn: false }])).toEqual(['mail'])
    expect(closedKinds(config(true), [])).toEqual(['updates', 'error_reports'])
    expect(closedKinds(config(true, ['push']), [{ kind: 'updates', isOn: true }, { kind: 'push', isOn: true }, { kind: 'chat', isOn: false }, { kind: 'sign_in', isOn: false }])).toEqual(['error_reports', 'push', 'chat'])
    expect(closedKinds(config(true), null)).toEqual([...SWITCHED])
    expect(closedKinds(config(true, [], 'none'), [{ kind: 'mail', isOn: true }])).toEqual(['updates', 'error_reports', 'mail'])
    expect(SWITCHED).not.toContain('sign_in')
  })
})

describe('the settings', () => {
  const read = (e: Parameters<typeof parseInstallation>[0], all: Record<string, string> = {}) => {
    const problems: string[] = []
    return { config: parseInstallation(e, all, SWITCHED, false, problems), problems }
  }

  test('names of the list alone, an https address, the name of a version', () => {
    expect(read({})).toEqual({ config: { ...NO_INSTALLATION, updatesUrl: OUR_UPDATES_URL }, problems: [] })
    expect(read({ PLATFORM_UPDATES_URL: ' ' })).toEqual({ config: NO_INSTALLATION, problems: [] })
    expect(read({ PLATFORM_OUTGOING_OFF: ' mail, updates ,mail', PLATFORM_UPDATES_URL: 'https://updates.test/list.json', PLATFORM_INSTALLED_VERSION: '2027.1.0' }).config).toMatchObject({ closed: ['mail', 'updates'], updatesUrl: 'https://updates.test/list.json', version: '2027.1.0' })
    for (const [e, name] of [[{ PLATFORM_OUTGOING_OFF: 'mail,sign_in' }, 'sign_in'], [{ PLATFORM_UPDATES_URL: 'http://updates.test/' }, 'PLATFORM_UPDATES_URL'], [{ PLATFORM_UPDATES_URL: 'https://a:b@updates.test/' }, 'PLATFORM_UPDATES_URL'], [{ PLATFORM_INSTALLED_VERSION: '5.8' }, 'PLATFORM_INSTALLED_VERSION']] as const) {
      expect([name, read(e).problems.length, read(e).problems[0]?.includes(name)]).toEqual([name, 1, true])
    }
  })

  test('of the address for error reports only its place is kept, never its key', () => {
    const { config } = read({}, { SENTRY_DSN: 'https://0123secret@errors.test/12', OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector.test:4318/v1', NEXGILE_OTEL_ENABLED: '1' })
    expect(config).toMatchObject({ errorReportsUrl: 'https://errors.test', telemetryUrl: 'http://collector.test:4318' })
    expect(read({}, { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector.test:4318' }).config.telemetryUrl).toBeNull()
  })
})
