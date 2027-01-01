/** "Bring “new-form” into “main”" (BLD-9): what changes, what both changed, who has to say yes, and the button. Nothing is sent before a person presses it, and a place that both changed keeps it closed. */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { STUDIO_PROMOTION_LIMITS as L, type StudioBranch, type StudioPromotion, type StudioPromotionConflict, type StudioPromotionDecision, type StudioPromotionLook, type StudioPromotionWay } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { LoadingRows } from '../../shell/LoadingState'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { RequestError } from '../../notifications/RequestError'
import { PRIMARY_BUTTON_CLASS, PrimaryButton } from '../../pages/page-parts'
import type { Form } from '../changes/comparison'
import { Problem, SaidHere } from '../changes/parts'
import { CARD } from '../layout'
import { usePress, type ProblemOf } from '../meanwhile'
import { useOnce } from '../once'
import { isGroup, isText, useUnsentForm } from '../unsent'
import { GoThrough } from './GoThrough'
import { Look } from './Look'
import { placeOf, type Around } from './decide'
import type { PanelProps } from './Panel'
import { useBody, useCompared, useHeld, useLook, useTextsOf } from './use-look'
import { heldWords, Row, What } from './What'
import { bringPath, promotionProblem, refusalOf, whyYes, yesWords } from './words'

export interface Unsent {
  way: StudioPromotionWay | null
  message: string
  decisions: StudioPromotionDecision[]
}
const EMPTY: Unsent = { way: null, message: '', decisions: [] }
/** A tab that is open since before an update may have kept it in another form. */
const isDecision = (one: unknown): boolean => isGroup(one) && isText(one.file) && Array.isArray(one.path) && isText(one.what) && isText(one.take)
const isUnsent = (kept: unknown): kept is Unsent => isGroup(kept) && isText(kept.message) && Array.isArray(kept.decisions) && kept.decisions.every(isDecision) && (kept.way === null || isText(kept.way))
export const TEXTAREA = 'w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'
export const SELECT = 'h-8 max-w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** So many places are named by the line itself. */
const NAMED = 2
export const fewPlaces = (conflicts: readonly StudioPromotionConflict[], around: Around): string[] => (conflicts.length > NAMED ? [] : conflicts.map((conflict) => placeOf(conflict, around).join(' › ')))
/** The line that says what both changed, with the button that goes through it. */
export function BothRow({ open, decided, places, disabled, onThrough }: { open: number; decided: number; /** The names of those that wait, when they are few. */ places: readonly string[]; disabled?: boolean; onThrough(again: boolean): void }) {
  const { t } = useTranslation()
  return (
    <Row name="both" label={t('studio.promotions.both.label')}>
      <span className="min-w-0 wrap-anywhere" data-open={open} data-decided={decided}>
        {open === 0 && decided === 0 ? t('studio.promotions.both.nothing') : [open > 0 && (places.length === open ? places.join('; ') : t('studio.promotions.both.open', { count: open, number: formatNumber(open) })), decided > 0 && t('studio.promotions.both.decided', { count: decided, number: formatNumber(decided) })].filter(Boolean).join(' ')}
      </span>
      {/* one button, whatever is left to decide: whoever pressed it with the keyboard is still on it when the dialog is closed */}
      {open + decided > 0 && (
        <button
          type="button" disabled={disabled} onClick={() => onThrough(open === 0)} {...(open > 0 ? { 'data-go-through': '' } : { 'data-go-through-again': '' })}
          className={open > 0 ? `${PRIMARY_BUTTON_CLASS} min-h-8 px-3` : 'inline-flex min-h-8 items-center rounded-md border border-border bg-background px-2.5 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent'}
        >
          {open > 0 ? t('studio.promotions.both.go', { count: open, number: formatNumber(open) }) : t('studio.promotions.both.again')}
        </button>
      )}
    </Row>
  )
}

