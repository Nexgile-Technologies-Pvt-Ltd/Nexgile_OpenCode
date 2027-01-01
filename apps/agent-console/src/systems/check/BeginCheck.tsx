/** What a check may do, what it may work with, and whose account it is, before somebody begins it. */
import { type FormEvent, useEffect, useRef, useState } from 'react'
import type { CallInput } from '../../api/client.ts'
import { newUuid } from '../../api/names-of-requests.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import type { Act } from '../../ui/act.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Said } from '../../ui/Voice.tsx'
import { WithName } from '../../ui/WithName.tsx'
import type { OfCheck } from './CheckPage.tsx'
import { type CanCheck, type Look, mayChange, refusedKey } from './words.ts'

type Body = CallInput<'connections.check.begin'>['body']
type What = Body['what']

export interface BeginCheckProps {
  of: OfCheck
  can: CanCheck
  act: Act<Look>
  /** Somebody has just asked for it. */
  hasFocus: boolean
  onBegin(body: Body): void
}

export function BeginCheck({ of: { area, app, connection }, can: { whyNoChanges, isOfPeople, asks, lasts }, act, hasFocus, onBegin }: BeginCheckProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const [what, setWhat] = useState<What>('reads')
  const [isLasting, setLasting] = useState(false)
  const [given, setGiven] = useState<Record<string, string>>({})
  const [typed, setTyped] = useState('')
  const [isMissing, setMissing] = useState(false)
  const [account, setAccount] = useState<null | 'asks' | { name: string } | ReturnType<typeof failureOf>>(null)
  const form = useRef<HTMLFormElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const focus = useFocusAfterDrawing()
  // the same words once more are the same check: after an answer that got lost, a second press begins no second one
  const sent = useRef<{ text: string; id: string } | null>(null)
  useEffect(() => {
    if (hasFocus) heading.current?.focus()
  }, [])
  const name = account !== null && typeof account === 'object' && 'name' in account && !(account instanceof Error) ? account.name : null
  const isWrongName = act.refused?.reason === 'not_its_name'
  const wrongName = isMissing && typed.trim() === '' ? t('connections.check.account.missing') : isWrongName ? t('connections.check.no.not_its_name') : null
  useEffect(() => {
    if (isWrongName) focus(() => form.current?.querySelector<HTMLElement>('[data-field="account"] input'))
  }, [act.refused])
  const ask = async (): Promise<void> => {
    setAccount('asks')
    try {
      setAccount(await client('connections.check.account', { params: { area, connection } }))
    } catch (error) {
      setAccount(failureOf(error))
    }
  }
  const choose = (next: What): void => {
    setWhat(next)
    if (next === 'changes' && name === null && account !== 'asks') void ask()
  }
  const send = (event: FormEvent): void => {
    event.preventDefault()
    if (act.isBusy || (what === 'changes' && name === null)) return
    if (what === 'changes' && typed.trim() === '') {
      setMissing(true)
      return focus(() => form.current?.querySelector<HTMLElement>('[data-field="account"] input'))
    }
    const body = { what, lasts: what === 'changes' && isLasting, given: Object.fromEntries(Object.entries(given).filter(([, value]) => value.trim() !== '')), account: what === 'changes' ? typed : null }
    const text = JSON.stringify(body)
    if (sent.current?.text !== text) sent.current = { text, id: newUuid() }
    onBegin({ id: sent.current.id, ...body })
  }
  return (
    <form ref={form} noValidate onSubmit={send} aria-labelledby="begin" className="space-y-4 rounded-lg border bg-paper px-4 py-4">
      <h2 id="begin" ref={heading} tabIndex={-1} className="text-label-lg font-semibold">
        {t('connections.check.begin.title')}
      </h2>
      {isOfPeople && <p className="text-label">{t('connections.check.ofPeople')}</p>}
      {mayChange(app) && (
        <Choices field="what" label={t('connections.check.may')} error={null}>
          <Way value="reads" what={what} name={t('connections.check.may.reads')} hint={t('connections.check.may.reads.what')} onChoose={choose} />
          <Way value="changes" what={what} name={t('connections.check.may.changes')} hint={t(whyNoChanges === null ? 'connections.check.may.changes.what' : `connections.check.may.changes.${whyNoChanges}`)} isOff={whyNoChanges !== null} onChoose={choose} />
        </Choices>
      )}
      {what === 'changes' && (
        <>
          <div className="space-y-2">
            <Said when={account} className="text-label empty:hidden">
              {account === 'asks' ? t('connections.check.account.asks', { system: app.name }) : name !== null ? <WithName text={(name) => t('connections.check.account.is', { name })} name={name} /> : null}
            </Said>
            {name !== null && (
              <Field field="account" label={t('connections.check.account.type')} hint={t('connections.check.account.type.what')} error={wrongName}>
                {(shared) => <input {...shared} type="text" autoComplete="off" spellCheck={false} maxLength={500} aria-required value={typed} onChange={(event) => setTyped(event.target.value)} />}
              </Field>
            )}
            {account !== null && account !== 'asks' && name === null && <NoAccount failure={account as ReturnType<typeof failureOf>} onAgain={() => void ask()} />}
          </div>
          {lasts.length > 0 && (
            <Tick
              field="lasts"
              label={t('connections.check.lasts')}
              hint={t('connections.check.lasts.what', { names: new Intl.ListFormat(language).format(lasts.map((one) => app.actions[one]?.title[language] ?? one)) })}
              error={null}
              isOn={isLasting}
              set={setLasting}
            />
          )}
        </>
      )}
      {asks.length > 0 && (
        <fieldset className="space-y-3">
          <legend className="text-label font-medium">{t('connections.check.given')}</legend>
          <p className="text-label text-secondary">{t('connections.check.given.what')}</p>
          {asks.map((one) => (
            <Field key={one.name} field={`given.${one.name}`} label={one.title[language]} hint={t('connections.check.given.example', { example: visible(one.example) })} error={act.refused?.fields.some(({ field }) => field === `given.${one.name}`) ? t('connections.check.given.wrong') : null}>
              {({ className: _, ...shared }) => <input {...shared} type="text" autoComplete="off" spellCheck={false} maxLength={500} className={FIELD} value={given[one.name] ?? ''} onChange={(event) => setGiven({ ...given, [one.name]: event.target.value })} />}
            </Field>
          ))}
        </fieldset>
      )}
      <Button type="submit" look="main" disabled={act.isBusy || (what === 'changes' && name === null)}>
        {t('connections.check.begin')}
      </Button>
      {!isWrongName && act.trouble}
    </form>
  )
}

function Way({ value, what, name, hint, isOff = false, onChoose }: { value: What; what: What; name: string; hint: string; isOff?: boolean; onChoose(value: What): void }) {
  const id = `may-${value}`
  return (
    <div className="py-1">
      <label className="flex min-h-8 items-start gap-2 text-label font-medium pointer-coarse:min-h-11 pointer-coarse:items-center">
        <input type="radio" name="may" value={value} checked={what === value} disabled={isOff} aria-describedby={id} onChange={() => onChoose(value)} className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 break-words">{name}</span>
      </label>
      <p id={id} className="ps-6 text-label text-secondary">
        {hint}
      </p>
    </div>
  )
}

/** Without the name of the account nobody can say that it is there for tests. */
function NoAccount({ failure, onAgain }: { failure: ReturnType<typeof failureOf>; onAgain(): void }) {
  const { t } = useTexts()
  const words = failure instanceof Lost ? 'connections.check.account.lost' : refusedKey(failure.reason)
  return (
    <div role="alert" className="space-y-2">
      {words === null ? <ErrorWords error={failure as Exclude<typeof failure, Lost>} /> : <Notice kind="bad">{t(words)}</Notice>}
      <Button onClick={onAgain}>{t('shell.again')}</Button>
    </div>
  )
}
