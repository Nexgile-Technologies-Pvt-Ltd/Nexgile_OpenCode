/**
 * The one comment that this platform keeps on a pull request of GitLab, Azure DevOps or Bitbucket (SYNC-6's drift check, SPC-12's list of
 * work items). It is found again by the marker it begins with, among the comments that the connection's own identity wrote, and
 * its text is put in its place; a second one is never added while the first is there. GitHub's are written by the App
 * (`drift/comment.ts`, `specs/github/comment.ts`).
 */
import { withoutQuickActions } from '@nexgile/shared/threads/quick-actions'
import type { AzureDevOpsHostClient } from './azure-host-client.ts'
import type { BitbucketHostClient } from './bitbucket-host-client.ts'
import type { GitLabHostClient } from './gitlab-host-client.ts'

/** Pages of 100 notes read to find ours (a merge request with more gets a new one). */
const NOTE_PAGES = 10

interface OwnComment {
  body: string
  /** False when it went meanwhile, or belongs to somebody else. */
  replace(text: string): Promise<boolean>
}

export interface HostComments {
  /** A text that begins with the marker, as this host keeps it. */
  textOf(body: string): string
  /** The comments with the marker: one, or none. */
  own(number: number): Promise<OwnComment[]>
  create(number: number, text: string): Promise<void>
}

export async function gitlabComments(client: Pick<GitLabHostClient, 'currentUserId' | 'listMergeRequestNotes' | 'createMergeRequestNote' | 'updateMergeRequestNote'>, marker: string): Promise<HostComments> {
  const me = await client.currentUserId()
  return {
    // no line of it is an order to GitLab, such as `/merge`: what is there is compared with this
    textOf: withoutQuickActions,
    async own(number) {
      for (let page = 1; page <= NOTE_PAGES; page++) {
        const list = await client.listMergeRequestNotes(number, page)
        const ours = list.find((n) => !n.system && n.authorId === me && n.body.startsWith(marker))
        if (ours) return [{ body: ours.body, replace: (text) => client.updateMergeRequestNote(number, ours.id, text).then(() => true) }]
        if (list.length < 100) break
      }
      return []
    },
    create: async (number, text) => void (await client.createMergeRequestNote(number, text)),
  }
}

export async function azureComments(client: Pick<AzureDevOpsHostClient, 'currentUserId' | 'listComments' | 'createComment' | 'updateComment'>, marker: string): Promise<HostComments> {
  const me = await client.currentUserId()
  return {
    textOf: (body) => body,
    async own(number) {
      const ours = (await client.listComments(number)).find((c) => c.authorId === me && c.body.startsWith(marker))
      // a person can delete it between the two calls
      return ours ? [{ body: ours.body, replace: async (text) => (await client.updateComment(number, ours, text)) === 'updated' }] : []
    },
    create: async (number, text) => void (await client.createComment(number, text)),
  }
}

/** Bitbucket shows an HTML comment as text; a reference that nothing uses is not shown. */
export const bitbucketMark = (marker: string): string => `[//]: # (${/[\w-]+(?= -->)/.exec(marker)![0]})`

export function bitbucketComments(client: Pick<BitbucketHostClient, 'commentsWith' | 'createComment' | 'updateComment'>, marker: string): HostComments {
  const mark = bitbucketMark(marker)
  return {
    // a comment needs an empty line after a reference
    textOf: (body) => `${mark}\n\n${body.startsWith(marker) ? body.slice(marker.length).trimStart() : body}`,
    own: async (number) => (await client.commentsWith(number, mark)).map((c) => ({ body: c.body, replace: async (text) => (await client.updateComment(number, c.id, text)) === 'updated' })),
    create: (number, text) => client.createComment(number, text),
  }
}

/**
 * Puts `body` in the place of the comment that is there, or adds it. `skipSame`: a comment that says it already is left alone.
 * `create: false`: none is added.
 */
export async function writeHostComment(comments: HostComments, number: number, body: string, opts: { create?: boolean; skipSame?: boolean } = {}): Promise<'created' | 'updated' | 'unchanged'> {
  const text = comments.textOf(body)
  const own = await comments.own(number)
  // the hosts keep a text without the empty lines at its end
  if (opts.skipSame && own.some((c) => c.body.trimEnd() === text.trimEnd())) return 'unchanged'
  for (const c of own) if (await c.replace(text)) return 'updated'
  if (opts.create === false) return 'unchanged'
  await comments.create(number, text)
  return 'created'
}
