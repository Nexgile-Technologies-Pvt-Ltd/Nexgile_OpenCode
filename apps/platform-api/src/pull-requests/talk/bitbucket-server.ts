/**
 * Bitbucket Data Center (PRQ-5). Its API (https://developer.atlassian.com/server/bitbucket/rest/v1005/api-group-pull-requests/), read 2026-12-31.
 *
 * - A review is made of comments with `state: PENDING`, which only their author sees, and is published as a whole with its text and its decision
 *   (`PUT …/review`), which names the commit that was read. Comments that the person began at Bitbucket and did not publish go along, as they do there.
 * - A decision without any comment goes to the list of participants instead: there is no review to publish.
 * - Of a range it takes the last line only.
 * - Through a relay (RPO-9) only the connection writes, one comment after the other: the relay lets no other request through (relay/git-requests.ts).
 */
import { anchorOf } from '../../review/hosts/bitbucket-server.ts'
import { FILES_MAX } from '../../review/hosts/bitbucket.ts'
import { SERVER_PERMISSIONS } from '../../modules/git/bitbucket/server.ts'
import type { BitbucketHostClient } from '../../specs/repo-sync/bitbucket-host-client.ts'
import { serverCommentsOf } from '../../specs/repo-sync/bitbucket-server-client.ts'
import { personOf } from '../../specs/repo-sync/request-to-read.ts'
import { waysOfNames } from './bitbucket-cloud.ts'
import { HeadMoved, HostAway, HostRefused, list, obj, PartRefused, placeOf, taken, takenPart, text, timeOf, whole, type HostComment, type HostConversation, type HostTalk, type HostVoice, type MergeWay, type Obj, type Say } from './host.ts'

const NAME = 'Bitbucket'
const { read: READ } = SERVER_PERMISSIONS
const COMMENTS_MAX = 5_000
const STRATEGIES: ReadonlyArray<readonly [string, MergeWay]> = [
  ['no-ff', 'merge'], ['ff', 'merge'], ['ff-only', 'fast_forward'], ['squash', 'squash'], ['squash-ff-only', 'squash'], ['rebase-no-ff', 'rebase_merge'], ['rebase-ff-only', 'rebase'],
]

function commentOf(c: Obj, url: string): HostComment {
  const by = obj(c.author)
  return { id: String(whole(c.id)), author: personOf(by.id, by.name, by.displayName), isProgram: by.type === 'SERVICE', body: text(c.text) ?? '', at: timeOf(c.createdDate), url: `${url}/overview?commentId=${c.id as number}`, verdict: null }
}

export function conversationsAtServer(comments: readonly Obj[], url: string): HostConversation[] {
  const answers = (c: Obj): Obj[] => list(c.comments).filter((a) => whole(a.id) !== null).flatMap((a) => [a, ...answers(a)])
  return comments.filter((c) => c.state !== 'PENDING').map((first) => {
    const anchor = obj(first.anchor)
    const [path, line, side] = [text(anchor.path), whole(anchor.line), anchor.fileType === 'FROM' ? 'old' : 'new'] as const
    const isOutdated = anchor.orphaned === true && line !== null
    return {
      key: String(first.id), path: side === 'old' ? (text(anchor.srcPath) ?? path) : path, isOutdated, isSolved: first.threadResolved === true || (first.severity === 'BLOCKER' && first.state === 'RESOLVED'),
      // the page names a file by the name that it has now
      spot: path && line !== null && !isOutdated ? { path, side, from: line, to: line } : null,
      comments: [first, ...answers(first).sort((a, b) => (a.id as number) - (b.id as number))].map((c) => commentOf(c, url)),
    }
  })
}

const waysThere = async (client: BitbucketHostClient): Promise<string[]> => {
  const config = obj((await client.find('settings.pull_requests', '/settings/pull-requests', { scope: READ }))?.mergeConfig)
  const names = list(config.strategies).filter((s) => s.enabled !== false).flatMap((s) => text(s.id) ?? [])
  const usual = text(obj(config.defaultStrategy).id)
  const all = names.length > 0 ? names : ['no-ff']
  return usual && all.includes(usual) ? [usual, ...all.filter((n) => n !== usual)] : all
}

export function bitbucketServerTalk(client: BitbucketHostClient): HostTalk {
  return {
    async conversations(number, _head, url) {
      const found = await serverCommentsOf(client, number)
      return { conversations: conversationsAtServer(found.slice(0, COMMENTS_MAX), url), isMore: found.length > COMMENTS_MAX }
    },
    // who may only read does not see the settings: then the server says no when it has to
    ways: async () => waysOfNames(await waysThere(client).catch(() => ['no-ff']), STRATEGIES),
  }
}

const atOf = (anchor: Obj | null, above: string | null): string => above ?? (anchor === null ? '' : JSON.stringify([anchor.path, anchor.line, anchor.fileType]))
/** The comments of the person that are not published yet: whole conversations of theirs, and answers in those of others. */
function pendingOf(body: unknown): Array<{ text: string; at: string; comment: Obj }> {
  const inThread = (c: Obj, above: string | null): Array<{ text: string; at: string; comment: Obj }> => [
    ...(c.state === 'PENDING' ? [{ text: (text(c.text) ?? '').trim(), at: atOf(above === null && c.anchor ? obj(c.anchor) : null, above), comment: c }] : []),
    ...list(c.comments).flatMap((a) => inThread(a, String(c.id))),
  ]
  return list(obj(body).values).flatMap((c) => inThread(c, null))
}

