/**
 * PRQ-7: what is done about signed commits without anybody waiting:
 *
 * - `git.commits.verify`: asks the Git server whether the commits that a workspace pushed are verified there, for the list under
 *   Settings, Git, some seconds after they came, and again later for one that it does not know yet. What it says of the newest commit
 *   of a key stands with the key too: whoever deletes the key at the server sees it on the page with the next commit.
 * - `git.signing.sweep`, daily: deletes the private halves of keys that ended, and the own keys of people whose organisation puts
 *   nobody's name on commits any more.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import type { CommitName, SigningCheck } from '@nexgile/platform-client'
import type { AppDeps } from '../../../http/deps.ts'
import type { JobRegistry } from '../../../jobs/registry.ts'
import { HostAway } from '../person/hosts.ts'
import { PersonRefusal } from '../person/words.ts'
import { keepCheck } from './check.ts'
import { saysSignatures, signaturesAt } from './hosts.ts'
import { SIGNS_ON_MS, type KeyRow } from './service.ts'
import { signedRepository } from './workspace.ts'

export const COMMITS_VERIFY_JOB = 'git.commits.verify'
export const SIGNING_SWEEP_JOB = 'git.signing.sweep'
/** Several pushes in a row are one question. */
const WAIT_MS = 5_000
/** Commits in one job; the newest first. */
const AT_ONCE = 200
/** A commit that the server does not know is asked for again so often, each time later. */
const TRIES = 5
const LATER_MS = [60_000, 600_000, 3_600_000, 6 * 3_600_000]
const ALL = 50

/** In the transaction that keeps the commits. `isAgain`: also those that the server called unverified. */
export async function askTheServer(queue: Pick<JobQueue, 'enqueue'>, tx: OrgTx, repositoryId: string, now: number, opts: { isAgain?: boolean; waitMs?: number } = {}): Promise<void> {
  const wait = opts.waitMs ?? WAIT_MS
  const turn = Math.floor((now + wait) / WAIT_MS)
  const isAgain = opts.isAgain === true
  await queue.enqueue({ kind: COMMITS_VERIFY_JOB, payload: { repository_id: repositoryId, again: isAgain }, runAt: new Date((turn + 1) * WAIT_MS), dedupeKey: `${COMMITS_VERIFY_JOB}:${repositoryId}:${isAgain}:${turn}`, maxAttempts: 6 }, tx)
}

/** After a check that found the key: what the servers did not call verified before. */
export async function askAgain(deps: Pick<AppDeps, 'db' | 'runners' | 'now'>, orgId: string): Promise<void> {
  await deps.db.withOrg(
    orgId,
    async (tx) => {
      const rows = await tx.named('git.signing.doubted')<{ id: string }>`select distinct repository_id as id from agent_commits where org_id = ${tx.orgId} and signature = 'unverified' limit ${ALL}`
      for (const { id } of rows) await askTheServer(deps.runners.queue, tx, id, deps.now(), { isAgain: true, waitMs: 0 })
    },
    { name: 'git.signing.ask_again' },
  )
}

interface Asked {
  id: string
  sha: string
  as: CommitName
  userId: string | null
  committedAt: Date
}

