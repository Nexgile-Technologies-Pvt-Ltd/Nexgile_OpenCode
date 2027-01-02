/**
 * How long somebody can take back a yes or a no (docs/agents/approvals.md#i-have-pressed-the-wrong-one): the setting `takeBackSeconds` of an area. Until then nothing happens, so where a
 * customer waits at the counter it is short, and where somebody listens to the page instead of seeing it, longer.
 */
import { useId } from 'react'
import type { ConsolePageProps } from '../pages/index.ts'
import { SaveDraft, useSettingDraft, WhyNoForm } from '../pages/SettingDraft.tsx'
import { useTexts } from '../state/console.tsx'
import { lengthIn } from '../ui/time.ts'

/** 0: a yes counts at once. The API takes each number up to 600. */
export const CHOICES = [0, 5, 10, 30, 60, 300, 600]

export const secondsIn = (value: unknown): number => (typeof value === 'number' ? value : 0)
/** What the API has set stands there too, between the others. */
export const choicesWith = (now: number): number[] => [...new Set([...CHOICES, now])].sort((a, b) => a - b)

export function TakeBackTime({ area, me }: Pick<ConsolePageProps, 'area' | 'me'>) {
  const { t, language } = useTexts()
  const name = useId()
  const { form, isLocked, error } = useSettingDraft<number>({ area: area.id, me: me.id, name: 'takeBackSeconds', read: secondsIn, isSame: Object.is, refresh: () => undefined })
  const shown = form && (form.draft ?? form.now)
  const words = (seconds: number): string => (seconds === 0 ? t('takeBack.none') : lengthIn(language, seconds * 1000))
  return (
    <section aria-labelledby="take-back" className="mt-8 max-w-4xl">
      <h2 id="take-back" className="mb-2 text-label-lg font-semibold">
        {t('takeBack.title')}
      </h2>
      <p className="mb-3 max-w-3xl text-secondary">{t('takeBack.about')}</p>
      <div className="rounded-lg border bg-paper px-4 pt-3 pb-4">
        {!form || shown === null ? <WhyNoForm isLocked={isLocked} error={error} /> : (
          <>
            <fieldset className="min-w-0">
              <legend className="mb-1 text-label font-medium">{t('takeBack.how')}</legend>
              <div className="flex flex-wrap gap-x-6">
                {choicesWith(form.now).map((one) => (
                  <label key={one} className="flex min-h-8 items-center gap-3 py-1 text-label pointer-coarse:min-h-11">
                    <input type="radio" name={name} className="size-4 shrink-0" checked={shown === one} onChange={() => form.change(one)} />
                    <span className="min-w-0">{words(one)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <p className="mt-3 max-w-prose text-label text-secondary">{t('takeBack.always')}</p>
            <SaveDraft form={form} title={t('takeBack.save.title')} valueWith={(seconds) => seconds} needsSecond={false} words={{ then: t('takeBack.save.then'), saved: t('takeBack.saved') }}>
              <ul className="ms-4 list-disc space-y-1 text-label">
                <li>{t('takeBack.change', { before: words(form.now), now: words(shown) })}</li>
              </ul>
            </SaveDraft>
          </>
        )}
      </div>
    </section>
  )
}
