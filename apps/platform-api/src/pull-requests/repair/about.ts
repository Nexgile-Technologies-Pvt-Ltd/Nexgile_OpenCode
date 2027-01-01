/** What an agent can repair of a pull request besides the findings of the automatic review (PRQ-5): a comment that somebody writes, a conversation at the host, a check that failed. */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { PullRequestPlace, PullRequestRepair } from '@nexgile/platform-client'
import { fixesOf, fixOnCard } from '../../review/fix.ts'
import type { PeopleReviewsEnv } from '../review/env.ts'
import { repairsOf } from '../review/store.ts'
import type { HostConversation } from '../talk/host.ts'

export type RepairKind = 'draft' | 'conversation' | 'check'

export type RepairWhat =
  | { kind: 'draft'; key: string; place: PullRequestPlace | null; body: string }
  | { kind: 'conversation'; key: string; path: string | null; place: PullRequestPlace | null; said: Array<{ name: string; body: string }> }
  | { kind: 'check'; key: string; check: string; url: string | null }

/** As `pull_request_repairs.about` has it. */
export const aboutOf = ({ kind, key }: Pick<RepairWhat, 'kind' | 'key'>): string => `${kind}:${key}`

/** A check of one commit: its name can be long, and hold anything. */
export const checkOf = (head: string, name: string): string => `${head}:${createHash('sha256').update(name).digest('base64url').slice(0, 24)}`

export const draftAbout = (draft: { id: string; place: PullRequestPlace | null; body: string }): RepairWhat => ({ kind: 'draft', key: draft.id, place: draft.place, body: draft.body })

export const conversationOf = (c: HostConversation): RepairWhat => ({
  kind: 'conversation', key: c.key!, path: c.path, place: c.spot && { path: c.spot.path, side: c.spot.side, from: c.spot.from, to: c.spot.to },
  said: c.comments.map((m) => ({ name: m.author?.name ?? 'Somebody', body: m.body })),
})

/** The threads that repair something of this kind, by its key. */
export async function repairsView(tx: OrgTx, pullRequestId: string, kind: RepairKind, env: Pick<PeopleReviewsEnv, 'publicUrl' | 'now'>): Promise<Map<string, PullRequestRepair>> {
  const start = `${kind}:`
  const mine = [...(await repairsOf(tx, pullRequestId))].filter(([about]) => about.startsWith(start))
  const threads = await fixesOf(tx, mine.map(([, id]) => id))
  return new Map(mine.flatMap(([about, id]) => {
    const thread = threads.get(id)
    return thread ? [[about.slice(start.length), fixOnCard(thread, env.publicUrl, env.now())] as const] : []
  }))
}
