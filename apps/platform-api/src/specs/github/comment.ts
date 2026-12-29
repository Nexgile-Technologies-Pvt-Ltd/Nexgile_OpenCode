/**
 * The comment on a pull request listing its linked items (SPC-12 step 6), kept only while a project linked to it has
 * `prSync.commentOnPr` on. One comment per pull request, found again by the hidden marker `MARKER`, edited when its
 * links change, never a second one. Item titles are customer content: they are written as plain text with Markdown
 * and HTML escaped, so a title can never add a link, an image, a mention or markup to the comment.
 *
 * A pull request comment is an issue comment: GitHub's "Create an issue comment" accepts an installation token with
 * pull requests write (PLT-05's `spec_pr_sync_comment` set).
 */
import type { GitHubClient } from '../../modules/git/github/client.ts'
import { splitRepo } from './queries.ts'

export const MARKER = '<!-- nexgile-specs-links -->'
/** Comment pages read while looking for the marker (100 comments each). */
export const COMMENT_PAGES = 10
/** Who writes a comment holds the lock of its pull request while GitHub is asked, up to eleven calls of 10 s, and the database hears nothing meanwhile. */
export const COMMENT_SILENCE_MS = 5 * 60_000

export interface CommentItem {
  key: string
  title: string
  /** The item page. */
  url: string
  /** The pull request takes the item's change back: it finishes nothing. */
  takesBack?: boolean
}

/** `text` with every character Markdown or HTML could read escaped, on one line. */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\\`*_{}[\]()#+\-.!|~>]/g, (ch) => `\\${ch}`)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/@/g, '@​')
    .slice(0, 600)
}

/** The comment body for `items` (in key order) and the keys beyond the item limit. `request`: what its host calls a pull request. */
export function commentBody(items: readonly CommentItem[], overLimit: readonly string[], request: 'pull request' | 'merge request' = 'pull request'): string {
  const lines = [MARKER, `**Work items linked to this ${request}**`, '']
  for (const item of items) lines.push(`- [${item.key}](${item.url}) ${escapeMarkdown(item.title)}${item.takesBack ? ` _(this ${request} takes its change back)_` : ''}`)
  if (items.length === 0) lines.push(`_No work items are linked to this ${request} now._`)
  if (overLimit.length > 0) {
    lines.push('', `_This ${request} names more items than are linked (20 at most): ${overLimit.slice(0, 50).map((k) => escapeMarkdown(k)).join(', ')}._`)
  }
  lines.push('', '_Kept by Nexgile Specs. Links follow the work item keys in the title, description and branch name._')
  return lines.join('\n')
}

interface IssueComment {
  id: number
  body?: string | null
  user?: { login?: string; type?: string } | null
}

/** The marker comment the App wrote on the pull request, or null. */
export async function findMarkerComment(client: GitHubClient, token: string, repo: string, number: number, botLogin: string | null): Promise<IssueComment | null> {
  const { owner, name } = splitRepo(repo)
  for (let page = 1; page <= COMMENT_PAGES; page++) {
    const res = await client.request<IssueComment[]>({
      endpoint: 'specs.pr_sync.comments',
      path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues/${number}/comments`,
      auth: { kind: 'token', token },
      query: { per_page: 100, page },
    })
    const found = res.data.find((c) => typeof c.body === 'string' && c.body.startsWith(MARKER) && (!botLogin || c.user?.login === botLogin))
    if (found) return found
    if (res.data.length < 100) return null
  }
  return null
}

/**
 * Writes `body` as the pull request's marker comment: edits the one there, or adds it unless `create` is false (no item
 * is linked: an old comment is edited to say so, and none is added). Answers what it did.
 */
export async function writeMarkerComment(client: GitHubClient, token: string, repo: string, number: number, body: string, botLogin: string | null, create = true): Promise<'created' | 'edited' | 'unchanged'> {
  const { owner, name } = splitRepo(repo)
  const existing = await findMarkerComment(client, token, repo, number, botLogin)
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues`
  if (existing) {
    if (existing.body === body) return 'unchanged'
    await client.request({ endpoint: 'specs.pr_sync.comment_edit', method: 'PATCH', path: `${base}/comments/${existing.id}`, auth: { kind: 'token', token }, json: { body } })
    return 'edited'
  }
  if (!create) return 'unchanged'
  await client.request({ endpoint: 'specs.pr_sync.comment_create', method: 'POST', path: `${base}/${number}/comments`, auth: { kind: 'token', token }, json: { body } })
  return 'created'
}
