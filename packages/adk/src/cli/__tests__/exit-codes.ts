/**
 * Command lines for every exit code that a command says it can give. `every-exit-code.test.ts` runs them, and fails for a code without one.
 * `make` prepares an empty folder in which the command is started.
 */
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { generateKeys, keySigner, signRelease } from '@nexgile/agent-spec/release'
import { readFolder } from '../folder.ts'
import { RUN, type Mode } from './runtime-double.ts'

export interface ExitCase {
  command: string
  exit: number
  says: string
  args: string[]
  make?(folder: string): void | Promise<void>
  /** The Runtime that is asked. */
  runtime?: Mode
  /** What the person reads, on either output. */
  reads: string | RegExp
}

export const FIXTURES = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1')
export const refund = (folder: string): void => cpSync(join(FIXTURES, 'refund'), folder, { recursive: true })
export const broken = (folder: string): void => {
  refund(folder)
  writeFileSync(join(folder, 'models.yaml'), 'models:\n  main: { size: 3 }\n')
}

/** Puts another text in the place of one that has to be there. */
export function edit(path: string, from: string, to: string): void {
  const text = readFileSync(path, 'utf8')
  if (!text.includes(from)) throw new Error(`${path} has no ${from}`)
  writeFileSync(path, text.replace(from, () => to))
}

const put = (folder: string, name: string, content: string | Uint8Array) => writeFileSync(join(folder, name), content)
async function keys(folder: string): Promise<void> {
  for (const name of ['signing.pem', 'other.pem']) {
    const { private_key, public_key } = await generateKeys()
    put(folder, name, private_key)
    put(folder, `${name}.pub`, public_key)
  }
}
async function signable(folder: string): Promise<void> {
  refund(join(folder, 'refund'))
  await keys(folder)
}
async function released(folder: string): Promise<void> {
  await signable(folder)
  const key = await keySigner(readFileSync(join(folder, 'signing.pem'), 'utf8'))
  if (!key.ok) throw new Error(key.message)
  const signed = await signRelease({ files: filesIn(join(folder, 'refund')), released_by: 'person:mia@acme.test', signers: [key.signer] })
  if (!signed.ok) throw new Error('The example package could not be signed')
  put(folder, 'refund.release.tar.gz', signed.archive)
}
const filesIn = (folder: string): Map<string, Uint8Array> => readFolder(folder, { cwd: folder, env: {}, ask: null, windows: false }).files

function higherLimit(folder: string): void {
  refund(join(folder, 'before'))
  refund(join(folder, 'after'))
  edit(join(folder, 'after/ontology/actions/book-refund.yaml'), '5000.00', '8000.00')
}

