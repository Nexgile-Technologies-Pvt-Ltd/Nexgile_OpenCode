/** Signed releases of the example "refund", for tests: with other files, another version, another key. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import { digestPackage, generateKeys, keySigner, packPackage, prepareRelease, signRelease, STATEMENT_TYPE, type Signer, type TrustedKey, withSignature } from '@nexgile/agent-spec/release'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { makeReport, type PartInput, type ReportInput, type TestReportFile, writeReport } from '@nexgile/agent-spec/test-report'

const EXAMPLES = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1')
const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** `name`: of a folder with an example. */
export function exampleFiles(name: string): Map<string, Uint8Array> {
  const folder = join(EXAMPLES, name)
  return new Map(readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(folder, path)).isFile()).map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, path)))]))
}
export const refundFiles = (): Map<string, Uint8Array> => exampleFiles('refund')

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

/** The name that was asked for, and what its maker called the model that answered. */
export type TestedWith = Record<string, string | { name: string; version: string }>

export interface TestReleaseOptions {
  /** Another package than the example of the format. */
  files?: ReadonlyMap<string, Uint8Array>
  version?: string
  /** Replaces a text that is there exactly once, by the path of its file. */
  change?: Record<string, [from: string, to: string] | null>
  add?: Record<string, string>
  /** Null: without a test report. Without this field, one in which each test passed three times. A function writes that one in another way. */
  report?: string | null | ((report: TestReportFile) => string)
  /** The model of each role in that report. */
  models?: TestedWith
  /** What else that report says. */
  tested?: Partial<Omit<ReportInput, 'package' | 'digest'>>
  signedAt?: Date
}

/**
 * When the tests in a made-up report ran: yesterday at nine, because a report counts for 90 days. It is the same time for a whole day, so that
 * the same release has the same bytes in every process of a test.
 */
export const TESTED = new Date(Math.floor(Date.now() / 86_400_000) * 86_400_000 - 15 * 3_600_000)

/** A report in which each test of the package passed three times, and for a team nobody asks how one agent does. Nobody has run them. */
export async function madeUpReport(files: ReadonlyMap<string, Uint8Array>, models: TestedWith = { main: 'made-up' }, more: Partial<Omit<ReportInput, 'package' | 'digest'>> = {}): Promise<Uint8Array> {
  const [read, digest] = [readPackage(files), await digestPackage(files)]
  if (!read.ok) throw new Error(`A release with mistakes has no made-up report. Give one, or null. Its mistakes: ${JSON.stringify(read.problems.slice(0, 5))}`)
  if (!digest.ok) throw new Error('A release without a digest has no made-up report. Give one, or null.')
  const pkg = read.package.model
  const at = more.madeAt ?? TESTED
  return writeReport(await makeReport({ package: pkg, digest: digest.digest, parts: [madeUpPart(pkg, models, at)], oneAgent: { outcome: 'not_possible', message: 'Made up for a test.' }, madeAt: at, madeBy: 'person:mia@acme.test', program: { name: 'made-up', version: '1' }, ...more }))
}

/** One part of such a report: `reserveFor` for a run with the reserve model. */
export const madeUpPart = (pkg: Pick<AgentPackage, 'tests'>, models: TestedWith, at: Date, more: Partial<PartInput> = {}): PartInput => ({
  models: Object.fromEntries(Object.entries(models).map(([role, one]) => [role, typeof one === 'string' ? { name: one, version: null } : one])),
  firstRunAt: at,
  lastRunAt: at,
  results: Object.keys(pkg.tests).flatMap((test) => [1, 2, 3].map(() => ({ test, result: 'passed' as const, failures: [], problem: null, costUsd: '0.01', ms: 900 }))),
  before: null,
  ...more,
})

/** One file, as `nexgile-agents sign` makes it. */
export async function testRelease(keys: TestKey | TestKey[], { files: of = refundFiles(), version = '1.0.0', change = {}, add = {}, report, models, tested, signedAt = new Date('2026-12-20T10:00:00Z') }: TestReleaseOptions = {}): Promise<Uint8Array> {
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
  const made = async () => await madeUpReport(files, models, tested)
  const tests = report === null ? null : report === undefined ? await made() : encoder.encode(typeof report === 'string' ? report : report(JSON.parse(decoder.decode(await made())) as TestReportFile))
  const signed = await signRelease({ files, ...(tests && { report: tests }), released_by: 'person:mia@acme.test', time: signedAt, signers: [keys].flat().map(({ signer }) => signer) })
  if (!signed.ok) throw new Error(JSON.stringify(signed.problems))
  return signed.archive
}

/**
 * A release of a program that is newer than this one: rightly signed, and its statement names another `format`, or one of its files has something
 * that this program does not know (`change`, as for `testRelease`).
 */
export async function releaseOfLater({ signer }: TestKey, { format, change = {} }: { format?: string; change?: Record<string, [from: string, to: string]> }): Promise<Uint8Array> {
  const files = refundFiles()
  const report = encoder.encode('{}')
  const prepared = await prepareRelease({ files, report, released_by: 'person:mia@acme.test' })
  for (const [path, [from, to]] of Object.entries(change)) files.set(path, encoder.encode(decoder.decode(files.get(path)).replace(from, () => to)))
  const digest = await digestPackage(files)
  if (!digest.ok) throw new Error(JSON.stringify(digest))
  if (!prepared.ok) throw new Error(JSON.stringify(prepared.problems))
  const envelope = JSON.parse(decoder.decode(prepared.envelope)) as { payload: string }
  const body = JSON.stringify({ ...JSON.parse(Buffer.from(envelope.payload, 'base64').toString()), digest: digest.digest, ...(format && { format }) })
  const signed = await withSignature(encoder.encode(JSON.stringify({ ...envelope, payload: Buffer.from(body).toString('base64') })), {
    public_key: signer.public_key,
    signature: await signer.sign(encoder.encode(`DSSEv1 ${STATEMENT_TYPE.length} ${STATEMENT_TYPE} ${encoder.encode(body).length} ${body}`)),
  })
  if (!signed.ok) throw new Error(signed.message)
  const packed = packPackage(files, { statement: signed.envelope, report })
  if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
  return packed.archive
}
