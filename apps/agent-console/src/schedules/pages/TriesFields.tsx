/** "When it fails, try again": how often, with which pause, until when, how a new run begins, after which failures, and when the operators hear of it (docs/agents/tries.md). */
import type { ReactNode } from 'react'
import { useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Field } from '../../ui/PageField.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { type Begins, beginsOf, CLOCKS, FAILURES, isClock, MOST_TRIES, mayBegin, PAUSES, type SafeAgain, SPANS, spanWords, type TriesDraft } from '../tries.ts'

interface TriesFieldsProps {
  draft: TriesDraft
  /** What the package of the chosen workflow says. */
  safe: SafeAgain
  /** What is tried again is one call: it has no steps, and no package says anything about it. */
  isCall?: boolean
  /** The call can change something, and nobody has said that the service does it once however often it comes. */
  isOnce?: boolean
  wrongOf(field: string): ReactNode
  /** `field`: `tryAgain.pause`, for what stood there as wrong. */
  set(field: string, part: Partial<TriesDraft>): void
}

const BEGINS: readonly Begins[] = ['unchanged', 'from_failed_step', 'from_start']
/** Of the select "Not after": the time stands in a field of its own. */
const OWN = 'own'

export function TriesFields({ draft, safe, isCall = false, isOnce = false, wrongOf, set }: TriesFieldsProps) {
  const texts = useTexts()
  const { t } = texts
  const { times, pause, longer, notAfter, isOwnClock, failures, isAny, tellEach } = draft
  const pauses = (PAUSES as readonly string[]).includes(pause) ? PAUSES : [...PAUSES, pause]
  const isOtherClock = isClock(notAfter) && !CLOCKS.includes(notAfter)
  const isOtherSpan = notAfter !== '' && !isClock(notAfter) && !(SPANS as readonly string[]).includes(notAfter)
  const turn = (one: (typeof FAILURES)[number]): void =>
    // with "any" both count. Whoever takes one of them out wants the other one alone
    set('tryAgain.errors', { isAny: false, failures: failures.includes(one) ? FAILURES.filter((other) => other !== one && failures.includes(other)) : FAILURES.filter((other) => other === one || failures.includes(other)) })
  return (
    <fieldset data-field="tryAgain" className="min-w-0 space-y-3">
      <legend className="mb-2 text-label font-semibold">{t('schedules.tries')}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field field="tryAgain.times" label={t('schedules.tries.times')} error={wrongOf('tryAgain.times')}>
          {(shared) => (
            <select {...shared} value={times} onChange={(event) => set('tryAgain.times', { times: Number(event.target.value) })}>
              {Array.from({ length: MOST_TRIES + 1 }, (_, count) => (
                <option key={count} value={count}>
                  {count === 0 ? t('schedules.tries.never') : t('schedules.tries.count', { count })}
                </option>
              ))}
            </select>
          )}
        </Field>
        {times > 0 && (
          <Field field="tryAgain.pause" label={t('schedules.tries.pause')} error={wrongOf('tryAgain.pause')}>
            {(shared) => (
              <select
                {...shared}
                value={`${pause} ${longer}`}
                onChange={(event) => {
                  const [next = pause, isLonger] = event.target.value.split(' ')
                  set('tryAgain.pause', { pause: next, longer: isLonger === 'true' })
                }}
              >
                {([true, false] as const).map((isLonger) => (
                  <optgroup key={String(isLonger)} label={t(isLonger ? 'schedules.tries.pause.longer' : 'schedules.tries.pause.same')}>
                    {pauses.map((one) => (
                      <option key={one} value={`${one} ${isLonger}`}>
                        {isLonger ? t('schedules.tries.pause.then', { pause: spanWords(texts, one) }) : spanWords(texts, one)}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            )}
          </Field>
        )}
        {times > 0 && (
          <Field field="tryAgain.notAfter" label={t('schedules.tries.notAfter')} error={wrongOf('tryAgain.notAfter')}>
            {(shared) => (
              <div className="flex flex-wrap gap-2">
                <select
                  {...shared}
                  // the field beside it is the one that has nothing in it
                  aria-invalid={shared['aria-invalid'] && !isOwnClock}
                  value={isOwnClock ? OWN : notAfter}
                  onChange={(event) => set('tryAgain.notAfter', event.target.value === OWN ? { isOwnClock: true, notAfter: isClock(notAfter) ? notAfter : '' } : { isOwnClock: false, notAfter: event.target.value })}
                  className={`flex-1 basis-32 ${FIELD}`}
                >
                  <option value="">{t('schedules.tries.notAfter.never')}</option>
                  <optgroup label={t('schedules.tries.notAfter.clock')}>
                    {isOtherClock && !isOwnClock && <option value={notAfter}>{notAfter}</option>}
                    {CLOCKS.map((one) => (
                      <option key={one}>{one}</option>
                    ))}
                    <option value={OWN}>{t('schedules.tries.notAfter.own')}</option>
                  </optgroup>
                  <optgroup label={t('schedules.tries.notAfter.span')}>
                    {[...(isOtherSpan ? [notAfter] : []), ...SPANS].map((one) => (
                      <option key={one} value={one}>
                        {t('schedules.tries.notAfter.after', { span: spanWords(texts, one) })}
                      </option>
                    ))}
                  </optgroup>
                </select>
                {isOwnClock && (
                  <input
                    type="time"
                    aria-label={t('schedules.tries.notAfter.which')}
                    aria-invalid={shared['aria-invalid']}
                    aria-describedby={shared['aria-describedby']}
                    value={notAfter}
                    onChange={(event) => set('tryAgain.notAfter', { notAfter: event.target.value })}
                    className="min-h-9 pointer-coarse:min-h-11 flex-none rounded-lg border border-control bg-paper px-3 py-1.5 text-label-sm"
                  />
                )}
              </div>
            )}
          </Field>
        )}
        {times > 0 && !isCall && (
          // its words are longer than half of the form, and a select does not break them
          <div className="sm:col-span-2">
            <Field field="tryAgain.begins" label={t('schedules.tries.begins')} error={wrongOf('tryAgain.begins')}>
              {(shared) => (
                <select {...shared} value={beginsOf(draft, safe)} onChange={(event) => set('tryAgain.begins', { begins: event.target.value as Begins })}>
                  {BEGINS.map((one) => (
                    <option key={one} value={one} disabled={!mayBegin(one, safe)}>
                      {t(`schedules.tries.begins.${one}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
        )}
      </div>
      {times > 0 && (
        <>
          {isOnce && <p className="text-label text-secondary">{t('schedules.tries.once')}</p>}
          {!isCall && safe === null && <p className="text-label text-secondary">{t('schedules.tries.begins.package')}</p>}
          <div role="group" aria-label={t('schedules.tries.errors')} aria-describedby={wrongOf('tryAgain.errors') ? 'tries-errors-error' : undefined} data-field="tryAgain.errors" data-wrong={wrongOf('tryAgain.errors') ? '' : undefined}>
            <div className="flex flex-wrap gap-2">
              {FAILURES.map((one) => (
                <Chip key={one} isOn={failures.includes(one)} onTurn={() => turn(one)}>
                  {t(`schedules.tries.errors.${one}`)}
                </Chip>
              ))}
              <Chip isOn={isAny} onTurn={() => set('tryAgain.errors', { isAny: !isAny, failures: FAILURES })}>
                {t('schedules.tries.errors.any')}
              </Chip>
            </div>
            {wrongOf('tryAgain.errors') && (
              <p id="tries-errors-error" className="mt-1 text-label font-medium text-destructive">
                {wrongOf('tryAgain.errors')}
              </p>
            )}
          </div>
          <label className="flex min-h-8 items-center gap-3 text-label pointer-coarse:min-h-11">
            <Switch isOn={tellEach} onTurn={(on) => set('tryAgain.tellEach', { tellEach: on })} aria-labelledby="tries-tell" aria-describedby="tries-tell-now" />
            <span className="min-w-0">
              <span id="tries-tell">{t('schedules.tries.tellEach')}</span> <span id="tries-tell-now">{t(tellEach ? 'schedules.tries.tellEach.on' : 'schedules.tries.tellEach.off')}</span>
            </span>
          </label>
        </>
      )}
    </fieldset>
  )
}

/** The hook says without a colour that it counts. */
const Chip = ({ isOn, onTurn, children }: { isOn: boolean; onTurn(): void; children: string }) => (
  <button
    type="button"
    aria-pressed={isOn}
    onClick={onTurn}
    className="min-h-8 rounded-2xl border border-control bg-paper px-3 py-0.5 text-label font-medium hover:bg-fill-hover aria-pressed:border-transparent aria-pressed:bg-accent-tint pointer-coarse:min-h-11"
  >
    {children}
    {isOn && <span aria-hidden> ✓</span>}
  </button>
)
