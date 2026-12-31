/**
 * Azure DevOps (PRQ-5). Version 7.1 of its API (https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-threads,
 * https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-reviewers,
 * https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-requests/update), read 2026-12-31.
 *
 * - It knows no review: each comment is a thread of its own, the text of the whole is one more, and the decision is the vote of a reviewer: 10 approves, -5 waits
 *   for the author. So a refusal ends it where it is, and what stands there stays.
 * - A thread names the iteration that was read, so that its lines are right also when a push comes in this moment. With `$iteration` a list tells where the threads
 *   stand in the newest one.
 * - Merging is a job there: `mergeStatus` says how it goes.
 */
import { itemsOf, objectOf } from '../../modules/git/azure-devops/api.ts'
import { threadContextOf } from '../../review/hosts/azure-devops.ts'
import { AZURE_COMPARE_MAX_FILES, type AzureDevOpsHostClient } from '../../specs/repo-sync/azure-host-client.ts'
import type { ComparedFileChanges } from '../../modules/git/github/client.ts'
import { personOf } from '../../specs/repo-sync/request-to-read.ts'
import { HeadMoved, HostAway, HostRefused, list, obj, PartRefused, placeOf, taken, takenPart, text, timeOf, whole, type CommentToSend, type HostConversation, type HostTalk, type HostVoice, type MergeWay, type Obj, type Say, type Spot } from './host.ts'

const NAME = 'Azure DevOps'
const VOTES = { approve: 10, ask_for_changes: -5 } as const
const CLOSED = new Set(['fixed', 'wontfix', 'closed', 'bydesign'])
const STRATEGIES = { merge: 'noFastForward', squash: 'squash', rebase: 'rebase', rebase_merge: 'rebaseMerge' } as const
/** "Limit merge types" (https://learn.microsoft.com/en-us/azure/devops/repos/git/branch-policies#limit-merge-types). */
const MERGE_TYPES_POLICY = 'fa4e907d-c16b-4a4c-9dfa-4916e5d171ab'
const LOOKS = 8
const LOOK_MS = 600

