/** The key that signs the releases of an organisation, and for how long a test report counts (STU-8). Everybody sees the public key; Owners and Admins change it. */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_RELEASE_LIMITS, type StudioSetKey, type StudioSigning, type StudioSigningKey } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { ToldValue, ToldValues } from '../../settings/components/ToldValues'
import { Problem, Reading } from '../changes/parts'
import { useOnce } from '../once'
import { useNameInTitle } from '../project/title'
import { useSeen } from '../seen'
import { isPassing, isUnanswered } from '../studio-errors'
import { useKeptFresh } from '../tests/use-kept'
import { isText, isTyped, keepUnsent, unsentOf } from '../unsent'
import type { ReleasesProps } from './Overview'
import { FIELD, LABEL, Part, Refused, SUMMARY, useStep } from './parts'
import { nameOr } from './words'

/** The key belongs to the organisation, so the page about its content rules (SAF-1) shows it too. */
type OfOrg<More extends keyof ReleasesProps = never> = Pick<ReleasesProps, 'client' | More> & { params: Pick<ReleasesProps['params'], 'orgId'> }

/** A private key never leaves the browser: whoever chose the wrong file is told so before anything is sent. */
export const isPrivateKey = (text: string): boolean => /PRIVATE KEY/i.test(text)
/** Only what says that it is a public key may stay in the browser until the form is sent. */
export const mayStay = (text: string): boolean => /PUBLIC KEY/i.test(text) && !isPrivateKey(text)

function KeyFacts({ signingKey: { name, heldBy, publicKey, keyId, createdBy, createdAt, replacedAt } }: { signingKey: StudioSigningKey }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-2" data-signing-key={keyId} data-held-by={heldBy}>
      <p dir="auto" className="wrap-anywhere">{t(heldBy === 'studio' ? 'studio.releases.key.heldByStudio' : 'studio.releases.key.heldByCustomer')}</p>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">
        {t('studio.releases.key.madeBy', { name: nameOr(t, createdBy), time: formatDateTime(createdAt) })}{replacedAt && ` ${t('studio.releases.key.replaced', { time: formatDateTime(replacedAt) })}`}
      </p>
      <ToldValues>
        <ToldValue name={`public-key-${name}`} label={t('studio.releases.key.publicKey')} value={publicKey.trim()} copy />
        <ToldValue name={`key-id-${name}`} label={t('studio.releases.key.id')} value={keyId} />
      </ToldValues>
    </div>
  )
}

/** What stands in the form. */
interface Written { heldBy: StudioSetKey['heldBy']; name: string; publicKey: string }
const unsentKey = (orgId: string) => `release.key.${orgId}`
const NO_KEY: Written = { heldBy: 'studio', name: '', publicKey: '' }
const isWritten = (kept: unknown): kept is Written => isTyped(kept) && (kept.heldBy === 'studio' || kept.heldBy === 'customer') && isText(kept.name) && isText(kept.publicKey)

