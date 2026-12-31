/** What an address of a published creation shows to whoever opened it (SHW-3). */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PublishedPage, VisitPublicationResponse } from '@nexgile/platform-client'
import type { Refusal } from '../../shell/address-refusals'
import { refusalOf } from '../../shell/address-refusals'
import { codeOf, detailsOf, detailString, isHandledBySession } from '../../shell/errors'
import { type Visit, type VisitClient, visitOf } from './visit'

export type PublishedLook =
  | { status: 'loading' }
  | { status: 'open'; page: PublishedPage; html: string }
  | ({ status: 'ask' } & Pick<Extract<VisitPublicationResponse, { state: 'ask' }>, 'person' | 'organization'>)
  | { status: 'gone' }
  /** From where they are the organisation is not reached (CTL-4). */
  | { status: 'refused'; refusal: Refusal }
  | { status: 'failed' }

/** A version that came out between the two questions is asked for once more. */
async function read(visit: Visit): Promise<PublishedLook | null> {
  try {
    for (let i = 0; ; i++) {
      const answer = await visit.open()
      if (answer.state === 'ask') return { status: 'ask', person: answer.person, organization: answer.organization }
      try {
        return { status: 'open', page: answer.page, html: await visit.page(answer.page.version) }
      } catch (error) {
        if (i > 1 || detailString(error, 'reason') !== 'other_version') throw error
      }
    }
  } catch (error) {
    if (isHandledBySession(error)) return null
    const code = codeOf(error)
    if (code === 'address_refused') return { status: 'refused', refusal: refusalOf(detailsOf(error)) }
    return { status: code === 'not_found' ? 'gone' : 'failed' }
  }
}

export interface Published {
  visit: Visit | null
  look: PublishedLook
  /** The version that is out, when it is another one than that on the screen. */
  newer: number | null
  again(): void
  onGone(): void
  onSeen(page: PublishedPage): void
}

/** `name` null: nothing to show yet. `round`: another number reads it anew and leaves what is there until then. */
export function usePublished(client: VisitClient, name: string | null, hasAccount: boolean, round = 0): Published {
  const visit = useMemo(() => (name === null ? null : visitOf(client, name, hasAccount)), [client, hasAccount, name])
  const [look, setLook] = useState<PublishedLook>({ status: 'loading' })
  const [newer, setNewer] = useState<number | null>(null)
  const [own, setOwn] = useState(0)
  useEffect(() => { setLook({ status: 'loading' }) }, [visit])
  useEffect(() => {
    if (!visit) return
    let isOver = false
    void read(visit).then((next) => {
      if (isOver || next === null) return
      setNewer(null)
      setLook(next)
    })
    return () => { isOver = true }
  }, [visit, round, own])
  const again = useCallback(() => {
    setLook((was) => (was.status === 'open' ? was : { status: 'loading' }))
    setOwn((n) => n + 1)
  }, [])
  const onGone = useCallback(() => { setOwn((n) => n + 1); setLook({ status: 'loading' }) }, [])
  const onSeen = useCallback((page: PublishedPage) => {
    setLook((was) => {
      if (was.status !== 'open') return was
      setNewer(page.version === was.page.version && page.publishedAt === was.page.publishedAt ? null : page.version)
      // What it may do now holds at once; the version on the screen stays
      return { ...was, page: { ...page, version: was.page.version, publishedAt: was.page.publishedAt } }
    })
  }, [])
  return { visit, look, newer, again, onGone, onSeen }
}
