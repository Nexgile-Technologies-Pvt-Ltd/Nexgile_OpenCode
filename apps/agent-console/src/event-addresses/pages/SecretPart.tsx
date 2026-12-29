/** The secret of an address: that there is one, since when, and a new one, which is shown one time or comes from the other system. The one before goes on for a day. */
import { type ReactNode, useId, useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useConsole, useNow, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Lingers } from '../../ui/Lingers.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Question } from '../../ui/Question.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { ShownOnce } from '../../ui/ShownOnce.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { dayTime } from '../../schedules/words.ts'
import type { Address } from '../form.ts'
import { nameOf } from '../words.ts'

interface SecretPartProps {
  area: string
  address: Address
  mayChange: boolean
  /** The form says another way of signing than the one that holds. */
  isOther?: boolean
  /** When the page heard last what holds. */
  at: number | null
  refresh(): void
}
type Made = { secret: string } | { isLost: true } | { isEntered: true }

export function SecretPart({ area, address, mayChange, isOther = false, at, refresh }: SecretPartProps) {
  const texts = useTexts()
  const { t } = texts
  const now = useNow()
  const [made, setMade] = useState<Made | null>(null)
  const { madeBy, all, inFile } = address.secret
  const [newest, ...before] = all
  if (isOther) return <Part>{t('addresses.secret.keepFirst')}</Part>
  if (address.form === 'access_key') return <Part>{t('addresses.secret.accessKey')}</Part>
  if (madeBy === 'none') return <Part>{t('addresses.secret.none')}</Part>
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return (
    <section aria-label={t('addresses.secret')} className="min-w-0 space-y-2 text-label">
      {made && 'secret' in made && (
        <ShownOnce
          key={made.secret}
          title={t(address.form === 'salesforce' ? 'addresses.secret.made.inAddress' : 'addresses.secret.made', { title: nameOf(address) })}
          once={t('addresses.secret.once')}
          // Salesforce signs nothing: its secret is a part of the address
          value={address.form === 'salesforce' ? `${address.address}?key=${encodeURIComponent(made.secret)}` : made.secret}
          copy={t(address.form === 'salesforce' ? 'addresses.address.copy' : 'addresses.secret.copy')}
          kept={t('addresses.secret.kept')}
          close={() => setMade(null)}
        >
          <p className="text-label">{t(before.length > 0 ? 'addresses.secret.enterThere.old' : 'addresses.secret.enterThere')}</p>
        </ShownOnce>
      )}
      <Said when={made} className="empty:hidden">
        {made && 'isLost' in made && <Notice kind="bad">{t('addresses.secret.lost')}</Notice>}
        {made && 'isEntered' in made && <Notice kind="good">{t('addresses.secret.entered')}</Notice>}
      </Said>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="font-medium">{t(madeBy === 'there' ? 'addresses.secret.there' : 'addresses.secret.here')}</p>
          {newest ? (
            <p>
              <span aria-hidden className="font-mono">
                ••••••••
              </span>{' '}
              <span aria-hidden>· </span>
              {t(newest.madeHere ? 'addresses.secret.since' : 'addresses.secret.since.entered', { at: dayTime(texts, newest.madeAt, now, zone), who: newest.madeBy.name === null ? t('shell.somebody') : visible(newest.madeBy.name) })}
            </p>
          ) : (
            <p className={inFile ? '' : 'font-medium text-destructive'}>{t(inFile ? 'addresses.secret.inFile' : 'addresses.secret.missing')}</p>
          )}
        </div>
        {mayChange && <NewSecret area={area} address={address} at={at} refresh={refresh} onMade={setMade} />}
      </div>
      {before.map((one) => (
        <p key={one.number} className="text-secondary">
          {t('addresses.secret.before', { at: momentIn(texts.language, Date.parse(one.goodUntil!)) })}
          {one.isUsed && <span className="font-medium text-foreground"> {t('addresses.secret.before.used')}</span>}
        </p>
      ))}
      {before.length > 0 && mayChange && <EndOld area={area} address={address} refresh={refresh} />}
      {mayChange && newest && before.length === 0 && <p className="text-secondary">{t(madeBy === 'there' ? 'addresses.secret.after.there' : 'addresses.secret.after')}</p>}
    </section>
  )
}

const Part = ({ children }: { children: ReactNode }) => <p className="text-label text-secondary">{children}</p>

const WHY: Readonly<Record<string, TextKey>> = { too_short: 'addresses.secret.tooShort', too_long: 'addresses.secret.tooLong', same: 'addresses.secret.same', too_many: 'addresses.secret.tooMany', made_there: 'addresses.secret.madeThere' }

