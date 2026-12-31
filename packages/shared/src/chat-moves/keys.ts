/**
 * CLI-5: keys in what would leave this computer. In a file the person decides; in the chat itself a key is hidden without a
 * question, since a chat goes on without it.
 */
import { credentialLines, PLACEHOLDER_PASSWORD } from '../artifacts/secret-patterns.ts'
import { isSecretFilePath } from '../artifacts/project-files.ts'
import { CREDENTIAL_CODE_RULES } from '../security-scan/credential-rules.ts'

const NAMED_VALUE = CREDENTIAL_CODE_RULES.find(rule => rule.id === 'secret.hardcoded-password')!.pattern
const VALUE = /['"]([^'"]+)['"]\s*$/

/** The lines, from 1, at which a key begins, each once. */
export function keyLines(text: string): number[] {
  const lines = new Set(credentialLines(text).map(found => found.from))
  text.split('\n').forEach((line, i) => {
    const hit = NAMED_VALUE.exec(line)
    const value = hit && VALUE.exec(hit[0])?.[1]
    if (value && !PLACEHOLDER_PASSWORD.test(value)) lines.add(i + 1)
  })
  return [...lines].sort((a, b) => a - b)
}

const EXAMPLE = /(^|[._-])(example|sample|template|dist|defaults?)([._-]|$)/i
/** Settings of a program that hold a key only sometimes: their text says it. */
const BY_CONTENT = new Set(['.npmrc', '.pypirc', '.netrc'])

/** Whether the name alone says that a file is for keys (`id_rsa`, `.env.local`, `server.pem`), so nobody has to read it. */
export function isKeyFileName(path: string): boolean {
  const name = path.split('/').at(-1) ?? path
  if (/^id_(rsa|dsa|ecdsa|ed25519)(?!.*\.pub$)/.test(name)) return true
  return name.includes('.') && isSecretFilePath(name) && !EXAMPLE.test(name) && !BY_CONTENT.has(name.toLowerCase())
}

/** Whether these bytes are text: no zero among the first ones. */
export function looksLikeText(bytes: Uint8Array): boolean {
  return !bytes.subarray(0, 8_000).includes(0)
}