export function registerCommitSigningJobs(registry: JobRegistry, deps: AppDeps): void {
  if (registry.has(COMMITS_VERIFY_JOB)) return
  const { commitSigning: signing, personGit: people } = deps
  registry.register(COMMITS_VERIFY_JOB, {
    samplePayload: { repository_id: '01934f5e-7a1b-7c3d-8e9f-00000000000a', again: false },
    maxAttempts: 6,
    async handler(payload, ctx) {
      const { orgId, db } = ctx
      const id = String(payload.repository_id)
      if (orgId === null || !signing.isOn({ orgId })) return
      const { repository, rows } = await db.withOrg(
        orgId,
        async (tx) => ({
          repository: await signedRepository(tx, people.gitHubUrl(), id),
          rows: [...(await tx.named('git.signing.to_ask')<Asked>`
            select id, sha, named_as as "as", user_id as "userId", committed_at as "committedAt" from agent_commits
            where org_id = ${tx.orgId} and repository_id = ${id} and ((signature = 'signed' and signature_tries < ${TRIES}) or (${payload.again === true} and signature = 'unverified'))
            order by committed_at desc, id desc limit ${AT_ONCE}`)],
        }),
        { name: 'git.signing.to_ask' },
      )
      if (!repository || rows.length === 0 || !saysSignatures(repository.provider)) return
      let said: Awaited<ReturnType<typeof signaturesAt>>
      try {
        said = await signaturesAt(deps, orgId, repository, rows.map((r) => r.sha), ctx.signal)
      } catch (err) {
        // the connection does not work: its owners hear of that elsewhere, and the commits stay as "signed"
        if (err instanceof PersonRefusal) return
        // the queue asks again
        if (err instanceof HostAway) throw new Error('the Git server does not answer')
        throw err
      }
      const now = ctx.now()
      const answers = rows.flatMap((r) => {
        const s = said.get(r.sha)
        return s === undefined ? [] : [{ id: r.id, signature: s === null || s.result === 'unsaid' ? 'signed' : s.result, doubt: s?.result === 'unverified' ? s.doubt : null }]
      })
      const unknown = answers.filter((a) => a.signature === 'signed').length
      await db.withOrg(
        orgId,
        async (tx) => {
          const tries = await tx.named('git.signing.answers')<{ tries: number }>`
            update agent_commits c set signature = a.signature, signature_doubt = a.doubt, signature_tries = least(c.signature_tries + 1, ${TRIES})
            from jsonb_to_recordset(${answers}::jsonb) as a(id uuid, signature text, doubt text) where c.org_id = ${tx.orgId} and c.id = a.id
            returning case when a.signature = 'signed' then c.signature_tries else ${TRIES} end as tries`
          await toTheKeys(tx, rows, answers, repository.baseUrl, now)
          const least = Math.min(TRIES, ...tries.map((t) => t.tries))
          if (least < TRIES || rows.length > answers.length) await askTheServer(ctx.queue, tx, id, now.getTime(), { waitMs: LATER_MS[Math.max(0, least - 1)] ?? WAIT_MS })
        },
        { name: 'git.signing.answers' },
      )
      ctx.log.info('Signatures of commits looked up', { event: 'git.commits_verified', org_id: orgId, provider: repository.provider, commits: answers.length, verified: answers.filter((a) => a.signature === 'verified').length, unknown })
    },
  })

  /** What the server said of the newest commit of each key, for the page of the key. */
  async function toTheKeys(tx: OrgTx, rows: readonly Asked[], answers: ReadonlyArray<{ id: string; signature: string; doubt: string | null }>, baseUrl: string, now: Date): Promise<void> {
    const keys = new Map<string | null, KeyRow | null>()
    const done = new Set<string>()
    for (const row of rows) {
      const answer = answers.find((a) => a.id === row.id)
      if (!answer || answer.signature === 'signed') continue
      for (const owner of row.as === 'person' ? [row.userId, null] : [null]) {
        if (!keys.has(owner)) keys.set(owner, (await signing.keysOf(tx, owner)).key)
        const key = keys.get(owner)
        if (!key || key.signsFrom.getTime() > new Date(row.committedAt).getTime()) continue
        if (!done.has(key.id)) await keepCheck(tx, key, baseUrl, { at: now.toISOString(), result: answer.signature as SigningCheck['result'], doubt: answer.doubt as SigningCheck['doubt'], said: null })
        done.add(key.id)
        break
      }
    }
  }

  registry.register(SIGNING_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const now = ctx.now()
      const { ended, useless } = await ctx.db.system(
        'git.signing',
        async (tx) => ({
          ended: (await tx.named('git.signing.sweep_ended')`
            update commit_signing_keys set private_key_encrypted = null, updated_at = ${now} where private_key_encrypted is not null and ends_at < ${new Date(now.getTime() - 2 * SIGNS_ON_MS)} returning 1`).length,
          useless: (await tx.named('git.signing.sweep_useless')`
            delete from commit_signing_keys k where k.user_id is not null and not exists (select 1 from org_git_settings s where s.org_id = k.org_id and s.commit_identity = 'person') returning 1`).length,
        }),
        { name: 'git.signing.sweep' },
      )
      ctx.log.info('Keys that sign commits swept', { event: 'git.signing_swept', ended, useless })
    },
  })
}
