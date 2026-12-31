/**
 * RPO-9 (#983): what a relay passes on of a Git server's webhook. The server is inside the customer's network and calls the relay
 * there; the relay knows the secret and compares it, and platform-api is told what happened in the shapes that the webhooks of
 * servers outside have here, without what nobody reads: the names and addresses of people, the messages of commits, addresses.
 *
 * - **GitLab**: the fields of `Push Hook`, `Tag Push Hook` and `Merge Request Hook` that this service reads (`gitlabContent`), so that
 *   `gitlabPush` makes the common shape of a push (`modules/git/push.ts`) of it as of the whole message. Of a comment (`Note Hook`) that
 *   begins with `/nexgile` only that line (PRQ-3); of any other, and of pipelines, releases, deployments and issues, only that there is one (AUT-3).
 * - **Bitbucket Data Center**: a `HostEvent` (`modules/git/ref-updates.ts`), which is all that is kept of one anyway.
 *
 * Pure, and used in both programs.
 */
import { z } from 'zod'
import { BITBUCKET_PUSH_EVENTS, BITBUCKET_SERVER_EVENTS, bitbucketEventOf } from '../modules/git/bitbucket/events.ts'
import { askingNoteOf, GITLAB_NOTE_EVENT } from '../modules/git/gitlab-note.ts'
import { objectOf, textOf, type Obj } from '../modules/git/ref-updates.ts'

/** AUT-3: passed on as a sign that something is there to look at, without what it says. */
const GITLAB_SIGNS = ['Pipeline Hook', 'Release Hook', 'Deployment Hook', 'Issue Hook', 'Work Item Hook'] as const
export const GITLAB_EVENTS = ['Push Hook', 'Tag Push Hook', 'Merge Request Hook', GITLAB_NOTE_EVENT, ...GITLAB_SIGNS] as const

/** What an event is about, and what is passed on of it. */
export interface PassedEvent {
  event: string
  /** `group/project` or `PROJECT/repository`: looked up in the relay's list. */
  repository: string
  content: Obj
}

type Shape = { readonly [field: string]: true | Shape | readonly [Shape] }
/** The fields that this service reads of GitLab's messages (push.ts, repo-sync/webhook.ts, urgent-fixes, drift and runners/watches.ts). */
const GITLAB_FIELDS: Shape = {
  object_kind: true,
  ref: true,
  before: true,
  after: true,
  total_commits_count: true,
  commits: [{ added: true, modified: true, removed: true }],
  project: { id: true, default_branch: true, visibility_level: true },
  object_attributes: { iid: true, action: true, state: true, source_branch: true, target_branch: true, oldrev: true, merge_commit_sha: true, squash_commit_sha: true, last_commit: { id: true } },
  labels: [{ title: true }],
  changes: { draft: { previous: true, current: true }, work_in_progress: { previous: true, current: true } },
}
/** GitLab lists at most 20 commits, and a page can have some hundred labels. */
const LIST_MAX = 500

const isPlain = (v: unknown) => v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
const isList = (shape: true | Shape | readonly [Shape]): shape is readonly [Shape] => Array.isArray(shape)

/** The value with the fields of the shape, and lists of plain values as they are. */
function picked(value: unknown, shape: true | Shape | readonly [Shape]): unknown {
  if (shape === true) return isPlain(value) ? value : Array.isArray(value) && value.every(isPlain) ? value : undefined
  if (isList(shape)) return Array.isArray(value) ? value.slice(0, LIST_MAX).map((one) => picked(one, shape[0])).filter((one) => one !== undefined) : undefined
  const from = objectOf(value)
  if (!from) return undefined
  return Object.fromEntries(Object.entries(shape).flatMap(([field, below]) => {
    const kept = field in from ? picked(from[field], below) : undefined
    return kept === undefined ? [] : [[field, kept]]
  }))
}

export const gitlabContent = (body: Obj): Obj => picked(body, GITLAB_FIELDS) as Obj
/** Of a sign: which repository, and whether a pipeline or a deployment is over. */
const SIGN_FIELDS: Shape = { object_kind: true, project: { id: true, default_branch: true }, status: true, object_attributes: { status: true } }
const signContent = (body: Obj): Obj => picked(body, SIGN_FIELDS) as Obj
const isSign = (event: string): boolean => (GITLAB_SIGNS as readonly string[]).includes(event)

