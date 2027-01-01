/** One that waits for a yes or for its merge, or that ended (BLD-9): what it changes, who said what, what it still needs, and what the person may do with it. The page looks again by itself. */
import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Undo2 } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_PROMOTION_LIMITS as L, type StudioPromotion, type StudioPromotionDecision, type StudioPromotionDetails, type StudioPromotionLook } from '@nexgile/platform-client'
import { useDrawnEachMinute } from '../../shell/use-now'
import { formatDateTime, formatNumber, formatRelative } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { LoadingRows } from '../../shell/LoadingState'
import { statusOf } from '../../shell/errors'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { comparisonPath, type Form } from '../changes/comparison'
import { LINK, Problem, SaidHere } from '../changes/parts'
import { CARD } from '../layout'
import { usePress, type ProblemOf } from '../meanwhile'
import { useOnce } from '../once'
import { useKeptFresh } from '../tests/use-kept'
import { useUnsentText } from '../unsent'
import { whoWords } from '../who'
import { AtHost } from './AtHost'
import { BothRow, fewPlaces, PanelHead, TEXTAREA } from './Bring'
import { placeOf } from './decide'
import { GoThrough } from './GoThrough'
import { Look } from './Look'
import type { PanelProps } from './Panel'
import { Undo } from './Undo'
import { useBody, useCompared, useHeld, useLook, useTextsOf } from './use-look'
import { Row, What } from './What'
import { BADGE, bringPath, endedAtHost, promotionProblem, refusalOf, REQUEST_PROBLEMS, standingOf, STANDINGS, whyYes, yesWords } from './words'

/** While a pull request is made or taken in, and while it only waits for people. */
const SOON_MS = 4_000
const LATER_MS = 12_000
const NOTHING: StudioPromotionDecision[] = []

export function One({ id, ...props }: PanelProps & { id: string }) {
  useDrawnEachMinute()
  const { client, params, orgSlug, here, list, onDone } = props
  const { t } = useTranslation()
  const read = useCallback((signal: AbortSignal) => client.call('studio.promotions.get', { params: { ...params, promotionId: id } }, { signal }), [client, params, id])
  const { value: details, error, again, reading } = useKeptFresh(read)
  const p = details?.promotion
  const waits = p?.state === 'asked' || p?.state === 'open'
  const isSoon = waits && p.request !== null && p.request.at !== 'open' && !p.request.problem
  useEffect(() => {
    if (reading || !waits) return
    const timer = setTimeout(() => { if (document.visibilityState === 'visible') again() }, isSoon ? SOON_MS : LATER_MS)
    return () => clearTimeout(timer)
  }, [reading, waits, isSoon, again, details])
  // it came in while somebody looked: the list of the branches says something else now
  const state = p?.state
  const [was, setWas] = useState<typeof state>(undefined)
  useEffect(() => {
    if (state === undefined || state === was) return
    setWas(state)
    if (was !== undefined && state === 'done') onDone(t('studio.promotions.done.brought', { source: p!.source.name, target: p!.target.name, version: p!.target.version }), id)
  }, [state, was, onDone, p, id, t])
  if (!details || !p) {
    return (
      <section className={CARD} data-one={id}>
        <PanelHead title={t('studio.promotions.one')} orgSlug={orgSlug} projectId={params.projectId} />
        {error === null ? <LoadingRows label={t('studio.promotions.reading')} /> : statusOf(error) === 404 ? <Notice>{t('studio.promotions.notThere')}</Notice> : <Problem error={error} onRetry={again} reading={reading} />}
      </section>
    )
  }
  const standing = standingOf(p)
  const { label, look } = STANDINGS[standing]
  return (
    <>
      <section className={CARD} aria-label={t('studio.promotions.title', { source: p.source.name, target: p.target.name })} data-one={id} data-state={standing} data-ready="">
        <PanelHead title={t('studio.promotions.title', { source: p.source.name, target: p.target.name })} orgSlug={orgSlug} projectId={params.projectId} />
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm" role="status"><span className={`${BADGE} ${look}`}>{t(label)}</span><span dir="auto" className="min-w-0 text-secondary wrap-anywhere">{t('studio.promotions.askedBy', { name: whoWords(t, p.asked.by, t('studio.releases.somebody')), when: formatRelative(p.asked.at), version: p.source.version })} · {formatDateTime(p.asked.at)}</span></p>
        {p.message && <p dir="auto" className="text-label whitespace-pre-line wrap-anywhere" data-message="">{written(p.message)}</p>}
        {error !== null && <Problem error={error} onRetry={again} reading={reading} />}
        {waits ? <Waits {...props} details={details} again={again} /> : <Ended {...props} details={details} here={here} again={again} newest={list.branches.find((branch) => branch.id === p.target.id)?.version ?? null} />}
      </section>
      {waits && <WholeLook {...props} promotion={p} />}
    </>
  )
}

