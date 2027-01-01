/** Who speaks the answers of a talk and how long a person may talk in a day (EVR-4, docs/cloud/talk-with-the-agent.md): `org_ai_policies.talk`, chosen under Settings, AI. */
import type { OrgTx } from '@nexgile/db'
import { type OrgTalk, OrgDictationPlace, TALK_LIMITS, type TalkVoice } from '@nexgile/platform-client'
import { z } from 'zod'
import { speechRows } from '../../modules/dictation/place.ts'
import { usedToday } from './minutes.ts'
import { voiceRouteOf } from './voices.ts'

const Kept = z.object({ place: OrgDictationPlace, minutesPerDay: z.int().min(1).max(TALK_LIMITS.minutesMax).nullable() })

export interface TalkChoice {
  place: OrgDictationPlace
  minutesPerDay: number | null
  version: number
  at: Date | null
}

export async function talkChoiceOf(tx: OrgTx): Promise<TalkChoice> {
  const [row] = await tx.named('talk.choice')<{ talk: unknown; talk_version: number; talk_at: Date | null }>`
    select talk, talk_version, talk_at from org_ai_policies where org_id = ${tx.orgId}`
  const read = Kept.safeParse(row?.talk)
  return {
    // A choice that this release cannot read is one of a newer release: the strictest reading of it
    ...(read.success ? read.data : { place: row?.talk ? { kind: 'browser' as const } : { kind: 'any' as const }, minutesPerDay: TALK_LIMITS.minutesPerDay }),
    version: Number(row?.talk_version ?? 0),
    at: row?.talk_at ?? null,
  }
}

/** The shared connections with a voice, by their name. */
export async function talkVoices(tx: OrgTx): Promise<TalkVoice[]> {
  return (await speechRows(tx)).flatMap((row) => {
    const route = voiceRouteOf(row)
    return route ? [{ connection: row.slug, name: row.name, model: route.model || 'Grok text-to-speech' }] : []
  })
}

export async function getTalk(tx: OrgTx, who: { userId: string; mayTalk: boolean; mayChange: boolean }, now: number): Promise<OrgTalk> {
  const { place, minutesPerDay, version, at } = await talkChoiceOf(tx)
  const voices = await talkVoices(tx)
  return {
    place, minutesPerDay, voices, version,
    isGone: place.kind === 'connection' && !voices.some((one) => one.connection === place.connection),
    usedSeconds: await usedToday(tx, who.userId, now),
    mayTalk: who.mayTalk, mayChange: who.mayChange, updatedAt: at ? at.toISOString() : null,
  }
}
