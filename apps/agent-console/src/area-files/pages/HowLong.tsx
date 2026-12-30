/** For how long files stay after the end of their case. An administrator changes it here where the part `settings` is on (docs/agents/files.md#how-long-files-stay). */
import { useId } from 'react'
import type { Texts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { SaveDraft, useSettingDraft, WaitingChange } from '../../pages/SettingDraft.tsx'
import { type Shown, useTexts } from '../../state/console.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { dateIn } from '../../ui/time.ts'
import type { Space } from '../look.ts'

/** False: as long as the record. */
type Days = number | false
const DAYS = [7, 14, 30, 60, 90, 180, 365, 730, 1095, 1825, 2190, 2555, 2920, 3650] as const
const OTHER_THAN_YEARS = 365

/** `90 days after the case ended`, and years from one year on: nobody reads 3,650 days. */
export function daysText({ t }: Pick<Texts, 't'>, days: Days): string {
  if (days === false) return t('areaFiles.days.record')
  return days % OTHER_THAN_YEARS === 0 ? t('areaFiles.days.years', { count: days / OTHER_THAN_YEARS }) : t('areaFiles.days.days', { count: days })
}
/** Whether files stay for longer than now. */
export const isLonger = (from: Days, to: Days): boolean => from !== false && (to === false || to > from)
/** Those that somebody can choose: never more than the settings file has, and always what holds now. */
export const daysToChoose = (now: Days, file: Days): Days[] => [
  ...[...new Set([...DAYS, ...(now === false ? [] : [now]), ...(file === false ? [] : [file])])].filter((days) => file === false || days <= file || days === now).sort((a, b) => a - b), ...(file === false || now === false ? [false as const] : []),
]
const daysOf = (value: unknown): Days => (typeof value === 'number' ? value : false)

interface HowLongProps {
  area: AreaOfMe
  me: { id: string }
  known: Shown<Space>
  /** Reads again what depends on it: this card, and the list beside it. */
  refresh(): void
}

export function HowLong({ area, me, known, refresh }: HowLongProps) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const mayChange = area.roles.includes('administrator') && (area.features?.includes('settings') ?? false)
  const time = known.data?.time
  return (
    <section aria-labelledby={id} className="h-full rounded-lg border bg-paper px-4 py-4" data-tour-at="kept">
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('areaFiles.days.title')}
      </h2>
      <KnownPart known={known} isSecond>
        {time && (
          <>
            {mayChange ? <Choice area={area} me={me} now={time.days ?? false} refresh={refresh} /> : <p className="text-label font-medium">{daysText(texts, time.days ?? false)}</p>}
            {time.next && <p className="mt-2 text-label font-medium">{t('areaFiles.days.next', { at: dateIn(language, Date.parse(time.next.from), known.data?.timeZone), days: daysText(texts, time.next.days) })}</p>}
            <p className="mt-2 text-label text-secondary">
              {t('areaFiles.days.then')} {t('areaFiles.days.package')} {time.recordDays !== null && t('areaFiles.days.recordEnds', { count: time.recordDays })}
            </p>
          </>
        )}
      </KnownPart>
    </section>
  )
}

function Choice({ area, me, now, refresh }: Pick<HowLongProps, 'area' | 'me' | 'refresh'> & { now: Days }) {
  const texts = useTexts()
  const { t } = texts
  const { form, isLocked, error } = useSettingDraft<Days>({ area: area.id, me: me.id, name: 'fileDays', read: daysOf, isSame: (a, b) => a === b, refresh })
  if (!form) {
    return (
      <>
        <p className="text-label font-medium">{daysText(texts, now)}</p>
        {isLocked ? <p className="mt-2 text-label text-secondary">{t('content.change.locked')}</p> : error && <ErrorNotice error={error} />}
      </>
    )
  }
  const chosen = form.draft ?? form.now
  const change = (to: Days) => <p className="text-label">{t('areaFiles.days.change', { from: daysText(texts, form.now), to: daysText(texts, to) })}</p>
  const needsSecond = isLonger(form.now, chosen)
  return (
    <>
      <label>
        <span className="sr-only">{t('areaFiles.days.title')}</span>
        <select value={String(chosen)} disabled={form.waiting !== null} onChange={({ target }) => form.change(target.value === 'false' ? false : Number(target.value))} className={FIELD}>
          {daysToChoose(form.now, form.file).map((days) => (
            <option key={String(days)} value={String(days)}>
              {daysText(texts, days)}
            </option>
          ))}
        </select>
      </label>
      <WaitingChange form={form} isHere={() => true} changes={change} />
      {form.waiting === null && (
        <SaveDraft
          form={form}
          title={t('areaFiles.days.change.title')}
          valueWith={(days) => days}
          needsSecond={needsSecond}
          words={{ then: t(needsSecond ? 'areaFiles.days.second' : 'areaFiles.days.weekLater'), saved: t('areaFiles.days.saved') }}
        >
          {change(chosen)}
        </SaveDraft>
      )}
    </>
  )
}
