/**
 * Several entries that one click approves (ONT-6). The person sees each of them as it is now, and may take some out again. It is all of
 * them or none: when one cannot be approved, the page says which one and why.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { LoadingStatus } from '../../shell/LoadingState'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { usePress } from '../meanwhile'
import { useKeptBar } from '../kept-bar'
import { useOnce } from '../once'
import { useNameInTitle } from '../project/title'
import { entryName, ownerWords } from './entry-name'
import { CheckLines, failedChecks, Origin, Says } from './EntryView'
import type { MapCalls } from './map-calls'
import type { MapApproved, MapEntry, MapItem, MapKey } from './map-entry'
import { useMapText } from './map-text'
import { conflictOf, mapProblem } from './map-words'
import { LINK, Marks, Problem } from './parts'
import { keyText } from './place'
import { usePointWords } from './point-code'

/** So many are read at the same time. */
const AT_ONCE = 6

/** What is known of an entry before it is read: in a list more, and in a graph its name. */
export type TogetherItem = MapKey & Pick<MapItem, 'title'>
/** Where it lies in a database. In a short list it stands with the rest: what the sentence says and what was counted come from there. What a paper or a person says stands in sight. */
const isPlace = ({ kind }: MapEntry['origins'][number]): boolean => kind === 'database'
const isWhole = (item: TogetherItem): item is MapItem => 'risk' in item

export interface TogetherPageProps<Item extends TogetherItem = MapItem> {
  items: readonly Item[]
  calls: Pick<MapCalls, 'get' | 'approve'>
  hrefOf(key: MapKey): string
  /** How an entry is called here, when its own name says too little by itself. */
  called?(key: MapKey): string | null
  /** What an entry says in plain words, above its fields. */
  said?(entry: MapEntry): ReactNode
  /** What is missing or wrong in an entry, in a sentence for each. */
  sayProblem?(entry: MapEntry, problem: MapEntry['problems'][number]): ReactNode
  /** `isBlocked`: they cannot go now, and nobody said that they should not. */
  onTakeOut(items: readonly Item[], isBlocked: boolean): void
  onApproved(answer: MapApproved): void
  /** The one that the person has open, and has read: what speaks against it stands there. */
  isLead?(key: MapKey): boolean
  /** In a dialog, whose title says what this is. */
  isInDialog?: boolean
  /** What an entry says field by field stands behind a press with these words. What `said` shows, and the sentence of a document, are there at once. */
  allOfIt?: string
  /** An approval is on its way. */
  onBusy?(isBusy: boolean): void
}

