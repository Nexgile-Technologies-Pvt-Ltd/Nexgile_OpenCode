/** Signed releases of the example "refund", for tests: with other files, another version, another key. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { generateKeys, keySigner, packPackage, prepareRelease, signRelease, STATEMENT_TYPE, type Signer, type TrustedKey, withSignature } from '@nexgile/agent-spec/release'

const FOLDER = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/refund')
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export const refundFiles = (): Map<string, Uint8Array> =>
  new Map(readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(FOLDER, path)).isFile()).map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, path)))]))

export interface TestKey {
  signer: Signer
  trust: TrustedKey
}

export async function testKey(name = 'Finance', more: Partial<TrustedKey> = {}): Promise<TestKey> {
  const { public_key, private_key } = await generateKeys()
  const key = await keySigner(private_key)
  if (!key.ok) throw new Error(key.message)
  return { signer: key.signer, trust: { name, public_key, state: 'active', ...more } }
}

export interface TestReleaseOptions {
  /** Another package than the example of the format. */
  files?: ReadonlyMap<string, Uint8Array>
  version?: string
  /** Replaces a text that is there exactly once, by the path of its file. */
  change?: Record<string, [from: string, to: string] | null>
  add?: Record<string, string>
  /** Null: without a test report. */
  report?: string | null
}

/** One file, as `nexgile-agents sign` makes it. */
export async function testRelease(keys: TestKey | TestKey[], { files: of = refundFiles(), version = '1.0.0', change = {}, add = {}, report = '{"passed":true}' }: TestReleaseOptions = {}): Promise<Uint8Array> {
  const files = new Map(of)
  const replace = (path: string, from: string | RegExp, to: string) => {
    const text = decoder.decode(files.get(path))
    if (text.split(from).length !== 2) throw new Error(`${path} does not hold ${String(from)} once`)
    files.set(path, encoder.encode(text.replace(from, () => to)))
  }
  replace('agent-package.yaml', /^version: .*$/m, `version: "${version}"`)
  for (const [path, what] of Object.entries(change)) {
    if (what === null) files.delete(path)
    else replace(path, ...what)
  }
  for (const [path, text] of Object.entries(add)) files.set(path, encoder.encode(text))
  const signed = await signRelease({ files, ...(report === null ? {} : { report: encoder.encode(report) }), released_by: 'person:mia@acme.test', time: new Date('2026-12-20T10:00:00Z'), signers: [keys].flat().map(({ signer }) => signer) })
  if (!signed.ok) throw new Error(JSON.stringify(signed.problems))
  return signed.archive
}

/** A release of a program that is newer than this one: rightly signed, and its statement names another format. */
export async function releaseOfFormat({ signer }: TestKey, format: string): Promise<Uint8Array> {
  const files = refundFiles()
  const report = encoder.encode('{}')
  const prepared = await prepareRelease({ files, report, released_by: 'person:mia@acme.test' })
  if (!prepared.ok) throw new Error(JSON.stringify(prepared.problems))
  const envelope = JSON.parse(decoder.decode(prepared.envelope)) as { payload: string }
  const body = JSON.stringify({ ...JSON.parse(Buffer.from(envelope.payload, 'base64').toString()), format })
  const signed = await withSignature(encoder.encode(JSON.stringify({ ...envelope, payload: Buffer.from(body).toString('base64') })), {
    public_key: signer.public_key,
    signature: await signer.sign(encoder.encode(`DSSEv1 ${STATEMENT_TYPE.length} ${STATEMENT_TYPE} ${encoder.encode(body).length} ${body}`)),
  })
  if (!signed.ok) throw new Error(signed.message)
  const packed = packPackage(files, { statement: signed.envelope, report })
  if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
  return packed.archive
}