/** Who said yes or no, with their words. */
function Answers({ answers }: Pick<StudioPromotion, 'answers'>) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-1.5">
      {answers.map(({ by, said, note, at }) => (
        <li key={by.id} dir="auto" className="min-w-0 wrap-anywhere" data-answer={said}>
          {t(said === 'yes' ? 'studio.promotions.answer.saidYes' : 'studio.promotions.answer.saidNo', { name: whoWords(t, by, t('studio.releases.somebody')), when: formatRelative(at) })} <span className="text-secondary">{formatDateTime(at)}</span>
          {note && <span className="block text-secondary">“{written(note)}”</span>}
        </li>
      ))}
    </ul>
  )
}

const sourceParams = (orgId: string, p: StudioPromotion, projectId: string) => ({ orgId, projectId: p.source.id ?? projectId })
/** What it changes, with the decisions that stand in it. `needs`: what it still needs. After a yes, or when the tests are green, the look says something else too. */
function useOwnLook({ client, params, list }: PanelProps, p: StudioPromotion, needs: StudioPromotionDetails['needs'] = null) {
  const own = useMemo(() => sourceParams(params.orgId, p, params.projectId), [params, p.source.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const body = useBody({ into: p.target.id ?? '', version: p.source.version, waiting: p.id, decisions: NOTHING })
  const isThere = p.source.id !== null && p.target.id !== null
  const news = `${list.branches.find((branch) => branch.id === p.target.id)?.version ?? ''} ${p.decided}`
  const looked = useLook(client, own, isThere ? body : null, `${news} ${JSON.stringify(needs)}`)
  const compared = useCompared(client, own, isThere ? body : null, news)
  return { own, body, looked, compared, isThere, news }
}
function WholeLook({ promotion: p, ...props }: PanelProps & { promotion: StudioPromotion }) {
  // its own reading, and only while the address asks for it
  return props.renderBelow((form) => <Whole {...props} promotion={p} form={form} />)
}
function Whole({ promotion: p, form, ...props }: PanelProps & { promotion: StudioPromotion; form: Form }) {
  const { client, params, orgSlug, query, around } = props
  const { body, own, looked, compared } = useOwnLook(props, p)
  const { t } = useTranslation()
  if (looked.error !== null && !looked.value) return <section className={CARD}><Problem error={looked.error} onRetry={looked.again} /></section>
  if (!looked.value) return <section className={CARD}><LoadingRows label={t('studio.changes.reading')} /></section>
  // the addresses belong to the page that is open, the words to the branch that comes
  return <Look client={client} params={own} orgSlug={orgSlug} at={{ bring: p.id }} form={form} query={query} look={looked.value} compared={compared} body={body} titles={around.titles} page={params.projectId} />
}

function Waits({ details, again, ...props }: PanelProps & { details: StudioPromotionDetails; again(): void }) {
  const { client, params, orgSlug, around, host, onDone } = props
  const { t } = useTranslation()
  const id = useId()
  const { promotion: p, needs, stale, may } = details
  const { own, looked: { value: look, error: lookError, again: lookAgain, reading }, compared, isThere } = useOwnLook(props, p, needs)
  const [note, setNote] = useUnsentText(`answer.${p.id}`)
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const [isWithdrawing, setWithdrawing] = useState(false)
  const once = useOnce()
  const problemOf = useCallback<ProblemOf>((_, caught) => promotionProblem(t, caught, host), [t, host])
  const press = usePress(problemOf)
  const at = { ...params, promotionId: p.id }
  const answer = async (said: 'yes' | 'no') => {
    if (busy || !look) return
    const now = press()
    setBusy(said)
    setFailed(null)
    try {
      const body = said === 'yes' ? { said, note, target: look.target.version } as const : { said, note } as const
      const next = await once(body, (idempotencyKey) => client.call('studio.promotions.answer', { params: at, body }, { idempotencyKey }))
      setNote('')
      // whoever says yes to the last thing that it waited for has brought it in, and the page says that by itself
      if (next.state !== 'done') onDone(t(said === 'yes' ? 'studio.promotions.done.yes' : 'studio.promotions.done.no'), p.id)
    } catch (caught) {
      setFailed(caught)
      now.failed(caught)
      if (refusalOf(caught)) lookAgain()
    }
    setBusy(null)
    again()
  }
  const { request } = p
  const problem = failed === null ? null : promotionProblem(t, failed, host)
  const yes = needs?.yes ?? null
  const lookPath = (form: Form) => bringPath(orgSlug, params.projectId, { bring: p.id, show: form })
  const chosen = look?.chosen ?? []
  return (
    <>
      <SaidHere>
        {request && (
          <div className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-request-at={request.at}>
            {request.at === 'making' && !request.problem && <p>{t(request.number === null ? 'studio.promotions.request.making' : 'studio.promotions.request.renewing', { host })}</p>}
            {request.at === 'merged' && !request.problem && <p>{t(yes ? 'studio.promotions.request.mergedWaits' : 'studio.promotions.request.merged', { target: p.target.name })}</p>}
            {request.changedThere && <p>{t('studio.promotions.request.changedThere')}</p>}
            {request.problem && (
              <Notice>
                <p data-request-problem={request.problem.code}>{t(REQUEST_PROBLEMS[request.problem.code], { host, target: p.target.name })}</p>
                {request.problem.said && <p dir="auto" className="wrap-anywhere">{t('studio.promotions.request.said', { host, words: written(request.problem.said) })}</p>}
                {request.problem.files.length > 0 && <ul role="list" className="ms-4 list-disc">{request.problem.files.map(({ path, line }) => <li key={`${path} ${line}`} dir="ltr" className="font-mono wrap-anywhere">{t('studio.canvas.place', { file: path, line })}</li>)}</ul>}
              </Notice>
            )}
          </div>
        )}
      </SaidHere>
      {!isThere && <Notice>{t('studio.promotions.branchGone')}</Notice>}
      {isThere && lookError !== null && <Problem error={lookError} onRetry={lookAgain} reading={reading} />}
      {isThere && !look && lookError === null && <LoadingRows label={t('studio.promotions.reading')} />}
      {look && (
        <What
          look={look} compared={compared} titles={around.titles} orgSlug={orgSlug} projectId={own.projectId} lookPath={lookPath}
          both={(p.decided > 0 || look.open > 0) && (
            <Row name="both" label={t('studio.promotions.both.label')}>
              <span className="flex min-w-0 flex-col gap-0.5" data-decided={look.decided} data-open={look.open}>
                {look.open > 0 && <span>{t('studio.promotions.both.open', { count: look.open, number: formatNumber(look.open) })}</span>}
                {chosen.map((one, index) => <span key={index} dir="auto" className="wrap-anywhere">{t('studio.promotions.both.chosen', { place: placeOf(one, around).join(' › '), name: one.take === 'theirs' ? p.target.name : p.source.name })}</span>)}
                {look.decided > chosen.length && <span>{t('studio.git.others.more', { count: look.decided - chosen.length, number: formatNumber(look.decided - chosen.length) })}</span>}
              </span>
            </Row>
          )}
          yes={<Row name="yes" label={t('studio.promotions.yes.label')}>
            <span className="flex min-w-0 flex-col gap-1" data-yes={yes ? 'needed' : 'none'}>
              <span className="wrap-anywhere">{yes ? yesWords(t, yes) : t(p.answers.some(({ said }) => said === 'yes') ? 'studio.promotions.yes.said' : 'studio.promotions.yes.none')}</span>
              {yes && whyYes(t, yes).map((words) => <span key={words} className="text-secondary">{words}</span>)}
            </span>
          </Row>}
        />
      )}
      {p.answers.length > 0 && <div className="border-t border-border pt-2.5 text-label-sm"><Answers answers={p.answers} /></div>}
      {stale && may.renew && <Renew {...props} promotion={p} stale={stale} onRenewed={(next) => { onDone(t('studio.promotions.done.renewed', { version: next.source.version }), p.id); again() }} />}
      {stale && !may.renew && <p className="text-label-sm text-secondary" data-stale={stale}>{t(stale === 'source' ? 'studio.promotions.stale.source' : 'studio.promotions.stale.conflicts', { source: p.source.name })}</p>}
      {request?.number != null && <AtHost client={client} params={params} promotion={p} host={host} mayMerge={may.merge} onMerged={(said) => { onDone(said, p.id); again() }} />}
      {may.answer && (
        <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-3" data-answer-it="">
          <label htmlFor={`${id}-note`} className="text-label-sm font-medium">{t('studio.promotions.answer.note')}</label>
          <textarea id={`${id}-note`} dir="auto" rows={2} maxLength={L.note} value={note} disabled={busy !== null} onChange={(event) => setNote(event.target.value)} className={TEXTAREA} data-answer-note="" />
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <PrimaryButton type="button" disabled={busy !== null || !may.yes || !look} onClick={() => void answer('yes')} data-say="yes">{t(busy === 'yes' ? 'studio.promotions.answer.busy' : 'studio.promotions.answer.yes')}</PrimaryButton>
            <SecondaryButton disabled={busy !== null || !look} onClick={() => void answer('no')} data-say="no">{t('studio.promotions.answer.no')}</SecondaryButton>
            {!may.yes && <p className="min-w-0 flex-1 basis-40 text-label-sm text-secondary" data-no-yes="">{t(yes === null ? 'studio.promotions.answer.notNeeded' : yes.because.includes('second') ? 'studio.promotions.answer.notSecond' : 'studio.promotions.answer.notNow')}</p>}
          </div>
        </div>
      )}
      {problem && !problem.silent && <div data-answer-refused={problem.key}><RequestError problem={problem} /></div>}
      {may.withdraw && <p><SecondaryButton onClick={() => setWithdrawing(true)} disabled={busy !== null} data-withdraw="">{t('studio.promotions.withdraw.button')}</SecondaryButton></p>}
      {isWithdrawing && (
        <ConfirmDialog
          name="withdraw-promotion" title={t('studio.promotions.withdraw.title', { source: p.source.name, target: p.target.name })} description={<p>{t(p.way === 'pull_request' ? 'studio.promotions.withdraw.aboutRequest' : 'studio.promotions.withdraw.about')}</p>}
          confirmLabel={t('studio.promotions.withdraw.button')} busyLabel={t('studio.promotions.withdraw.busy')} describe={(caught) => promotionProblem(t, caught, host)} onClose={() => setWithdrawing(false)}
          onConfirm={async () => {
            await press().watch(once({ withdraw: p.id }, (idempotencyKey) => client.call('studio.promotions.withdraw', { params: at }, { idempotencyKey })))
            setWithdrawing(false)
            onDone(t('studio.promotions.done.withdrawn'), p.id)
            again()
          }}
        />
      )}
    </>
  )
}

/** The branch has something newer, or the two changed the same place since it was asked for. It goes on with the newest version, when a person has decided about what both changed. */
function Renew({ promotion: p, stale, onRenewed, ...props }: PanelProps & { promotion: StudioPromotion; stale: 'source' | 'conflicts'; onRenewed(next: StudioPromotion): void }) {
  const { client, params, around, files, host, list } = props
  const { t } = useTranslation()
  const [decisions, setDecisions] = useState<StudioPromotionDecision[]>([])
  const own = useMemo(() => sourceParams(params.orgId, p, params.projectId), [params, p.source.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const body = useBody({ into: p.target.id ?? '', waiting: p.id, decisions })
  const versionOf = (id: string | null) => list.branches.find((branch) => branch.id === id)?.version ?? ''
  const [through, setThrough] = useState<{ conflicts: StudioPromotionLook['conflicts']; total: number } | null>(null)
  const { value: look, error, again } = useLook(client, own, useHeld(body, through !== null), `${versionOf(p.source.id)} ${versionOf(p.target.id)}`)
  const textsOf = useTextsOf(client, own, body)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<unknown>(null)
  const once = useOnce()
  const problemOf = useCallback<ProblemOf>((_, caught) => promotionProblem(t, caught, host), [t, host])
  const press = usePress(problemOf)
  const submit = async () => {
    if (busy || !look) return
    const now = press()
    setBusy(true)
    setFailed(null)
    try {
      const what = { version: look.source.version, target: look.target.version, decisions }
      onRenewed(await once(what, (idempotencyKey) => client.call('studio.promotions.renew', { params: { ...params, promotionId: p.id }, body: what }, { idempotencyKey })))
    } catch (caught) {
      setFailed(caught)
      now.failed(caught)
      if (refusalOf(caught)) again()
    }
    setBusy(false)
  }
  const problem = failed === null ? null : promotionProblem(t, failed, host)
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-sunken px-3 py-2.5 text-label-sm" data-stale={stale}>
      <p className="wrap-anywhere">{t(stale === 'source' ? 'studio.promotions.stale.source' : 'studio.promotions.stale.conflicts', { source: p.source.name })} {p.answers.some(({ said }) => said === 'yes') && t('studio.promotions.stale.yesGoes')}</p>
      {error !== null && !look && <Problem error={error} onRetry={again} />}
      {look && look.open + decisions.length > 0 && <dl className="m-0"><BothRow open={look.open} decided={look.decided} places={fewPlaces(look.conflicts, around)} disabled={busy} onThrough={() => setThrough({ conflicts: look.conflicts, total: look.open })} /></dl>}
      <p><PrimaryButton type="button" disabled={busy || !look || look.open > 0} onClick={() => void submit()} className="min-h-9" data-renew="">{t(busy ? 'studio.promotions.stale.busy' : 'studio.promotions.stale.renew', { version: look?.source.version ?? '' })}</PrimaryButton></p>
      {problem && !problem.silent && <div data-renew-refused={problem.key}><RequestError problem={problem} /></div>}
      {through && <GoThrough conflicts={through.conflicts} total={through.total} names={{ theirs: p.target.name, mine: p.source.name }} around={around} files={files} decisions={decisions} textsOf={textsOf} onDecide={setDecisions} onClose={() => setThrough(null)} />}
    </div>
  )
}

function Ended({ details: { promotion: p, may, first }, again, newest, ...props }: PanelProps & { details: StudioPromotionDetails; again(): void; newest: number | null }) {
  const { client, params, orgSlug, here, around, files, host, onDone } = props
  const { t } = useTranslation()
  // in the address, because the way of the organisation has a button for it too
  const isUndoing = props.query.get('undo') === '1' && may.undo && first.length === 0
  const setUndoing = (next: boolean) => navigateShell(bringPath(orgSlug, params.projectId, { bring: p.id, undo: next ? '1' : null }), { replace: true })
  const { target, ended, undone } = p
  const nobody = t('studio.releases.somebody')
  const line = (label: ReactNode, name: string, children: ReactNode) => <Row name={name} label={label}>{children}</Row>
  return (
    <>
      <dl className="m-0 min-w-0">
        {ended && line(t(p.state === 'done' ? 'studio.promotions.end.came' : 'studio.promotions.end.ended'), 'ended', <span dir="auto" className="wrap-anywhere">{endedAtHost(p) ? t(p.state === 'done' ? 'studio.promotions.end.mergedAt' : 'studio.promotions.end.closedAt', { host, time: formatDateTime(ended.at) }) : t('studio.promotions.end.by', { name: whoWords(t, ended.by, nobody), time: formatDateTime(ended.at) })}</span>)}
        {target.version !== null && line(t('studio.promotions.end.version'), 'version', (
          <>
            <span className="wrap-anywhere">{t('studio.branches.versionOf', { version: target.version, branch: target.name })}</span>
            {target.id && target.before !== null && <ShellLink href={comparisonPath(orgSlug, target.id, { from: target.before, to: target.version })} className={LINK} data-what-came="">{t('studio.promotions.undo.what')}</ShellLink>}
          </>
        ))}
        {p.decided > 0 && line(t('studio.promotions.both.label'), 'both', t('studio.promotions.both.wasDecided', { count: p.decided, number: formatNumber(p.decided) }))}
        {p.request?.url && line(t('studio.promotions.way.request'), 'request', <a href={p.request.url} target="_blank" rel="noreferrer" className={LINK}>{t('studio.promotions.host.title', { number: p.request.number, host })}</a>)}
        {undone && line(t('studio.promotions.history.undone'), 'undone', (
          <>
            <span dir="auto" className="wrap-anywhere">{t('studio.promotions.end.by', { name: whoWords(t, undone.by, nobody), time: formatDateTime(undone.at) })}</span>
            {target.id && <ShellLink href={comparisonPath(orgSlug, target.id, { from: undone.version - 1, to: undone.version })} className={LINK} data-what-went="">{t('studio.branches.versionOf', { version: undone.version, branch: target.name })}</ShellLink>}
          </>
        ))}
      </dl>
      {p.answers.length > 0 && <div className="border-t border-border pt-2.5 text-label-sm"><Answers answers={p.answers} /></div>}
      {first.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-first={first.length}>
          <p>{t('studio.promotions.undo.first', { count: first.length })}</p>
          <ul role="list" className="ms-4 list-disc">{first.map((id, at) => <li key={id}><ShellLink href={bringPath(orgSlug, params.projectId, { bring: id })} className={LINK}>{t('studio.promotions.undo.firstOne', { number: formatNumber(at + 1) })}</ShellLink></li>)}</ul>
        </div>
      )}
      <p className="flex flex-wrap gap-2">
        {may.undo && newest !== null && <SecondaryButton onClick={() => setUndoing(true)} disabled={first.length > 0} data-bring-back=""><Undo2 aria-hidden="true" className="me-1.5 size-4" />{t('studio.promotions.undo.button')}</SecondaryButton>}
        {(p.state === 'closed' || p.state === 'withdrawn' || undone) && p.source.id && p.target.id && p.source.id === here.id && <ShellLink href={bringPath(orgSlug, here.id, { into: p.target.id })} className={`${LINK} inline-flex min-h-9 items-center`} data-bring-again="">{t('studio.promotions.end.again')}</ShellLink>}
      </p>
      {isUndoing && newest !== null && <Undo client={client} params={params} orgSlug={orgSlug} promotion={p} newest={newest} around={around} files={files} host={host} onClose={() => setUndoing(false)} onDone={(next) => { onDone(t('studio.promotions.done.undone', { target: next.target.name, version: next.undone?.version }), p.id); again() }} />}
    </>
  )
}
