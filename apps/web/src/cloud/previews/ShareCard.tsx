/**
 * SHW-2: the card of **Share** (`ShareApp`): with whom, the address to copy, whether the pull request names it, for how long, and its end.
 *
 * Before an app is shared the choices wait for the button. Afterwards each one counts at once, because people have the address already; what needs a second
 * step (the first named person, a password) waits for that step, and what the arrow keys only pass on their way waits for a press.
 *
 * Whoever may not share sees what others shared, and with whom.
 *
 * It is loaded when somebody opens it, with its words (`COWORK_BOUNDARIES` of `build/locale-split.ts`).
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, X } from 'lucide-react'
import { PREVIEW_PASSWORD_MIN, type Preview, type PreviewAudience } from '@nexgile/platform-client'
import type { HostPreviewsProps } from '@/host/types'
import { PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { PersonToList, type PeopleLoad } from '../../specs/components/PersonPicker'
import { loadOrgPeople } from '../../specs/org-people'
import type { AgentsProblem } from '../agents/agents-errors'
import { AUDIENCE_KEYS, audiencesFor, choicesOf, type ShareChoice, shareProblem, untilWords, usualAudience, whoWords } from './share-model'
import { type ShareClient, type ShareStore, useShares } from './share-store'

export interface SharePlace {
  orgId: string
  /** As the person reads the space's name. */
  orgName: string
  isPersonal: boolean
  /** The person who looks. */
  userId: string | undefined
  client: ShareClient
}

const SMALL = 'min-h-8 px-3 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11'
const FIELD = 'min-h-8 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11 pointer-coarse:min-h-11'

export default function ShareCard({ of, store, place, titleId }: { of: HostPreviewsProps; store: ShareStore; place: SharePlace; titleId: string }) {
  const { t } = useTranslation()
  const id = useId()
  const { list, apps, appsError } = useShares(store, true)
  const [picked, setPicked] = useState<string | null>(null)
  useEffect(() => { void store.loadApps() }, [store])
  const choices = useMemo(() => (list && apps ? choicesOf(of, apps, list.previews) : null), [apps, list, of])
  const keyOf = (choice: ShareChoice) => `${choice.port}:${choice.sessionId ?? ''}`
  const chosen = choices?.find((choice) => keyOf(choice) === picked) ?? choices?.[0]
  const why = appsError ? shareProblem(appsError) : null
  return (
    <div className="flex min-w-0 flex-col gap-3 text-label-sm" data-share-card={chosen?.preview ? 'shared' : 'new'}>
      <div className="flex min-w-0 items-center gap-2">
        <h2 id={titleId} className="min-w-0 flex-1 text-label font-semibold">{t('cloud.share.title')}</h2>
        {chosen && (choices!.length === 1
          ? <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-caption tabular-nums" data-share-port={chosen.port}>{t('cloud.share.port', { port: chosen.port })}</span>
          : (
            <select id={`${id}-app`} aria-label={t('cloud.share.app')} className={`${FIELD} min-w-0 max-w-44`} value={keyOf(chosen)} onChange={(event) => setPicked(event.target.value)} data-share-app="">
              {choices!.map((choice) => <option key={keyOf(choice)} value={keyOf(choice)}>{choice.title ? t('cloud.share.portOf', { port: choice.port, title: choice.title }) : t('cloud.share.port', { port: choice.port })}</option>)}
            </select>
          ))}
      </div>
      {choices === null && <p role="status" className="text-secondary">{t('cloud.share.loading')}</p>}
      {choices !== null && !chosen && <p className="wrap-anywhere text-secondary" data-share-none="">{t(why ? why.key : 'cloud.share.none', why?.values)}</p>}
      {chosen && list && <ShareForm key={keyOf(chosen)} choice={chosen} may={list.may} store={store} place={place} isThread={of.isThread === true} />}
    </div>
  )
}

type Said = { text: string; isGood: boolean } | null

