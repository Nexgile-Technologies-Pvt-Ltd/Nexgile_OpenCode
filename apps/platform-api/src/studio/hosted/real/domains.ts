/**
 * The own name of a customer for their hosted Runtime (RDY-6), such as `agents.acme.example`: whether it leads here, and its certificate.
 *
 * The customer writes one entry (CNAME) that leads the name to the address of ours that belongs to this Runtime alone. That is the proof that it is theirs, and says for which Runtime. So a name that leads
 * here belongs to one, and to another one as soon as it leads there. A certificate is made anew when a third of its time is left; until there is a new one, the one of before is used.
 */
import { X509Certificate } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import { type Db, type OrgTx, sqlState } from '@nexgile/db'
import type { StudioHostedDomainProblem, StudioHostedDomainState } from '@nexgile/platform-client'
import type { Logger } from '../../../observability/logger.ts'
import { packEncrypted, unpackEncrypted } from '../../../notifications/email-data.ts'
import type { KeyEnv } from '../keys.ts'
import { type Authority, AuthorityAway, certificateFor, newCertificateKey } from './acme.ts'
import { addressIn, type HostedConfig, regionOf } from './settings.ts'
import { type DomainRow, findDomain } from './store.ts'

const LABEL = 'studio-hosted-domain'
/** One program works on a name for at most so long. */
const HELD_MS = 5 * 60_000
/** While the customer writes the entry; then more and more seldom. */
const AGAIN_MS = [15_000, 30_000, 60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000]
/** After the authority refused: it allows few tries in an hour. */
const REFUSED_MS = [60_000, 10 * 60_000, 60 * 60_000, 6 * 60 * 60_000]
/** What works is looked at so often. */
const LOOK_MS = 6 * 60 * 60_000
const CHALLENGE_MS = 10 * 60_000
/** From here on people hear that there is no new certificate. */
const SOON_MS = 10 * 24 * 60 * 60_000

/** Where a name leads: the names in its CNAME entries, in their order. Null: nobody could say. */
export type LeadsTo = (name: string) => Promise<string[] | null>

/** `CNAME` after `CNAME`, as a browser follows them. */
export function leadsToWith(servers: readonly string[] = []): LeadsTo {
  const resolver = new Resolver({ timeout: 5_000, tries: 2 })
  if (servers.length > 0) resolver.setServers([...servers])
  return async (name) => {
    const way: string[] = []
    for (let at = name; way.length < 8; at = way.at(-1)!) {
      try {
        const [next] = await resolver.resolveCname(at)
        if (!next || way.includes(next.toLowerCase())) return way
        way.push(next.toLowerCase().replace(/\.$/, ''))
      } catch (err) {
        return /^(?:ENOTFOUND|ENODATA|NOTFOUND|NODATA)$/.test(String((err as { code?: unknown }).code)) ? way : null
      }
    }
    return way
  }
}

export interface DomainsEnv extends KeyEnv {
  db: Db
  config: HostedConfig
  leadsTo: LeadsTo
  logger: Logger
  now(): number
  /** Its Owners and Admins hear that there is no new certificate. */
  tell(tx: OrgTx, hostedId: string, name: string, validUntil: Date): Promise<void>
}

const seal = async (env: KeyEnv, tx: OrgTx, id: string, text: string): Promise<Uint8Array> => packEncrypted(await env.encryptForOrg(tx, { label: LABEL, id }, text))
export const openDomainKey = async (env: Pick<KeyEnv, 'decryptForOrg'>, tx: OrgTx, hostedId: string, sealed: Uint8Array): Promise<string> =>
  new TextDecoder().decode(await env.decryptForOrg(tx, { label: LABEL, id: `${hostedId}:certificate` }, unpackEncrypted(sealed)))

/** The one of this Runtime, or the one that waits longest. Its Runtime; null when none is due. */
export async function workOnDomain(env: DomainsEnv, hostedId: string | null = null): Promise<string | null> {
  const at = new Date(env.now())
  const [taken] = await env.db.system(
    'studio.hosted',
    (tx) => tx.named('studio.hosted.claim_domain')<{ orgId: string; hostedId: string; name: string }>`
      update studio_hosted_domains set next_at = ${new Date(at.getTime() + HELD_MS)} where (org_id, hosted_id) = (
        select org_id, hosted_id from studio_hosted_domains where next_at <= ${at} and (${hostedId}::uuid is null or hosted_id = ${hostedId}) order by next_at limit 1 for update skip locked)
      returning org_id as "orgId", hosted_id as "hostedId", name`,
    { name: 'studio.hosted.claim_domain' },
  )
  if (!taken) return null
  await new Domain(env, taken).step()
  return taken.hostedId
}

interface Next {
  state?: StudioHostedDomainState
  problem?: StudioHostedDomainProblem | null
  afterMs: number
  isTry?: boolean
}

