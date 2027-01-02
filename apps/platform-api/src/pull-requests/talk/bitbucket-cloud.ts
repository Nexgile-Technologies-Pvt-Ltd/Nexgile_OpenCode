/**
 * Bitbucket Cloud (PRQ-5). Its API (https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/), read 2026-12-31.
 *
 * - It has no way to send comments as one piece from outside its own page
 *   (https://community.atlassian.com/t5/Bitbucket-articles/New-in-pull-requests-Batched-comments/ba-p/2534448): they go one by one, the text after them and the
 *   decision last.
 * - A comment belongs to the pull request as it is at that moment, not to a commit. So the newest commit is asked for before and after, and comments that a push
 *   overtook are taken away again: they could stand at another line than the one on the page.
 */
import { inlineOf } from '../../review/hosts/bitbucket-cloud.ts'
import { CLOUD_SCOPES } from '../../modules/git/bitbucket/cloud.ts'
import { FILES_MAX } from '../../review/hosts/bitbucket.ts'
import type { BitbucketHostClient } from '../../specs/repo-sync/bitbucket-host-client.ts'
import { personOf } from '../../specs/repo-sync/request-to-read.ts'
import { HeadMoved, HostAway, HostRefused, obj, PartRefused, placeOf, taken, takenPart, text, timeOf, whole, wordsOf, type HostConversation, type HostTalk, type HostVoice, type MergeWay, type Obj, type Say, type Spot } from './host.ts'

const NAME = 'Bitbucket'
const COMMENTS_MAX = 5_000
const { readRequests: SCOPE } = CLOUD_SCOPES
/** Its names for the ways to merge, the first of each way is taken. */
const STRATEGIES: ReadonlyArray<readonly [string, MergeWay]> = [
  ['merge_commit', 'merge'], ['squash', 'squash'], ['fast_forward', 'fast_forward'], ['squash_fast_forward', 'squash'], ['rebase_fast_forward', 'rebase'], ['rebase_merge', 'rebase_merge'],
]

function spotOf(inline: Obj): Spot | null {
  const path = text(inline.path)
  const [now, before] = [whole(inline.to), whole(inline.from)]
  const line = now ?? before
  if (!path || line === null) return null
  const start = whole(now !== null ? inline.start_to : inline.start_from)
  return { path, side: now !== null ? 'new' : 'old', from: start !== null && start <= line ? start : line, to: line }
}

export function conversationsAtCloud(comments: readonly Obj[]): HostConversation[] {
  const talks = new Map<number, HostConversation>()
  const firstOf = new Map<number, number>()
  for (const c of comments.filter((x) => whole(x.id) !== null && x.pending !== true).sort((a, b) => (a.id as number) - (b.id as number))) {
    const [id, parent, by] = [c.id as number, whole(obj(c.parent).id), obj(c.user)]
    // an answer names the comment above it, not the first one
    const first = parent === null ? id : firstOf.get(parent)
    if (first === undefined) continue
    firstOf.set(id, first)
    if (c.deleted === true) continue
    const comment = {
      id: String(id), author: personOf(by.uuid, by.nickname, by.display_name), isProgram: by.type !== undefined && by.type !== 'user', body: text(obj(c.content).raw) ?? '',
      at: timeOf(c.created_on), url: text(obj(obj(c.links).html).href), verdict: null,
    }
    const talk = talks.get(first)
    if (talk) {
      talk.comments.push(comment)
      continue
    }
    const inline = obj(c.inline)
    const spot = spotOf(inline)
    const isOutdated = inline.outdated === true
    talks.set(first, { key: String(id), path: text(inline.path), spot: isOutdated ? null : spot, isOutdated, isSolved: c.resolution !== null && c.resolution !== undefined, comments: [comment] })
  }
  return [...talks.values()]
}

const waysThere = async (client: BitbucketHostClient, number: number): Promise<string[]> => {
  const branch = obj(obj((await client.find('pull_requests.get', `/pullrequests/${number}`, { scope: SCOPE }))?.destination).branch)
  const names = Array.isArray(branch.merge_strategies) ? branch.merge_strategies.filter((s): s is string => typeof s === 'string') : STRATEGIES.slice(0, 3).map(([name]) => name)
  const usual = text(branch.default_merge_strategy)
  return usual && names.includes(usual) ? [usual, ...names.filter((n) => n !== usual)] : names
}
export const waysOfNames = (names: readonly string[], known: ReadonlyArray<readonly [string, MergeWay]>): MergeWay[] => [...new Set(names.flatMap((name) => known.find(([n]) => n === name)?.[1] ?? []))]

