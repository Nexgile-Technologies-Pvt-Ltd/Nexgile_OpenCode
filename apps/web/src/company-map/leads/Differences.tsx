/**
 * The records of which the systems say two things (ONE-5), for whoever cleans them up: the first hundred on the page, and all of them in a file. They are read from the systems with the rights of
 * this person each time, and nothing of them is kept: not here, not in the address, and not in the storage of the browser.
 */
import { useEffect, useRef, useState } from 'react'
import { MAP_LEADS_LIMITS, type MapFieldDifferences, type MapThingField } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { LoadingRows } from '../../shell/LoadingState'
import { spreadsheetSeparator } from '../../specs/spreadsheet'
import { useMapText } from '../../studio/ontology/map-text'
import { Problem } from '../../studio/ontology/parts'
import { saveAs } from '../../studio/save-as'
import { CHIP } from '../Chips'
import { fileName, fileOf, keyWords, type ListOf, LISTS, nameIn, noListWords } from './leads-words'
import type { LeadingState } from './use-leading'

const L = MAP_LEADS_LIMITS
/** Twice as many letters as anybody compares: the whole value stands in the file. */
const LONGEST = 300
const short = (value: string): string => { const letters = [...value]; return letters.length <= LONGEST ? value : `${letters.slice(0, LONGEST - 1).join('')}…` }

