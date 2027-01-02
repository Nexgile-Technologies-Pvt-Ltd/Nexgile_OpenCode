/**
 * How those write who write to an area: whether 03/04/2027 is 3 April or 4 March here, and 1.234 more than a thousand or a little more than one. Whoever
 * knows it says it once, and nobody is asked about each letter (docs/agents/approvals.md#a-day-or-a-number-that-can-be-read-in-two-ways).
 */
import { useId } from 'react'
import type { ConsolePageProps } from '../../pages/index.ts'
import { SaveDraft, useSettingDraft, WhyNoForm } from '../../pages/SettingDraft.tsx'
import { useTexts } from '../../state/console.tsx'
import { DAYS, isSameWriting, NUMBERS, valueOfWriting, type Writing, writingIn } from '../draft.ts'

export function HowWritten({ area, me }: Pick<ConsolePageProps, 'area' | 'me'>) {
  const { t } = useTexts()
  const { form, isLocked, error } = useSettingDraft<Writing>({ area: area.id, me: me.id, name: 'writing', read: writingIn, isSame: isSameWriting, refresh: () => undefined })
  const shown = form && (form.draft ?? form.now)
  return (
    <section aria-labelledby="writing" className="mt-8 max-w-4xl">
      <h2 id="writing" className="mb-2 text-label-lg font-semibold">
        {t('writing.title')}
      </h2>
      <p className="mb-3 max-w-3xl text-secondary">{t('writing.about')}</p>
      <div className="rounded-lg border bg-paper px-4 pt-3 pb-4">
        {!form || !shown ? <WhyNoForm isLocked={isLocked} error={error} /> : (
          <>
            <div className="grid gap-x-8 gap-y-5 lg:grid-cols-2">
              <Ways title={t('writing.days')} all={DAYS} chosen={shown.days} words={(one) => t(`writing.days.${one ?? 'nobody'}`)} choose={(days) => form.change({ ...shown, days })} />
              <Ways title={t('writing.numbers')} all={NUMBERS} chosen={shown.numbers} words={(one) => t(`writing.numbers.${one ?? 'nobody'}`)} choose={(numbers) => form.change({ ...shown, numbers })} />
            </div>
            <p className="mt-4 max-w-prose text-label text-secondary">{t('writing.always')}</p>
            <SaveDraft form={form} title={t('writing.save.title')} valueWith={valueOfWriting} needsSecond={false} words={{ then: t('writing.save.then'), saved: t('writing.saved') }}>
              <ul className="ms-4 list-disc space-y-1 text-label">
                {form.now.days !== shown.days && <li>{t('writing.change', { what: t('writing.days'), now: t(`writing.days.${shown.days ?? 'nobody'}`) })}</li>}
                {form.now.numbers !== shown.numbers && <li>{t('writing.change', { what: t('writing.numbers'), now: t(`writing.numbers.${shown.numbers ?? 'nobody'}`) })}</li>}
              </ul>
            </SaveDraft>
          </>
        )}
      </div>
    </section>
  )
}

function Ways<Way extends string | null>({ title, all, chosen, words, choose }: { title: string; all: readonly Way[]; chosen: Way; words(one: Way): string; choose(one: Way): void }) {
  const name = useId()
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-label font-medium">{title}</legend>
      {all.map((one) => (
        <label key={one} className="flex min-h-8 items-start gap-3 py-1 text-label pointer-coarse:min-h-11">
          <input type="radio" name={name} className="mt-0.5 size-4 shrink-0" checked={chosen === one} onChange={() => choose(one)} />
          <span className="min-w-0">{words(one)}</span>
        </label>
      ))}
    </fieldset>
  )
}
