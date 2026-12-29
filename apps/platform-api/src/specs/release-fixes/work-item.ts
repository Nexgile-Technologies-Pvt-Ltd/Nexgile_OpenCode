/** RPO-14: the work item "Bring fix a1b2c3d from release/5 to main", with what was found as its evidence. Pure. */
import { WORK_ITEM_LIMITS, type CreateWorkItemBody, type ReleaseFixAnswer } from '@nexgile/platform-client'
import { codeSpan } from '../../mcp/tools/code-span.ts'
import { commitPage, filePage, type HostedRepository } from '../repo-sync/host-pages.ts'
import type { StoredFix } from './store.ts'

/** Files named in the item. */
const FILES = 20

export interface FixedIn extends HostedRepository {
  fullName: string
  defaultBranch: string | null
}

/** `there` is not named: an item says what is still to do. */
const SAYS: Partial<Record<ReleaseFixAnswer, string>> = { missing: 'not there', unclear: 'different there, please look' }

export function workItemFor(fix: Pick<StoredFix, 'branch' | 'alsoOn' | 'commit' | 'mainCommit'>, repo: FixedIn, files: ReadonlyArray<{ path: string; line: number | null; answer: ReleaseFixAnswer }>): CreateWorkItemBody {
  const main = repo.defaultBranch ?? 'main'
  const short = (sha: string) => sha.slice(0, 7)
  const commit = (sha: string) => {
    const url = commitPage(repo, sha)
    return url ? `[${short(sha)}](${url})` : short(sha)
  }
  const place = (f: { path: string; line: number | null }, isLinked: boolean) => {
    const name = `${codeSpan(f.path)}${f.line === null ? '' : `, line ${f.line}`}`
    const url = isLinked && filePage(repo, { path: f.path, commit: fix.commit, from: f.line })
    return url && !/[()\s]/.test(url) ? `${name} ([open](${url}))` : name
  }
  const open = files.filter((f) => f.answer !== 'there')
  const branches = [fix.branch, ...fix.alsoOn].map((b) => codeSpan(b)).join(', ')
  const purposeWith = (named: number, isLinked: boolean) => [
    `Commit ${commit(fix.commit)} of ${codeSpan(repo.fullName)} changed ${branches}. ${codeSpan(main)} does not have the change as of commit ${commit(fix.mainCommit)}.`,
    '',
    `Compared with ${codeSpan(main)}:`,
    '',
    ...open.slice(0, named).map((f) => `- ${place(f, isLinked)}: ${SAYS[f.answer]}`),
    ...(open.length > named ? [`- and ${open.length - named} more ${open.length - named === 1 ? 'file' : 'files'}`] : []),
  ].join('\n')
  // the longest paths, or ones in Japanese, take three bytes for each character and nine in an address
  const fits = (text: string) => Buffer.byteLength(text) <= WORK_ITEM_LIMITS.sectionBytes
  const purpose = ([[FILES, true], [FILES, false], [5, false], [1, false]] as const).map(([named, isLinked]) => purposeWith(named, isLinked)).find(fits) ?? purposeWith(0, false)
  return {
    title: [...`Bring fix ${short(fix.commit)} from ${fix.branch} to ${main}`].slice(0, WORK_ITEM_LIMITS.titleChars).join(''),
    type: 'bug',
    description: { purpose, acceptance: [`${main} has the change of commit ${short(fix.commit)}, or a person wrote down why it does not need it.`] },
  }
}