export function Differences({ field: { field, title, numbers }, read, onClose }: { field: MapThingField; read: LeadingState['differences']; onClose(): void }) {
  const t = useMapText()
  const [of, setOf] = useState<ListOf>(() => (numbers !== null && numbers.differ + numbers.apart === 0 && numbers.spelling > 0 ? 'spelling' : 'different'))
  const [found, setFound] = useState<{ of: ListOf; list: MapFieldDifferences } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [tries, setTries] = useState(0)
  /** The file is on its way. */
  const [saving, setSaving] = useState<AbortController | null>(null)
  const [saved, setSaved] = useState<{ rows: number; isAll: boolean } | null>(null)
  const [refused, setRefused] = useState<unknown>(null)
  useEffect(() => {
    const stop = new AbortController()
    setError(null)
    setFound(null)
    read(field, [...LISTS[of]], L.shown, stop.signal).then(
      (list) => { if (!stop.signal.aborted) setFound({ of, list }) },
      (caught: unknown) => { if (!stop.signal.aborted) setError(caught) },
    )
    return () => stop.abort()
  }, [read, field, of, tries])
  const running = useRef<AbortController | null>(null)
  running.current = saving
  // nobody waits for a file of a page that is closed
  useEffect(() => () => running.current?.abort(), [])

  const save = async (): Promise<void> => {
    const stop = new AbortController()
    setSaving(stop)
    setSaved(null)
    setRefused(null)
    try {
      const all = await read(field, [...LISTS[of]], L.listed, stop.signal)
      if (stop.signal.aborted) return
      if (all.why !== null) { setFound({ of, list: all }); return }
      saveAs(new Blob([fileOf(t, all, spreadsheetSeparator())], { type: 'text/csv;charset=utf-8' }), fileName(t, title))
      setSaved({ rows: all.items.length, isAll: all.items.length === all.all })
    } catch (caught) {
      if (!stop.signal.aborted) setRefused(caught)
    } finally {
      if (!stop.signal.aborted) setSaving(null)
    }
  }
  const change = (next: ListOf): void => { saving?.abort(); setSaving(null); setSaved(null); setRefused(null); setOf(next) }

  const list = found?.of === of ? found.list : null
  const items = list?.items ?? []
  const hasLabel = items.some(({ label }) => label !== null)
  const hasNewest = items.some(({ newest }) => newest !== null)
  const isReading = list === null && error === null
  return (
    <SettingsDialog
      title={<span dir="auto" className="wrap-anywhere">{t('companyMap.leading.list.title', { field: written(title) })}</span>} description={t('companyMap.leading.list.kept')} wide="xl" scrollBody steady name="map-differences" onClose={onClose}
      actions={(
        <>
          <SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>
          <PrimaryButton onClick={() => void save()} disabled={saving !== null || items.length === 0} data-differences-save="">{t(saving ? 'companyMap.leading.list.saving' : 'companyMap.leading.list.save')}</PrimaryButton>
        </>
      )}
    >
      <div role="group" aria-label={t('companyMap.leading.list.which')} className="flex flex-wrap gap-2">
        {(Object.keys(LISTS) as ListOf[]).map((one) => (
          <button
            key={one} type="button" aria-pressed={one === of} onClick={() => change(one)} data-differences-of={one}
            className="min-h-8 rounded-full border border-border px-3 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-pressed:border-accent aria-pressed:bg-fill-selected"
          >{t(`companyMap.leading.list.${one}`)}</button>
        ))}
      </div>
      {isReading && <><p role="status" className="text-label-sm text-secondary" data-differences-reading="">{t('companyMap.leading.list.reading')}</p><LoadingRows label={t('companyMap.leading.list.reading')} /></>}
      {error !== null && <Problem error={error} onRetry={() => setTries((now) => now + 1)} />}
      {list?.why && (
        <div className="flex min-w-0 flex-col items-start gap-2" data-differences-why={list.why.reason}>
          <Notice>{noListWords(t, list.why)}</Notice>
          <SecondaryButton onClick={() => setTries((now) => now + 1)}>{t('common.retry')}</SecondaryButton>
        </div>
      )}
      {list && list.why === null && list.all === 0 && <p role="status" className="text-label-sm" data-differences-none="">{t('companyMap.leading.list.none')}</p>}
      {list && items.length > 0 && (
        <div className="min-w-0 overflow-x-auto rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} role="region" aria-label={t('companyMap.leading.list.title', { field: written(title) })}>
          <table className="w-full text-start text-label-sm" data-differences={list.all}>
            <thead>
              <tr className="border-b border-border text-secondary">
                <th scope="col" className="py-1.5 pe-4 text-start font-medium">{t('companyMap.leading.list.key')}</th>
                {hasLabel && <th scope="col" className="py-1.5 pe-4 text-start font-medium">{t('companyMap.leading.list.name')}</th>}
                {list.parts.map(({ part, name }) => <th key={part} scope="col" dir="auto" className="py-1.5 pe-4 text-start font-medium wrap-anywhere">{written(name)}{part === list.leads && <> <span className={`${CHIP} bg-sunken font-normal`}>{t('companyMap.leading.list.counts')}</span></>}</th>)}
                {hasNewest && <th scope="col" className="py-1.5 pe-4 text-start font-medium">{t('companyMap.leading.list.newest')}</th>}
              </tr>
            </thead>
            <tbody>
              {items.map(({ key, label, is, values, newest }, at) => (
                <tr key={at} className="border-b border-border align-top" data-difference={is}>
                  <td dir="auto" className="py-1.5 pe-4 font-mono wrap-anywhere">{written(keyWords(key))}{is === 'apart' && <span className="block font-sans text-secondary">{t('companyMap.leading.list.isApart')}</span>}</td>
                  {hasLabel && <td dir="auto" className="min-w-32 py-1.5 pe-4 wrap-anywhere">{label === null ? '' : written(short(label))}</td>}
                  {list.parts.map(({ part }, place) => {
                    const value = values[place] ?? null
                    return <td key={part} dir="auto" className="min-w-24 py-1.5 pe-4 wrap-anywhere">{value === null ? <span className="text-secondary">{t('companyMap.leading.list.empty')}</span> : written(short(value))}</td>
                  })}
                  {hasNewest && <td dir="auto" className="py-1.5 pe-4">{newest === null ? '' : written(nameIn(list.parts, newest))}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list && items.length > 0 && (
        <p role="status" className="text-label-sm text-secondary wrap-anywhere" data-differences-shown="">
          {[
            t('companyMap.leading.list.shown', { shown: formatNumber(items.length), number: formatNumber(list.all) }), list.part !== null && t('companyMap.leading.list.part', { number: formatNumber(list.part) }),
            saved && (saved.isAll ? t('companyMap.leading.list.saved', { count: saved.rows, number: formatNumber(saved.rows) }) : t('companyMap.leading.list.savedFirst', { number: formatNumber(saved.rows) })),
          ].filter(Boolean).join(' ')}
        </p>
      )}
      {refused !== null && <Problem error={refused} />}
    </SettingsDialog>
  )
}
