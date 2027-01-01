/**
 * **Say where it lives** (DGN-4): the parts of the map with their pieces, to tick. A part that the code or the design names is ticked already, with what says it;
 * without the tick the feature is not shown there any more. What a person says stays when the code moves and when a run writes the map again.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesignMap, DesignMapBox, MapFeature, MapFeaturePlaces } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { reasonOf } from '../../shell/errors'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { byWords } from './map-feature-words'
import { KIND_KEYS } from './map-words'

/** From so many boxes on there is a field to find one. */
const FIND_FROM = 8
const plain = (text: string) => text.normalize('NFKC').toLowerCase()

/** The parts in the order of their names, each followed by its pieces, and the pieces that several share. */
export function boxesToTick(system: DesignMap): Array<{ box: DesignMapBox; isInside: boolean }> {
  const byName = (a: DesignMapBox, b: DesignMapBox) => a.name.localeCompare(b.name)
  const top = system.boxes.filter((b) => b.parent === null).sort((a, b) => Number(a.level === 'piece') - Number(b.level === 'piece') || byName(a, b))
  return top.flatMap((box) => [{ box, isInside: false }, ...system.boxes.filter((b) => b.parent === box.id).sort(byName).map((piece) => ({ box: piece, isInside: true }))])
}

export interface PlaceFeatureProps {
  orgId: string
  client: Pick<SpecsClient, 'call'>
  system: DesignMap
  feature: MapFeature
  locale: string
  onClose(): void
  onPlaced(places: MapFeaturePlaces): void
  /** Somebody said something else meanwhile. */
  onStale(): void
}

export function PlaceFeature({ orgId, client, system, feature, locale, onClose, onPlaced, onStale }: PlaceFeatureProps) {
  const { t } = useTranslation()
  const [find, setFind] = useState('')
  /** What the person changed, over what is known now: a new answer keeps it. */
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [said, setSaid] = useState<'nothing' | 'stale' | null>(null)
  const [isSending, setSending] = useState(false)
  const isHere = useRef(true)
  useEffect(() => {
    isHere.current = true
    return () => void (isHere.current = false)
  }, [])
  const rows = useMemo(() => boxesToTick(system), [system])
  const lives = new Map(feature.boxes.map((b) => [b.box, b]))
  const wanted = plain(find.trim())
  const has = (box: DesignMapBox) => [box.name, box.component ?? ''].some((name) => plain(name).includes(wanted))
  const matching = new Set(rows.filter(({ box }) => has(box)).flatMap(({ box }) => [box.id, box.parent ?? box.id]))
  const shown = wanted === '' ? rows : rows.filter(({ box }) => matching.has(box.id))
  const isTicked = (id: string) => ticks.get(id) ?? lives.has(id)

  const send = async () => {
    const [add, remove] = [true, false].map((to) => rows.flatMap(({ box: { id } }) => (ticks.has(id) && ticks.get(id) === to && lives.has(id) !== to ? [id] : []))) as [string[], string[]]
    if (add.length + remove.length === 0) return setSaid('nothing')
    setSaid(null)
    setProblem(null)
    setSending(true)
    try {
      const places = await client.call('specs.mapFeatures.place', { params: { orgId, documentId: feature.id }, body: { add, remove, version: feature.version } })
      if (isHere.current) onPlaced(places)
    } catch (error) {
      if (!isHere.current) return
      if (reasonOf(error) === 'changed_meanwhile') {
        setSaid('stale')
        onStale()
      } else setProblem(specsProblem(error))
      setSending(false)
    }
  }
  return (
    <SettingsDialog
      name="place-feature"
      wide
      scrollBody
      busy={isSending}
      title={t('specs.designMap.place.title', { title: feature.title })}
      description={<p>{t('specs.designMap.place.hint')}</p>}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault()
        if (!isSending) void send()
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={isSending}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isSending} data-place-save="">{t(isSending ? 'specs.designMap.form.sending' : 'specs.designMap.form.send')}</PrimaryButton>
        </>
      }
    >
      {rows.length >= FIND_FROM && (
        <input
          type="search"
          value={find}
          onChange={(event) => setFind(event.target.value)}
          // Enter in this field looks, and does not save
          onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
          maxLength={120}
          aria-label={t('specs.designMap.place.find')}
          placeholder={t('specs.designMap.place.find')}
          className="h-9 w-full min-w-0 rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:h-11"
          data-place-find=""
        />
      )}
      <fieldset className="map-place" disabled={isSending}>
        <legend className="sr-only">{t('specs.designMap.list.label')}</legend>
        {shown.map(({ box, isInside }) => {
          const by = lives.get(box.id)
          return (
            <label key={box.id} data-inside={isInside ? '' : undefined} data-place-box={box.id}>
              <input
                type="checkbox"
                checked={isTicked(box.id)}
                onChange={(event) => {
                  setSaid(null)
                  setTicks(new Map(ticks).set(box.id, event.target.checked))
                }}
              />
              <span className="min-w-0">
                <span dir="auto" className="wrap-anywhere">{box.name}</span>
                <span className="map-place-by">{by ? byWords(t, by, feature.said, locale) : t(KIND_KEYS[box.kind])}</span>
              </span>
            </label>
          )
        })}
        {shown.length === 0 && <p className="text-muted-foreground" role="status">{t('specs.designMap.place.none')}</p>}
      </fieldset>
      {said && <p role="alert" className="text-label-sm" data-place-said={said}>{t(said === 'nothing' ? 'specs.designMap.form.noChange' : 'specs.designMap.place.stale')}</p>}
      {problem && !problem.silent && <SpecsProblemNotice problem={problem} />}
    </SettingsDialog>
  )
}
