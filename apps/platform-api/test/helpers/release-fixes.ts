/** A fix on a release branch (RPO-14) written straight into its table, for the suites that need an id of one. */
import type { OrgTx } from '@nexgile/db'
import { addFix, closeFix, fixOfChange } from '../../src/specs/release-fixes/store.ts'

export async function aReleaseFix(
  tx: OrgTx,
  f: { projectId: string; repositoryId: string; path: string; now: number; branch?: string; notNeeded?: { by: string; reason: string } },
): Promise<string> {
  const at = new Date(f.now)
  const changeKey = Bun.CryptoHasher.hash('sha256', f.path, 'hex')
  await addFix(tx, {
    projectId: f.projectId,
    repositoryId: f.repositoryId,
    branch: f.branch ?? 'release/5',
    commit: 'f'.repeat(40),
    changeKey,
    places: [{ path: f.path, line: 3, gone: [], came: ['0123456789abcdef'], before: [], after: [], answer: 'missing' }],
    answer: 'missing',
    mainCommit: 'a'.repeat(40),
    foundAt: at,
  })
  const { id } = (await fixOfChange(tx, f.repositoryId, changeKey))!
  if (f.notNeeded) await closeFix(tx, id, { outcome: 'not_needed', userId: f.notNeeded.by, reason: f.notNeeded.reason }, at)
  return id
}
