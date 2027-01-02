/** One entry that is different between two versions of the company map (CMP-7): what it said and what it says, in words, and of a number both values. */
import { useId, useMemo, useState } from 'react'
import type { CompanyMapEntry, CompanyMapVersionChange } from '@nexgile/platform-client'
import { useAnswer } from '../../cloud/use-answer'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { changeLines, withSide } from '../../studio/ontology/entry-changes'
import { entryName, kindWord } from '../../studio/ontology/entry-name'
import type { MapCalls } from '../../studio/ontology/map-calls'
import { useMapText } from '../../studio/ontology/map-text'
import { Changes, LINK, Problem } from '../../studio/ontology/parts'
import { usePointWords } from '../../studio/ontology/point-code'
import { SUMMARY } from '../../studio/layout'
import { CHIP } from '../Chips'
import { PlainWords, useNamed } from '../EntryCard'
import { titlesInNumber } from '../plain'
import { BEFORE_ALL, THUMB } from './place'
import { useRested, type VersionsClient } from './use-versions'
import { Values, type ValuesProps } from './Values'

const BOX = 'min-w-0 rounded-lg border border-border bg-sunken px-3 py-2.5 text-label-sm'
const TONE = { new: 'bg-success-tint text-success', changed: 'bg-sunken text-secondary', outdated: 'bg-destructive-tint text-destructive', gone: 'bg-sunken text-secondary' } as const

export interface ChangedEntryProps {
  change: CompanyMapVersionChange
  /** The moments of both versions. Null: before the first one. */
  from: string | null
  to: string
  isNow: boolean
  client: VersionsClient
  orgId: string
  calls: Pick<MapCalls, 'get'>
  /** It is one of a few, so what it says stands there without a press. */
  isOpen: boolean
  /** Its values are asked without a press, because it is the one that people came for. */
  isFirst: boolean
  mayAsk: boolean
  hrefOf(entry: string): string
  /** Takes only this one back. Missing: this person may not, or it is as it was. */
  onBack?: (() => void) | undefined
}

export function ChangedEntry(props: ChangedEntryProps) {
  const { change, isOpen } = props
  const t = useMapText()
  const id = useId()
  const [isShown, setShown] = useState(isOpen)
  const name = t('companyMap.versions.entry', { kind: kindWord(t, change.kind), name: entryName(change) })
  const chip = change.became !== 'changed' && <span className={`${CHIP} ${TONE[change.became]}`} data-became={change.became}>{t(`companyMap.versions.became.${change.became}`)}</span>
  const words = !change.altersNumbers && change.became === 'changed' && <span className="text-label-sm text-secondary" data-only-words="">{t('companyMap.versions.onlyWords')}</span>
  if (isOpen) {
    return (
      <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2.5" data-changed={`${change.kind}/${change.id}`}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1"><h3 id={id} dir="auto" className="min-w-0 text-label-lg font-semibold wrap-anywhere">{name}</h3>{chip}{words}</div>
        <Inside {...props} />
      </section>
    )
  }
  return (
    <details className="min-w-0" onToggle={({ currentTarget }) => { if (currentTarget.open) setShown(true) }} data-changed={`${change.kind}/${change.id}`}>
      <summary className={SUMMARY}><span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1"><span dir="auto" className="min-w-0 wrap-anywhere">{name}</span>{chip}{words}</span></summary>
      <div className="flex min-w-0 flex-col gap-2.5 px-1 pt-2.5 pb-1">{isShown && <Inside {...props} />}</div>
    </details>
  )
}

function Inside({ change, from, to, isNow, client, orgId, calls, isFirst, mayAsk, hrefOf, onBack }: ChangedEntryProps) {
  const t = useMapText()
  const { kind, id, became } = change
  const key = `${kind}/${id}`
  // what is gone is read as it was when it still counted
  const at = became === 'gone' ? from! : to
  const read = useAnswer(`${orgId} ${key} ${at}`, (signal) => client.call('companyMapVersions.entry', { params: { orgId }, query: { entry: key, at } }, { signal }))
  const entry = read.isOther ? null : read.value
  const [wants, setWants] = useState(false)
  const rested = useRested(`${key} ${from} ${to}`)
  const values: Pick<ValuesProps, 'before' | 'after'> = { before: { at: from ?? BEFORE_ALL }, after: { at: to } }
  return (
    <>
      {read.error !== null && <Problem error={read.error} onRetry={read.again} reading={read.reading} />}
      {read.error === null && !entry && <LoadingRows label={t('companyMap.loading')} />}
      {entry && <What change={change} entry={entry} calls={calls} />}
      {kind === 'number' && mayAsk && change.altersNumbers && became !== 'gone' && (
        <Values key={`${from} ${to}`} client={client} orgId={orgId} id={id} {...values} second={isNow ? 'now' : 'after'} isWanted={wants || (isFirst && rested)} isSoon={isFirst} onWant={() => setWants(true)} />
      )}
      <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-2 text-label-sm">
        {became !== 'gone' && <ShellLink href={hrefOf(key)} className={`${LINK} ${THUMB}`} data-changed-open="">{t('companyMap.versions.open')}</ShellLink>}
        {onBack && <button type="button" onClick={onBack} className={`${LINK} ${THUMB} rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent`} data-back-one="">{t('companyMap.versions.backOne')}</button>}
      </p>
    </>
  )
}

function What({ change: { kind, became, changes }, entry, calls }: { change: CompanyMapVersionChange; entry: CompanyMapEntry; calls: Pick<MapCalls, 'get'> }) {
  const t = useMapText()
  const inWords = usePointWords()
  const named = useNamed(entry, calls)
  const lines = useMemo(() => {
    if (changes.length === 0) return []
    const [before, after] = [withSide(entry.content, changes, 'before'), withSide(entry.content, changes, 'after')]
    // a column is called here as on the page of the entry
    return changeLines(t, kind, before, after, null, kind === 'number' ? titlesInNumber(t, after, named) : undefined)
  }, [t, kind, entry, changes, named])
  if (lines.length > 0) return <div className={BOX} data-changed-what="changes"><Changes lines={lines} /></div>
  const says = became === 'outdated' ? entry.outdated?.reason : null
  return (
    <div className={`${BOX} flex flex-col gap-1.5`} data-changed-what={became}>
      <p>{t(`companyMap.versions.means.${became}`)}{says ? <> <bdi>{inWords(says)}</bdi></> : null}</p>
      {became !== 'changed' && became !== 'outdated' && <PlainWords entry={entry} calls={calls} />}
    </div>
  )
}