class Domain {
  constructor(private readonly env: DomainsEnv, private readonly of: { orgId: string; hostedId: string; name: string }) {}

  private inOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>): Promise<T> => this.env.db.withOrg(this.of.orgId, fn, { name: `studio.hosted.${name}` })
  private now = (): Date => new Date(this.env.now())

  async step(): Promise<void> {
    const { env, of } = this
    const read = await this.inOrg('read_domain', async (tx) => {
      const row = await findDomain(tx, of.hostedId)
      const [hosted] = await tx.named('studio.hosted.of_domain')<{ label: string; region: string; state: string }>`select label, region, state from studio_hosted where org_id = ${tx.orgId} and id = ${of.hostedId}`
      return row && hosted ? { row, hosted } : null
    })
    if (!read || read.row.name !== of.name) return
    const { row, hosted } = read
    const region = regionOf(env.config, hosted.region)
    if (!region) return
    const target = new URL(addressIn(region, hosted.label)).hostname
    const way = await env.leadsTo(row.name)
    const isHere = way?.includes(target) ?? null
    if (isHere === false) return this.isElsewhere(row, way!)
    // nobody could say it: what holds, holds
    if (isHere === null && !row.provenAt) return this.next(row, { problem: 'nowhere', afterMs: again(AGAIN_MS, row.tries), isTry: true })
    if (!row.provenAt) await this.prove(row)
    const rest = row.validUntil && row.validFrom ? row.validUntil.getTime() - env.now() : 0
    const isFresh = row.certificate !== null && rest > (row.validUntil!.getTime() - row.validFrom!.getTime()) / 3
    if (isFresh) return this.next(row, { state: row.state === 'used' ? 'used' : 'ready', problem: null, afterMs: LOOK_MS })
    await this.renew(row, rest)
  }

  /** It leads to another place now, or never led here. */
  private async isElsewhere(row: DomainRow, way: string[]): Promise<void> {
    // people come by it: the entry can be changed for a moment, and its certificate stays good
    if (row.state === 'used' || row.state === 'ready') return this.next(row, { problem: 'elsewhere', afterMs: again(AGAIN_MS, row.tries), isTry: true })
    await this.next(row, { problem: way.length === 0 ? 'nowhere' : 'elsewhere', afterMs: again(AGAIN_MS, row.tries), isTry: true })
  }

  /** It leads to this Runtime, so it is no longer that of another one. */
  private async prove(row: DomainRow): Promise<void> {
    const at = this.now()
    await this.env.db.system(
      'studio.hosted',
      async (tx) => {
        // at most one has it. That one first and its name after it, as for a person who changes the name in the same moment
        const [other] = await tx.named('studio.hosted.hold_loser')<{ orgId: string; id: string }>`
          select h.org_id as "orgId", h.id from studio_hosted h join studio_hosted_domains d on d.org_id = h.org_id and d.hosted_id = h.id
          where d.name = ${row.name} and d.proven_at is not null and d.hosted_id <> ${row.hostedId} for no key update of h`
        const [lost] = other
          ? await tx.named('studio.hosted.lose_domain')<{ state: string }>`
              update studio_hosted_domains d set state = 'waiting', proven_at = null, problem = 'elsewhere', next_at = ${at} from (select state from studio_hosted_domains where org_id = ${other.orgId} and hosted_id = ${other.id} and name = ${row.name} and proven_at is not null for update) b
              where d.org_id = ${other.orgId} and d.hosted_id = ${other.id} returning b.state`
          : []
        // people come to it by the address of ours again
        if (other && lost?.state === 'used') await tx.named('studio.hosted.lost_domain')`update studio_hosted set generation = generation + 1, next_at = ${at} where org_id = ${other.orgId} and id = ${other.id} and state <> 'ended'`
        await tx.named('studio.hosted.prove_domain')`update studio_hosted_domains set proven_at = ${at}, state = 'certificate', problem = null, tries = 0 where org_id = ${row.orgId} and hosted_id = ${row.hostedId} and name = ${row.name}`
      },
      { name: 'studio.hosted.prove_domain' },
    ).catch((err: unknown) => {
      // two at once: the entry leads to one of them alone, and the other one looks again
      if (sqlState(err) !== '23505') throw err
    })
  }

  private async renew(row: DomainRow, rest: number): Promise<void> {
    const { env, of } = this
    const { certificates } = env.config
    if (!certificates) return this.next(row, { afterMs: LOOK_MS })
    const authority: Authority = { directory: certificates.directory, contact: certificates.contact, ca: certificates.authority }
    try {
      const account = await this.account(row)
      const key = newCertificateKey()
      const chain = await certificateFor(authority, row.name, { account, certificate: key }, (token, answer) =>
        this.inOrg('show_challenge', (tx) => tx.named('studio.hosted.show_challenge')`
          insert into studio_hosted_challenges (org_id, hosted_id, name, token, answer, expires_at) values (${tx.orgId}, ${of.hostedId}, ${row.name}, ${token}, ${answer}, ${new Date(env.now() + CHALLENGE_MS)}) on conflict (org_id, hosted_id, token) do update set answer = excluded.answer, expires_at = excluded.expires_at`.then(() => {})))
      const { validFrom, validTo, subjectAltName } = new X509Certificate(chain)
      if (!subjectAltName?.includes(`DNS:${row.name}`)) throw new AuthorityAway('Its certificate is for another name')
      const [from, until] = [new Date(validFrom), new Date(validTo)]
      await this.inOrg('set_certificate', async (tx) => {
        await tx.named('studio.hosted.set_certificate')`
          update studio_hosted_domains set certificate = ${chain}, key_encrypted = ${await seal(env, tx, `${of.hostedId}:certificate`, key)}, valid_from = ${from}, valid_until = ${until}, state = case when state = 'used' then state else 'ready' end, problem = null, told_at = null, tries = 0,
            looked_at = ${this.now()}, next_at = ${new Date(env.now() + LOOK_MS)} where org_id = ${tx.orgId} and hosted_id = ${of.hostedId} and name = ${row.name} and proven_at is not null`
        await tx.named('studio.hosted.old_challenges')`delete from studio_hosted_challenges where org_id = ${tx.orgId} and hosted_id = ${of.hostedId}`
      })
      env.logger.info('The own name of a hosted Runtime has a new certificate', { event: 'studio_hosted_certificate', hosted_id: of.hostedId, org_id: of.orgId, valid_until: until.toISOString() })
    } catch (err) {
      const isAway = err instanceof AuthorityAway
      env.logger.warn('There is no certificate for the own name of a hosted Runtime', { event: 'studio_hosted_no_certificate', hosted_id: of.hostedId, org_id: of.orgId, tries: row.tries, reason: isAway ? 'away' : ((err as { code?: string }).code ?? 'failed'), err })
      const isSoon = row.certificate !== null && rest < SOON_MS
      await this.next(row, { problem: isSoon ? 'not_renewed' : isAway ? 'authority_away' : 'refused', afterMs: again(isAway ? AGAIN_MS : REFUSED_MS, row.tries), isTry: true })
      if (isSoon && !row.toldAt) {
        await this.inOrg('tell_certificate', async (tx) => {
          await tx.named('studio.hosted.told_certificate')`update studio_hosted_domains set told_at = ${this.now()} where org_id = ${tx.orgId} and hosted_id = ${of.hostedId}`
          await env.tell(tx, of.hostedId, row.name, row.validUntil!)
        })
      }
    }
  }

  /** One account at the authority for each name, made once: the authority allows few new ones in an hour. */
  private async account(row: DomainRow): Promise<string> {
    const { env, of } = this
    const id = `${of.hostedId}:account`
    if (row.account) return this.inOrg('open_account', async (tx) => new TextDecoder().decode(await env.decryptForOrg(tx, { label: LABEL, id }, unpackEncrypted(row.account!))))
    const key = newCertificateKey()
    await this.inOrg('set_account', async (tx) => tx.named('studio.hosted.set_account')`update studio_hosted_domains set account_encrypted = ${await seal(env, tx, id, key)} where org_id = ${tx.orgId} and hosted_id = ${of.hostedId} and name = ${row.name}`)
    return key
  }

  private async next(row: DomainRow, { state, problem, afterMs, isTry = false }: Next): Promise<void> {
    const at = this.now()
    await this.inOrg('next_domain', (tx) => tx.named('studio.hosted.next_domain')`
      update studio_hosted_domains set state = coalesce(${state ?? null}, state), problem = case when ${problem !== undefined} then ${problem ?? null} else problem end, looked_at = ${at}, tries = case when ${isTry} then least(tries + 1, 1000) else 0 end, next_at = ${new Date(at.getTime() + afterMs)}
      where org_id = ${tx.orgId} and hosted_id = ${this.of.hostedId} and name = ${row.name}`)
  }
}

const again = (steps: readonly number[], tries: number): number => steps[Math.min(tries, steps.length - 1)]!

/** What the authority looks for. Null: there is no such proof here. */
export async function answerToChallenge(db: Db, name: string, token: string, at: Date): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(token)) return null
  const [row] = await db.system(
    'studio.hosted',
    (tx) => tx.named('studio.hosted.challenge')<{ answer: string }>`select answer from studio_hosted_challenges where name = ${name} and token = ${token} and expires_at > ${at} limit 1`,
    { name: 'studio.hosted.challenge' },
  )
  return row?.answer ?? null
}
