#!/usr/bin/env bun
/**
 * The update key: the Ed25519 key that signs each release's SHA256SUMS for the app (DSK-15, docs/release.md
 * "How updates are checked").
 *
 *   bun scripts/release/update-key.ts id <key.pem>
 *       The key id of a public or private key (the name its public key is committed under: <id>.pem).
 *   bun scripts/release/update-key.ts check [<folder>]
 *       Every .pem in the folder (default apps/electron/resources/update-keys) is an Ed25519 public key named by its
 *       id; prints the ids. Exit 1 otherwise.
 *   bun scripts/release/update-key.ts throwaway --keys-dir <folder> (--github-env <file> | --private-out <file>)
 *       A new key for a test run (linux-packages.yml, update-e2e.yml): its public key goes into the folder as <id>.pem
 *       so the builds of the run trust it; the private key goes to $GITHUB_ENV as NEXGILE_UPDATE_SIGNING_KEY, each of
 *       its lines masked first (::add-mask::), or to a file (mode 600) for a local run. Never the release key.
 *   bun scripts/release/update-key.ts sign <folder> <version>
 *       Write <folder>/SHA256SUMS over its installers and <folder>/SHA256SUMS.sig with NEXGILE_UPDATE_SIGNING_KEY,
 *       as publish.ts does for a release folder (a test build B's folder in linux-packages.yml).
 *
 * The owner makes the release key with OpenSSL (docs/release.md); this script never prints a private key.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { createHash, generateKeyPairSync } from 'crypto'
import { join, resolve } from 'path'
import { PUBLISHED_EXTENSIONS, sha256Sums, type ReleaseFile } from './feed'
import { UPDATE_KEYS_DIR } from './publish'
import {
  signUpdateSums,
  updateKeyId,
  updatePublicKey,
  updateSigningKey,
  UPDATE_SIGNATURE_FILE,
  UPDATE_SUMS_FILE,
} from '../../packages/shared/src/version/update-signature'

/** The key id of a PEM public or private key. */
export function keyIdOfPem(pem: string): string {
  return /PRIVATE KEY/.test(pem) ? updateKeyId(updateSigningKey(pem)) : updatePublicKey(pem).id
}

export interface KeyFolderCheck {
  ids: string[]
  problems: string[]
}

/** Every .pem in `dir` must be an Ed25519 public key whose file name is its id. */
export function checkKeyFolder(dir: string): KeyFolderCheck {
  const ids: string[] = []
  const problems: string[] = []
  if (!existsSync(dir)) return { ids, problems: [`${dir} does not exist`] }
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.pem')) {
      if (name !== 'README.md') problems.push(`${name}: only <key id>.pem files and README.md belong here`)
      continue
    }
    try {
      const { id } = updatePublicKey(readFileSync(join(dir, name), 'utf-8'))
      if (name !== `${id}.pem`) problems.push(`${name}: this key's id is ${id}, so the file must be ${id}.pem`)
      else ids.push(id)
    } catch (error) {
      problems.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { ids, problems }
}

export interface Throwaway {
  id: string
  publicPem: string
  privatePem: string
}

/** A new Ed25519 key pair, in memory. */
export function makeThrowawayKey(): Throwaway {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    id: updateKeyId(publicKey),
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
}

/**
 * What a workflow step prints and appends to $GITHUB_ENV for a throwaway key: a mask for every line of the private key
 * (the runner then hides it in every later log line, including the env block of each step) and the heredoc that sets
 * NEXGILE_UPDATE_SIGNING_KEY.
 */
export function githubEnvLines(privatePem: string): { masks: string[]; env: string } {
  const lines = privatePem.split(/\r?\n/).filter(line => line.trim() !== '')
  return {
    masks: lines.map(line => `::add-mask::${line}`),
    env: ['NEXGILE_UPDATE_SIGNING_KEY<<NEXGILE_THROWAWAY_UPDATE_KEY', ...lines, 'NEXGILE_THROWAWAY_UPDATE_KEY', ''].join('\n'),
  }
}