function NewSecret({ area, address, at, refresh, onMade }: Omit<SecretPartProps, 'mayChange' | 'isOther'> & { onMade(made: Made): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const { madeBy, all } = address.secret
  const isRenewed = all.length > 0
  const [isEntered, setEntered] = useState(false)
  const [value, setValue] = useState('')
  const [endsOld, setEndsOld] = useState(false)
  const [problem, setProblem] = useState<TextKey | null>(null)
  const field = useRef<HTMLInputElement>(null)
  /** The number of the last one when the dialog opened. */
  const last = useRef(0)
  const made = useRef<Made>({ isLost: true })
  const enters = madeBy === 'there' || isEntered
  const isReady = (): boolean => {
    const wrong: TextKey | null = enters && value.trim() === '' ? 'starts.field.missing' : null
    setProblem(wrong)
    if (wrong) field.current?.focus()
    return wrong === null
  }
  return (
    <ReasonDialog
      label={t(isRenewed ? 'addresses.secret.renew' : madeBy === 'there' ? 'addresses.secret.enter' : 'addresses.secret.make')}
      look={isRenewed ? 'usual' : 'main'}
      title={t(isRenewed ? 'addresses.secret.renew.title' : madeBy === 'there' ? 'addresses.secret.enter.title' : 'addresses.secret.make.title', { title: nameOf(address) })}
      confirm={t(enters ? 'addresses.secret.enter.now' : 'addresses.secret.make.now')}
      confirmLook="main"
      reasonLabel={null}
      isForm
      isReady={isReady}
      onOpen={() => {
        last.current = all[0]?.number ?? 0
        setEntered(false)
        setValue('')
        setEndsOld(false)
        setProblem(null)
      }}
      onClose={() => setValue('')}
      send={async () => {
        made.current = enters ? { isEntered: true } : { isLost: true }
        const { secret } = await client('event_addresses.make_secret', { params: { area, address: address.id }, body: { ...(enters && { value: value.trim() }), ...(isRenewed && endsOld && { endsOld }) } })
        if (secret !== null) made.current = { secret }
      }}
      failed={(failure) => <NotMade failure={failure} />}
      refresh={refresh}
      at={at}
      hasArrived={() => (all[0]?.number ?? 0) > last.current}
      said={() => ''}
      onDone={() => {
        onMade(made.current)
        refresh()
      }}
    >
      {madeBy === 'here' && (
        <div className="text-label">
          {([false, true] as const).map((is) => (
            <label key={String(is)} className="flex min-h-8 items-start gap-2 pointer-coarse:min-h-11">
              <input type="radio" name={`${id}-from`} className="mt-0.5 size-4 shrink-0" checked={isEntered === is} onChange={() => setEntered(is)} />
              <span className="min-w-0">{t(is ? 'addresses.secret.from.there' : 'addresses.secret.from.here')}</span>
            </label>
          ))}
        </div>
      )}
      {enters && (
        <Field field="secret" label={t('addresses.secret.value')} hint={t('addresses.secret.value.hint')} error={problem && t(problem)}>
          {(shared) => (
            <input
              {...shared}
              ref={field}
              type="text"
              autoComplete="off"
              spellCheck={false}
              maxLength={2000}
              value={value}
              onChange={(event) => {
                setValue(event.target.value)
                setProblem(null)
              }}
              className={`${shared.className} font-mono text-mono-ui`}
            />
          )}
        </Field>
      )}
      {isRenewed && (
        <>
          <p className="text-label">{t(endsOld ? 'addresses.secret.renew.endsOld.more' : 'addresses.secret.renew.more')}</p>
          <label className="flex min-h-8 items-start gap-2 text-label pointer-coarse:min-h-11">
            <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={endsOld} onChange={(event) => setEndsOld(event.target.checked)} />
            <span className="min-w-0">{t('addresses.secret.renew.endsOld')}</span>
          </label>
        </>
      )}
    </ReasonDialog>
  )
}

function NotMade({ failure: { error, isHeard } }: { failure: Failure }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'addresses.secret.unsure')}</Notice>
  const known = error.reason !== null && Object.hasOwn(WHY, error.reason) ? WHY[error.reason]! : null
  return known ? <Notice kind="bad">{t(known)}</Notice> : <ErrorWords error={error} />
}

function EndOld({ area, address, refresh }: Pick<SecretPartProps, 'area' | 'address' | 'refresh'>) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [isAsking, setAsking] = useState(false)
  const [isSending, setSending] = useState(false)
  const [failed, setFailed] = useState<{ error: ApiError | null } | null>(null)
  const end = async (): Promise<void> => {
    setSending(true)
    setFailed(null)
    try {
      await client('event_addresses.end_old_secrets', { params: { area, address: address.id } })
      setAsking(false)
    } catch (error) {
      setFailed({ error: error instanceof ApiError ? error : null })
    } finally {
      setSending(false)
      refresh()
    }
  }
  return (
    <div className="space-y-2">
      <Lingers isShown={!isAsking}>
        <Button onClick={() => setAsking(true)}>{t('addresses.secret.endOld')}</Button>
      </Lingers>
      {isAsking && <Question text={t('addresses.secret.endOld.sure')} sure={t('addresses.secret.endOld')} isSending={isSending} onSure={() => void end()} onBack={() => setAsking(false)} />}
      <div role="alert" className="empty:hidden">
        {failed && (failed.error ? <ErrorWords error={failed.error} /> : <Notice kind="bad">{t('addresses.secret.unsure')}</Notice>)}
      </div>
    </div>
  )
}
