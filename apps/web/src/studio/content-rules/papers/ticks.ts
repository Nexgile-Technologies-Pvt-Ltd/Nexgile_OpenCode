/** What a person does with the files of one point, or the points of one file, while others do the same (GRD-3, END-5). */
import { useState } from 'react'
import type { StudioRulePaper } from '@nexgile/platform-client'
import { isUnanswered } from '../../studio-errors'
import type { Steps } from './PapersPage'

/** Only what the person ticked or unticked. All else is as it is now, also when it changes while the dialog stands open. */
export type Ticks = ReadonlyMap<string, boolean>
export const isTicked = (ticks: Ticks, id: string, isNow: boolean): boolean => ticks.get(id) ?? isNow

export function useTicks(isNow: (id: string) => boolean): { has(id: string): boolean; turn(id: string): void } {
  const [ticks, setTicks] = useState<Ticks>(() => new Map())
  return {
    has: (id) => isTicked(ticks, id, isNow(id)),
    turn: (id) => setTicks((was) => new Map(was).set(id, !isTicked(was, id, isNow(id)))),
  }
}

const digestOf = async (bytes: Uint8Array<ArrayBuffer>) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('')

/**
 * Sends files one by one. The service would keep the same file twice, so when nobody answered it looks whether the file has arrived: at once, and again
 * before it is sent another time.
 */
export function sendsFiles({ client, orgId, set }: Pick<Steps, 'client' | 'orgId' | 'set'>, point: string): (file: Blob, name: string) => Promise<void> {
  const params = { orgId, set }
  const unanswered = new WeakSet<Blob>()
  const isThere = async (name: string, bytes: Uint8Array<ArrayBuffer>) => {
    const digest = await digestOf(bytes)
    const { files } = await client.call('studio.rulePapers.page', { params })
    return files.some((file: StudioRulePaper) => file.name === name && file.digest === digest && file.points.includes(point))
  }
  return async (file, name) => {
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (unanswered.has(file) && await isThere(name, bytes)) return
    try {
      await client.call('studio.rulePapers.addFile', { params, query: { name, point } }, { rawBody: { contentType: 'application/octet-stream', bytes } })
    } catch (error) {
      if (!isUnanswered(error)) throw error
      unanswered.add(file)
      if (!await isThere(name, bytes).catch(() => false)) throw error
    }
  }
}
