/**
 * Signs the package with which a hosted Runtime is looked at (`check-package`), and writes it into src/hosted/check-release.ts.
 *
 * The key is made here and thrown away right after, so nobody can sign anything else with it: that a hosted Runtime trusts it lets in exactly this one file. After a change of the package,
 * give it a new version and run this once. A test says so when somebody forgets it.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { generateKeys, keySigner, signRelease } from '@nexgile/agent-spec/release'

const FOLDER = join(import.meta.dir, '../check-package')
const files = new Map(
  readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(FOLDER, path)).isFile()).sort().map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, path)))]),
)
const { public_key, private_key } = await generateKeys()
const key = await keySigner(private_key)
if (!key.ok) throw new Error(key.message)
const signed = await signRelease({ files, released_by: 'person:nobody@nexgile.invalid', signers: [key.signer] })
if (!signed.ok) throw new Error(JSON.stringify(signed.problems))
const { version, digest } = signed.statement
const lines = Buffer.from(signed.archive).toString('base64').match(/.{1,180}/g)!
writeFileSync(
  join(import.meta.dir, '../src/hosted/check-release.ts'),
  `/** Made by scripts/check-package.ts from the folder check-package. Do not change it by hand. The private part of the key was thrown away. */
export const CHECK_VERSION = '${version}'
export const CHECK_DIGEST = '${digest}'
export const CHECK_KEY = '${public_key.replace(/-----[A-Z ]+-----|\s/g, '')}'
export const CHECK_ARCHIVE = [
${lines.map((line) => `  '${line}',`).join('\n')}
].join('')
`,
)
console.log(`nexgile-check ${version}, digest ${digest}, ${signed.archive.length} bytes`)
