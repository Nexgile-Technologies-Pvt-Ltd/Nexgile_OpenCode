/**
 * `/o/:orgSlug/studio/ways` (BLD-9, docs/agents/ways.md): the ways of an organisation from development to live. Each step says which branch of a project it is, what must be true before
 * something comes into it, and which area of which Runtime gets its releases. Who manages Git in Studio changes them; everybody else reads them.
 */
import { useCallback, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowLeft, ArrowUp, Plus, X } from 'lucide-react'
import { STUDIO_WAY_LIMITS as L, type StudioWay, type StudioWays } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../layout'
import { usePress, type ProblemOf } from '../meanwhile'
import { notSeen } from '../not-seen'
import { useOnce } from '../once'
import { studioPath } from '../paths'
import { useSeen } from '../seen'
import { untilGone } from '../studio-errors'
import { useKeptFresh } from '../tests/use-kept'
import { useUnsentForm } from '../unsent'
import { whoWords } from '../who'
import { SELECT } from './Bring'
import { branchWords, needsWords, wayProblem } from './Way'
import { faultsOf, formOf, isWayForm, LEAST_STEPS, MOST_STEPS, moved, newStep, placeKey, writeOf, type StepForm, type WayForm } from './way-form'
import { BADGE } from './words'

const problemOf: ProblemOf = (_, error) => wayProblem(error)
const ICON = 'grid size-8 shrink-0 place-items-center rounded-md text-secondary outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40'
const CHECK = 'mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2'

/** Some of a list, each with a button that takes it away, and a field that adds another one. */
function Chosen({ label, hint, empty, all, chosen, most, disabled, name, onChange }: { label: string; hint?: string; empty: string; all: ReadonlyArray<{ id: string; label: string }>; chosen: readonly string[]; most: number; disabled: boolean; name: string; onChange(next: string[]): void }) {
  const { t } = useTranslation()
  const id = useId()
  const left = all.filter((one) => !chosen.includes(one.id))
  const field = useRef<HTMLSelectElement>(null)
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-chosen={name}>
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      {chosen.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-wrap gap-1.5">
          {chosen.map((one) => {
            const words = all.find((other) => other.id === one)?.label ?? t('studio.ways.gone')
            return (
              <li key={one} className="inline-flex max-w-full min-w-0 items-center gap-0.5 rounded-full border border-border bg-background ps-2.5 text-label-sm">
                <bdi className="min-w-0 wrap-anywhere">{words}</bdi>
                <button type="button" disabled={disabled} onClick={() => { onChange(chosen.filter((other) => other !== one)); field.current?.focus() }} aria-label={t('studio.ways.takeAway', { name: words })} className="grid size-7 shrink-0 place-items-center rounded-full outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent"><X aria-hidden="true" className="size-3.5" /></button>
              </li>
            )
          })}
        </ul>
      )}
      <select ref={field} id={id} value="" disabled={disabled || left.length === 0 || chosen.length >= most} onChange={(event) => { if (event.target.value) onChange([...chosen, event.target.value]) }} className={`${SELECT} h-9`} data-add={name}>
        <option value="">{all.length === 0 ? empty : t('studio.ways.addOne')}</option>
        {left.map((one) => <option key={one.id} value={one.id}>{one.label}</option>)}
      </select>
      {hint && <p className="text-label-sm text-secondary">{hint}</p>}
    </div>
  )
}

