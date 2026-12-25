/** What Ida does in a browser after the Runtime is installed: signs in, installs the example "refund", and says what it may use. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { keySigner, signRelease } from '@nexgile/agent-spec/release'
import { TestBrowser } from '../../../apps/agent-runtime/src/__tests__/browser.ts'
import { RUNTIME, SIGN_IN } from './people.ts'

const EXAMPLE = '/app/packages/agent-runtime/examples/refund'

export class Stop extends Error {}

/** Ida's browser. A page of the Runtime sends where it comes from, and the Runtime takes no change without it. */
const ida = new TestBrowser({ origin: RUNTIME })

export async function signIn(email: string): Promise<void> {
  const picker = `${SIGN_IN}/authorize`
  const { url } = await ida.open(`${RUNTIME}/sign-in`, (address) => address.startsWith(picker))
  const back = await ida.open(`${url}&login_hint=${encodeURIComponent(email)}`)
  if (back.status !== 200) throw new Stop(`${email} could not sign in: ${back.url} answered ${back.status}.`)
}

export async function ask<T extends z.ZodType>(shape: T, path: string, body?: Uint8Array<ArrayBuffer> | object, method = body === undefined ? 'GET' : 'POST'): Promise<z.infer<T>> {
  const file = body instanceof Uint8Array
  const response = await ida.send(`${RUNTIME}/api/v1${path}`, body === undefined ? {} : { method, headers: { 'content-type': file ? 'application/gzip' : 'application/json' }, body: file ? body : JSON.stringify(body) })
  const text = await response.text()
  if (!response.ok) throw new Stop(`The Runtime answered ${response.status} to ${path}: ${text}`)
  const read = shape.safeParse(JSON.parse(text))
  if (!read.success) throw new Stop(`The answer of the Runtime to ${path} has another form:\n${z.prettifyError(read.error)}`)
  return read.data
}

function filesOf(folder: string): Map<string, Uint8Array> {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  return new Map(files.map(({ parentPath, name }) => join(parentPath, name)).map((path) => [path.slice(folder.length + 1), new Uint8Array(readFileSync(path))]))
}

const Release = z.object({ id: z.string(), version: z.string(), isActive: z.boolean() })

export async function installExample(): Promise<void> {
  const { releases } = await ask(z.object({ releases: z.array(Release) }), '/areas/finance/releases?package=refund')
  if (releases.some(({ isActive }) => isActive)) return console.log('The example "refund" is active from an earlier start.')
  let release = releases[0]
  if (!release) {
    const key = await keySigner(readFileSync('/keys/company/release.key', 'utf8'))
    if (!key.ok) throw new Stop(key.message)
    const signed = await signRelease({ files: filesOf(EXAMPLE), released_by: 'person:ida@acme.test', signers: [key.signer] })
    if (!signed.ok) throw new Stop(`The example could not be signed: ${JSON.stringify(signed.problems)}`)
    release = (await ask(z.object({ release: Release }), '/areas/finance/releases', Uint8Array.from(signed.archive))).release
  }
  await ask(z.unknown(), `/areas/finance/releases/${release.id}/activate`, { reason: 'To try the Runtime out' })
  console.log(`Installed and activated the example "refund" ${release.version}.`)
}

const Missing = z.object({ kind: z.string(), package: z.string(), id: z.string(), connections: z.array(z.string()) })

/** A package gets no system by being installed: an administrator says for each agent and workflow who answers for it, and what it may use. */
export async function giveAccess(): Promise<void> {
  const me = await ask(z.object({ id: z.string() }), '/me')
  const { missing } = await ask(z.object({ missing: z.array(Missing) }), '/areas/finance/identities')
  const until = new Date(Date.now() + 300 * 86_400_000).toISOString().slice(0, 10)
  for (const { kind, package: name, id, connections } of missing) {
    await ask(z.unknown(), `/areas/finance/identities/${kind}/${name}/${id}`, { sponsor: me.id, until, connections: Object.fromEntries(connections.map((one) => [one, one])) }, 'PUT')
    console.log(`The ${kind} "${id}" may use ${connections.join(', ')}. Ida answers for it.`)
  }
}
