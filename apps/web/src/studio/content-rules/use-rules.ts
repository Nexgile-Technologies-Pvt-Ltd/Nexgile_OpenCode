/**
 * The page about the content rules, and what a person changes in it (SAF-1). A choice shows at once and goes out right behind it, one request after the
 * other: somebody who walks through a list with the arrow keys makes many of them, and only the last one has to arrive. Each request names the draft
 * and the change of it that the person saw. When somebody else was faster, nothing is written over: the page says so and shows what holds now.
 */
import { useCallback, useRef, useState } from 'react'
import type { StudioContentRulesPage } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import type { StudioClient } from '../home-store'
import { useKept } from '../tests/use-kept'
import { type Change, isSameRules, type Rules, rulesOf } from './rules'
import { sure } from './sure'

/** A Runtime takes a new version within a minute, and the page shows it soon after. */
const LOOK_MS = 8_000

export interface RulesPage {
  page: StudioContentRulesPage | null
  error: unknown
  again(): void
  /** What the page shows: the draft, or the version that holds, with what the person has just changed. */
  rules: Rules
  /** Why the last change was not taken. It is not in the version. */
  notSaved: unknown
  isSaving: boolean
  /** Resolves when the change is in the draft, and rejects when it is not. */
  save(change: Change): Promise<void>
  /** The same for a single choice: the page itself says why it was not taken. */
  choose(change: Change): void
  /** The answer of a step, which is the whole page. */
  take(page: StudioContentRulesPage): void
}

const shownIn = (page: StudioContentRulesPage | null): Rules => rulesOf(page && (page.draft ?? page.newest))

export function useRules(client: StudioClient, orgId: string): RulesPage {
  const read = useCallback((signal: AbortSignal) => client.call('studio.contentRules.page', { params: { orgId } }, { signal }), [client, orgId])
  const { value, error, reading, again } = useKept(read)
  /** What was read last, or what a step or a change of the person answered after that. */
  const [answered, setAnswered] = useState<{ after: StudioContentRulesPage | null; page: StudioContentRulesPage } | null>(null)
  const page = answered && answered.after === value ? answered.page : value
  const now = useRef(page)
  now.current = page
  const readLast = useRef(value)
  readLast.current = value
  const isReading = useRef(reading)
  isReading.current = reading
  const take = useCallback((next: StudioContentRulesPage) => {
    now.current = next
    setAnswered({ after: readLast.current, page: next })
    // what was asked for before this step would come after it, and show the page as it was
    if (isReading.current) again()
  }, [again])

  const [wanted, setWanted] = useState<Rules | null>(null)
  const [notSaved, setNotSaved] = useState<unknown>(null)
  const latest = useRef<Rules | null>(null)
  const sending = useRef<Promise<void> | null>(null)
  const send = useCallback(async (seen: StudioContentRulesPage) => {
    // what the person saw when they chose stays the ground of it, whatever is read meanwhile: else their words would go over somebody else's
    let ground = seen
    while (latest.current !== null) {
      const rules = latest.current
      const { draft, newest } = ground
      const isSame = isSameRules(rules, shownIn(ground))
      const body = { draft: draft && { id: draft.version.id, revision: draft.version.revision }, newest: newest?.version.number ?? null, rules }
      ground = isSame ? ground : await sure(client, orgId, () => client.call('studio.contentRules.save', { params: { orgId }, body }), (page) => page.draft !== null && isSameRules(rulesOf(page.draft), rules))
      take(ground)
      if (latest.current === rules) latest.current = null
    }
  }, [client, orgId, take])
  const save = useCallback(async (change: Change) => {
    if (!now.current) return
    latest.current = change(latest.current ?? shownIn(now.current))
    setWanted(latest.current)
    setNotSaved(null)
    sending.current ??= send(now.current).finally(() => {
      sending.current = null
      latest.current = null
      setWanted(null)
    })
    try {
      await sending.current
    } catch (caught) {
      again()
      throw caught
    }
  }, [send, again])
  const choose = useCallback((change: Change) => void save(change).catch(setNotSaved), [save])

  usePeriodicRefresh(() => {
    if (!reading && sending.current === null) again()
  }, LOOK_MS)
  return { page, error, again, rules: wanted ?? shownIn(page), notSaved, isSaving: wanted !== null, save, choose, take }
}