function StepFields({ step, at, count, form, faults, isAsked, busy, page, onStep, onMove, onRemove }: { step: StepForm; at: number; count: number; form: WayForm; faults: ReadonlyMap<string, string>; isAsked: boolean; busy: boolean; page: StudioWays; onStep(part: Partial<StepForm>): void; onMove(to: number): void; onRemove(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const faultOf = (field: string): string | null => { const key = faults.get(`${step.key}.${field}`); return isAsked && key ? t(key, { max: L.name }) : null }
  const people = page.people.map((person) => ({ id: person.id, label: whoWords(t, person, t('studio.releases.somebody')) }))
  const places = page.places.map((place) => ({ id: placeKey(place), label: t(place.isTest ? 'studio.ways.placeTest' : 'studio.ways.place', { area: place.area, runtime: place.name ?? '' }) }))
  const named = t('studio.ways.step.number', { number: formatNumber(at + 1) })
  return (
    <li className="min-w-0 rounded-lg border border-border bg-sunken p-3 sm:p-4" data-step-form={at}>
      <fieldset disabled={busy} className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
        <legend className="sr-only">{named}</legend>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <p aria-hidden="true" className="text-label-sm font-semibold">{named}</p>
          {at > 0 && (
            <span className="flex">
              <button type="button" disabled={at === 1} onClick={() => onMove(at - 1)} aria-label={t('studio.ways.step.up', { step: step.name || named })} title={t('studio.ways.step.upShort')} className={ICON} data-step-up=""><ArrowUp aria-hidden="true" className="size-4" /></button>
              <button type="button" disabled={at === count - 1} onClick={() => onMove(at + 1)} aria-label={t('studio.ways.step.down', { step: step.name || named })} title={t('studio.ways.step.downShort')} className={ICON} data-step-down=""><ArrowDown aria-hidden="true" className="size-4" /></button>
              <button type="button" disabled={count <= LEAST_STEPS} onClick={onRemove} aria-label={t('studio.ways.step.removeOf', { step: step.name || named })} title={t('studio.ways.step.remove')} className={ICON} data-step-remove=""><X aria-hidden="true" className="size-4" /></button>
            </span>
          )}
        </div>
        <div className="grid min-w-0 gap-3 md:grid-cols-2">
          <TextField id={`${id}-name`} label={t('studio.ways.step.name')} value={step.name} maxLength={L.name} dir="auto" autoComplete="off" error={faultOf('name')} onChange={(event) => onStep({ name: event.target.value })} data-step-name="" />
          {at === 0
            ? <div className="flex min-w-0 flex-col gap-1.5 text-label-sm"><p className="font-medium">{t('studio.ways.step.branch')}</p><p className="py-2">{t('studio.ways.branch.others')}</p></div>
            : (
              <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <label htmlFor={`${id}-branch`} className="text-label-sm font-medium">{t('studio.ways.step.branch')}</label>
                  <select id={`${id}-branch`} value={step.branch} onChange={(event) => onStep({ branch: event.target.value as StepForm['branch'] })} className={`${SELECT} h-9`} aria-invalid={(step.branch === 'main' && faultOf('branch') !== null) || undefined} aria-describedby={step.branch === 'main' && faultOf('branch') !== null ? `${id}-branch-wrong` : undefined} data-step-branch-kind=""><option value="main">{t('studio.ways.branch.main')}</option><option value="named">{t('studio.ways.branch.named')}</option></select>
                  {step.branch === 'main' && faultOf('branch') && <p id={`${id}-branch-wrong`} role="alert" className="text-label-sm text-destructive">{faultOf('branch')}</p>}
                </div>
                {step.branch === 'named' && <TextField id={`${id}-branch-name`} label={t('studio.branches.name.label')} value={step.branchName} maxLength={150} dir="ltr" autoComplete="off" autoCapitalize="none" spellCheck={false} className="min-w-0 font-mono" error={faultOf('branch')} onChange={(event) => onStep({ branchName: event.target.value })} data-step-branch-name="" />}
              </div>
            )}
        </div>
        {at > 0 && (
          <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
            <legend className="mb-1 p-0 text-label-sm font-medium">{t('studio.ways.step.needs', { before: form.steps[at - 1]!.name || t('studio.ways.step.number', { number: formatNumber(at) }) })}</legend>
            <label className="flex min-w-0 items-start gap-2 text-label-sm"><input type="checkbox" checked={step.tests} onChange={(event) => onStep({ tests: event.target.checked })} className={CHECK} data-needs-tests="" /><span>{t('studio.ways.step.tests')}</span></label>
            <label className="flex min-w-0 items-start gap-2 text-label-sm"><input type="checkbox" checked={step.second} onChange={(event) => onStep({ second: event.target.checked })} className={CHECK} data-needs-second="" /><span>{t('studio.ways.step.second')}</span></label>
            <div className="grid min-w-0 gap-3 md:grid-cols-2">
              <TextField id={`${id}-judge`} label={t('studio.ways.step.judge')} hint={t('studio.ways.step.judgeHint')} value={step.judge} inputMode="decimal" autoComplete="off" maxLength={7} error={faultOf('judge')} onChange={(event) => onStep({ judge: event.target.value })} data-needs-judge="" />
              <div className="flex min-w-0 flex-col gap-3">
                <Chosen name="people" label={t('studio.ways.step.people')} empty={t('studio.ways.step.noPeople')} all={people} chosen={step.people} most={L.people} disabled={busy} onChange={(next) => onStep({ people: next, ...(next.length === 0 && { title: '' }) })} />
                {step.people.length > 0 && <TextField id={`${id}-title`} label={t('studio.ways.step.title')} hint={t('studio.ways.step.titleHint')} value={step.title} maxLength={L.title} dir="auto" autoComplete="off" error={faultOf('title')} onChange={(event) => onStep({ title: event.target.value })} data-needs-title="" />}
              </div>
            </div>
          </fieldset>
        )}
        <Chosen name="places" label={t('studio.ways.step.places')} hint={t('studio.ways.step.placesHint')} empty={t('studio.ways.step.noPlaces')} all={places} chosen={step.places} most={L.places} disabled={busy} onChange={(next) => onStep({ places: next })} />
      </fieldset>
    </li>
  )
}

function Editor({ client, orgId, page, way: newest, onClose, onRefused, onDone }: { client: StudioClient; orgId: string; page: StudioWays; way: StudioWay | null; onClose(): void; /** Reads it again. */ onRefused(): void; onDone(said: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [way, orTold] = useSeen(newest, (one) => one?.version)
  const [first] = useState(() => formOf(t, way, page.ways.length === 0))
  const { form, change, forget } = useUnsentForm<WayForm>(`way.${way?.id ?? 'new'}`, String(way?.version ?? 0), first, isWayForm)
  const [isAsked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<unknown>(null)
  const faults = faultsOf(form)
  const once = useOnce()
  const press = usePress(problemOf)
  const body = useRef<HTMLFormElement>(null)
  const submit = async () => {
    if (busy) return
    setAsked(true)
    if (faults.size > 0) return void requestAnimationFrame(() => body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
    const now = press()
    setBusy(true)
    setFailed(null)
    try {
      const write = writeOf(form)
      if (way) await orTold(client.call('studio.ways.change', { params: { orgId, wayId: way.id }, query: { version: way.version }, body: write }))
      else await once(write, (idempotencyKey) => client.call('studio.ways.create', { params: { orgId }, body: write }, { idempotencyKey }))
      forget()
      onDone(t('studio.ways.said.way', { name: write.name }))
    } catch (caught) {
      setFailed(caught)
      setBusy(false)
      now.failed(caught)
      onRefused()
    }
  }
  const stepAt = (at: number, part: Partial<StepForm>) => change({ steps: form.steps.map((step, place) => (place === at ? { ...step, ...part } : step)) })
  const problem = failed === null ? null : wayProblem(failed)
  const other = page.ways.find((one) => one.isDefault && one.id !== way?.id)
  const holdsFor = way ? way.projects + way.unseen : 0
  return (
    <form ref={body} noValidate onSubmit={(event) => { event.preventDefault(); void submit() }} className={CARD} aria-label={t(way ? 'studio.ways.editWay' : 'studio.ways.newWay')} data-way-form={way?.id ?? 'new'}>
      <TextField id={`${id}-name`} label={t('studio.ways.name')} autoFocus value={form.name} maxLength={L.name} dir="auto" autoComplete="off" disabled={busy} error={isAsked && faults.has('name') ? t(faults.get('name')!) : null} onChange={(event) => change({ name: event.target.value })} data-way-name="" />
      <label className="flex min-w-0 items-start gap-2 text-label-sm"><input type="checkbox" checked={form.isDefault} disabled={busy} onChange={(event) => change({ isDefault: event.target.checked })} className={CHECK} data-way-default="" /><span>{t('studio.ways.isDefault')}{form.isDefault && other && ` ${t('studio.ways.isDefaultInstead', { name: other.name })}`}</span></label>
      <ol role="list" className="flex min-w-0 flex-col gap-3">
        {form.steps.map((step, at) => (
          <StepFields
            key={step.key} step={step} at={at} count={form.steps.length} form={form} faults={faults} isAsked={isAsked} busy={busy} page={page}
            onStep={(part) => stepAt(at, part)} onMove={(to) => change({ steps: moved(form, at, to).steps })} onRemove={() => change({ steps: form.steps.filter((_, place) => place !== at) })}
          />
        ))}
      </ol>
      {form.steps.length < MOST_STEPS && <p><SecondaryButton onClick={() => change({ steps: [...form.steps, newStep(crypto.randomUUID())] })} disabled={busy} data-add-step=""><Plus aria-hidden="true" className="me-1.5 size-4" />{t('studio.ways.step.add')}</SecondaryButton></p>}
      {problem && !problem.silent && <div data-way-refused={problem.key}><RequestError problem={problem} /></div>}
      {way && holdsFor > 0 && <p className="text-label-sm text-secondary">{t('studio.ways.holdsFor', { count: holdsFor, number: formatNumber(holdsFor) })} {notSeen(t, way.unseen, holdsFor)}</p>}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} data-save-way="">{t(busy ? 'studio.ways.saving' : 'studio.ways.save')}</PrimaryButton>
        <SecondaryButton onClick={() => { forget(); onClose() }} disabled={busy}>{t('common.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

function OneWay({ way, mayChange, onEdit, onDelete }: { way: StudioWay; mayChange: boolean; onEdit(): void; onDelete(): void }) {
  const { t } = useTranslation()
  return (
    <section className={CARD} aria-label={way.name} data-one-way={way.name}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 dir="auto" className={`${SECTION_TITLE} flex min-w-0 flex-wrap items-center gap-2`}><span className="min-w-0 wrap-anywhere">{way.name}</span>{way.isDefault && <span className={`${BADGE} bg-accent-tint text-accent`} data-is-default="">{t('studio.ways.standard')}</span>}</h2>
          <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.ways.projects', { count: way.projects, number: formatNumber(way.projects) })} {t('studio.ways.changed', { name: whoWords(t, way.changed.by, t('studio.releases.somebody')), time: formatDateTime(way.changed.at) })}</p>
        </div>
        {mayChange && <div className="flex gap-2"><SecondaryButton onClick={onEdit} aria-label={t('studio.ways.changeOf', { name: way.name })} data-edit-way="">{t('studio.ways.changeIt')}</SecondaryButton><DangerButton onClick={onDelete} aria-label={t('studio.ways.deleteOf', { name: way.name })} data-delete-way="">{t('studio.ways.deleteIt')}</DangerButton></div>}
      </div>
      <ol className="flex min-w-0 flex-col">
        {way.steps.map((step, at) => {
          const needs = needsWords(t, step.needs)
          return (
            <li key={step.id} className="grid min-w-0 gap-x-4 gap-y-0.5 border-t border-border py-2.5 text-label-sm first:border-t-0 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.4fr)]" data-step={step.name}>
              <span className="min-w-0"><bdi className="font-semibold wrap-anywhere">{step.name}</bdi> <span dir="auto" className="text-secondary wrap-anywhere">{branchWords(t, step.branch)}</span></span>
              <span dir="auto" className="min-w-0 wrap-anywhere">{at === 0 ? '' : needs.length > 0 ? t('studio.ways.wants', { needs: needs.join(', ') }) : t('studio.ways.wantsNothing')}</span>
              <span dir="auto" className="min-w-0 text-secondary wrap-anywhere">{step.places.map(({ area, name }) => (name ? t('studio.ways.areaOf', { area, runtime: name }) : `“${area}”`)).join(', ')}</span>
              {step.needs.gone > 0 && step.needs.people.length === 0 && <span className="text-destructive md:col-span-3" data-nobody="">{t('studio.ways.nobodyLeft')}</span>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** Before a way is deleted: where its projects go then. Those that the person does not see go too. */
function WhereTheyGo({ way, usual }: { way: StudioWay; usual: string | null }) {
  const { t } = useTranslation()
  const all = way.projects + way.unseen
  const counted = { count: all, number: formatNumber(all) }
  return <p dir="auto" data-way-projects={all}>{all === 0 ? t('studio.ways.deleteUnused') : `${usual === null ? t('studio.ways.deleteAbout', counted) : t('studio.ways.deleteToUsual', { ...counted, usual })} ${notSeen(t, way.unseen, all)}`}</p>
}

export function Ways({ client, orgId, orgSlug }: { client: StudioClient; orgId: string; orgSlug: string }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.ways.page.title')
  const { value: page, error, again, reading } = useKeptFresh(useCallback((signal: AbortSignal) => client.call('studio.ways.list', { params: { orgId } }, { signal }), [client, orgId]))
  const [editing, setEditing] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<StudioWay | null>(null)
  const [said, setSaid] = useState('')
  const press = usePress(problemOf)
  const done = (words: string) => {
    setSaid(words)
    setEditing(null)
    setDeleting(null)
    again()
    heading.current?.focus()
  }
  const isFull = page !== null && page.ways.length >= L.ways
  const usual = page?.ways.find((way) => way.isDefault && way.id !== deleting?.id)?.name ?? null
  return (
    <div className={STUDIO_PAGE} data-ways-page="" data-ready={page ? '' : undefined}>
      <div className="flex min-w-0 flex-col gap-2">
        <ShellLink href={studioPath(orgSlug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 rtl:-scale-x-100" />{t('studio.ways.page.back')}</ShellLink>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-80"><h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.ways.page.title')}</h1><p className={PAGE_DESCRIPTION}>{t('studio.ways.page.about')}</p></div>
          {page?.may.change && editing !== 'new' && <PrimaryButton type="button" onClick={() => { setSaid(''); setEditing('new') }} disabled={isFull} title={isFull ? t('studio.ways.full', { max: formatNumber(L.ways) }) : undefined} data-new-way=""><Plus aria-hidden="true" className="me-1.5 size-4" />{t('studio.ways.newWay')}</PrimaryButton>}
        </div>
      </div>
      <SaidHere isResult>{said !== '' && <p className="rounded-md bg-fill-selected px-3 py-2 text-label-sm" data-way-said="">{said}</p>}</SaidHere>
      {error !== null && <Problem error={error} onRetry={again} reading={reading} />}
      {!page && error === null && <div className={CARD}><LoadingRows label={t('studio.ways.reading')} /></div>}
      {page && editing === 'new' && <Editor client={client} orgId={orgId} page={page} way={null} onClose={() => setEditing(null)} onRefused={again} onDone={done} />}
      {page && page.ways.length === 0 && editing !== 'new' && <div className={CARD} data-no-ways=""><p className="text-label">{t(page.may.change ? 'studio.ways.page.empty' : 'studio.ways.empty')}</p></div>}
      {page?.ways.map((way) => (editing === way.id && page.may.change
        ? <Editor key={way.id} client={client} orgId={orgId} page={page} way={way} onClose={() => setEditing(null)} onRefused={again} onDone={done} />
        : <OneWay key={way.id} way={way} mayChange={page.may.change} onEdit={() => { setSaid(''); setEditing(way.id) }} onDelete={() => setDeleting(way)} />))}
      {deleting && (
        <ConfirmDialog
          name="delete-way" danger title={t('studio.ways.deleteTitle', { name: deleting.name })} description={<WhereTheyGo way={deleting} usual={usual} />}
          confirmLabel={t('studio.ways.deleteIt')} busyLabel={t('studio.ways.deleting')} describe={wayProblem} onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await press().watch(untilGone(client.call('studio.ways.delete', { params: { orgId, wayId: deleting.id }, query: { version: deleting.version } })))
            done(t('studio.ways.said.deleted', { name: deleting.name }))
          }}
        />
      )}
    </div>
  )
}

export default function WaysPage() {
  const org = useCurrentOrg()
  return <Ways key={org.orgId} client={platform} orgId={org.orgId} orgSlug={org.slug} />
}