/** GitLab's event; null for one that nobody reads. */
export function gitlabPassed(event: string, body: Obj): PassedEvent | null {
  const repository = textOf(objectOf(body.project)?.path_with_namespace)
  if (!(GITLAB_EVENTS as readonly string[]).includes(event) || !repository) return null
  return { event, repository, content: event === GITLAB_NOTE_EVENT ? noteContent(body) : isSign(event) ? signContent(body) : gitlabContent(body) }
}

/** Of a comment only the line that asks something of us; of one that does not, that there is one. */
function noteContent(body: Obj): Obj {
  const asking = askingNoteOf(GITLAB_NOTE_EVENT, body)
  if (!asking) return { project: gitlabContent(body).project }
  return { project: gitlabContent(body).project, object_attributes: { id: asking.id, note: asking.asks, noteable_type: 'MergeRequest', ...(asking.edited ? { action: 'update' } : {}) }, merge_request: { iid: asking.mergeRequest } }
}

/** Bitbucket Data Center's event; null for one that nobody reads. */
export function bitbucketPassed(event: string, body: Obj): PassedEvent | null {
  if (!(BITBUCKET_SERVER_EVENTS as readonly string[]).includes(event)) return null
  const at = (BITBUCKET_PUSH_EVENTS as readonly string[]).includes(event) ? objectOf(body.repository) : objectOf(objectOf(objectOf(body.pullRequest)?.toRef)?.repository)
  const [key, slug] = [textOf(objectOf(at?.project)?.key, 200), textOf(at?.slug, 200)]
  const content = bitbucketEventOf(event, body)
  return key && slug && content ? { event, repository: `${key}/${slug}`, content: content as unknown as Obj } : null
}

const Commit = z.string().regex(/^[0-9a-f]{40}$/).nullable()
const RefName = z.string().min(1).max(1024)
const HostEventContent = z.strictObject({
  repositoryId: z.string().regex(/^\d{1,16}$/),
  defaultBranch: RefName.nullable(),
  /** `KEY/slug`, so that a repository that was renamed is read under its new name at once (#1176) */
  fullName: z.string().max(401).regex(/^[^\s/]+\/[^\s/]+$/).optional(),
  refs: z.array(z.strictObject({ name: RefName, before: Commit, after: Commit, forced: z.boolean().optional() })).max(1000).optional(),
  pullRequest: z.strictObject({
    number: z.number().int().min(1), state: z.enum(['open', 'merged', 'closed']), branch: RefName, headSha: Commit, mergeCommitSha: Commit,
    // a relay of before the automatic review sends neither
    target: RefName.nullish(), isFromFork: z.literal(true).optional(),
  }).optional(),
  // PRQ-3: a comment that asks something of us
  comment: z.strictObject({ id: z.number().int().min(1), asks: z.string().min(1).max(200).regex(/^\/nexgile(?!\S)/i) }).optional(),
})

/** What came from a relay, as platform-api keeps it; null: it is not of this shape. A relay runs at a customer's, so it is read as strictly as a webhook. */
export function contentFromRelay(kind: 'gitlab' | 'bitbucket', event: string, content: Obj): Obj | null {
  if (kind === 'gitlab') {
    if (!(GITLAB_EVENTS as readonly string[]).includes(event)) return null
    if (event !== GITLAB_NOTE_EVENT && !isSign(event)) return gitlabContent(content)
    // a sign without the number of its project is about nothing
    const sign = isSign(event) ? signContent(content) : noteContent(content)
    return typeof objectOf(sign.project)?.id === 'number' ? sign : null
  }
  if (!(BITBUCKET_SERVER_EVENTS as readonly string[]).includes(event)) return null
  const read = HostEventContent.safeParse(content)
  return read.success && Boolean(read.data.refs?.length) !== Boolean(read.data.pullRequest) ? (read.data as unknown as Obj) : null
}
