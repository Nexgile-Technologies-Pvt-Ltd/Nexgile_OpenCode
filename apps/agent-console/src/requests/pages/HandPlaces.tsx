/** Where the program cannot look: the systems that agents work with, what was copied into Studio, and backups. A person looks there, and says what they found. */
import { useTexts, useConsole } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { momentIn } from '../../ui/time.ts'
import { handName, type HandPlace } from '../words.ts'
import { type PartProps, Step } from './RequestPage.tsx'

export function HandPlaces({ area, request, act }: PartProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { places, mayChange, state, version, number, what } = request
  const say = (place: string, to: HandPlace['state']): void =>
    void act.run(() => client('person_requests.place', { params: { area: area.id, request: number }, body: { version, place, state: to } }), {
      isDone: (now) => now.places?.byHand.some((one) => one.place === place && one.state === to) ?? false, said: t('requests.decided'),
      onDone: () => [...document.querySelectorAll<HTMLElement>('[data-hand]')].find((row) => row.dataset.hand === place)?.querySelector<HTMLElement>('[tabindex]')?.focus(),
    })
  if (state === 'over') return null
  return (
    <Step id="hand" name={t('requests.step.hand')}>
      <p className="text-label text-secondary">{t('requests.hand.more')}</p>
      <ul role="list" className="divide-y border-t">
        {places!.byHand.map(({ place, state: is, by, at }) => {
          const name = handName(t, place)
          return (
            <li key={place} data-hand={place} data-hand-state={is} className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2 py-2.5">
              <div className="min-w-0 flex-1 basis-60 text-label">
                <p tabIndex={-1} className="font-medium wrap-anywhere"><bdi>{name}</bdi></p>
                {(place === 'studio' || place === 'copies') && <p className="text-secondary">{t(`requests.hand.${place}.more`)}</p>}
                {at !== null && <p className="text-secondary">{t('requests.hand.by', { who: by?.name ? visible(by.name) : t('shell.somebody'), at: momentIn(language, Date.parse(at)) })}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {is !== 'open' && <Pill tone={is === 'kept' ? 'none' : 'good'}>{t(`requests.hand.is.${is}`)}</Pill>}
                {mayChange && (is === 'open' ? (['done', 'nothing', ...(what === 'delete' || what === 'correct' ? ['kept' as const] : [])] as const).map((to) => (
                  <Button key={to} disabled={act.isBusy} aria-label={`${t(`requests.hand.${to}`)}: ${name}`} onClick={() => say(place, to)}>{t(`requests.hand.${to}`)}</Button>
                )) : <Button disabled={act.isBusy} aria-label={`${t('requests.do.found')}: ${name}`} onClick={() => say(place, 'open')}>{t('requests.do.found')}</Button>)}
              </div>
            </li>
          )
        })}
      </ul>
    </Step>
  )
}