export function PanelHead({ title, orgSlug, projectId, children }: { title: string; orgSlug: string; projectId: string; children?: React.ReactNode }) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  return (
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
      <h2 ref={heading} tabIndex={-1} dir="auto" className="min-w-0 flex-1 basis-56 text-label-lg font-semibold outline-none wrap-anywhere">{title}</h2>
      <div className="flex items-center gap-1.5">
        {children}
        <ShellLink href={bringPath(orgSlug, projectId)} aria-label={t('studio.promotions.close')} title={t('studio.promotions.close')} className="grid size-8 place-items-center rounded-md outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent" data-close-bring=""><X aria-hidden="true" className="size-4" /></ShellLink>
      </div>
    </div>
  )
}

/** `into`: the branch into which it goes, as the address names it. `below`: the place under both columns, for the whole of what changes. */
export function Bring({ client, params, orgSlug, list, here, into, query, around, files, host, onDone, renderBelow }: PanelProps & { into: StudioBranch }) {
  const { t } = useTranslation()
  const id = useId()
  const { projectId } = params
  const { form, change, forget } = useUnsentForm<Unsent>(`bring.${projectId}`, into.id, EMPTY, isUnsent)
  const { message, decisions } = form
  const body = useBody({ into: into.id, decisions })
  const news = `${here.version} ${into.version}`
  const [through, setThrough] = useState<{ conflicts: StudioPromotionLook['conflicts']; total: number } | null>(null)
  const asked = useHeld(body, through !== null)
  const looked = useLook(client, params, asked, news)
  const { value: look, error, again, reading } = looked
  const compared = useCompared(client, params, look && look.files.total > 0 ? asked : null, news)
  const textsOf = useTextsOf(client, params, body)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<unknown>(null)
  const once = useOnce()
  const problemOf = useCallback<ProblemOf>((_, caught) => promotionProblem(t, caught, host), [t, host])
  const press = usePress(problemOf)
  const names = useMemo(() => ({ theirs: into.name, mine: here.name }), [into.name, here.name])

  const way: StudioPromotionWay = look?.ways.pull_request === null ? (form.way ?? 'pull_request') : 'direct'
  const go = (shown: Form) => bringPath(orgSlug, projectId, { into: into.id, show: shown })
  const goThrough = async (isAgain: boolean) => {
    if (!look) return
    if (!isAgain) return setThrough({ conflicts: look.conflicts, total: look.open })
    try {
      const all = await client.call('studio.promotions.look', { params, body: { into: into.id, decisions: [] } })
      setThrough({ conflicts: all.conflicts, total: all.open })
    } catch (caught) {
      setFailed(caught)
    }
  }
  const submit = async () => {
    if (busy || !look) return
    const now = press()
    setBusy(true)
    setFailed(null)
    try {
      const what = { into: into.id, way, version: look.source.version, target: look.target.version, message, decisions }
      const made = await once(what, (idempotencyKey) => client.call('studio.promotions.bring', { params, body: what }, { idempotencyKey }))
      forget()
      onDone(saidOf(made), made.id)
    } catch (caught) {
      setFailed(caught)
      setBusy(false)
      now.failed(caught)
      // what stands on the page is not what is there any more
      const reason = refusalOf(caught)?.reason
      if (reason === 'waits_already') return now.go(bringPath(orgSlug, projectId, { bring: refusalOf(caught)!.promotion! }), { replace: true })
      if (reason !== undefined) again()
    }
  }
  const saidOf = (made: StudioPromotion): string => t(made.state === 'done' ? 'studio.promotions.done.brought' : made.state === 'open' ? 'studio.promotions.done.opened' : 'studio.promotions.done.asked', { source: made.source.name, target: made.target.name, version: made.target.version })

  const { yes } = look?.needs ?? { yes: null }
  const held = look && heldWords(t, look)
  const why = !look ? null : held ?? (look.open > 0 ? t('studio.promotions.held.both') : null)
  const others = list.branches.filter((branch) => branch.id !== here.id)
  const problem = failed === null ? null : promotionProblem(t, failed, host)
  const rights = look?.ways.direct === 'rights'
  return (
    <>
      <section className={CARD} aria-label={t('studio.promotions.title', { source: here.name, target: into.name })} data-bring={into.id} data-ready={look && !reading ? '' : undefined}>
        <PanelHead title={t('studio.promotions.title', { source: here.name, target: into.name })} orgSlug={orgSlug} projectId={projectId}>
          {look?.ways.pull_request === null && (
            <div role="group" aria-label={t('studio.promotions.way.label')} className="flex rounded-md border border-border p-0.5">
              {(['pull_request', 'direct'] as const).map((one) => <button key={one} type="button" aria-pressed={way === one} disabled={busy} onClick={() => change({ way: one })} className={`h-7 rounded-md px-2.5 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent ${way === one ? 'bg-accent-tint text-accent' : ''}`} data-way={one}>{t(one === 'direct' ? 'studio.promotions.way.direct' : 'studio.promotions.way.request')}</button>)}
            </div>
          )}
        </PanelHead>
        {others.length > 1 && (
          <p className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
            <label htmlFor={`${id}-into`} className="font-medium">{t('studio.promotions.into')}</label>
            <select id={`${id}-into`} value={into.id} disabled={busy} onChange={(event) => navigateShell(bringPath(orgSlug, projectId, { into: event.target.value }), { replace: true })} className={SELECT} data-into="">
              {others.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          </p>
        )}
        {error !== null && <Problem error={error} onRetry={again} reading={reading} />}
        {!look && error === null && <LoadingRows label={t('studio.promotions.reading')} />}
        {look && look.files.total === 0 && look.open === 0 && <p className="text-label" data-nothing-to-bring="">{t('studio.promotions.nothing', { source: here.name, target: into.name })}</p>}
        {look && (look.files.total > 0 || look.open > 0) && (
          <>
            <What
              look={look} compared={compared} titles={around.titles} orgSlug={orgSlug} projectId={projectId} lookPath={go}
              both={<BothRow open={look.open} decided={look.decided} places={fewPlaces(look.conflicts, around)} disabled={busy} onThrough={(isAgain) => void goThrough(isAgain)} />}
              yes={look.needs.step?.kind !== 'skips' && <Row name="yes" label={t('studio.promotions.yes.label')}>
                <span className="flex min-w-0 flex-col gap-0.5" data-yes={yes ? 'needed' : 'none'}>
                  <span className="wrap-anywhere">{yes ? yesWords(t, yes) : t(look.target.protected ? 'studio.promotions.yes.you' : 'studio.promotions.yes.none')}</span>
                  {yes && whyYes(t, yes).map((words) => <span key={words} className="text-secondary">{words}</span>)}
                </span>
              </Row>}
            />
            {!rights && (
              <div className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor={`${id}-message`} className="text-label-sm font-medium">{t('studio.promotions.message')}</label>
                <textarea id={`${id}-message`} dir="auto" rows={2} maxLength={L.message} value={message} disabled={busy} onChange={(event) => change({ message: event.target.value })} className={TEXTAREA} data-bring-message="" />
              </div>
            )}
            {problem && !problem.silent && <div data-bring-refused={problem.key}><RequestError problem={problem} /></div>}
            {rights
              ? <p className="text-label-sm text-secondary" data-no-right="">{t('studio.promotions.noRight')}</p>
              : (
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                  <PrimaryButton type="button" onClick={() => void submit()} disabled={busy || why !== null} aria-describedby={`${id}-why`} data-bring-it="">
                    {t(busy ? 'studio.promotions.go.busy' : way === 'pull_request' ? 'studio.promotions.go.request' : yes ? 'studio.promotions.go.ask' : 'studio.promotions.go.direct')}
                  </PrimaryButton>
                  <SaidHere><p id={`${id}-why`} className="text-label-sm text-secondary wrap-anywhere" data-why="">{why ?? t(way === 'pull_request' ? 'studio.promotions.go.requestAbout' : yes ? 'studio.promotions.go.askAbout' : 'studio.promotions.go.directAbout', { target: into.name })}</p></SaidHere>
                </div>
              )}
          </>
        )}
      </section>
      {through && <GoThrough conflicts={through.conflicts} total={through.total} names={names} around={around} files={files} decisions={decisions} textsOf={textsOf} onDecide={(next) => change({ decisions: next })} onClose={() => setThrough(null)} />}
      {look && renderBelow((shown) => <Look client={client} params={params} orgSlug={orgSlug} at={{ into: into.id }} form={shown} query={query} look={look} compared={compared} body={asked} titles={around.titles} />)}
    </>
  )
}
