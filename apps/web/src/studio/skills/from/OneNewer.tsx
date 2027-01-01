/** One file of a newer version of a skill, and whose words count where somebody changed the same places here (BLD-7). The ready skills have it too (BLD-6). */
import { useId, useMemo, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { StudioSkillNewer, StudioSkillTakeNewer } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { hunksOf, type FilePair } from '../../changes/comparison'
import { Lines } from '../../changes/InFiles'

export type NewerFile = StudioSkillNewer['files'][number]
type Choices = NonNullable<StudioSkillTakeNewer['choices']>
export type SideOf = Choices[number]['side']

const WHAT: Readonly<Record<NewerFile['change'], FilePair['what']>> = { new: 'new', gone: 'deleted', changed: 'changed' }
/** Those in which somebody has to choose come first, so that one of them is open. */
export const pairsOf = (files: readonly NewerFile[]): FilePair[] =>
  [...files.filter(({ own }) => own === 'against'), ...files.filter(({ own }) => own !== 'against')].map(({ path, change }) => ({ path, what: WHAT[change] }))
/** What stands below the name of such a file in the list. */
export const noteFor = (t: TFunction, files: readonly NewerFile[], sides: ReadonlyMap<string, SideOf>) => (path: string): string | null =>
  files.some((file) => file.path === path && file.own === 'against') ? t(sides.has(path) ? 'studio.skills.from.next.sideChosen' : 'studio.skills.from.next.sideToChoose') : null

/** The person chose the own places, and nothing else of this file is new. */
export const staysAsItIs = ({ own, before, kept }: NewerFile, side: SideOf | undefined): boolean => own === 'against' && side === 'own' && before !== null && kept === before

const OWN = { none: 'studio.skills.from.next.own.none', apart: 'studio.skills.from.next.own.apart' } as const
export const ownWords = (t: TFunction, own: StudioSkillNewer['own'], against: number): string =>
  own === 'against' ? t('studio.skills.from.next.own.against', { count: against, number: formatNumber(against) }) : t(OWN[own])

/** What the person has chosen for the files where both sides changed the same places. */
export function useSides(files: readonly NewerFile[]) {
  const [sides, setSides] = useState<ReadonlyMap<string, SideOf>>(new Map())
  const against = files.filter((file) => file.own === 'against')
  return {
    sides, against,
    setSide: (path: string, side: SideOf) => setSides((before) => new Map(before).set(path, side)),
    /** Files for which nobody has chosen yet. */
    open: against.filter(({ path }) => !sides.has(path)).length,
    /** With these choices nothing at all is different: there is nothing to take, and nothing to ask a second person for. */
    isNothing: files.length > 0 && files.every((file) => staysAsItIs(file, sides.get(file.path))),
    choices: against.flatMap(({ path }): Choices => { const side = sides.get(path); return side ? [{ path, side }] : [] }),
  }
}

/** The lines of one file as it would be. With the own places, when the person chose them. */
export function OneNewer({ file, side, onSide, disabled }: { file: NewerFile; side: SideOf | undefined; onSide(side: SideOf): void; disabled: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const { path, before, after, kept, own, isLong, change } = file
  const to = side === 'own' && own === 'against' ? kept : after
  const hunks = useMemo(() => (isLong || (before === null && to === null) ? null : hunksOf(before ?? '', to ?? '')), [isLong, before, to])
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {own === 'against' && (
        <fieldset className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-sunken p-3" disabled={disabled} data-newer-choose={side ?? 'open'}>
          <legend className="float-start mb-1 w-full text-label-sm font-medium">{t('studio.skills.from.next.choose')}</legend>
          {(['new', 'own'] as const).map((one) => (
            <label key={one} className="flex min-h-7 min-w-0 items-center gap-2 text-label-sm"><input type="radio" name={`${id}-side`} checked={side === one} onChange={() => onSide(one)} className="size-4 shrink-0" data-newer-side={one} />{t(one === 'new' ? 'studio.skills.from.next.side.new' : 'studio.skills.from.next.side.own')}</label>
          ))}
        </fieldset>
      )}
      {own === 'apart' && <p className="text-label-sm text-secondary">{t('studio.skills.from.next.isOwn')}</p>}
      {isLong ? <p className="text-label-sm" data-newer-long="">{t('studio.skills.from.next.isLong')}</p>
        : hunks === null ? <p className="text-label-sm" data-newer-no-text="">{t(change === 'gone' ? 'studio.changes.files.deleted' : 'studio.skills.from.next.noText')}</p>
        : staysAsItIs(file, side) ? <p className="text-label-sm" data-newer-stays="">{t('studio.skills.from.next.stays')}</p>
        : <Lines key={`${path} ${side}`} hunks={hunks} wanted={null} name={t('studio.changes.files.linesOf', { file: path })} />}
    </div>
  )
}