export const EXIT_CASES: ExitCase[] = [
  { command: 'init', exit: 0, says: 'an empty folder', args: ['init', 'mine'], reads: 'mine/agent-package.yaml' },
  { command: 'init', exit: 1, says: 'a file that is there', args: ['init'], make: (folder) => writeFileSync(join(folder, 'models.yaml'), 'x'), reads: 'models.yaml is there already' },
  { command: 'init', exit: 2, says: 'a name that cannot be', args: ['init', 'x', '--name', 'Größe'], reads: '"Größe" cannot be the name of a package' },
  { command: 'check', exit: 0, says: 'the example package', args: ['check'], make: refund, reads: 'refund 1.0.0: 14 files, no findings.' },
  { command: 'check', exit: 1, says: 'a mistake', args: ['check'], make: broken, reads: /^models\.yaml:2:11 unknown_field models\.main\.size: /m },
  { command: 'check', exit: 2, says: 'no such folder', args: ['check', 'nowhere'], reads: 'There is no folder nowhere.' },
  { command: 'build', exit: 0, says: 'the example package', args: ['build'], make: refund, reads: '.nexgile/refund-1.0.0.tar.gz' },
  { command: 'build', exit: 1, says: 'a mistake', args: ['build'], make: broken, reads: 'models.main.size' },
  { command: 'build', exit: 2, says: 'an archive in the package itself', args: ['build', '--out', 'refund.tar.gz'], make: refund, reads: 'would become a part of the package' },
  { command: 'diff', exit: 0, says: 'a higher limit', args: ['diff', 'before', 'after'], make: higherLimit, reads: 'after/ontology/actions/book-refund.yaml:22:8 riskier action.limit changed in book-refund: max "5000.00" -> "8000.00"' },
  { command: 'diff', exit: 1, says: 'a higher limit that somebody has to look at', args: ['diff', 'before', 'after', '--refuse-riskier'], make: higherLimit, reads: 'A person has to look at this' },
  { command: 'diff', exit: 2, says: 'nothing to compare with', args: ['diff', 'nowhere', 'after'], make: higherLimit, reads: 'There is no folder nowhere.' },
  { command: 'keygen', exit: 0, says: 'a new pair', args: ['keygen', 'keys/mine.pem'], reads: /^keys\/mine\.pem\nkeys\/mine\.pem\.pub\n/ },
  { command: 'keygen', exit: 1, says: 'a key that is there', args: ['keygen', 'signing.pem'], make: keys, reads: 'signing.pem is there already. A key is never replaced' },
  { command: 'keygen', exit: 2, says: 'no place', args: ['keygen'], reads: 'Say where the private key goes' },
  { command: 'sign', exit: 0, says: 'the example package', args: ['sign', 'refund', '--released-by', 'person:mia@acme.test', '--key-file', 'signing.pem'], make: signable, reads: 'refund/.nexgile/refund-1.0.0.release.tar.gz' },
  { command: 'sign', exit: 1, says: 'a public key in place of the private one', args: ['sign', 'refund', '--released-by', 'person:mia@acme.test', '--key-file', 'signing.pem.pub'], make: signable, reads: 'signing.pem.pub: This is no private Ed25519 key.' },
  { command: 'sign', exit: 2, says: 'no key', args: ['sign', 'refund', '--released-by', 'person:mia@acme.test'], make: signable, reads: 'Give the private key: --key-file <file>, or its text in the variable NEXGILE_SIGNING_KEY.' },
  { command: 'verify', exit: 0, says: 'a release', args: ['verify', 'refund.release.tar.gz', '--public-key', 'signing.pem.pub'], make: released, reads: 'refund 1.0.0, released by person:mia@acme.test at ' },
  { command: 'verify', exit: 1, says: 'the key of somebody else', args: ['verify', 'refund.release.tar.gz', '--public-key', 'other.pem.pub'], make: released, reads: 'refund.release.tar.gz is refused (unknown_key).' },
  { command: 'verify', exit: 2, says: 'no key', args: ['verify', 'refund.release.tar.gz'], make: released, reads: 'Give at least one key that you trust' },
  { command: 'runs', exit: 0, says: 'one that waits', args: ['runs'], runtime: 'good', reads: `${RUN}  waiting  INV-1` },
  { command: 'runs', exit: 1, says: 'no such run', args: ['runs', 'none'], runtime: 'good', reads: 'There is no such run in this area.' },
  { command: 'runs', exit: 2, says: 'no Runtime', args: ['runs'], reads: 'Say which Runtime: --runtime' },
  { command: 'runs', exit: 3, says: 'a role that may not', args: ['runs'], runtime: 'forbids', reads: 'This needs the role operator in this area.' },
  { command: 'runs', exit: 4, says: 'its database is away', args: ['runs'], runtime: 'busy', reads: 'The Runtime cannot reach its database now.' },
  { command: 'version', exit: 0, says: 'the version', args: ['version'], reads: 'nexgile.agents/v1' },
  { command: 'version', exit: 2, says: 'a word too many', args: ['version', 'x'], reads: '"version" takes nothing after its name' },
]
