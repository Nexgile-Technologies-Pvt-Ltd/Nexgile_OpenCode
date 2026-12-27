/** Projects of the scenarios on their way to a release: the map approved, a test report, the second person, the signature. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { StudioRelease, StudioReleaseDetails, StudioReleasePage, StudioSigning, StudioTestReport } from '@nexgile/platform-client'
import { keySigner } from '@nexgile/agent-spec/release'
import { reportOf, type ReportOptions } from '../../apps/platform-api/src/studio/releases/__tests__/releases-world.ts'
import { Person, WEB, type Answer } from './people.ts'
import { must, short } from './scenario.ts'
import { packageOf } from './shelf.ts'
import { at, atTheEnd, fixture, project, ROOT, save, studio, type TextFile } from './studio.ts'

export const HEAD = 'agent-package.yaml', FLOW = 'workflows/refund.yaml'

/** Approving and signing need a sign-in that is at most 15 minutes old, so these people have a session of their own. */
const signedIn = new Map<string, { person: Promise<Person>; since: number }>()
export function justNow(email: string): Promise<Person> {
  const known = signedIn.get(email)
  if (known && Date.now() - known.since < 10 * 60_000) return known.person
  const person = new Person(email).signIn()
  signedIn.set(email, { person, since: Date.now() })
  return person
}
export const writer = () => justNow('editor@acme.test')
export const second = () => justNow('admin@acme.test')
export const boss = () => justNow('owner@acme.test')

/** One after the other: what the whole organisation has once, its key and the age of its reports, belongs to one scenario at a time. */
let last: Promise<unknown> = Promise.resolve()
export function alone<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work, work)
  last = mine.catch(() => {})
  return mine
}

let names = 0
/** The files under a name that no other project has, so that nothing here depends on the releases of others. */
export function named(files: readonly TextFile[], name = `scenario-${Date.now().toString(36)}-${process.pid}-${++names}`): TextFile[] {
  return files.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace(/^name: .*$/m, `name: ${name}`) } : file))
}
export const numbered = (files: readonly TextFile[], version: string): TextFile[] =>
  files.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace(/^version: .*$/m, `version: "${version}"`) } : file))
export const small = () => named(fixture('refund'))

export async function newest(id: string): Promise<{ version: number; files: TextFile[] }> {
  const by = await boss()
  const { version } = await by.take(await at(id))
  const { files } = await by.take<{ files: TextFile[] }>(await at(id, `/versions/${version}/package`))
  return { version, files: files.map(({ path, content }) => ({ path, content })) }
}

/** Everybody who has to says yes to each entry of the map. */
export async function approveMap(id: string): Promise<void> {
  const { entries } = await (await boss()).take<{ entries: Array<{ kind: string; id: string }> }>(await at(id, '/map'))
  for (const entry of entries) {
    for (const by of [await second(), await boss()]) {
      const path = await at(id, `/map/entries/${entry.kind}/${entry.id}`)
      const now = await by.take(path)
      if (now.state !== 'approved' && now.approvals.given.length < now.approvals.needed) await by.take(path, { method: 'POST', body: { decision: 'approve', seen: now.digest, revision: now.revision } })
    }
  }
}

const published = new Set<string>()
/** A project cannot be deleted while a release of it is out. */
atTheEnd(async () => {
  const by = await justNow('owner@acme.test')
  await Promise.all([...published].map(async (path) => by.ask(`${path}/take-back`, { method: 'POST', body: { words: 'The scenario is over.' } })))
  published.clear()
})

