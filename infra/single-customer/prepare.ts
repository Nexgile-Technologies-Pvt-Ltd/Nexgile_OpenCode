/**
 * `prepare` of an installation on one machine (CTL-10, docs/cloud/single-customer.md#on-one-machine): makes what is missing in `secrets/` and says what is wrong, in
 * words. It writes nothing over what is there, so it can be run again after every change, and after a start that ended half way.
 *
 * | File | From | What it is |
 * | --- | --- | --- |
 * | `site.pem`, `site.key` | the company | the certificate for the names of `.env`, with everything between it and the authority, and its key |
 * | `company.pem` | the company, where it has an authority of its own | the certificates of that authority |
 * | `authorities.pem` | made again each time | whom the platform trusts besides the public authorities: `company.pem` and the one of the database |
 * | all others | made once | passwords and keys inside this machine, which nobody types anywhere |
 */
import { createPrivateKey, createPublicKey, randomBytes, X509Certificate } from 'node:crypto'
import { chownSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { certificateFor, newAuthority } from '../dev/authority.ts'
import { problemsWith, type SiteNames } from './names.ts'

/** The users that read a file, in the images: platform-api's (and the storage's), and PostgreSQL's. */
const PLATFORM = 1000
const POSTGRES = 999
/** Nobody but the one user reads a secret; certificates are for everybody. */
const [SECRET, PUBLIC] = [0o400, 0o444]
const DAY = 86_400_000
const INNER_DAYS = 3_650
/** From then on `prepare` says that the certificate ends soon. */
const SOON_DAYS = 21
const LOGINS = ['app', 'system', 'migrator', 'backup'] as const
const DATABASE = 'db:5432/nexgile?sslmode=verify-full'

export interface Prepared {
  made: string[]
  /** Nothing starts before these are right. */
  problems: string[]
  hints: string[]
}

const secret = (bytes = 32) => randomBytes(bytes).toString('base64url')
const certificatesIn = (pem: string): X509Certificate[] => (pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []).map((one) => new X509Certificate(one))

/** What is wrong with the company's certificate for these names, at this time. */
export function certificateProblems(pem: string, key: string, names: SiteNames, now = Date.now()): { problems: string[]; hints: string[] } {
  const problems: string[] = []
  const hints: string[] = []
  let own: X509Certificate | undefined
  try {
    own = certificatesIn(pem)[0]
  } catch { /* said below */ }
  if (!own) return { problems: ['secrets/site.pem holds no certificate (PEM: it begins with -----BEGIN CERTIFICATE-----)'], hints }
  try {
    const theirs = createPublicKey(createPrivateKey(key)).export({ type: 'spki', format: 'pem' })
    if (theirs !== own.publicKey.export({ type: 'spki', format: 'pem' })) problems.push('secrets/site.key is not the key of the certificate in secrets/site.pem')
  } catch {
    problems.push('secrets/site.key holds no key that can be read (PEM, without a password)')
  }
  const { previews, ...one } = names
  for (const [what, name] of Object.entries(one)) if (!own.checkHost(name)) problems.push(`the certificate in secrets/site.pem is not for ${name} (the ${what === 'storage' ? 'files' : what})`)
  if (previews !== null && !own.checkHost(`brave-otter-41.${previews}`)) problems.push(`the certificate in secrets/site.pem is not for *.${previews} (each preview has a name of its own there)`)
  const [from, to] = [Date.parse(own.validFrom), Date.parse(own.validTo)]
  if (from > now) problems.push(`the certificate in secrets/site.pem begins on ${new Date(from).toISOString()}, and by the clock of this machine it is ${new Date(now).toISOString()}`)
  else if (to <= now) problems.push(`the certificate in secrets/site.pem ended on ${new Date(to).toISOString()}; by the clock of this machine it is ${new Date(now).toISOString()}`)
  else if (to - now < SOON_DAYS * DAY) hints.push(`the certificate in secrets/site.pem ends on ${new Date(to).toISOString().slice(0, 10)}`)
  return { problems, hints }
}

export function prepare(folder: string, names: SiteNames, o: { now?: number; own?: (file: string, user: number) => void } = {}): Prepared {
  const now = o.now ?? Date.now()
  const own = o.own ?? ((file, user) => chownSync(file, user, user))
  const at = (name: string) => join(folder, 'secrets', name)
  const done: Prepared = { made: [], problems: problemsWith(names).map((one) => `.env: ${one}`), hints: [] }
  mkdirSync(join(folder, 'secrets'), { recursive: true, mode: 0o711 })

  const write = (name: string, text: string, user: number, mode = SECRET) => {
    // a half written file has another name, so that the next run makes it again
    rmSync(at(`${name}.part`), { force: true })
    writeFileSync(at(`${name}.part`), text, { mode })
    own(at(`${name}.part`), user)
    renameSync(at(`${name}.part`), at(name))
  }
  const once = (name: string, user: number, text: () => string) => {
    if (existsSync(at(name))) return
    write(name, text(), user)
    done.made.push(name)
  }

  once('metrics-token', PLATFORM, secret)
  once('unsubscribe-key', PLATFORM, () => randomBytes(32).toString('base64'))
  once('database-admin', POSTGRES, secret)
  once('database-logins', POSTGRES, () => LOGINS.map((login) => `${login}:${secret()}\n`).join(''))
  const passwords = new Map(readFileSync(at('database-logins'), 'utf8').trim().split('\n').map((line) => line.split(':') as [string, string]))
  for (const login of ['app', 'system', 'migrator'] as const) once(`database-${login}`, PLATFORM, () => `postgres://nexgile_${login}:${passwords.get(login)}@${DATABASE}`)
  once('storage-key-id', PLATFORM, () => `cowork-${secret(9)}`)
  once('storage-key', PLATFORM, secret)
  const credentials = [{ accessKey: readFileSync(at('storage-key-id'), 'utf8'), secretKey: readFileSync(at('storage-key'), 'utf8') }]
  once('storage.json', PLATFORM, () => JSON.stringify({ identities: [{ name: 'cowork', credentials, actions: ['Admin', 'Read', 'List', 'Tagging', 'Write'] }] }))

  // the three files belong together: an authority that signs this one certificate, and whose key nobody keeps
  if (!['database.pem', 'database.key', 'database-authority.pem'].every((name) => existsSync(at(name)))) {
    const inner = newAuthority('Database of this installation', { organization: 'Cowork installation', days: INNER_DAYS, now })
    const { cert, key } = certificateFor(inner, ['db'], [], { days: INNER_DAYS, now })
    write('database-authority.pem', inner.certificate, PLATFORM, PUBLIC)
    write('database.key', key, POSTGRES)
    write('database.pem', cert, POSTGRES, PUBLIC)
    done.made.push('database.pem')
  }

  const company = existsSync(at('company.pem')) ? readFileSync(at('company.pem'), 'utf8') : ''
  let isCompany = false
  try {
    isCompany = certificatesIn(company).length > 0
  } catch { /* said below */ }
  if (company !== '' && !isCompany) done.problems.push('secrets/company.pem holds no certificate of an authority that can be read (PEM)')
  write('authorities.pem', `${readFileSync(at('database-authority.pem'), 'utf8').trim()}\n${isCompany ? `${company.trim()}\n` : ''}`, PLATFORM, PUBLIC)

  const missing = ['site.pem', 'site.key'].filter((name) => !existsSync(at(name)))
  if (missing.length > 0) done.problems.push(`secrets/${missing.join(' and secrets/')} ${missing.length === 1 ? 'is' : 'are'} missing: the certificate for ${[names.app, names.frames, ...(names.previews === null ? [] : [`*.${names.previews}`])].join(', ')} and ${names.storage}, and its key`)
  else {
    const said = certificateProblems(readFileSync(at('site.pem'), 'utf8'), readFileSync(at('site.key'), 'utf8'), names, now)
    done.problems.push(...said.problems)
    done.hints.push(...said.hints)
    for (const name of ['site.pem', 'site.key']) own(at(name), PLATFORM)
  }
  if (!existsSync(join(folder, 'platform.env'))) done.problems.push('platform.env is missing: copy platform.env.example and fill it in')
  return done
}