export function TogetherPage<Item extends TogetherItem = MapItem>({ items, calls, hrefOf, called, said, sayProblem, isLead, onTakeOut, onApproved, isInDialog = false, allOfIt, onBusy }: TogetherPageProps<Item>) {
  const t = useMapText()
  const inWords = usePointWords()
  const barRef = useKeptBar()
  const [read, setRead] = useState<ReadonlyMap<string, MapEntry>>(new Map())
  /** Why nothing was approved, and why an entry could not be read. */
  const [error, setError] = useState<unknown>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const once = useOnce()
  const press = usePress(mapProblem)
  const heading = useRef<HTMLHeadingElement>(null)
  const title = t('studio.map.together.title', { count: items.length })
  useEffect(() => heading.current?.focus(), [])
  useNameInTitle(isInDialog ? null : title)
  const says = useRef(onBusy)
  useEffect(() => { says.current = onBusy })
  useEffect(() => says.current?.(busy), [busy])

  const isOpen = useRef(true)
  useEffect(() => {
    isOpen.current = true
    return () => { isOpen.current = false }
  }, [])
  /** Reads these entries. One that could not be read is asked for again with the next try. */
  const asked = useRef(new Set<string>())
  const load = useCallback(async (keys: readonly MapKey[]) => {
    const left = [...keys]
    for (const key of left) asked.current.add(keyText(key))
    const worker = async () => {
      for (let key = left.shift(); key && isOpen.current; key = left.shift()) {
        try {
          const entry = await calls.get({ kind: key.kind, id: key.id })
          if (isOpen.current) setRead((all) => new Map([...all, [keyText(entry), entry]]))
        } catch (caught) {
          asked.current.delete(keyText(key))
          if (isOpen.current) setFailed(caught)
        }
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, worker))
  }, [calls])
  const loadMissing = useCallback(() => {
    setFailed(null)
    void load(items.filter((item) => !asked.current.has(keyText(item))))
  }, [items, load])
  // The list stands beside this page, so more can be chosen while it is open
  useEffect(loadMissing, [loadMissing])

  const entries = items.map((item) => read.get(keyText(item)))
  const isRead = entries.every((entry) => entry !== undefined)
  const refused = useMemo(() => new Map((conflictOf(error)?.entries ?? []).map((one) => [keyText(one), one.reason])), [error])
  /** What the list did not know: another entry has its name, or something that it names is not as it needs it. That is decided with the entry open. */
  const speaksAgainst = (entry: MapEntry): boolean => entry.keeps === 'against' && !isLead?.(entry)
  /** Why it was not or cannot be approved: the service said so for all of them, or for this entry when it was read. */
  const whyNot = (item: Item) => {
    const entry = read.get(keyText(item))
    const [said, now] = [refused.get(keyText(item)), entry?.blocks[0] ?? (entry !== undefined && speaksAgainst(entry) ? 'alone' as const : undefined)]
    // it was read again: what keeps it back now says more than that it is not the same any more
    return now !== undefined && (said === 'changed' || said === 'decided') ? now : said ?? now
  }
  // One that changed was read again, so the person can approve what it says now
  const blocked = items.filter((item) => read.get(keyText(item))?.blocks.length || !['changed', 'decided', undefined].includes(whyNot(item)))
  // One that somebody has to open can never go with the others. What only waits for another one goes later, unless the person says "not this one"
  const takeOut = (some: readonly Item[], isForNow = false) => {
    const [later, never] = [some.filter((one) => isForNow && whyNot(one) !== 'alone'), some.filter((one) => !isForNow || whyNot(one) === 'alone')]
    if (later.length > 0) onTakeOut(later, true)
    if (never.length > 0) onTakeOut(never, false)
    // the button of the entry goes away with it
    heading.current?.focus()
  }
  const approve = async () => {
    if (!isRead || busy || blocked.length > 0) return
    const body = { entries: entries.map((entry) => ({ kind: entry!.kind, id: entry!.id, seen: entry!.digest!, revision: entry!.revision })) }
    const now = press()
    setBusy(true)
    setError(null)
    try {
      onApproved(await once(body, (idempotencyKey) => calls.approve(body, idempotencyKey)))
    } catch (caught) {
      setError(caught)
      setBusy(false)
      now.failed(caught)
      // what changed meanwhile is shown as it is now
      const changed = (conflictOf(caught)?.entries ?? []).filter(({ reason }) => reason === 'changed' || reason === 'decided')
      if (changed.length > 0) await load(changed)
    }
  }
  return (
    <section aria-labelledby="studio-map-together" className={`flex min-w-0 flex-col gap-4 text-label ${isInDialog ? '' : 'p-4'}`} data-map-together={items.length}>
      <h2 id="studio-map-together" ref={heading} tabIndex={-1} className={isInDialog ? 'sr-only' : 'text-label-lg font-semibold outline-none'}>{title}</h2>
      {items.length > 0 && <p className="text-secondary">{t('studio.map.together.about')}</p>}
      {error !== null && <Problem error={error} />}
      {failed !== null && !isRead && <Problem error={failed} onRetry={loadMissing} />}
      {items.length === 0 && <p>{t('studio.map.together.none')}</p>}
      {isRead && blocked.length > 0 && (
        <div className="flex min-w-0 flex-col items-start gap-2" data-together-blocked={blocked.length}>
          <p className="font-medium">{t('studio.map.together.blocked', { count: blocked.length })}</p>
          <SecondaryButton onClick={() => takeOut(blocked, true)} disabled={busy} data-take-out-blocked="">{t('studio.map.together.takeOutBlocked', { count: blocked.length })}</SecondaryButton>
        </div>
      )}
      <ul role="list" className="flex min-w-0 flex-col gap-3">
        {items.map((item, index) => {
          const key = keyText(item)
          const entry = entries[index]
          const name = called?.(item) ?? entryName({ title: (entry ?? item).title, id: item.id })
          const why = whyNot(item)
          return (
            <li key={key} className={`flex min-w-0 flex-col gap-2 rounded-lg border p-3 ${why ? 'border-destructive' : 'border-border'}`} data-together-entry={key}>
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="min-w-0">
                  {(entry ?? (isWhole(item) ? item : null)) && <Marks item={entry ?? (item as unknown as MapItem)} withState={allOfIt === undefined} withGuess={allOfIt === undefined} />}
                  <h3 dir="auto" className="font-semibold wrap-anywhere"><ShellLink href={hrefOf(item)} className={LINK}>{name}</ShellLink></h3>
                </div>
                <SecondaryButton onClick={() => takeOut([item])} disabled={busy} aria-label={t('studio.map.together.takeOutNamed', { name })} className="shrink-0" data-together-out="">{t('studio.map.together.takeOut')}</SecondaryButton>
              </div>
              {why && <p className="text-destructive wrap-anywhere" data-together-why={why}>{t(`studio.map.refused.${why}`, { name: entry?.ownerPerson?.name ?? ownerWords(t, entry?.owner ?? null) })}</p>}
              {why === 'alone' && entry && <ul role="list" className="flex min-w-0 flex-col gap-1 empty:hidden" data-together-against="">{entry.open.filter(({ kind }) => kind === 'warning').map(({ text }, at) => <li key={at} dir="auto" className="text-secondary wrap-anywhere">{inWords(text)}</li>)}</ul>}
              {why === 'not_complete' && sayProblem && entry && <ul className="flex min-w-0 list-disc flex-col gap-1 ps-5" data-together-problems={entry.problems.length}>{entry.problems.map((problem, at) => <li key={at} className="wrap-anywhere">{sayProblem(entry, problem)}</li>)}</ul>}
              {entry ? (
                <>
                  <CheckLines results={failedChecks(entry)} />
                  {said?.(entry)}
                  {allOfIt === undefined && <Says entry={entry} />}
                  <ul role="list" className="flex min-w-0 flex-col gap-2 empty:hidden">{entry.origins.filter((source) => allOfIt === undefined || !isPlace(source)).map((source, at) => <Origin key={at} source={source} />)}</ul>
                  {allOfIt !== undefined && (
                    <details className="min-w-0" data-together-all="">
                      <summary className="inline-flex cursor-pointer items-center rounded-sm text-label-sm font-medium text-accent outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11">{allOfIt}</summary>
                      <Says entry={entry} />
                      <ul role="list" className="mt-3 flex min-w-0 flex-col gap-2 empty:hidden">{entry.origins.filter(isPlace).map((source, at) => <Origin key={at} source={source} />)}</ul>
                    </details>
                  )}
                </>
              ) : <LoadingStatus>{t('studio.map.loading')}</LoadingStatus>}
            </li>
          )
        })}
      </ul>
      {items.length > 0 && (
        <div ref={barRef} data-kept-bar="" className={`kept-bar sticky border-t border-border bg-background px-4 py-3 ${isInDialog ? '-bottom-5 -mx-5 -mb-5' : 'bottom-0 -mx-4 -mb-4'}`}>
          <PrimaryButton onClick={() => void approve()} disabled={!isRead || busy || blocked.length > 0} data-approve-together="">{t('studio.map.together.approve', { count: items.length })}</PrimaryButton>
        </div>
      )}
    </section>
  )
}