function SetKey({ client, params, now, onSet, onChanged }: OfOrg & { now: StudioSigningKey | null; onSet(signing: StudioSigning): void; onChanged(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const place = unsentKey(params.orgId)
  const [{ heldBy, name, publicKey }, setWritten] = useState<Written>(() => unsentOf(place, isWritten) ?? NO_KEY)
  // setting a key can ask for a new sign-in, which leaves the page
  const write = (next: Partial<Written>) => {
    const written = { heldBy, name, publicKey, ...next }
    setWritten(written)
    keepUnsent(place, mayStay(written.publicKey) ? written : { ...written, publicKey: '' })
  }
  const [isTouched, setTouched] = useState(false)
  const { busy, error, run } = useStep(onChanged)
  const once = useOnce()
  /** The key that the new one replaces. After a lost answer the page may show the new one already, and the same press still means the one before it. */
  const before = useRef(now?.id ?? null)
  if (busy === null && !isPassing(error)) before.current = now?.id ?? null
  const isPrivate = heldBy === 'customer' && isPrivateKey(publicKey)
  const noName = isTouched && name.trim() === ''
  const noKey = isTouched && heldBy === 'customer' && publicKey.trim() === ''
  const submit = () => {
    setTouched(true)
    if (name.trim() === '' || isPrivate || (heldBy === 'customer' && publicKey.trim() === '')) return
    void run('set', async () => {
      const instead = before.current
      const body: StudioSetKey = heldBy === 'studio' ? { heldBy, name, instead } : { heldBy, name, publicKey, instead }
      onSet(await once(body, (idempotencyKey) => client.call('studio.signing.setKey', { params: { orgId: params.orgId }, body }, { idempotencyKey })))
      keepUnsent(place, null)
      setWritten(NO_KEY)
      setTouched(false)
    })
  }
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); submit() }} className="flex min-w-0 max-w-2xl flex-col gap-4" data-set-key="">
      {now && <p data-replaces={now.id}>{t('studio.releases.key.replaceAbout', { name: now.name })}</p>}
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy !== null}>
        <legend className={`${LABEL} mb-1`}>{t('studio.releases.key.who')}</legend>
        {(['studio', 'customer'] as const).map((one) => (
          <label key={one} className="flex min-w-0 items-start gap-2">
            <input type="radio" name={`${id}-who`} value={one} checked={heldBy === one} onChange={() => write({ heldBy: one })} className="mt-1 size-4 shrink-0" data-held-by-choice={one} />
            <span className="min-w-0 wrap-anywhere"><span className="font-medium">{t(one === 'studio' ? 'studio.releases.key.studio' : 'studio.releases.key.customer')}</span> <span className="text-secondary">{t(one === 'studio' ? 'studio.releases.key.studioAbout' : 'studio.releases.key.customerAbout')}</span></span>
          </label>
        ))}
      </fieldset>
      <TextField id={`${id}-name`} label={t('studio.releases.key.name')} hint={t('studio.releases.key.nameHint')} value={name} maxLength={STUDIO_RELEASE_LIMITS.keyName} autoComplete="off" dir="auto" disabled={busy !== null} error={noName ? t('studio.releases.key.nameMissing') : null} onChange={(event) => write({ name: event.target.value })} />
      {heldBy === 'customer' && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-public`} className={LABEL}>{t('studio.releases.key.publicKey')}</label>
          <p id={`${id}-public-hint`} className="text-label-sm text-secondary">{t('studio.releases.key.publicKeyHint')}</p>
          <textarea
            id={`${id}-public`} rows={4} dir="ltr" spellCheck={false} autoComplete="off" value={publicKey} maxLength={1_000} disabled={busy !== null} aria-invalid={noKey || isPrivate || undefined} aria-describedby={`${id}-public-hint${noKey ? ` ${id}-public-missing` : ''}`}
            onChange={(event) => write({ publicKey: event.target.value })} className={`${FIELD} w-full py-1.5 font-mono`} data-public-key="" data-is-secret={mayStay(publicKey) ? undefined : ''}
          />
          {noKey && <p id={`${id}-public-missing`} className="text-label-sm text-destructive">{t('studio.releases.key.publicKeyMissing')}</p>}
          {isPrivate && <Notice>{t('studio.releases.refused.privateKeyHere')}</Notice>}
        </div>
      )}
      <Refused error={error} />
      <PrimaryButton type="submit" disabled={busy !== null || isPrivate} className="w-fit">{t(busy ? 'studio.releases.key.busy' : now ? 'studio.releases.key.replace' : heldBy === 'studio' ? 'studio.releases.key.make' : 'studio.releases.key.add')}</PrimaryButton>
    </form>
  )
}

function ReportDays({ client, params, signing, onSet, onRefused }: OfOrg & { signing: StudioSigning; onSet(signing: StudioSigning): void; onRefused(): void }) {
  const { t } = useTranslation()
  const id = useId()
  /** What was typed and is not what holds. While a person types, somebody else may set it: what was typed stays. */
  const [typed, setTyped] = useState<string | null>(null)
  const holds = signing.reportDays === null ? '' : String(signing.reportDays)
  const text = typed ?? holds
  const [seen, orTold] = useSeen(signing.reportDays, (one) => one, typed !== null)
  const { busy, error, run, isDone } = useStep(onRefused)
  if (typed === holds) {
    setTyped(null)
    // no answer came, and what was read after that says that it is done
    if (isUnanswered(error)) isDone()
  }
  const days = text.trim() === '' ? null : Number(text)
  const isWrong = days !== null && !(Number.isInteger(days) && days >= 1 && days <= STUDIO_RELEASE_LIMITS.reportDays)
  if (!signing.mayChange) return <p data-report-days={signing.reportDays ?? ''}>{signing.reportDays === null ? t('studio.releases.days.none') : t('studio.releases.days.now', { count: signing.reportDays, number: formatNumber(signing.reportDays) })}</p>
  return (
    <form
      noValidate className="flex min-w-0 max-w-2xl flex-col gap-3" data-report-days={signing.reportDays ?? ''}
      onSubmit={(event) => {
        event.preventDefault()
        if (!isWrong) void run('days', async () => onSet(await orTold(client.call('studio.signing.update', { params: { orgId: params.orgId }, body: { reportDays: days, was: { reportDays: seen } } }))))
      }}
    >
      <TextField id={id} inputMode="numeric" autoComplete="off" label={t('studio.releases.days.label')} hint={t('studio.releases.days.hint')} value={text} disabled={busy !== null} error={isWrong ? t('studio.releases.days.wrong', { max: formatNumber(STUDIO_RELEASE_LIMITS.reportDays) }) : null} onChange={(event) => setTyped(event.target.value)} />
      <Refused error={error} />
      <SecondaryButton type="submit" disabled={busy !== null || isWrong || days === signing.reportDays} className="w-fit">{t(busy ? 'studio.releases.days.busy' : 'studio.releases.days.save')}</SecondaryButton>
    </form>
  )
}

export function KeyPage({ client, params, heading, onArrived, onSay }: ReleasesProps) {
  const { t } = useTranslation()
  useNameInTitle(t('studio.releases.key.title'))
  const read = useCallback((signal: AbortSignal) => client.call('studio.signing.get', { params: { orgId: params.orgId } }, { signal }), [client, params.orgId])
  const { value, error, again } = useKeptFresh(read)
  const isThere = value !== null
  useEffect(() => {
    if (isThere) onArrived()
  }, [isThere, onArrived])
  if (!value) return error === null ? <Reading text={t('studio.releases.key.reading')} /> : <Problem error={error} onRetry={again} />
  return (
    <>
      {error !== null && <Problem error={error} onRetry={again} />}
      <Keys client={client} params={params} heading={heading} onSay={onSay} signing={value} onChanged={again} />
    </>
  )
}

export function Keys({ client, params, heading, onSay, signing, onChanged, about, isKeyOnly = false }: OfOrg<'heading' | 'onSay'> & { signing: StudioSigning; onChanged(): void; /** What the key is for, on another page than that of the releases. */ about?: string; /** Without what is only about releases. */ isKeyOnly?: boolean }) {
  const { t } = useTranslation()
  const { key, older, mayChange } = signing
  // typed for a key in place of this one, before a new sign-in. The first key was typed in the same form, and once it is there nobody wants another (#2087)
  const [hasUnsent] = useState(() => key !== null && unsentOf(unsentKey(params.orgId), isWritten) !== null)
  const isSet = (words: string) => () => {
    onSay(words)
    onChanged()
  }
  return (
    <div className="flex min-w-0 flex-col gap-4" data-key-page={key?.heldBy ?? 'none'}>
      <h2 ref={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('studio.releases.key.title')}</h2>
      <p className="text-secondary">{about ?? t('studio.releases.key.about')}</p>
      <Part title={key ? t('studio.releases.key.now', { name: key.name }) : t('studio.releases.key.none')} name="key">
        {key ? <KeyFacts signingKey={key} /> : <p data-no-key="">{t(mayChange ? 'studio.releases.key.noneAbout' : 'studio.releases.key.noneView')}</p>}
        {mayChange && (key
          ? <details open={hasUnsent || undefined} data-replace-key=""><summary className={SUMMARY}>{t('studio.releases.key.another')}</summary><div className="mt-3"><SetKey client={client} params={params} now={key} onSet={isSet(t('studio.releases.done.key'))} onChanged={onChanged} /></div></details>
          : <SetKey client={client} params={params} now={null} onSet={isSet(t('studio.releases.done.key'))} onChanged={onChanged} />)}
      </Part>
      {older.length > 0 && (
        <Part title={t('studio.releases.key.older')} name="older-keys">
          <p>{t('studio.releases.key.olderAbout')}</p>
          <ul role="list" className="flex min-w-0 flex-col gap-3">{older.map((one) => <li key={one.id} className="min-w-0"><details><summary dir="auto" className={SUMMARY}>{one.name}</summary><div className="mt-2"><KeyFacts signingKey={one} /></div></details></li>)}</ul>
        </Part>
      )}
      {!isKeyOnly && (
        <Part title={t('studio.releases.days.title')} name="days">
          <ReportDays client={client} params={params} signing={signing} onSet={isSet(t('studio.releases.done.days'))} onRefused={onChanged} />
        </Part>
      )}
    </div>
  )
}