export const step = async (who: Person | Promise<Person>, method: string, id: string, rest: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> =>
  (await who).ask(await at(id, rest), { method, headers, ...(body !== undefined && { body }) })
const ok = async <T>(asked: Promise<Answer>, what: string): Promise<T> => {
  const { status, text, body } = await asked
  must(status >= 200 && status < 300, `${what} answered ${status} ${short(text)}`)
  return body as T
}

export const base64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString('base64')
/** The file that the kit writes, as if each test had run three times. No model was asked. */
export const madeUpReport = async (files: readonly TextFile[], options: ReportOptions = {}): Promise<Uint8Array> => reportOf(new Map(packageOf(files)), { at: new Date(Date.now() - 3_600_000), ...options })
export const sendReport = async (id: string, report: Uint8Array | string, who: Person | Promise<Person> = writer()): Promise<Answer<StudioTestReport>> => step(who, 'POST', id, '/test-reports', { content: base64(report) })
export const addReport = async (id: string, options: ReportOptions = {}): Promise<StudioTestReport> => ok(sendReport(id, await madeUpReport((await newest(id)).files, options)), 'adding a report')

export const page = (id: string, who: Person | Promise<Person> = second()): Promise<StudioReleasePage> => ok(step(who, 'GET', id, '/release'), 'the page of the release')
export const missing = async (id: string): Promise<string[]> => (await page(id)).needs.filter((need) => !need.ok).map(({ code }) => code)
export const details = (id: string, releaseId: string, who: Person | Promise<Person> = second()): Promise<StudioReleaseDetails> => ok(step(who, 'GET', id, `/releases/${releaseId}`), 'the release')
export const signing = async (): Promise<StudioSigning> => (await boss()).take(`${await studio()}/signing`)

export const asking = async (id: string, more: Record<string, unknown> = {}, who: Person | Promise<Person> = writer(), headers: Record<string, string> = {}): Promise<Answer<StudioRelease>> =>
  step(who, 'POST', id, '/releases', { version: (await newest(id)).version, words: 'A lower limit for refunds.', ...more }, headers)
export const ask = async (id: string, more: Record<string, unknown> = {}, who?: Promise<Person>): Promise<StudioRelease> => ok(asking(id, more, who), 'asking for the release')
export const approving = async (id: string, releaseId: string, who: Person | Promise<Person> = second(), more: Record<string, unknown> = {}): Promise<Answer<StudioRelease>> =>
  step(who, 'POST', id, `/releases/${releaseId}/approve`, { words: 'I read every change and the tests.', report: (await details(id, releaseId)).report!.id, ...more })
export const approve = async (...of: Parameters<typeof approving>): Promise<StudioRelease> => ok(approving(...of), 'approving')

export const signingStep = async (method: string, rest: string, body: unknown, who: Person | Promise<Person> = boss()): Promise<Answer> => (await who).ask(`${await studio()}/signing${rest}`, { method, body })
const setKey = async (body: Record<string, unknown>): Promise<StudioSigning> => ok(signingStep('POST', '/key', { instead: (await signing()).key?.id ?? null, ...body }), 'the new key')
export const studioKey = (): Promise<StudioSigning> => setKey({ heldBy: 'studio', name: 'Scenarios' })
export const customerKey = (publicKey: string, name = 'Kept by the customer'): Promise<StudioSigning> => setKey({ heldBy: 'customer', name, publicKey })

/** `signature`: of a key that the customer keeps. */
export const signingRelease = async (id: string, releaseId: string, more: Record<string, unknown> = {}, who: Person | Promise<Person> = boss()): Promise<Answer<StudioRelease>> => {
  const { key } = await signing().then((now) => (now.key ? now : studioKey()))
  const said = await step(who, 'POST', id, `/releases/${releaseId}/sign`, { keyId: key!.id, ...more })
  if (said.status < 300) published.add(await at(id, `/releases/${releaseId}`))
  return said
}
export const sign = async (id: string, releaseId: string): Promise<StudioRelease> => alone(async () => {
  if ((await signing()).key?.heldBy !== 'studio') await studioKey()
  return ok(signingRelease(id, releaseId), 'signing')
})
const KEYS = join(ROOT, 'infra/.data/scenarios/keys')
/** A key that Studio does not know yet, and that the Runtime "Scenarios" trusts (prepare.ts). It is called like its file. */
export async function nextKey(): Promise<{ name: string; publicKey: string; signs(bytes: Uint8Array): Promise<string> }> {
  const plain = (text: string) => text.replace(/\s/g, '')
  const { key: now, older } = await signing(), known = new Set([...older, ...(now ? [now] : [])].map((one) => plain(one.publicKey)))
  const publicOf = (name: string) => readFileSync(join(KEYS, `${name}.pub`), 'utf8')
  const name = readdirSync(KEYS).filter((file) => file.endsWith('.pem')).find((file) => !known.has(plain(publicOf(file))))
  must(name, 'Studio knows every key of the scenarios: run infra/studio-scenarios/prepare.ts')
  const key = await keySigner(readFileSync(join(KEYS, name), 'utf8'))
  must(key.ok, `the key ${name} cannot be read`)
  return { name, publicKey: publicOf(name), signs: async (bytes) => base64(await key.signer.sign(bytes)) }
}
/** Signs as a customer does it who keeps their own key. */
export const signHere = (id: string, releaseId: string): Promise<StudioRelease> => alone(async () => {
  const key = await nextKey()
  await customerKey(key.publicKey, key.name)
  try {
    const { toSign } = await ok<{ toSign: string }>(step(boss(), 'GET', id, `/releases/${releaseId}/statement`), 'the bytes to sign')
    return await ok(signingRelease(id, releaseId, { signature: await key.signs(Buffer.from(toSign, 'base64')) }), 'signing')
  } finally {
    await studioKey()
  }
})
/** Of a release that `signHere` signed: the key is called like its file. */
export const publicKeyOf = ({ published }: StudioRelease): string => readFileSync(join(KEYS, `${published!.key}.pub`), 'utf8')
export async function fileOf(id: string, releaseId: string, who: Person | Promise<Person> = boss()): Promise<Uint8Array> {
  const by = await who
  const answer = await fetch(`${WEB}${await at(id, `/releases/${releaseId}/file`)}`, { headers: { cookie: by.cookies } })
  must(answer.status === 200, `loading the file answered ${answer.status}`)
  return new Uint8Array(await answer.arrayBuffer())
}

/** A project of the editor in which only the report is missing. */
export async function approvedProject(files: readonly TextFile[] = small()): Promise<string> {
  const { id } = await project([...files], undefined, writer())
  await approveMap(id)
  return id
}
/** The same with tests that passed. */
export async function readyProject(files?: readonly TextFile[]): Promise<string> {
  const id = await approvedProject(files)
  await addReport(id)
  return id
}
export async function change(id: string, edit: (files: TextFile[]) => TextFile[], who: Person | Promise<Person> = writer()): Promise<number> {
  const { version, files } = await newest(id)
  const after = edit(files)
  const changed = after.filter(({ path, content }) => files.find((one) => one.path === path)?.content !== content)
  const deleted = files.filter(({ path }) => !after.some((one) => one.path === path)).map(({ path }) => path)
  const { version: saved } = await ok<{ version: { version: number } }>(save(await who, id, version, changed, { deleted }), 'saving')
  return saved.version
}