/** `slug`: looks up the short name of whoever writes, for a decision without comments; null for the connection. */
export function bitbucketServerVoice(reads: BitbucketHostClient, say: Say, o: { slug: (() => Promise<string>) | null; isRelayed: boolean }): HostVoice {
  const at = (number: number, rest: string): string => `/pull-requests/${number}${rest}`
  const isAt = async (number: number, head: string): Promise<boolean> => (await reads.pullRequest(number))?.head === head
  const moved = () => new HeadMoved('The pull request has another commit now.')

  return {
    async send({ number, head, decision, body, comments }, notes) {
      const paths = new Set(comments.flatMap((c) => c.spot?.path ?? []))
      const files = new Map(paths.size > 0 ? (await reads.listPullRequestFiles(number, FILES_MAX, true, paths)).files.map((f) => [f.path, f]) : [])
      if (!(await isAt(number, head))) throw moved()
      const isWhole = !o.isRelayed
      const made: Array<{ id: string; there: number; version: number; isBeside: boolean }> = []
      const takeAway = async (some: typeof made): Promise<void> => {
        for (const c of [...some].reverse()) await say('comments.delete', { method: 'DELETE', path: at(number, `/comments/${c.there}?version=${c.version}`) }).catch(() => {})
      }
      // what a program had written that stopped before it was published; the person's own go along with the review
      const pending = isWhole && comments.length > 0 ? pendingOf((await say('review.get', { path: at(number, '/review?limit=500') })).body) : []
      const status = decision === 'approve' ? 'APPROVED' : decision === 'ask_for_changes' ? 'NEEDS_WORK' : null
      try {
        for (const { id, spot, replyTo, body: words } of comments) {
          const file = spot ? files.get(spot.path) : undefined
          const anchor = file && spot ? anchorOf(file, placeOf(spot)) : null
          if (replyTo !== null && !/^\d{1,15}$/.test(replyTo)) throw new PartRefused('comment', id, 'There is no such conversation at Bitbucket.')
          if (spot && !anchor) throw new PartRefused('comment', id, 'This line is not in the changes that Bitbucket shows for this commit.')
          if (!isWhole) await notes.tries({ comments: [id], body: false })
          const json = { text: words, ...(anchor ? { anchor } : {}), ...(replyTo ? { parent: { id: Number(replyTo) } } : {}), ...(isWhole ? { state: 'PENDING' } : {}) }
          const before = pending.findIndex((p) => p.text === words.trim() && p.at === atOf(anchor, replyTo))
          const answer = before >= 0 ? pending.splice(before, 1)[0]!.comment : obj(takenPart(await say('comments.create', { method: 'POST', path: at(number, '/comments'), json }), NAME, 'comment', id).body)
          const there = whole(answer.id)
          if (there === null) throw new HostAway('Bitbucket gave the comment no id.')
          made.push({ id, there, version: whole(answer.version) ?? 0, isBeside: anchor !== null })
          if (!isWhole) await notes.stands({ comments: [id], body: false })
        }
      } catch (err) {
        if (isWhole) await takeAway(made)
        throw err
      }
      const beside = made.filter((c) => c.isBeside)
      // it takes no commit with a comment: one that a push overtook could stand at another line
      if (beside.length > 0 && !(await isAt(number, head))) {
        if (!isWhole) await notes.gone(beside.map((c) => c.id))
        await takeAway(isWhole ? made : beside)
        throw moved()
      }
      if (isWhole && made.length > 0) {
        const parts = { comments: made.map((c) => c.id), body: body !== '' }
        await notes.tries(parts)
        const said = await say('review', { method: 'PUT', path: at(number, '/review'), json: { ...(body === '' ? {} : { commentText: body }), lastReviewedCommit: head, ...(status ? { participantStatus: status } : {}) } })
        if (said.status >= 300) await takeAway(made)
        takenPart(said, NAME, status ? 'decision' : 'comment')
        await notes.stands(parts)
        return
      }
      if (body !== '') {
        await notes.tries({ comments: [], body: true })
        takenPart(await say('comments.create', { method: 'POST', path: at(number, '/comments'), json: { text: body } }), NAME, 'body')
        await notes.stands({ comments: [], body: true })
      }
      if (status === null) return
      if (o.slug === null) throw new Error('a decision needs the account of a person')
      const slug = await o.slug()
      takenPart(await say('participants.update', { method: 'PUT', path: at(number, `/participants/${encodeURIComponent(slug)}`), json: { status, lastReviewedCommit: head } }), NAME, 'decision')
    },

    async merge(number, head, way) {
      const pr = obj(taken(await say('pull_requests.get', { path: at(number, '') }), NAME).body)
      if (text(obj(pr.fromRef).latestCommit) !== head) throw moved()
      const strategyId = (await waysThere(reads).catch(() => ['no-ff'])).find((name) => STRATEGIES.some(([n, w]) => n === name && w === way))
      if (!strategyId) throw new HostRefused('words', 'Bitbucket does not let this repository be merged in this way.')
      const answer = obj(taken(await say('merge', { method: 'POST', path: at(number, `/merge?version=${whole(pr.version) ?? 0}`), json: { version: pr.version, strategyId } }), NAME).body)
      return answer.state === 'MERGED' ? 'merged' : 'asked'
    },
  }
}
