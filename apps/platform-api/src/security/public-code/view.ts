/** What the page Searches shows of the check of public code (SCN-7). */
import type { OrgTx } from '@nexgile/db'
import type { PublicCodeCheck, PublicCodeOverview, PublicCodeSettings } from '@nexgile/platform-client'
import type { SetNow } from './set.ts'
import { type CheckRow, countChecks, readChecks, readSettings, type SettingsRow } from './store.ts'

const COUNTED_DAYS = 30

export const checkJson = (c: CheckRow): PublicCodeCheck => ({
  id: c.id, repository: { id: c.repositoryId, fullName: c.fullName }, branch: c.branch, commit: c.commit, pullRequest: c.prNumber !== null && c.prUrl !== null ? { number: c.prNumber, url: c.prUrl } : null,
  state: c.state, whys: c.whys, outcome: c.outcome, hits: c.hits, lines: c.lines, files: c.files, comparedWith: { set: c.setMade, service: c.service }, createdAt: c.createdAt.toISOString(),
})

const settingsJson = (s: SettingsRow): PublicCodeSettings => ({
  isOn: s.isOn, rules: s.rules, waitsForCheck: s.waitsForCheck, allowed: s.allowed, version: s.version, changedAt: s.changedAt?.toISOString() ?? null,
  service: s.serviceAddress === null ? null : {
    address: s.serviceAddress, hasKey: s.hasKey, agreedBy: s.serviceAgreedBy === null ? null : { userId: s.serviceAgreedBy, displayName: s.serviceAgreedByName?.slice(0, 200) ?? null },
    agreedAt: s.serviceAgreedAt!.toISOString(), problem: s.serviceProblem,
  },
})

export async function overviewOf(tx: OrgTx, set: SetNow, open: readonly string[] | null, now: number, mayManage: boolean): Promise<PublicCodeOverview> {
  const since = new Date(now - COUNTED_DAYS * 86_400_000)
  const [withHits] = await readChecks(tx, { show: 'hits', open, limit: 1 })
  // something that was found is shown for a month; after that the newest check says more
  const latest = withHits && withHits.createdAt > since ? withHits : (await readChecks(tx, { show: 'all', open, limit: 1 }))[0]
  return {
    settings: settingsJson(await readSettings(tx)),
    set: set.about && { made: set.about.made, projects: set.about.projects, files: set.about.files },
    setProblem: set.problem,
    latest: latest ? checkJson(latest) : null,
    counts: await countChecks(tx, open, since),
    mayManage,
  }
}
