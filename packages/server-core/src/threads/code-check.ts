/** SCN-7: what a pull request says about new lines that are like public code. The host compares them (`ThreadGitHost.codeCheck`). */
import { withCodeCheck } from '@nexgile/shared/threads/code-check'
import { DESCRIPTION_ROOM } from '@nexgile/shared/threads/pr-template'
import { prRepoOf, requestHostOf } from '@nexgile/shared/threads/pull-requests'
import type { ThreadGitHost } from './git-host'

/** Reads the description, and writes it only when the section changed. True when it was written. */
export async function keepCodeCheck(host: Pick<ThreadGitHost, 'prBody' | 'prEditBody'>, cwd: string, { number, url, repo }: { number: number; url: string; repo?: string }, section: string): Promise<boolean> {
  const address = { number, url, repo: repo || prRepoOf(url) || '' }
  const body = await host.prBody(cwd, address)
  const next = withCodeCheck(body, section, DESCRIPTION_ROOM[requestHostOf(url) ?? 'github'])
  if (next.trim() === body.trim()) return false
  await host.prEditBody(cwd, address, next)
  return true
}
