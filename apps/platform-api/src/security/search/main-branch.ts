/**
 * LST (#2305): the searches of a repository go on when its main branch gets another name at the host (modules/git/main-branch.ts). Without that, the next one would find no
 * earlier search of its branch and read all of the code again, for the price of a whole search.
 */
import { CODE_SEARCH_LIMITS } from '@nexgile/platform-client'
import { namesAfter } from '../../automations/triggers/main-branch.ts'
import type { FollowsMainBranch } from '../../modules/git/main-branch.ts'

export const followInSearches: FollowsMainBranch = async (tx, { repositoryId, from, to }) => {
  const searches = await tx.named('code_search.main_branch')<{ id: string }>`
    update code_searches set branch = ${to} where org_id = ${tx.orgId} and repository_id = ${repositoryId} and branch = ${from} returning id`
  const settings = await tx.named('code_search.main_branch_settings')<{ search: string; names: string; due: string | null }>`
    select search, version_branches as names, version_due_branch as due from code_search_settings where org_id = ${tx.orgId} and repository_id = ${repositoryId} order by search for update`
  for (const { search, names, due } of settings) {
    const named = namesAfter(names.split(',').map((name) => name.trim()), from, to)?.join(', ')
    // a name so long that the list has no room for it: what a person wrote stays, and the page shows it
    const next = named && named.length <= CODE_SEARCH_LIMITS.branches ? named : null
    if (!next && due !== from) continue
    await tx.named('code_search.main_branch_named')`
      update code_search_settings set version_branches = ${next ?? names}, version_due_branch = ${due === from ? to : due}, version = version + ${next ? 1 : 0}
      where org_id = ${tx.orgId} and repository_id = ${repositoryId} and search = ${search}`
  }
  return searches.length
}