function spotOf(context: Obj): Spot | null {
  const path = text(context.filePath)?.replace(/^\//, '')
  for (const [side, name] of [['new', 'right'], ['old', 'left']] as const) {
    const [from, to] = [whole(obj(context[`${name}FileStart`]).line), whole(obj(context[`${name}FileEnd`]).line)]
    if (path && from !== null && to !== null) return { path, side, from: Math.min(from, to), to: Math.max(from, to) }
  }
  return null
}

export function conversationsAtAzure(threads: readonly Obj[], url: string): HostConversation[] {
  return threads.flatMap((t) => {
    const id = whole(t.id)
    const said = list(t.comments).filter((c) => c.commentType !== 'system' && c.isDeleted !== true && whole(c.id) !== null)
    if (id === null || t.isDeleted === true || said.length === 0) return []
    const context = obj(t.threadContext)
    const spot = spotOf(context)
    const criteria = obj(obj(t.pullRequestThreadContext).trackingCriteria)
    // it stood at lines once: those are gone
    const isOutdated = spot === null && spotOf({ filePath: criteria.origFilePath, rightFileStart: criteria.origRightFileStart, rightFileEnd: criteria.origRightFileEnd, leftFileStart: criteria.origLeftFileStart, leftFileEnd: criteria.origLeftFileEnd }) !== null
    return [{
      key: String(id), path: text(context.filePath)?.replace(/^\//, '') ?? null, spot, isOutdated, isSolved: CLOSED.has(String(t.status).toLowerCase()),
      comments: said.map((c) => {
        const by = obj(c.author)
        return {
          id: `${id}-${c.id as number}`, author: personOf(by.id, by.uniqueName, by.displayName), isProgram: /^(?:svc|aadsp|s2s)\./.test(text(by.descriptor) ?? ''), body: text(c.content) ?? '',
          at: timeOf(c.publishedDate), url: `${url}?discussionId=${id}`, verdict: null,
        }
      }),
    }]
  })
}

export function azureTalk(client: AzureDevOpsHostClient): HostTalk {
  const read = async (op: string, path: string): Promise<Obj[]> => itemsOf(client.ok(op, await client.send(op, path)))
  return {
    async conversations(number, _head, url) {
      const iterations = (await read('iterations.list', `/pullRequests/${number}/iterations`)).flatMap((i) => whole(i.id) ?? [])
      const newest = Math.max(0, ...iterations)
      const threads = await read('threads.list', `/pullRequests/${number}/threads${newest > 0 ? `?$iteration=${newest}&$baseIteration=0` : ''}`)
      return { conversations: conversationsAtAzure(threads, url), isMore: false }
    },
    async ways(number) {
      const all: MergeWay[] = ['merge', 'squash', 'rebase', 'rebase_merge']
      const pr = objectOf(client.ok('pull_requests.get', await client.send('pull_requests.get', `/pullrequests/${number}`)))
      const project = text(obj(obj(pr.repository).project).id)
      if (!project) return all
      const said = await client.send('policies.list', `/${encodeURIComponent(project)}/_apis/policy/evaluations?artifactId=${encodeURIComponent(`vstfs:///CodeReview/CodeReviewId/${project}/${number}`)}&api-version=7.1-preview.1`)
      const limits = said.status === 200 ? itemsOf(said).map((e) => obj(e.configuration)).filter((c) => obj(c.type).id === MERGE_TYPES_POLICY && c.isEnabled !== false).map((c) => obj(c.settings)) : []
      const names = { merge: 'allowNoFastForward', squash: 'allowSquash', rebase: 'allowRebase', rebase_merge: 'allowRebaseMerge' } as const
      const allowed = all.filter((way) => limits.every((settings) => settings[names[way as keyof typeof names]] === true))
      return allowed.length > 0 ? allowed : all
    },
  }
}

/** `reads`: the connection, which looks up the lines; `person`: the id of whoever writes, for their vote; null for the connection. */
export function azureVoice(reads: AzureDevOpsHostClient, say: Say, person: string | null, sleep: (ms: number) => Promise<void> = (ms) => Bun.sleep(ms)): HostVoice {
  const at = (number: number, rest: string): string => `/pullRequests/${number}${rest}`
  const said = (body: string, parent = 0) => ({ parentCommentId: parent, content: body, commentType: 'text' })

  /** Where each comment goes, in the iteration of this commit. */
  const contextsAt = async (number: number, head: string, comments: readonly CommentToSend[]): Promise<(c: CommentToSend) => Obj | null> => {
    const paths = new Set(comments.flatMap((c) => c.spot?.path ?? []))
    if (paths.size === 0) return () => null
    const iteration = await reads.iterationAt(number, head)
    if (!iteration) throw new HostAway('Azure DevOps has not looked at the last push to the pull request yet.')
    const wanted = iteration.files.slice(0, AZURE_COMPARE_MAX_FILES).filter((f) => paths.has(f.path))
    const diffs = new Map((await reads.diffsOf(wanted)).map((d): [string, ComparedFileChanges] => [d.path, d]))
    return ({ spot }) => {
      const change = wanted.find((f) => f.path === spot?.path)
      const threadContext = change && spot ? threadContextOf({ change, patch: diffs.get(change.path)?.patch ?? null }, placeOf(spot)) : null
      if (!change || !threadContext) return null
      return { threadContext, pullRequestThreadContext: { ...(change.tracking === undefined ? {} : { changeTrackingId: change.tracking }), iterationContext: { firstComparingIteration: iteration.id, secondComparingIteration: iteration.id } } }
    }
  }

  return {
    async send({ number, head, decision, body, comments }, notes) {
      const contextOf = await contextsAt(number, head, comments)
      for (const comment of comments) {
        const { id, spot, replyTo, body: words } = comment
        const context = contextOf(comment)
        if (spot && !context) throw new PartRefused('comment', id, 'This line is not in the changes that Azure DevOps shows for this commit.')
        await notes.tries({ comments: [id], body: false })
        const answer = replyTo !== null
          ? await say('comments.create', { method: 'POST', path: at(number, `/threads/${encodeURIComponent(replyTo)}/comments`), json: said(words, 1) })
          : await say('threads.create', { method: 'POST', path: at(number, '/threads'), json: { comments: [said(words)], status: 'active', ...context } })
        takenPart(answer, NAME, 'comment', id)
        await notes.stands({ comments: [id], body: false })
      }
      if (body !== '') {
        await notes.tries({ comments: [], body: true })
        // open conversations can stop a merge; this one asks for nothing
        takenPart(await say('threads.create', { method: 'POST', path: at(number, '/threads'), json: { comments: [said(body)], status: 'closed' } }), NAME, 'body')
        await notes.stands({ comments: [], body: true })
      }
      if (decision === 'comment') return
      if (person === null) throw new Error('a decision needs the account of a person')
      // a vote names no commit
      if ((await reads.pullRequest(number))?.sha !== head) throw new HeadMoved('The pull request has another commit now.')
      takenPart(await say('reviewers.vote', { method: 'PUT', path: at(number, `/reviewers/${encodeURIComponent(person)}`), json: { id: person, vote: VOTES[decision] } }), NAME, 'decision')
    },

    async merge(number, head, way) {
      const mergeStrategy = STRATEGIES[way as keyof typeof STRATEGIES]
      if (!mergeStrategy) throw new HostRefused('words', 'Azure DevOps does not merge in this way.')
      const address = `/pullrequests/${number}`
      const said = await say('pull_requests.complete', { method: 'PATCH', path: address, json: { status: 'completed', lastMergeSourceCommit: { commitId: head }, completionOptions: { mergeStrategy } } })
      if (said.status >= 300 && (await reads.pullRequest(number))?.sha !== head) throw new HeadMoved('The pull request has another commit now.')
      let answer = obj(taken(said, NAME).body)
      for (let look = 0; ; look++) {
        if (answer.status === 'completed') return 'merged'
        const status = String(answer.mergeStatus)
        if (status === 'conflicts') throw new HostRefused('words', 'Azure DevOps does not merge it: it has conflicts.')
        if (status === 'rejectedByPolicy') throw new HostRefused('words', text(answer.mergeFailureMessage) ?? 'Azure DevOps does not merge it: a policy of the branch is not met yet.')
        if (status === 'failure') throw new HostRefused('words', text(answer.mergeFailureMessage) ?? 'Azure DevOps could not merge it.')
        const now = text(obj(answer.lastMergeSourceCommit).commitId)
        if (now !== null && now !== head) throw new HeadMoved('The pull request has another commit now.')
        if (look === LOOKS) return 'asked'
        await sleep(LOOK_MS)
        answer = obj(taken(await say('pull_requests.get', { path: address }), NAME).body)
      }
    },
  }
}