export function bitbucketCloudTalk(client: BitbucketHostClient): HostTalk {
  return {
    async conversations(number) {
      // what is inside of a comment comes shortened in a list (https://community.atlassian.com/forums/Bitbucket-questions/Pull-Request-Comment-Source-and-Destination-Rev/qaq-p/2855769): that its line is gone is asked for
      const found = await client.pages('comments.list', `/pullrequests/${number}/comments?pagelen=100&sort=created_on&fields=%2Bvalues.inline.outdated`, COMMENTS_MAX, { scope: SCOPE })
      return { conversations: conversationsAtCloud(found?.items ?? []), isMore: found?.more ?? false }
    },
    ways: async (number) => waysOfNames(await waysThere(client, number), STRATEGIES),
  }
}

export function bitbucketCloudVoice(reads: BitbucketHostClient, say: Say): HostVoice {
  const at = (number: number, rest: string): string => `/pullrequests/${number}${rest}`
  const isAt = async (number: number, head: string): Promise<boolean> => {
    const pr = await reads.pullRequest(number)
    // it gives the beginning of the commit's id
    return pr !== null && pr.head !== null && head.startsWith(pr.head)
  }
  const moved = () => new HeadMoved('The pull request has another commit now.')

  return {
    async send({ number, head, decision, body, comments }, notes) {
      const beside = comments.some((c) => c.spot)
      const patches = new Map(beside ? (await reads.listPullRequestFiles(number, FILES_MAX)).files.map((f) => [f.path, f.patch]) : [])
      if (!(await isAt(number, head))) throw moved()
      const create = (words: string, more: Obj = {}) => say('comments.create', { method: 'POST', path: at(number, '/comments'), json: { content: { raw: words }, ...more } })
      const made: Array<{ id: string; there: number }> = []
      for (const { id, spot, replyTo, body: words } of comments) {
        const inline = spot && patches.has(spot.path) ? inlineOf(patches.get(spot.path) ?? null, { path: spot.path, place: placeOf(spot) }) : null
        if (replyTo !== null && !/^\d{1,15}$/.test(replyTo)) throw new PartRefused('comment', id, 'There is no such conversation at Bitbucket.')
        if (spot && !inline) throw new PartRefused('comment', id, 'This line is not in the changes that Bitbucket shows for this commit.')
        await notes.tries({ comments: [id], body: false })
        const there = whole(obj(takenPart(await create(words, { ...(inline ? { inline } : {}), ...(replyTo ? { parent: { id: Number(replyTo) } } : {}) }), NAME, 'comment', id).body).id)
        if (there === null) throw new HostAway('Bitbucket gave the comment no id.')
        if (inline) made.push({ id, there })
        await notes.stands({ comments: [id], body: false })
      }
      if (made.length > 0 && !(await isAt(number, head))) {
        await notes.gone(made.map((c) => c.id))
        for (const { there } of made) await say('comments.delete', { method: 'DELETE', path: at(number, `/comments/${there}`) })
        throw moved()
      }
      if (body !== '') {
        await notes.tries({ comments: [], body: true })
        takenPart(await create(body), NAME, 'body')
        await notes.stands({ comments: [], body: true })
      }
      if (decision === 'comment') return
      const said = await say(decision, { method: 'POST', path: at(number, decision === 'approve' ? '/approve' : '/request-changes') })
      // 409: they decided so before
      if (said.status !== 409) takenPart(said, NAME, 'decision')
    },

    async merge(number, head, way) {
      if (!(await isAt(number, head))) throw moved()
      const strategy = (await waysThere(reads, number)).find((name) => STRATEGIES.some(([n, w]) => n === name && w === way))
      if (!strategy) throw new HostRefused('words', 'Bitbucket does not let this branch be merged in this way.')
      const said = await say('merge', { method: 'POST', path: at(number, '/merge'), json: { type: 'pullrequest', merge_strategy: strategy } })
      if (said.status === 409) throw new HostRefused('words', wordsOf(said, NAME))
      // 202: a job there does it
      return taken(said, NAME).status === 202 ? 'asked' : 'merged'
    },
  }
}
