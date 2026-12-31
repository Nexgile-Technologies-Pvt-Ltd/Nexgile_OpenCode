/** How large files can be here. An administrator changes it where the part `settings` is on (docs/agents/files.md#how-large-files-can-be). */
import { useId } from 'react'
import type { Texts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { SaveDraft, useSettingDraft, WaitingChange } from '../../pages/SettingDraft.tsx'
import { type Shown, useTexts } from '../../state/console.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { KnownPart } from '../../ui/Page.tsx'
import type { Space } from '../look.ts'

/** In MB, as the setting `fileSizes` has them. No start: nobody counts the files of one together. */
export interface Sizes {
  file: number
  start: number | null
}
const MB = 1024 * 1024
/** What an area takes that says nothing. Up to there, nobody has to say how much one start may have. */
const USUAL = 50
/** What the Runtime takes at most, where the settings file says nothing. */
const MOST: Sizes = { file: 100, start: 500 }
const FILES = [1, 5, 10, 25, 50, 75, 100] as const
const STARTS = [25, 50, 100, 150, 200, 300, 400, 500] as const

const sizesOf = (value: unknown): Sizes => (value as Sizes | null) ?? MOST
const isSame = (a: Sizes, b: Sizes): boolean => a.file === b.file && a.start === b.start
const orderly = (all: readonly number[], fits: (size: number) => boolean): number[] => [...new Set(all)].filter(fits).sort((a, b) => a - b)

/** Those that somebody can choose: never more than the settings file has, and always what holds now. */
export const filesToChoose = (now: Sizes, most: Sizes): number[] => orderly([...FILES, now.file, most.file], (size) => size <= most.file || size === now.file)
/** A start holds at least one file. Null, as many as its fields take, only where files are as large as usual and the settings file has no limit either. */
export const startsToChoose = (chosen: Sizes, now: Sizes, most: Sizes, isInFile: boolean): Array<number | null> => {
  const isFree = chosen.file <= USUAL && (!isInFile || most.start === null)
  const limit = most.start ?? MOST.start!
  return [...orderly([...STARTS, chosen.file, limit, ...(now.start === null ? [] : [now.start])], (size) => size >= chosen.file && (size <= limit || size === now.start)), ...(isFree ? [null] : [])]
}
/** With another size for a file, the start keeps its own as far as that is possible. */
export function withFile(before: Sizes, file: number, most: Sizes): Sizes {
  if (before.start !== null) return { file, start: Math.max(before.start, file) }
  return { file, start: file > USUAL ? (most.start ?? MOST.start) : null }
}

const sizeText = (t: Texts['t'], size: number | null): string => (size === null ? t('areaFiles.sizes.free') : t('areaFiles.sizes.mb', { size }))
const bothText = (t: Texts['t'], { file, start }: Sizes): string => t(start === null ? 'areaFiles.sizes.both.free' : 'areaFiles.sizes.both', { file: sizeText(t, file), start: sizeText(t, start) })

interface HowLargeProps {
  area: AreaOfMe
  me: { id: string }
  known: Shown<Space>
  /** Reads again what depends on it. */
  refresh(): void
}

export function HowLarge({ area, me, known, refresh }: HowLargeProps) {
  const { t } = useTexts()
  const id = useId()
  const mayChange = area.roles.includes('administrator') && (area.features?.includes('settings') ?? false)
  const sizes = known.data?.sizes
  const now = sizes && { file: Math.round(sizes.file / MB), start: sizes.start === null ? null : Math.round(sizes.start / MB) }
  return (
    <section aria-labelledby={id} className="rounded-lg border bg-paper px-4 py-4">
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('areaFiles.sizes.title')}
      </h2>
      <KnownPart known={known} isSecond>
        {now && (
          <>
            {mayChange ? <Choice area={area} me={me} now={now} refresh={refresh} /> : <Rows sizes={now} />}
            <p className="mt-2 text-label text-secondary">
              {t('areaFiles.sizes.usual', { size: USUAL })} {t('areaFiles.sizes.field')}
            </p>
          </>
        )}
      </KnownPart>
    </section>
  )
}

function Rows({ sizes: { file, start } }: { sizes: Sizes }) {
  const { t } = useTexts()
  return (
    <dl className="space-y-1 text-label">
      {([['areaFiles.sizes.file', file], ['areaFiles.sizes.start', start]] as const).map(([name, size]) => (
        <div key={name} className="flex flex-wrap items-baseline justify-between gap-x-4">
          <dt>{t(name)}</dt>
          <dd className="font-medium">{sizeText(t, size)}</dd>
        </div>
      ))}
    </dl>
  )
}

function Choice({ area, me, now, refresh }: Pick<HowLargeProps, 'area' | 'me' | 'refresh'> & { now: Sizes }) {
  const { t } = useTexts()
  const { form, isLocked, error } = useSettingDraft<Sizes>({ area: area.id, me: me.id, name: 'fileSizes', read: sizesOf, isSame, refresh })
  if (!form) {
    return (
      <>
        <Rows sizes={now} />
        {isLocked ? <p className="mt-2 text-label text-secondary">{t('content.change.locked')}</p> : error && <ErrorNotice error={error} />}
      </>
    )
  }
  const chosen = form.draft ?? form.now
  const change = (to: Sizes) => <p className="text-label">{t('areaFiles.days.change', { from: bothText(t, form.now), to: bothText(t, to) })}</p>
  const choice = (label: string, value: number | null, all: ReadonlyArray<number | null>, choose: (size: number | null) => void) => (
    <label className="block min-w-0 flex-1 basis-28">
      <span className="mb-1 block text-label font-medium">{label}</span>
      <select value={String(value)} disabled={form.waiting !== null} onChange={({ target }) => choose(target.value === 'null' ? null : Number(target.value))} className={FIELD}>
        {all.map((size) => (
          <option key={String(size)} value={String(size)}>
            {sizeText(t, size)}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <>
      <div className="flex flex-wrap gap-3">
        {choice(t('areaFiles.sizes.file'), chosen.file, filesToChoose(form.now, form.file), (file) => form.change(withFile(chosen, file!, form.file)))}
        {choice(t('areaFiles.sizes.start'), chosen.start, startsToChoose(chosen, form.now, form.file, form.setting.file !== null), (start) => form.change({ ...chosen, start }))}
      </div>
      <WaitingChange form={form} isHere={() => true} changes={change} />
      {form.waiting === null && (
        <SaveDraft form={form} title={t('areaFiles.sizes.change')} valueWith={(sizes) => sizes} needsSecond={false} words={{ then: t('areaFiles.sizes.then'), saved: t('areaFiles.sizes.saved') }}>
          {change(chosen)}
        </SaveDraft>
      )}
    </>
  )
}