function ShareForm({ choice, may, store, place, isThread }: { choice: ShareChoice; may: { audiences: PreviewAudience[]; days: number }; store: ShareStore; place: SharePlace; isThread: boolean }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language || 'en'
  const { preview } = choice
  const audiences = audiencesFor(may, place.isPersonal)
  // An address that somebody with a wider right made keeps its choice in the list, so that it is shown as it is
  const offered = preview && !audiences.includes(preview.audience) ? [...audiences, preview.audience] : audiences
  const [draft, setDraft] = useState(() => ({ audience: usualAudience(audiences), people: [] as Array<{ userId: string; displayName: string | null }>, inPullRequest: false, namesVisitors: false, days: may.days }))
  /** Chosen, and not yet in force: it is being saved, or it needs a person, a password or a press first. */
  const [wanted, setWanted] = useState<PreviewAudience | null>(null)
  const [password, setPassword] = useState('')
  const [isBusy, setBusy] = useState(false)
  const [isEnding, setEnding] = useState(false)
  const [said, setSaid] = useState<Said>(null)
  const [problem, setProblem] = useState<AgentsProblem | null>(null)
  const busy = useRef(false)
  /** The arrow keys go through the choices one by one: what is only passed on the way is not saved. */
  const isPassing = useRef(false)
  const linkRef = useRef<HTMLInputElement>(null)
  const endRef = useRef<HTMLButtonElement>(null)
  const mayChange = audiences.length > 0
  const audience = wanted ?? preview?.audience ?? draft.audience
  const people = preview && preview.audience === 'people' ? preview.people : draft.people
  const needsPassword = audience === 'public' && preview?.audience !== 'public'
  const isPasswordShort = password.length < PREVIEW_PASSWORD_MIN

  const act = async <T,>(work: () => Promise<T>): Promise<T | null> => {
    if (busy.current) return null
    busy.current = true
    setBusy(true)
    setProblem(null)
    setSaid(null)
    try {
      return await work()
    } catch (error) {
      const why = shareProblem(error)
      if (!why.silent) setProblem(why)
      return null
    } finally {
      busy.current = false
      setBusy(false)
    }
  }
  const change = async (body: Parameters<ShareStore['update']>[1], done = 'cloud.share.saved'): Promise<boolean> => {
    if (!preview || !(await act(() => store.update(preview, body)))) return false
    setWanted(null)
    setPassword('')
    setSaid({ text: t(done), isGood: true })
    return true
  }
  const open = async (next: PreviewAudience) => {
    if (!(await change({ audience: next }))) setWanted(null)
  }
  const copy = async (url: string, isNew: boolean) => {
    try {
      await navigator.clipboard.writeText(url)
      setSaid({ text: t(isNew ? 'cloud.share.sharedCopied' : 'cloud.share.copied'), isGood: true })
    } catch {
      setSaid({ text: t(isNew ? 'cloud.share.sharedNotCopied' : 'cloud.share.notCopied'), isGood: false })
      focusSoon(() => linkRef.current)
    }
  }
  const share = async () => {
    const made = await act(() => store.create({
      port: choice.port, ...(choice.sessionId !== undefined && { sessionId: choice.sessionId }), audience, days: draft.days, inPullRequest: isThread && draft.inPullRequest, namesVisitors: draft.namesVisitors,
      ...(audience === 'people' && { people: draft.people.map(({ userId }) => userId) }), ...(audience === 'public' && { password }),
    }))
    if (!made) return
    setPassword('')
    await copy(made.url, true)
  }

  const pick = (next: PreviewAudience) => {
    if (busy.current) return
    setProblem(null)
    setSaid(null)
    if (!preview) return setDraft((was) => ({ ...was, audience: next }))
    if (next === preview.audience) return setWanted(null)
    setWanted(next)
    if (next !== 'people' && next !== 'public' && !isPassing.current) void open(next)
  }
  const add = (person: { userId: string; displayName: string | null }) => {
    if (!preview) return setDraft((was) => ({ ...was, people: [...was.people, { userId: person.userId, displayName: person.displayName }] }))
    void change({ audience: 'people', people: [...(preview.audience === 'people' ? preview.people.map(({ userId }) => userId) : []), person.userId] })
  }
  const remove = (userId: string) => {
    if (!preview) return setDraft((was) => ({ ...was, people: was.people.filter((one) => one.userId !== userId) }))
    const left = preview.people.flatMap((one) => (one.userId === userId ? [] : [one.userId]))
    // The last one: the people of the workspace are left
    void change(left.length > 0 ? { people: left } : { audience: 'workspace' }, left.length > 0 ? 'cloud.share.saved' : 'cloud.share.nobodyLeft')
  }
  const end = async () => {
    if (!preview || !(await act(() => store.end(preview).then(() => true)))) return
    setEnding(false)
    setWanted(null)
    setSaid({ text: t('cloud.share.ended'), isGood: true })
  }

  if (!mayChange) {
    return preview
      ? <SharedByOthers preview={preview} place={place} onCopy={() => void copy(preview.url, false)} said={said} linkRef={linkRef} />
      : <p className="wrap-anywhere text-secondary" data-share-not-allowed="">{t(may.days === 0 ? 'web.flags.disabled' : 'cloud.share.notAllowed')}</p>
  }
  const isReady = preview ? true : audience === 'people' ? draft.people.length > 0 : audience !== 'public' || !isPasswordShort
  return (
    <>
      <fieldset className="flex min-w-0 flex-col gap-0.5" disabled={isBusy} onKeyDown={(event) => { isPassing.current = event.key.startsWith('Arrow') }} onKeyUp={() => { isPassing.current = false }} onPointerDown={() => { isPassing.current = false }}>
        <legend className="sr-only">{t('cloud.share.who')}</legend>
        {offered.map((one) => (
          <label key={one} className="flex min-h-8 cursor-pointer items-center gap-2 max-sm:min-h-11 pointer-coarse:min-h-11">
            <input type="radio" name={`${id}-who`} value={one} checked={audience === one} onChange={() => pick(one)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-share-with={one} />
            <span className="min-w-0 wrap-anywhere">{t(AUDIENCE_KEYS[one], { org: place.orgName })}</span>
          </label>
        ))}
      </fieldset>
      {preview && wanted !== null && wanted !== 'people' && wanted !== 'public' && !isBusy && (
        <SecondaryButton className={`${SMALL} self-start`} onClick={() => void open(wanted)} data-share-use="">{t('cloud.share.useChoice')}</SecondaryButton>
      )}
      {audience === 'people' && <NamedPeople place={place} people={people} isBusy={isBusy} isPending={preview !== null && wanted === 'people'} onAdd={add} onRemove={remove} />}
      {audience === 'public' && (
        <form className="flex min-w-0 flex-col gap-1.5" onSubmit={(event) => { event.preventDefault(); if (preview && !isPasswordShort) void change({ ...(needsPassword && { audience: 'public' }), password }, 'cloud.share.passwordSet') }}>
          <label htmlFor={`${id}-password`} className="font-medium">{t(needsPassword ? 'cloud.share.password' : 'cloud.share.newPassword')}</label>
          <div className="flex min-w-0 flex-wrap gap-2">
            <input id={`${id}-password`} type="text" autoComplete="off" spellCheck={false} maxLength={200} value={password} readOnly={isBusy} onChange={(event) => setPassword(event.target.value)} aria-describedby={`${id}-password-hint`} className={`${FIELD} min-w-0 flex-1 basis-40 font-mono`} data-share-password="" />
            {preview && <SecondaryButton type="submit" className={SMALL} disabled={isBusy || isPasswordShort}>{t('cloud.share.usePassword')}</SecondaryButton>}
          </div>
          <p id={`${id}-password-hint`} className="text-secondary">{t('cloud.share.passwordHint', { count: PREVIEW_PASSWORD_MIN })}</p>
        </form>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        {isThread && (
          <Switch id={`${id}-pr`} label={t('cloud.share.inPullRequest')} hint={t('cloud.share.inPullRequestHint')} isOn={preview?.inPullRequest ?? draft.inPullRequest} isBusy={isBusy} name="pull-request"
            onChange={(is) => (preview ? void change({ inPullRequest: is }) : setDraft((was) => ({ ...was, inPullRequest: is })))} />
        )}
        <Switch id={`${id}-names`} label={t('cloud.share.names')} hint={t('cloud.share.namesHint')} isOn={preview?.namesVisitors ?? draft.namesVisitors} isBusy={isBusy} name="names"
          onChange={(is) => (preview ? void change({ namesVisitors: is }) : setDraft((was) => ({ ...was, namesVisitors: is })))} />
      </div>
      {preview && <LinkField preview={preview} linkRef={linkRef} />}
      {!choice.isRunning && preview && <p className="wrap-anywhere text-secondary" data-share-stopped="">{t('cloud.share.notRunning')}</p>}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {!preview && <PrimaryButton className={SMALL} disabled={isBusy || !isReady} onClick={() => void share()} data-share-now="">{t(isBusy ? 'cloud.share.sharing' : 'cloud.share.shareNow')}</PrimaryButton>}
        {preview && !isEnding && (
          <>
            <PrimaryButton className={SMALL} onClick={() => void copy(preview.url, false)} data-share-copy="">{t('cloud.share.copy')}</PrimaryButton>
            <OpenLink preview={preview} />
            <SecondaryButton ref={endRef} className={SMALL} disabled={isBusy} onClick={() => setEnding(true)} data-share-end="">{t('cloud.share.end')}</SecondaryButton>
          </>
        )}
        {preview && isEnding && (
          <div role="group" aria-label={t('cloud.share.endAsk')} className="flex min-w-0 flex-1 basis-full flex-wrap items-center gap-2">
            <p className="basis-full wrap-anywhere">{t('cloud.share.endAsk')}</p>
            <PrimaryButton autoFocus className={SMALL} disabled={isBusy} onClick={() => void end()} data-share-end-now="">{t('cloud.share.endNow')}</PrimaryButton>
            <SecondaryButton className={SMALL} disabled={isBusy} onClick={() => { setEnding(false); focusSoon(() => endRef.current) }}>{t('cloud.share.keep')}</SecondaryButton>
          </div>
        )}
        {!isEnding && (
          <select aria-label={t('cloud.share.days')} className={`${FIELD} ms-auto min-w-0 max-w-full`} disabled={isBusy} value={preview ? '' : draft.days} data-share-days=""
            onChange={(event) => { const days = Number(event.target.value); if (preview) void change({ days }); else setDraft((was) => ({ ...was, days })) }}>
            {preview && <option value="">{t('cloud.share.until', { until: untilWords(preview, locale) })}</option>}
            {Array.from({ length: may.days }, (_, i) => may.days - i).map((days) => <option key={days} value={days}>{preview ? t('cloud.share.daysFromNow', { count: days }) : t('cloud.share.daysLong', { count: days })}</option>)}
          </select>
        )}
      </div>
      <p role="status" className={`wrap-anywhere ${preview ? 'min-h-5' : 'empty:hidden'} ${said?.isGood === false ? 'text-destructive' : 'text-secondary'}`} data-share-said="">{isBusy && preview ? t('cloud.share.saving') : said?.text ?? ''}</p>
      {problem && <p role="alert" className="wrap-anywhere text-destructive" data-share-problem="">{t(problem.key, problem.values)}</p>}
    </>
  )
}

function Switch({ id, label, hint, isOn, isBusy, name, onChange }: { id: string; label: string; hint: string; isOn: boolean; isBusy: boolean; name: string; onChange(isOn: boolean): void }) {
  return (
    <div className="flex min-h-8 min-w-0 items-start gap-2 py-1 max-sm:min-h-11 pointer-coarse:min-h-11">
      <SettingsSwitch id={id} checked={isOn} disabled={isBusy} aria-describedby={`${id}-hint`} onChange={(event) => onChange(event.target.checked)} data-share-switch={name} />
      <span className="flex min-w-0 flex-col">
        <label htmlFor={id} className="cursor-pointer wrap-anywhere">{label}</label>
        <span id={`${id}-hint`} className="wrap-anywhere text-caption text-secondary">{hint}</span>
      </span>
    </div>
  )
}

function LinkField({ preview, linkRef }: { preview: Preview; linkRef: React.RefObject<HTMLInputElement> }) {
  const { t } = useTranslation()
  return <input ref={linkRef} readOnly value={preview.url} aria-label={t('cloud.share.link')} onFocus={(event) => event.target.select()} className={`${FIELD} w-full min-w-0 font-mono text-caption`} data-share-link="" />
}

function OpenLink({ preview }: { preview: Preview }) {
  const { t } = useTranslation()
  return (
    <a href={preview.url} target="_blank" rel="noreferrer" className={`${SECONDARY_BUTTON_CLASS} ${SMALL} gap-1.5`} data-share-open="">
      {t('cloud.share.open')}
      <ExternalLink aria-hidden="true" className="size-3.5" />
      <span className="sr-only">{t('cloud.share.newTab')}</span>
    </a>
  )
}

/** For whoever may look at the workspace and not share its apps. */
function SharedByOthers({ preview, place, onCopy, said, linkRef }: { preview: Preview; place: SharePlace; onCopy(): void; said: Said; linkRef: React.RefObject<HTMLInputElement> }) {
  const { t, i18n } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-3" data-share-read-only="">
      <p className="wrap-anywhere">{t(preview.createdBy?.displayName ? 'cloud.share.sharedBy' : 'cloud.share.shared', { name: preview.createdBy?.displayName ?? '', who: whoWords(preview, place.orgName, t), until: untilWords(preview, i18n.language || 'en') })}</p>
      <LinkField preview={preview} linkRef={linkRef} />
      <div className="flex flex-wrap gap-2">
        <PrimaryButton className={SMALL} onClick={onCopy} data-share-copy="">{t('cloud.share.copy')}</PrimaryButton>
        <OpenLink preview={preview} />
      </div>
      <p role="status" className={`wrap-anywhere empty:hidden ${said?.isGood === false ? 'text-destructive' : 'text-secondary'}`}>{said?.text ?? ''}</p>
    </div>
  )
}

function NamedPeople({ place, people, isBusy, isPending, onAdd, onRemove }: { place: SharePlace; people: ReadonlyArray<{ userId: string; displayName: string | null }>; isBusy: boolean; isPending: boolean; onAdd(person: { userId: string; displayName: string | null }): void; onRemove(userId: string): void }) {
  const { t } = useTranslation()
  const [load, setLoad] = useState<PeopleLoad>({ status: 'loading' })
  useEffect(() => {
    let isOver = false
    loadOrgPeople(place.client, place.orgId).then((value) => { if (!isOver) setLoad({ status: 'ready', value }) }, (error: unknown) => { if (!isOver) setLoad({ status: 'error', error }) })
    return () => { isOver = true }
  }, [place.client, place.orgId])
  const exclude = useMemo(() => new Set([...people.map(({ userId }) => userId), ...(place.userId ? [place.userId] : [])]), [people, place.userId])
  return (
    <div className="flex min-w-0 flex-col gap-2" data-share-people="">
      {people.length > 0 && (
        <ul className="flex min-w-0 flex-wrap gap-1.5">
          {people.map((person) => {
            const name = person.displayName ?? t('specs.members.unnamed')
            return (
              <li key={person.userId} className="flex min-w-0 max-w-full items-center gap-1 rounded-full bg-fill-hover py-0.5 pe-0.5 ps-2.5" data-share-person={person.userId}>
                <span className="min-w-0 truncate" title={name}>{name}</span>
                <button type="button" disabled={isBusy} aria-label={t('cloud.share.remove', { name })} onClick={() => onRemove(person.userId)} className="flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-fill-pressed focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50 max-sm:size-9 pointer-coarse:size-9">
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <PersonToList people={load} exclude={exclude} busy={isBusy} label={t('cloud.share.addPerson')} onAdd={onAdd} />
      {isPending && <p className="wrap-anywhere text-secondary">{t('cloud.share.pendingPeople')}</p>}
    </div>
  )
}
