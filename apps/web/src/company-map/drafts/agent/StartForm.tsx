/**
 * Let the agent draft (DRF-1): which sources, which areas, which model, and the most that it may cost. Everything is chosen already in the way that most people want it, so the first press
 * can be the one that begins.
 */
import { Plus, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { COMPANY_MAP_LIMITS, type CompanyMapDraftPaperChoice, type CompanyMapDraftRuns, MAP_DRAFT_LIMITS as L } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { Refused } from '../../../cloud/data/parts'
import { activeLanguage, browserTimeZone, formatNumber, timeZones, typedNumber, zoneName } from '../../../format'
import { Notice, PRIMARY_BUTTON_CLASS, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { platform } from '../../../shell/platform'
import { sessionStore } from '../../../shell/session'
import { ShellLink } from '../../../shell/ShellLink'
import { CARD, SECTION_TITLE } from '../../../studio/layout'
import { useStanding } from '../../../studio/ontology/DraftsStanding'
import { useMapText } from '../../../studio/ontology/map-text'
import { OwnerChoice } from '../../../studio/ontology/OwnerChoice'
import { FIELD, LABEL, LINK } from '../../../studio/ontology/parts'
import { isGroup, isText, isTyped, useUnsentForm } from '../../../studio/unsent'
import { startOf } from '../../write/new'
import { useRoles } from '../use-roles'
import { keyOfPick, PaperPicker } from './papers'
import { draftProblem } from './problem'
import { type DraftsClient, useStart } from './use-runs'
import { holdsWords } from '../../../shell/find-words'

type Choices = NonNullable<CompanyMapDraftRuns['start']>
type Choice = Choices['sources'][number]
const NO_MODEL = ''
/** What somebody chose and did not send: it is there again after a new sign-in, another page and a reload. */
interface Order {
  sources: readonly string[]
  papers: readonly CompanyMapDraftPaperChoice[]
  areas: readonly string[]
  /** An area that is typed and not added yet. */
  typed: string
  model: string
  most: string
  standing: { to: Parameters<ReturnType<typeof useStanding>['setTo']>[0]; days: ReturnType<typeof useStanding>['days'] }
  /** By which clock a day begins: `Europe/Berlin`. Empty: this browser does not say where it is, and nobody has chosen one. */
  clock: string
}
const areTexts = (kept: unknown): kept is string[] => Array.isArray(kept) && kept.every(isText)
const isPaper = (kept: unknown): kept is CompanyMapDraftPaperChoice => isGroup(kept) && ['file', 'folder', 'source'].includes(kept.kind as string) && [kept.id, kept.name, kept.from ?? ''].every(isText) && ['number', 'object'].includes(typeof kept.files)
const isOrder = (kept: unknown): kept is Order => isGroup(kept) && areTexts(kept.sources) && Array.isArray(kept.papers) && kept.papers.every(isPaper) && areTexts(kept.areas) && [kept.typed, kept.model, kept.most, kept.clock].every(isText)
  && isGroup(kept.standing) && isTyped(kept.standing.to) && ['to', 'role', 'person'].every((one) => one in (kept.standing as { to: object }).to) && isTyped(kept.standing.days) && ['from', 'until'].every((one) => one in (kept.standing as { days: object }).days)
/** So many are looked through with the eye. */
const MANY = 8

const isFree = ({ isReady, isTaken }: Choice): boolean => isReady && !isTaken
/** What most people want: every source that has something new, when they are few. Out of many, somebody chooses. */
export function firstSources(sources: readonly Choice[]): string[] {
  const free = sources.filter((one) => isFree(one) && one.inMap < one.tables)
  return free.length <= L.sources && sources.length <= MANY ? free.map(({ key }) => key) : []
}
/** "12.50" and "12,50". Null: this is no amount that a draft may cost. */
export function readDollars(typed: string): number | null {
  const text = typedNumber(typed).replace(',', '.')
  const amount = /^\d{1,3}(?:\.\d{1,2})?$/.test(text) ? Number(text) : Number.NaN
  return amount <= L.mostUsd ? amount : null
}

export interface StartFormProps {
  client: DraftsClient
  orgId: string
  choices: Choices
  /** The drafts that the page knows: one whose start was not answered is found among them. */
  runs: readonly { id: string }[]
  sourcesHref: string
  /** Null: this person may not connect a model. */
  modelHref: string | null
  /** Where documents are added to Knowledge, for whoever may. */
  papersHref: string | null
  /** `leadOn` goes on from the page on which it was pressed, and only from there. */
  onStarted: Parameters<typeof useStart>[3]
  /** What can be chosen may be something else by now. */
  onRefused(): void
}
export function StartForm({ client, orgId, choices: { sources, areas: known, models }, runs, sourcesHref, modelHref, papersHref, onStarted, onRefused }: StartFormProps) {
  const t = useMapText()
  const id = useId()
  const me = sessionStore.snapshot().session?.user
  const { form, change, forget } = useUnsentForm<Order>(`map.company.${orgId}.draft`, 'start', {
    sources: firstSources(sources), papers: [], areas: [], typed: '', model: models[0]?.id ?? NO_MODEL, most: formatNumber(L.usualUsd),
    standing: { to: { to: 'person', role: '', person: me?.id ?? '' }, days: { from: (startOf('object').valid as { from: string }).from, until: '' } }, clock: browserTimeZone() ?? '',
  }, isOrder)
  const { papers, areas, most } = form
  // one that is not connected any more is no choice
  const model = form.model === NO_MODEL || models.some(({ id: one }) => one === form.model) ? form.model : models[0]?.id ?? NO_MODEL
  const [isTried, setTried] = useState(false)
  const standing = useStanding(() => {}, form.standing)
  const { to, days } = standing
  useEffect(() => { if (to !== form.standing.to || days !== form.standing.days) change({ standing: { to, days } }) }, [to, days]) // eslint-disable-line react-hooks/exhaustive-deps -- what was said, and not what was kept
  const { busy, error, start } = useStart(client, orgId, runs, (run, leadOn) => { forget(); onStarted(run, leadOn) }, onRefused)
  const first = useRef<HTMLFieldSetElement>(null)
  const cost = useRef<HTMLInputElement>(null)
  // one that somebody else took meanwhile is not sent
  const chosen = sources.filter((one) => form.sources.includes(one.key) && isFree(one)).map(({ key }) => key)
  const canRead = model !== NO_MODEL
  const isPriced = models.find((one) => one.id === model)?.isPriced ?? false
  const amount = model !== NO_MODEL && isPriced ? readDollars(most) : L.usualUsd
  const hasFree = sources.some(isFree)
  const isNothing = chosen.length === 0 && !(canRead && papers.length > 0)
  const begin = () => {
    setTried(true)
    const said = standing.read()
    if (isNothing) return first.current?.querySelector<HTMLInputElement>('input:not([disabled])')?.focus()
    if (amount === null) return cost.current?.focus()
    if (said === null) return
    start({ sources: chosen, papers: canRead ? papers.map(({ kind, id: one }) => ({ kind, id: one })) : [], areas: model === NO_MODEL ? [] : [...areas], model: model === NO_MODEL ? null : model, mostUsd: amount, language: activeLanguage(), ...(said.owner !== undefined && { owner: said.owner }), ...(said.valid !== undefined && { valid: said.valid }), ...(form.clock !== '' && { timeZone: form.clock }) })
  }
  // documents alone can be read as well, when there is a model for it
  if (sources.length === 0 && models.length === 0) {
    return (
      <section className={CARD} data-no-sources="">
        <h2 className={SECTION_TITLE}>{t('companyMap.agent.form.none.title')}</h2>
        <p className="max-w-2xl text-secondary">{t('companyMap.agent.form.none.text')}</p>
        <p><ShellLink href={sourcesHref} className={PRIMARY_BUTTON_CLASS}>{t('companyMap.agent.form.none.do')}</ShellLink></p>
      </section>
    )
  }
  return (
    <form noValidate className={`${CARD} gap-5`} onSubmit={(event) => { event.preventDefault(); begin() }} data-start-draft="" aria-label={t('companyMap.agent.start.title')}>
      <fieldset ref={first} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" aria-describedby={`${id}-sources-hint${isTried && isNothing ? ` ${id}-sources-wrong` : ''}`}>
        <legend className="p-0 text-label font-semibold">{t('companyMap.agent.form.sources')}</legend>
        <p id={`${id}-sources-hint`} className="text-label-sm text-secondary">{t('companyMap.agent.form.sourcesHint')}</p>
        {sources.length === 0 ? <p className="text-label-sm text-secondary" data-no-sources="">{t('companyMap.agent.form.none.title')}. <ShellLink href={sourcesHref} className={LINK}>{t('companyMap.agent.form.none.do')}</ShellLink></p> : <SourceList sources={sources} href={sourcesHref} chosen={new Set(chosen)} busy={busy} onPick={(key, isOn) => change({ sources: [...form.sources.filter((one) => one !== key), ...(isOn ? [key] : [])] })} />}
        {sources.length > L.sources && <p className="text-label-sm text-secondary">{t('companyMap.agent.form.most', { number: formatNumber(L.sources) })}</p>}
        {isTried && isNothing && <p id={`${id}-sources-wrong`} role="alert" className="text-label-sm text-destructive">{t(canRead ? 'companyMap.agent.form.nothing' : 'companyMap.agent.form.noSource')}</p>}
      </fieldset>

      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" aria-describedby={`${id}-papers-hint`}>
        <legend className="p-0 text-label font-semibold">{t('companyMap.agent.papers.choose.title')}</legend>
        <p id={`${id}-papers-hint`} className="text-label-sm text-secondary">{t(canRead ? 'companyMap.agent.papers.choose.hint' : 'companyMap.agent.papers.choose.noModel')}</p>
        {canRead && <PaperPicker client={client} orgId={orgId} addHref={papersHref} picked={papers} busy={busy} onPick={(choice, isOn) => change({ papers: [...papers.filter((one) => keyOfPick(one) !== keyOfPick(choice)), ...(isOn ? [choice] : [])] })} />}
      </fieldset>

      <div className="grid min-w-0 gap-x-8 gap-y-5 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-model`} className={LABEL}>{t('companyMap.agent.form.model')}</label>
          <select id={`${id}-model`} value={model} disabled={busy} onChange={({ target }) => change({ model: target.value })} aria-describedby={`${id}-model-hint`} className={`${FIELD} h-9 w-full`} data-draft-model="">
            {models.map(({ id: one }) => <option key={one} value={one}>{written(one)}</option>)}
            <option value={NO_MODEL}>{t('companyMap.agent.form.noModel')}</option>
          </select>
          <p id={`${id}-model-hint`} className="text-label-sm text-secondary">
            {t(model === NO_MODEL ? 'companyMap.agent.form.withoutHint' : 'companyMap.agent.form.modelHint')}
            {models.length === 0 && modelHref !== null && <> <ShellLink href={modelHref} className={LINK}>{t('companyMap.agent.form.connectModel')}</ShellLink></>}
          </p>
        </div>
        {model !== NO_MODEL && (isPriced ? (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-most`} className={LABEL}>{t('companyMap.agent.form.cost')}</label>
            <input
              id={`${id}-most`} ref={cost} inputMode="decimal" autoComplete="off" maxLength={10} value={most} disabled={busy} onChange={({ target }) => change({ most: target.value })} className={`${FIELD} h-9 w-32`} data-draft-most=""
              aria-invalid={(isTried && amount === null) || undefined} aria-describedby={`${id}-most-hint${isTried && amount === null ? ` ${id}-most-wrong` : ''}`}
            />
            <p id={`${id}-most-hint`} className="text-label-sm text-secondary">{t('companyMap.agent.form.costHint')}</p>
            {isTried && amount === null && <p id={`${id}-most-wrong`} role="alert" className="text-label-sm text-destructive">{t('companyMap.agent.form.noCost', { most: formatNumber(L.mostUsd) })}</p>}
          </div>
        ) : <div className="self-start"><Notice tone="info"><p data-no-price="">{t('companyMap.agent.form.noPrice', { number: formatNumber(L.rounds) })}</p></Notice></div>)}
      </div>

      {model !== NO_MODEL && <Areas known={known} chosen={areas} typed={form.typed} busy={busy} onChange={(next) => change({ areas: next })} onType={(typed) => change({ typed })} />}

      <Responsible standing={standing} isMe={standing.to.to === 'person' && standing.to.person === me?.id && standing.days.until === ''} clock={form.clock} onClock={(clock) => change({ clock })} orgId={orgId} busy={busy} />

      <Refused error={error} describe={draftProblem} />
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-4">
        <PrimaryButton type="submit" disabled={busy || (!hasFree && !canRead)} data-begin-draft="">{t(busy ? 'companyMap.agent.form.starting' : 'companyMap.agent.start.do')}</PrimaryButton>
        <p className="min-w-0 flex-[1_1_18rem] text-label-sm text-secondary">{t('companyMap.agent.note.text')}</p>
      </div>
    </form>
  )
}

function SourceList({ sources, href, chosen, busy, onPick }: { sources: readonly Choice[]; /** Of the page with all of them. */ href: string; chosen: ReadonlySet<string>; busy: boolean; onPick(key: string, isOn: boolean): void }) {
  const t = useMapText()
  const [words, setWords] = useState('')
  const shown = sources.filter(({ key, name }) => chosen.has(key) || holdsWords(words, name, key))
  return (
    <>
      {sources.length > MANY && <input type="search" value={words} maxLength={100} onChange={({ target }) => setWords(target.value)} aria-label={t('companyMap.agent.form.find')} placeholder={t('companyMap.agent.form.find')} className={`${FIELD} h-9 max-w-sm`} data-find-source="" />}
      <ul role="list" className="flex max-h-80 min-w-0 flex-col overflow-y-auto rounded-lg border border-border">
        {shown.map((source) => {
          const { key, name, tables, inMap, isReady } = source
          const isFull = !chosen.has(key) && chosen.size >= L.sources
          return (
            <li key={key} className="flex min-w-0 items-center border-t border-border first:border-t-0">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 py-2 text-label has-[:disabled]:cursor-not-allowed pointer-coarse:min-h-11">
                <input type="checkbox" checked={chosen.has(key)} disabled={busy || !isFree(source) || isFull} onChange={({ target }) => onPick(key, target.checked)} className="size-4 shrink-0 accent-[var(--accent)]" data-draft-source={key} />
                <bdi className="min-w-0 flex-1 font-medium wrap-anywhere">{written(name)}</bdi>
                <span className="min-w-0 text-end text-label-sm text-secondary">
                  {!isReady ? t('companyMap.agent.form.notReady') : source.isTaken ? t('companyMap.agent.form.isTaken') : inMap > 0 ? t('companyMap.agent.form.inMap', { count: tables, number: formatNumber(tables), inMap: formatNumber(inMap) }) : t('companyMap.agent.count.tables', { count: tables, number: formatNumber(tables) })}
                </span>
              </label>
              {!isReady && <ShellLink href={`${href}/${encodeURIComponent(key)}`} aria-label={t('companyMap.agent.form.whyOf', { name: written(name) })} className={`${LINK} inline-flex min-h-7 shrink-0 items-center pe-3 text-label-sm pointer-coarse:min-h-11`} data-why-not={key}>{t('companyMap.agent.form.why')}</ShellLink>}
            </li>
          )
        })}
        {shown.length === 0 && <li className="px-3 py-2 text-label-sm text-secondary">{t('companyMap.agent.form.noneFound')}</li>}
      </ul>
    </>
  )
}

/** Parts of the company that it keeps to. Those of the map are one press, and another one is typed. */
function Areas({ known, chosen, typed, busy, onChange, onType }: { known: readonly string[]; chosen: readonly string[]; typed: string; busy: boolean; onChange(areas: readonly string[]): void; onType(text: string): void }) {
  const t = useMapText()
  const id = useId()
  const all = [...known, ...chosen.filter((area) => !known.includes(area))]
  const isFull = chosen.length >= L.areas
  const add = () => {
    const area = typed.normalize().trim().replace(/\s+/g, ' ')
    if (area === '' || isFull) return
    const there = all.find((one) => one.toLowerCase() === area.toLowerCase()) ?? area
    if (!chosen.includes(there)) onChange([...chosen, there])
    onType('')
  }
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" aria-describedby={`${id}-hint`} data-draft-areas={chosen.length}>
      <legend className="p-0 text-label font-semibold">{t('companyMap.agent.form.areas')}</legend>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('companyMap.agent.form.areasHint')}</p>
      {all.length > 0 && (
        <div className="flex max-h-32 min-w-0 flex-wrap gap-2 overflow-y-auto p-0.5">
          {all.map((area) => {
            const isOn = chosen.includes(area)
            return (
              <button
                key={area} type="button" aria-pressed={isOn} disabled={busy || (!isOn && isFull)} onClick={() => onChange(isOn ? chosen.filter((one) => one !== area) : [...chosen, area])} data-draft-area={area}
                className="inline-flex min-h-7 max-w-full items-center gap-1 rounded-full border border-border bg-background px-2.5 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 aria-pressed:border-accent aria-pressed:bg-accent-tint pointer-coarse:min-h-11"
              ><bdi className="wrap-anywhere">{written(area)}</bdi>{isOn && <X aria-hidden="true" className="size-3.5 shrink-0" />}</button>
            )
          })}
        </div>
      )}
      <div className="flex min-w-0 max-w-sm items-center gap-2">
        <input
          dir="auto" value={typed} maxLength={COMPANY_MAP_LIMITS.areaChars} disabled={busy || isFull} autoComplete="off" enterKeyHint="done" aria-label={t('companyMap.agent.form.otherArea')} placeholder={t('companyMap.agent.form.otherArea')} className={`${FIELD} h-9 flex-1`} data-type-area=""
          onChange={({ target }) => onType(target.value)} onKeyDown={(event) => { if (event.key !== 'Enter' || event.nativeEvent.isComposing) return; event.preventDefault(); add() }}
        />
        <SecondaryButton onClick={add} disabled={busy || isFull || typed.trim() === ''} className="min-h-9 gap-1 pointer-coarse:min-h-11" data-add-area=""><Plus aria-hidden="true" className="size-4" />{t('companyMap.agent.form.addArea')}</SecondaryButton>
      </div>
    </fieldset>
  )
}

/** Nobody can approve an entry for which nobody is responsible, so it is said once, for all of them: the person who starts it, from today on, or what they choose. */
function Responsible({ standing: { to, days, wrong, setTo, setDay }, isMe, clock, onClock, orgId, busy }: { standing: ReturnType<typeof useStanding>; isMe: boolean; clock: string; onClock(clock: string): void; orgId: string; busy: boolean }) {
  const t = useMapText()
  const id = useId()
  const roles = useRoles(orgId)
  const [isOpen, setOpen] = useState(false)
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2" data-draft-responsible={isMe ? 'me' : 'other'}>
      <h3 id={`${id}-title`} className="text-label font-semibold">{t('studio.map.drafts.standing.title')}</h3>
      {!isOpen ? (
        <p className="text-label-sm text-secondary">{t('companyMap.agent.form.you')}{' '}{clock !== '' && `${t('companyMap.agent.form.clock', { zone: zoneName(clock) })} `}<button type="button" onClick={() => setOpen(true)} disabled={busy} className={`${LINK} rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11`} data-other-responsible="">{t('companyMap.agent.form.other')}</button></p>
      ) : (
        <div className="grid min-w-0 gap-x-8 gap-y-4 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-2"><OwnerChoice legend={t('studio.map.drafts.standing.who')} value={to} onChange={setTo} problem={wrong.owner} client={platform} orgId={orgId} roles={roles} busy={busy} everyone /></div>
          <div className="grid min-w-0 content-start gap-4 sm:grid-cols-2">
            {(['from', 'until'] as const).map((name) => (
              <div key={name} className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-${name}`} className={LABEL}>{t(`studio.map.change.${name}`)}</label>
                <input id={`${id}-${name}`} type="date" value={days[name]} disabled={busy} aria-invalid={wrong.days !== null || undefined} aria-describedby={wrong.days ? `${id}-days` : undefined} onChange={({ target }) => setDay(name, target.value)} className={`${FIELD} h-9 w-full`} />
              </div>
            ))}
            {wrong.days && <p id={`${id}-days`} role="alert" className="text-label-sm text-destructive sm:col-span-2">{wrong.days}</p>}
            <div className="flex min-w-0 flex-col gap-1 sm:col-span-2">
              <label htmlFor={`${id}-clock`} className={LABEL}>{t('studio.map.drafts.standing.clock')}</label>
              <select id={`${id}-clock`} value={clock} disabled={busy} aria-describedby={`${id}-clock-hint`} onChange={({ target }) => onClock(target.value)} className={`${FIELD} h-9 w-full`} data-draft-clock="">
                <option value="">{t('studio.map.questions.form.choose')}</option>
                {timeZones(clock || 'UTC').map((zone) => <option key={zone} value={zone}>{zoneName(zone)}</option>)}
              </select>
              <p id={`${id}-clock-hint`} className="text-label-sm text-secondary">{t('companyMap.write.object.clockHint')}</p>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
