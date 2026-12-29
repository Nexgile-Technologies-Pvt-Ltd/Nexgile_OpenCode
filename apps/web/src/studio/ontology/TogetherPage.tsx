/**
 * Several entries that one click approves (ONT-6). The person sees each of them as it is now, and may take some out again. It is all of
 * them or none: when one cannot be approved, the page says which one and why.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LoadingStatus } from '../../shell/LoadingState'
import { useTranslation } from 'react-i18next'
import { type StudioMapApproved, type StudioMapEntry, type StudioMapItem, type StudioMapKey } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import type { StudioClient } from '../home-store'
import { usePress } from '../meanwhile'
import { useKeptBar } from '../kept-bar'
import { useOnce } from '../once'
import { useNameInTitle } from '../project/title'
import { entryName, ownerWords } from './entry-words'
import { CheckLines, failedChecks, Origin, Says } from './EntryView'
import { conflictOf, mapProblem } from './map-words'
import { LINK, Marks, Problem } from './parts'
import { keyText } from './place'

/** So many are read at the same time. */
const AT_ONCE = 6

export interface TogetherPageProps {
  items: readonly StudioMapItem[]
  client: StudioClient
  params: { orgId: string; projectId: string }
  hrefOf(key: StudioMapKey): string
  onTakeOut(items: readonly StudioMapItem[]): void
  onApproved(answer: StudioMapApproved): void
}

export function TogetherPage({ items, client, params, hrefOf, onTakeOut, onApproved }: TogetherPageProps) {
  const { t } = useTranslation()
  const barRef = useKeptBar()
  const { orgId, projectId } = params
  const [read, setRead] = useState<ReadonlyMap<string, StudioMapEntry>>(new Map())
  /** Why nothing was approved, and why an entry could not be read. */
  const [error, setError] = useState<unknown>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const once = useOnce()
  const press = usePress(mapProblem)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  useNameInTitle(t('studio.map.together.title', { count: items.length }))

  const isOpen = useRef(true)
  useEffect(() => {
    isOpen.current = true
    return () => { isOpen.current = false }
  }, [])
  /** Reads these entries. One that could not be read is asked for again with the next try. */
  const asked = useRef(new Set<string>())
  const load = useCallback(async (keys: readonly StudioMapKey[]) => {
    const left = [...keys]
    for (const key of left) asked.current.add(keyText(key))
    const worker = async () => {
      for (let key = left.shift(); key && isOpen.current; key = left.shift()) {
        try {
          const entry = await client.call('studio.map.get', { params: { orgId, projectId, kind: key.kind, entryId: key.id } })
          if (isOpen.current) setRead((all) => new Map([...all, [keyText(entry), entry]]))
        } catch (caught) {
          asked.current.delete(keyText(key))
          if (isOpen.current) setFailed(caught)
        }
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, worker))
  }, [client, orgId, projectId])
  const loadMissing = useCallback(() => {
    setFailed(null)
    void load(items.filter((item) => !asked.current.has(keyText(item))))
  }, [items, load])
  // The list stands beside this page, so more can be chosen while it is open
  useEffect(loadMissing, [loadMissing])

  const entries = items.map((item) => read.get(keyText(item)))
  const isRead = entries.every((entry) => entry !== undefined)
  const refused = useMemo(() => new Map((conflictOf(error)?.entries ?? []).map((one) => [keyText(one), one.reason])), [error])
  /** Why it was not or cannot be approved: the service said so for all of them, or for this entry when it was read. */
  const whyNot = (item: StudioMapItem) => refused.get(keyText(item)) ?? read.get(keyText(item))?.blocks[0]
  // One that changed was read again, so the person can approve what it says now
  const blocked = items.filter((item) => read.get(keyText(item))?.blocks.length || !['changed', 'decided', undefined].includes(refused.get(keyText(item))))
  const takeOut = (some: readonly StudioMapItem[]) => {
    onTakeOut(some)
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
      onApproved(await once(body, (idempotencyKey) => client.call('studio.map.approve', { params, body }, { idempotencyKey })))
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
    <section aria-labelledby="studio-map-together" className="flex min-w-0 flex-col gap-4 p-4 text-label" data-map-together={items.length}>
      <h2 id="studio-map-together" ref={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('studio.map.together.title', { count: items.length })}</h2>
      {items.length > 0 && <p className="text-secondary">{t('studio.map.together.about')}</p>}
      {error !== null && <Problem error={error} />}
      {failed !== null && !isRead && <Problem error={failed} onRetry={loadMissing} />}
      {items.length === 0 && <p>{t('studio.map.together.none')}</p>}
      {isRead && blocked.length > 0 && (
        <div className="flex min-w-0 flex-col items-start gap-2" data-together-blocked={blocked.length}>
          <p className="font-medium">{t('studio.map.together.blocked', { count: blocked.length })}</p>
          <SecondaryButton onClick={() => takeOut(blocked)} disabled={busy} data-take-out-blocked="">{t('studio.map.together.takeOutBlocked', { count: blocked.length })}</SecondaryButton>
        </div>
      )}
      <ul role="list" className="flex min-w-0 flex-col gap-3">
        {items.map((item, index) => {
          const key = keyText(item)
          const entry = entries[index]
          const name = entryName({ title: (entry ?? item).title, id: item.id })
          const why = whyNot(item)
          return (
            <li key={key} className={`flex min-w-0 flex-col gap-2 rounded-lg border p-3 ${why ? 'border-destructive' : 'border-border'}`} data-together-entry={key}>
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="min-w-0">
                  <Marks item={entry ?? item} />
                  <h3 dir="auto" className="font-semibold wrap-anywhere"><ShellLink href={hrefOf(item)} className={LINK}>{name}</ShellLink></h3>
                </div>
                <SecondaryButton onClick={() => takeOut([item])} disabled={busy} aria-label={t('studio.map.together.takeOutNamed', { name })} className="shrink-0" data-together-out="">{t('studio.map.together.takeOut')}</SecondaryButton>
              </div>
              {why && <p className="text-destructive wrap-anywhere" data-together-why={why}>{t(`studio.map.refused.${why}`, { name: entry?.ownerPerson?.name ?? ownerWords(t, entry?.owner ?? null) })}</p>}
              {entry ? (
                <>
                  <CheckLines results={failedChecks(entry)} />
                  <Says entry={entry} />
                  <ul role="list" className="flex min-w-0 flex-col gap-2">{entry.origins.map((source, at) => <Origin key={at} source={source} />)}</ul>
                </>
              ) : <LoadingStatus>{t('studio.map.loading')}</LoadingStatus>}
            </li>
          )
        })}
      </ul>
      {items.length > 0 && (
        <div ref={barRef} data-kept-bar="" className="sticky bottom-0 -mx-4 -mb-4 border-t border-border bg-background px-4 py-3">
          <PrimaryButton onClick={() => void approve()} disabled={!isRead || busy || blocked.length > 0} data-approve-together="">{t('studio.map.together.approve', { count: items.length })}</PrimaryButton>
        </div>
      )}
    </section>
  )
}
