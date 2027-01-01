/**
 * What a scanner wrote into a file (SCN-1), taken in for one repository: sent by somebody (routes.ts) or left by a pipeline (sources/pipeline-take.ts, SCN-3).
 * Each tool in the file is a source of its own, and either all of them come in or none.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'
import { type ReadCode, type ScannedRepository, withCode } from './code.ts'
import { OWN_TOOL, type SarifRun } from './sarif.ts'
import { addFindings, assertNotTooMany, type FindingsEnv, type repositoryOf } from './take.ts'
import type { FindingActor, TakeIn, TakenIn } from './types.ts'

export interface FileEnv {
  db: Db
  findings: FindingsEnv
  logger: Logger
  now: () => number
  codeAt: (orgId: string, repository: ScannedRepository, place: { branch: string; commit: string | null }) => Promise<{ commit: string; read: ReadCode } | null>
}

export async function takeRuns(
  env: FileEnv,
  orgId: string,
  actor: FindingActor,
  repository: Awaited<ReturnType<typeof repositoryOf>>,
  about: { branch?: string; commit?: string; isWhole: boolean },
  runs: readonly SarifRun[],
  /** In the transaction that takes it in, before it does: false, when somebody else has taken it meanwhile. */
  isMine?: (tx: OrgTx) => Promise<boolean>,
) {
  const { others, known } = await env.db.withOrg(
    orgId,
    async (tx) => ({
      others: await tx.named('security.file.others')<{ url: string | null; cloneUrl: string | null }>`
        select html_url as url, clone_url as "cloneUrl" from repositories where org_id = ${tx.orgId} and id <> ${repository.id} and removed_at is null`,
      // a file that we wrote ourselves: what of it is in the list already
      known: new Set((await tx.named('security.file.own')<{ id: string }>`
        select id from security_findings where org_id = ${tx.orgId} and repository_id = ${repository.id} and id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(runs.flatMap((run) => run.own.map(({ id }) => id)))}::text::jsonb)))`).map(({ id }) => id)),
    }),
    { name: 'security.file.about' },
  )
  const elsewhere = new Set(others.flatMap(({ url, cloneUrl }) => [url, cloneUrl]).filter((url) => url !== null).map(sameAddress))
  const mine = runs.filter((run) => !run.repositories.some((uri) => elsewhere.has(sameAddress(uri))))
  const leftOut = runs.filter((run) => !mine.includes(run)).reduce((n, run) => n + run.findings.length + run.own.length, 0)
  const own = mine.flatMap((run) => run.own).filter(({ id }) => known.has(id)).length
  const newOf = (run: SarifRun) => [...run.findings, ...run.own.flatMap(({ id, finding }) => (known.has(id) || !finding ? [] : [finding]))]
  const now = env.now()
  const takes: Array<Pick<TakeIn, 'branch' | 'commit' | 'seenAt' | 'findings'> & { source: string; isWhole: boolean }> = []
  for (const [name, of] of Map.groupBy(mine, (run) => run.source)) {
    if (name === OWN_TOOL && of.every((run) => newOf(run).length === 0)) continue
    const found = of.flatMap(newOf)
    assertNotTooMany(found.length)
    const branch = about.branch ?? of.find((run) => run.branch)?.branch ?? repository.defaultBranch ?? 'main'
    const commit = about.commit ?? of.find((run) => run.commit)?.commit ?? null
    const code = await env.codeAt(orgId, repository, { branch, commit }).catch((error: unknown) => {
      env.logger.info('The code of a repository was not read for the findings of a file', { event: 'security.file.no_code', org_id: orgId, error: error instanceof Error ? error.name : 'unknown' })
      return null
    })
    const ended = of.map((run) => run.endedAt?.getTime() ?? now)
    takes.push({
      source: name, branch, commit: code?.commit ?? commit, seenAt: new Date(Math.min(now, ...ended)), findings: await withCode(found, repository.fullName, code?.read ?? null),
      // a tool that broke off names only a part, whatever somebody says about the file
      isWhole: about.isWhole && name !== OWN_TOOL && !of.some((run) => run.isBroken),
    })
  }
  const taken = await env.db.withOrg(
    orgId,
    async (tx) => {
      const all: TakenIn[] = []
      if (isMine && !(await isMine(tx))) return all
      for (const { source, branch, commit, seenAt, findings, isWhole } of takes) {
        all.push(await addFindings(tx, env.findings, actor, { repositoryId: repository.id, branch, commit, seenAt, source: { kind: 'scanner', name: source }, findings, whole: isWhole ? { areas: ['security'] } : null }))
      }
      return all
    },
    { ...(actor.userId ? { userId: actor.userId } : {}), name: 'security.file.take' },
  )
  const sum = (of: (one: TakenIn) => number) => taken.reduce((n, one) => n + of(one), 0)
  return { sources: [...new Set(mine.map((run) => run.source.slice(0, 100)))].slice(0, 50), found: own + sum((t) => t.found), added: sum((t) => t.added), back: sum((t) => t.back), gone: sum((t) => t.gone), quiet: sum((t) => t.quiet), leftOut }
}

/** `https://github.com/acme/shop.git`, `git@github.com:acme/shop` and `https://github.com/Acme/Shop/` are one repository. */
export const sameAddress = (uri: string): string =>
  uri.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^[^@/]*@/, '').replace(/^([^/:]+):(?!\d+\/)/, '$1/').replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\.git$/, '')