/** SHA256SUMS of a folder's installers (the release's own format) and its signature by `privatePem`. */
export function signFolder(dir: string, version: string, privatePem: string): { sums: string; signature: string; keyId: string } {
  const files: ReleaseFile[] = readdirSync(dir)
    .filter(name => PUBLISHED_EXTENSIONS.some(ext => name.endsWith(ext)) && statSync(join(dir, name)).isFile())
    .map(name => {
      const data = readFileSync(join(dir, name))
      return { name, size: data.length, sha256: createHash('sha256').update(data).digest('hex') }
    })
  if (files.length === 0) throw new Error(`${dir} holds no installer to list`)
  const key = updateSigningKey(privatePem)
  const sums = sha256Sums(files)
  const signature = signUpdateSums(key, version, sums)
  writeFileSync(join(dir, UPDATE_SUMS_FILE), sums)
  writeFileSync(join(dir, UPDATE_SIGNATURE_FILE), signature)
  return { sums, signature, keyId: updateKeyId(key) }
}

const USAGE = [
  'Usage: bun scripts/release/update-key.ts id <key.pem>',
  '       bun scripts/release/update-key.ts check [<folder>]',
  '       bun scripts/release/update-key.ts throwaway --keys-dir <folder> (--github-env <file> | --private-out <file>)',
  '       bun scripts/release/update-key.ts sign <folder> <version>',
].join('\n')

export function main(argv: string[], out: (line: string) => void = console.log, env: Record<string, string | undefined> = process.env): number {
  const [command, ...rest] = argv
  try {
    if (command === 'id') {
      if (rest.length !== 1) throw new Error(USAGE)
      out(keyIdOfPem(readFileSync(rest[0]!, 'utf-8')))
      return 0
    }
    if (command === 'check') {
      const dir = resolve(rest[0] ?? UPDATE_KEYS_DIR)
      const { ids, problems } = checkKeyFolder(dir)
      for (const id of ids) out(id)
      if (problems.length) {
        for (const problem of problems) console.error(problem)
        return 1
      }
      if (ids.length === 0) out(`${dir} holds no update key: a build from it refuses every update, and a release refuses to publish`)
      return 0
    }
    if (command === 'throwaway') {
      let keysDir: string | undefined
      let githubEnv: string | undefined
      let privateOut: string | undefined
      for (let i = 0; i < rest.length; i++) {
        const arg = rest[i]!
        const value = () => {
          const v = rest[++i]
          if (!v) throw new Error(`${arg} needs a value`)
          return v
        }
        if (arg === '--keys-dir') keysDir = value()
        else if (arg === '--github-env') githubEnv = value()
        else if (arg === '--private-out') privateOut = value()
        else throw new Error(`Unknown option ${arg}\n${USAGE}`)
      }
      if (!keysDir || (!githubEnv && !privateOut)) throw new Error(USAGE)
      const key = makeThrowawayKey()
      mkdirSync(keysDir, { recursive: true })
      writeFileSync(join(keysDir, `${key.id}.pem`), key.publicPem)
      if (githubEnv) {
        const lines = githubEnvLines(key.privatePem)
        for (const mask of lines.masks) out(mask)
        appendFileSync(githubEnv, lines.env)
      }
      if (privateOut) writeFileSync(privateOut, key.privatePem, { mode: 0o600 })
      out(`Throwaway update key ${key.id}: public key in ${join(keysDir, `${key.id}.pem`)}${githubEnv ? ', NEXGILE_UPDATE_SIGNING_KEY set for the next steps' : ''}`)
      return 0
    }
    if (command === 'sign') {
      if (rest.length !== 2) throw new Error(USAGE)
      const pem = env.NEXGILE_UPDATE_SIGNING_KEY
      if (!pem?.trim()) throw new Error('NEXGILE_UPDATE_SIGNING_KEY is not set')
      const signed = signFolder(rest[0]!, rest[1]!, pem)
      out(`${join(rest[0]!, UPDATE_SUMS_FILE)} (${signed.sums.trim().split('\n').length} files) signed for ${rest[1]} with update key ${signed.keyId}`)
      return 0
    }
    throw new Error(USAGE)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 2
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
