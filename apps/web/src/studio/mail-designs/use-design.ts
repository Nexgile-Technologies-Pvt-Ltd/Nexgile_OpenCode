/**
 * One design for emails, and what a person changes in it (STP-3). The words that are not saved stay in the tab (`unsent.ts`), with the revision that the person
 * saw. When somebody else was faster, nothing is written over: the page says so, and the person decides whose words stay.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { type MailDesign, MailDesignSchema } from '@nexgile/agent-spec/mail-designs'
import type { StudioMailDesign } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'
import { useKeptFresh } from '../tests/use-kept'
import { isGroup, isText, isTyped, keepUnsent, unsentOf } from '../unsent'

export interface Written {
  title: string
  design: MailDesign
}
interface Kept extends Written {
  revision: number
}
/** A tab that is open since before an update may have kept it in another form, and a page that stops on it would stop each time. */
const isPicture = (value: unknown): boolean => isGroup(value) && isText(value.type) && isText(value.data) && isText(value.alt)
const maybe = (value: unknown, is: (value: unknown) => boolean): boolean => value === undefined || is(value)
export const isDesign = (value: unknown): value is MailDesign =>
  isGroup(value) && isTyped(value.colours) && isText(value.colours.header) && isText(value.colours.button) && isGroup(value.texts) && Object.values(value.texts).every(isTyped) && maybe(value.logo, isPicture)
  && maybe(value.html, isText) && maybe(value.front, isText) && maybe(value.pictures, (all) => isGroup(all) && Object.values(all).every(isPicture))
const isKept = (kept: unknown): kept is Kept => isGroup(kept) && typeof kept.revision === 'number' && isText(kept.title) && isDesign(kept.design)

/** What the service has checked, before it said it. */
const designOf = (content: Record<string, unknown>): MailDesign => content as unknown as MailDesign
const isSame = (a: Written, b: Written): boolean => a.title === b.title && JSON.stringify(a.design) === JSON.stringify(b.design)

export interface OpenDesign {
  page: StudioMailDesign | null
  error: unknown
  reading: boolean
  again(): void
  /** What the page shows: with what the person has changed. */
  written: Written | null
  /** Something is not saved. */
  isChanged: boolean
  /** Somebody else took a step since the person began to write. */
  isBehind: boolean
  /** Null: nothing can be changed, because of the right of the person or because a version waits for its signature. */
  change: ((next: Partial<Written>) => void) | null
  /** What was typed goes on from what somebody else has saved, and is written over it. */
  keepMine(): void
  dropMine(): void
  /** The page as it is once everything that was typed is saved. */
  save(): Promise<StudioMailDesign>
  /** The answer of a step. */
  take(page: StudioMailDesign): void
}

export function useDesign(client: StudioClient, orgId: string, designId: string): OpenDesign {
  const params = useMemo(() => ({ orgId, designId }), [orgId, designId])
  const read = useCallback((signal: AbortSignal) => client.call('studio.mailDesigns.get', { params }, { signal }), [client, params])
  const { value, error, reading, again } = useKeptFresh(read)
  const [answered, setAnswered] = useState<{ after: StudioMailDesign | null; page: StudioMailDesign } | null>(null)
  // an answer of a step is newer than what was read before it. A later one that is read counts again, unless it was asked for before the step
  const page = answered && (answered.after === value || (value !== null && value.revision < answered.page.revision)) ? answered.page : value
  const last = useRef(value)
  last.current = value

  const waits = page?.info.waiting ?? null
  const readWaiting = useCallback((signal: AbortSignal) => client.call('studio.mailDesigns.version', { params: { ...params, number: waits! } }, { signal }), [client, params, waits])
  const waiting = useKeptFresh(waits === null ? null : readWaiting)
  const ground = useMemo((): Written | null => {
    if (page === null) return null
    if (page.draft) return { title: page.draft.title, design: designOf(page.draft.design) }
    if (waits !== null) return waiting.value?.version.number === waits ? { title: waiting.value.version.title, design: designOf(waiting.value.design) } : null
    return page.used && { title: page.info.title, design: designOf(page.used.design) }
  }, [page, waits, waiting.value])

  const place = `mail-design.${orgId}.${designId}`
  const [mine, setMine] = useState<Kept | null>(() => unsentOf(place, isKept))
  const keep = useCallback((next: Kept | null) => {
    keepUnsent(place, next)
    setMine(next)
  }, [place])
  const mayChange = page !== null && page.mayWrite && waits === null && ground !== null
  const typed = mayChange && mine !== null && !isSame(mine, ground) ? mine : null
  const written = typed ?? ground

  const take = useCallback((next: StudioMailDesign) => setAnswered({ after: last.current, page: next }), [])
  const change = (next: Partial<Written>) => {
    const now = { ...written!, ...next }
    keep(isSame(now, ground!) ? null : { ...now, revision: typed?.revision ?? page!.revision })
  }
  return {
    page, error: error ?? waiting.error, reading, again: () => { again(); if (waits !== null) waiting.again() },
    written, isChanged: typed !== null, isBehind: typed !== null && typed.revision !== page!.revision, change: mayChange ? change : null, take,
    keepMine: () => { if (typed) keep({ ...typed, revision: page!.revision }) },
    dropMine: () => keep(null),
    async save() {
      if (typed === null) return page!
      const { revision, title, design } = typed
      const next = await client.call('studio.mailDesigns.save', { params, body: { revision, title: title.trim(), design: { ...design } } })
      take(next)
      keep(null)
      return next
    },
  }
}

/** What is wrong with it, by where it stands: `texts.en.header`. The service would refuse it with the same words. */
export function wrongIn({ title, design }: Written): ReadonlyMap<string, string> {
  const wrong = new Map<string, string>()
  if (title.trim() === '') wrong.set('title', '')
  const read = MailDesignSchema.safeParse(design)
  if (!read.success) for (const { path, message } of read.error.issues) if (!wrong.has(path.join('.'))) wrong.set(path.join('.'), message)
  return wrong
}
