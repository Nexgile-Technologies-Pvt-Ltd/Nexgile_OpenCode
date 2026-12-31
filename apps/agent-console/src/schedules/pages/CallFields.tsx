/** What a schedule calls: a connection of the area, what stands behind its address, what is sent, and which answer is a good one (docs/agents/schedules.md). */
import { type ReactNode, useRef, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { roleName } from '../../people/roles.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { type CallDraft, type CallMethod, changes, METHODS, pathBehind, placeFor, wholeAddress } from '../call.ts'
import type { Choices, TimeValue } from '../form.ts'

export interface CallPartProps {
  draft: CallDraft
  choices: Choices
  wrongOf(field: string): ReactNode
  /** `field`: `call.path`, for what stood there as wrong. */
  set(field: string, part: Partial<CallDraft>): void
}
const SMALL = 'min-h-9 pointer-coarse:min-h-11 min-w-0 rounded-lg border border-control bg-paper px-3 py-1.5 text-label-sm'
const MONO = 'font-mono text-mono-ui'
/** Signs of a machine, the same in every language. */
const EXAMPLE = { path: '/v2/reports/day', header: 'X-Report' }

/** Nobody can call anything without a connection, so the way to one stands in the place of the form. */
export function NoConnection({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  return (
    <p className="text-label">
      {t('schedules.call.none')}{' '}
      <Link to={areaPath(area.id, 'connections')} className="font-medium underline underline-offset-2">
        {t('schedules.call.none.to')}
      </Link>
    </p>
  )
}

export function CallFields({ draft, choices, wrongOf, set }: CallPartProps) {
  const { t } = useTexts()
  const { connection, method, path, body } = draft
  const { connections, mayChangeOutside, callMakers } = choices
  const chosen = connections.find(({ name }) => name === connection)
  const isChange = changes(method)
  const pathField = useRef<HTMLInputElement>(null)
  const bodyField = useRef<HTMLTextAreaElement>(null)
  const onPath = (text: string): void => {
    const found = pathBehind(text, connections)
    if (!found) return set('call.path', { path: text })
    // whoever has the whole address needs neither to know nor to choose which connection it is
    if (found.connection !== connection) set('call.connection', { path: found.path, connection: found.connection })
    else set('call.path', { path: found.path })
  }
  return (
    <>
      <div className="@container">
        <div className="grid gap-3 @xs:grid-cols-[minmax(0,1fr)_8rem] @[34rem]:grid-cols-[minmax(0,12rem)_7.5rem_minmax(0,1fr)]">
          <Field field="call.connection" label={t('schedules.call.connection')} error={wrongOf('call.connection')}>
            {(shared) => (
              <select {...shared} value={connection} onChange={(event) => set('call.connection', { connection: event.target.value })}>
                <option value="">{t('schedules.call.connection.choose')}</option>
                {connection !== '' && !chosen && <option value={connection}>{connection}</option>}
                {connections.map(({ name, trouble }) => (
                  <option key={name} value={name} disabled={trouble !== null && name !== connection}>
                    {name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field field="call.method" label={t('schedules.call.method')} error={wrongOf('call.method')}>
            {(shared) => (
              <select {...shared} value={method} onChange={(event) => set('call.method', { method: event.target.value as CallMethod })}>
                {METHODS.map((one) => (
                  <option key={one}>{one}</option>
                ))}
              </select>
            )}
          </Field>
          <div className="@xs:col-span-2 @[34rem]:col-span-1">
            <Field field="call.path" label={t('schedules.call.path')} error={wrongOf('call.path')}>
              {(shared) => <input {...shared} ref={pathField} type="text" dir="ltr" spellCheck={false} autoComplete="off" autoCapitalize="none" maxLength={2000} placeholder={EXAMPLE.path} value={path} onChange={(event) => onPath(event.target.value)} className={`${shared.className} ${MONO}`} />}
            </Field>
          </div>
        </div>
      </div>
      {chosen && <p className="text-label text-secondary wrap-anywhere">{t('schedules.call.address', { address: visible(wholeAddress(chosen.address, path.trim())) })}</p>}
      {isChange && !mayChangeOutside && <p className="text-label text-secondary">{callMakers.length === 0 ? t('schedules.call.method.nobody') : t('schedules.call.method.who', { roles: callMakers.map((role) => roleName({ t }, role)).join(', ') })}</p>}
      {isChange && (
        <Field field="call.body" label={t('schedules.call.body')} error={wrongOf('call.body')}>
          {(shared) => (
            <textarea
              {...shared}
              ref={bodyField}
              dir="ltr"
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="none"
              maxLength={100_000}
              rows={Math.min(14, Math.max(3, body.split('\n').length))}
              value={body}
              onChange={(event) => set('call.body', { body: event.target.value })}
              className={`${shared.className} ${MONO}`}
            />
          )}
        </Field>
      )}
      <PutTime
        timeValues={choices.timeValues}
        places={[
          { id: 'path', field: pathField, text: path, write: (text) => set('call.path', { path: text }) },
          ...(isChange ? [{ id: 'body' as const, field: bodyField, text: body, write: (text: string) => set('call.body', { body: text }) }] : []),
        ]}
      />
    </>
  )
}

interface PutTimeProps {
  timeValues: Choices['timeValues']
  places: ReadonlyArray<{ id: 'path' | 'body'; field: { readonly current: HTMLInputElement | HTMLTextAreaElement | null }; text: string; write(text: string): void }>
}
/** Puts `{{day_before}}` where the cursor was: nobody has to know these words. */
function PutTime({ timeValues, places }: PutTimeProps) {
  const { t } = useTexts()
  const [time, setTime] = useState<TimeValue>('day_before')
  const focusOn = useFocusAfterDrawing()
  return (
    <div className="flex flex-wrap items-center gap-2 text-label">
      <label className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        {t('schedules.call.time')}
        <select value={time} onChange={(event) => setTime(event.target.value as TimeValue)} className={`max-w-full ${SMALL}`}>
          {timeValues.map(({ id, now }) => (
            <option key={id} value={id}>
              {t('schedules.call.time.one', { name: t(`schedules.time.${id}`), now })}
            </option>
          ))}
        </select>
      </label>
      {places.map(({ id, field, text, write }) => (
        <Button
          key={id}
          onClick={() => {
            const { selectionStart: from, selectionEnd: to } = field.current ?? {}
            const [start, end] = [from ?? text.length, to ?? text.length]
            const put = placeFor(time)
            write(text.slice(0, start) + put + text.slice(end))
            focusOn(() => {
              field.current?.setSelectionRange(start + put.length, start + put.length)
              return field.current
            })
          }}
        >
          {t(`schedules.call.time.${id}`)}
        </Button>
      ))}
    </div>
  )
}

/** Which answer is a good one, and for how long the clock waits for it. */
export function CallAnswer({ draft: { from, to, within }, wrongOf, set }: Omit<CallPartProps, 'choices'>) {
  const { t } = useTexts()
  const [expects, late] = [wrongOf('call.expects'), wrongOf('call.within')]
  const number = (label: string, value: string, isWrong: boolean, error: string, write: (value: string) => void) => (
    <input inputMode="numeric" maxLength={4} aria-label={label} aria-invalid={isWrong} aria-describedby={isWrong ? error : undefined} value={value} onChange={(event) => write(event.target.value)} className={`w-16 ${SMALL}`} />
  )
  return (
    <div className="grid gap-3 text-label sm:grid-cols-2">
      <fieldset data-field="call.expects" className="min-w-0">
        <legend className="mb-1 font-medium">{t('schedules.call.expects')}</legend>
        <div className="flex flex-wrap items-center gap-2">
          {number(t('schedules.call.expects.from'), from, expects !== null, 'call-expects-error', (value) => set('call.expects', { from: value }))}
          <span aria-hidden>{t('schedules.form.to')}</span>
          {number(t('schedules.call.expects.to'), to, expects !== null, 'call-expects-error', (value) => set('call.expects', { to: value }))}
        </div>
        {expects && (
          <p id="call-expects-error" className="mt-1 font-medium text-destructive">
            {expects}
          </p>
        )}
      </fieldset>
      <div data-field="call.within">
        <label className="block">
          <span className="mb-1 block font-medium">{t('schedules.call.within')}</span>
          <span className="flex items-center gap-2">
            {number(t('schedules.call.within.seconds'), within, late !== null, 'call-within-error', (value) => set('call.within', { within: value }))}
            <span aria-hidden>{t('schedules.call.seconds')}</span>
          </span>
        </label>
        {late && (
          <p id="call-within-error" className="mt-1 font-medium text-destructive">
            {late}
          </p>
        )}
      </div>
    </div>
  )
}

/** What few calls need: headers, words in the answer, and whether the service can get the same call twice. */
export function CallMore({ draft: { method, headers, contains, isSameTwice, header }, wrongOf, set }: Omit<CallPartProps, 'choices'>) {
  const { t } = useTexts()
  const names = useRef<Array<HTMLInputElement | null>>([])
  const add = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const wrong = wrongOf('call.headers')
  const change = (next: CallDraft['headers']): void => set('call.headers', { headers: next })
  const keyWrong = wrongOf('call.sameTwice')
  return (
    <div className="space-y-4">
      <fieldset data-field="call.headers" className="min-w-0 space-y-2 text-label" aria-describedby={wrong ? 'call-headers-error' : undefined}>
        <legend className="mb-1 font-medium">{t('schedules.call.headers')}</legend>
        <p className="text-secondary">{t('schedules.call.headers.more')}</p>
        {headers.map(({ name, value }, at) => (
          // a header has no name of its own, and what stands in it comes from `headers` alone
          <div key={at} className="flex flex-wrap gap-2">
            <input ref={(field) => void (names.current[at] = field)} type="text" dir="ltr" spellCheck={false} autoComplete="off" autoCapitalize="none" maxLength={200} aria-label={t('schedules.call.headers.name.of', { number: at + 1 })} aria-invalid={wrong !== null} placeholder={EXAMPLE.header} value={name} onChange={(event) => change(headers.with(at, { name: event.target.value, value }))} className={`flex-1 basis-32 ${SMALL} ${MONO}`} />
            <input type="text" dir="ltr" spellCheck={false} autoComplete="off" autoCapitalize="none" maxLength={2000} aria-label={t('schedules.call.headers.value.of', { number: at + 1 })} value={value} onChange={(event) => change(headers.with(at, { name, value: event.target.value }))} className={`flex-[2] basis-40 ${SMALL} ${MONO}`} />
            <Button
              aria-label={t('schedules.call.headers.takeOut', { number: at + 1 })}
              title={t('schedules.call.headers.takeOut', { number: at + 1 })}
              onClick={() => {
                change(headers.toSpliced(at, 1))
                focusOn(() => names.current[Math.max(0, at - 1)] ?? add.current?.querySelector('button') ?? null)
              }}
            >
              <span aria-hidden>×</span>
            </Button>
          </div>
        ))}
        {wrong && (
          <p id="call-headers-error" className="font-medium text-destructive">
            {wrong}
          </p>
        )}
        <div ref={add}>
          <Button
            onClick={() => {
              change([...headers, { name: '', value: '' }])
              focusOn(() => names.current[headers.length] ?? null)
            }}
          >
            <span aria-hidden>+</span> {t('schedules.call.headers.add')}
          </Button>
        </div>
      </fieldset>
      {method !== 'HEAD' && (
        <Field field="call.contains" label={t('schedules.call.contains')} hint={t('schedules.call.contains.more')} error={wrongOf('call.contains')}>
          {(shared) => <input {...shared} type="text" autoComplete="off" spellCheck={false} maxLength={500} value={contains} onChange={(event) => set('call.contains', { contains: event.target.value })} />}
        </Field>
      )}
      {changes(method) && (
        <div data-field="call.sameTwice" className="text-label">
          <label className="flex min-h-8 items-start gap-3 pointer-coarse:min-h-11">
            <Switch isOn={isSameTwice} onTurn={(on) => set('call.sameTwice', { isSameTwice: on })} aria-describedby="same-twice-more" />
            <span className="min-w-0">{t('schedules.call.sameTwice')}</span>
          </label>
          <p id="same-twice-more" className="text-secondary sm:ps-12">
            {t(isSameTwice ? 'schedules.call.sameTwice.on' : 'schedules.call.sameTwice.off')}
          </p>
          {isSameTwice && (
            <label className="mt-2 block sm:ps-12">
              <span className="mb-1 block font-medium">{t('schedules.call.sameTwice.header')}</span>
              <input type="text" dir="ltr" spellCheck={false} autoComplete="off" autoCapitalize="none" maxLength={200} aria-invalid={keyWrong !== null} aria-describedby={keyWrong ? 'call-key-error' : undefined} value={header} onChange={(event) => set('call.sameTwice', { header: event.target.value })} className={`${FIELD} ${MONO}`} />
            </label>
          )}
          {keyWrong && (
            <p id="call-key-error" className="mt-1 font-medium text-destructive sm:ps-12">
              {keyWrong}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/** When the operators hear of it. */
export function TellFields({ draft: { isFailed, failed, isSlower, slower }, wrongOf, set }: Omit<CallPartProps, 'choices'>) {
  const { t } = useTexts()
  const line = (field: 'call.failed' | 'call.slower', isOn: boolean, onTurn: (on: boolean) => void, value: string, write: (value: string) => void, [before, after, name]: readonly [string, string, string]) => {
    const wrong = wrongOf(field)
    const id = `${field.replace('.', '-')}-error`
    return (
      <div data-field={field}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <label className="flex min-h-8 items-center gap-3 pointer-coarse:min-h-11">
            <Switch isOn={isOn} onTurn={onTurn} />
            {before}
          </label>
          {isOn && (
            <label className="flex items-center gap-2">
              <input inputMode="numeric" maxLength={4} aria-label={name} aria-invalid={wrong !== null} aria-describedby={wrong ? id : undefined} value={value} onChange={(event) => write(event.target.value)} className={`w-16 ${SMALL}`} />
              {after}
            </label>
          )}
        </div>
        {wrong && (
          <p id={id} className="mt-1 font-medium text-destructive">
            {wrong}
          </p>
        )}
      </div>
    )
  }
  return (
    <div className="space-y-2 text-label">
      {line('call.failed', isFailed, (on) => set('call.failed', { isFailed: on }), failed, (value) => set('call.failed', { failed: value }), [t('schedules.call.tell.failed'), t('schedules.call.tell.failed.times'), t('schedules.call.tell.failed.name')])}
      {line('call.slower', isSlower, (on) => set('call.slower', { isSlower: on }), slower, (value) => set('call.slower', { slower: value }), [t('schedules.call.tell.slower'), t('schedules.call.seconds'), t('schedules.call.tell.slower.name')])}
      <p className="text-secondary">{t(isFailed || isSlower ? 'schedules.call.tell.who' : 'schedules.call.tell.nobody')}</p>
    </div>
  )
}
