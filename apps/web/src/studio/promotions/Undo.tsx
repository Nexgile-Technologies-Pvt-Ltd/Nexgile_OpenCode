/** Brings back what came into a branch (BLD-9): a new version that says again what the branch said before. What others changed since then stays, and a place that somebody changed later is asked about. */
import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { STUDIO_PROMOTION_LIMITS as L, type StudioPromotion, type StudioPromotionConflict, type StudioPromotionDecision } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ShellLink } from '../../shell/ShellLink'
import { comparisonPath } from '../changes/comparison'
import { LINK, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { usePress, type ProblemOf } from '../meanwhile'
import { useOnce } from '../once'
import { useUnsentText } from '../unsent'
import { TEXTAREA } from './Bring'
import type { Around } from './decide'
import { GoThrough } from './GoThrough'
import type { Params } from './use-look'
import { promotionProblem, refusalOf } from './words'

export interface UndoProps {
  client: StudioClient
  params: Params
  orgSlug: string
  promotion: StudioPromotion
  /** The newest version of the branch from which it goes. */
  newest: number
  around: Around
  files: PackageFiles
  host: string
  onClose(): void
  onDone(promotion: StudioPromotion): void
}

export function Undo({ client, params, orgSlug, promotion, newest, around, files, host, onClose, onDone }: UndoProps) {
  const { t } = useTranslation()
  const id = useId()
  const { target, source, ended } = promotion
  const [message, setMessage] = useUnsentText(`undo.${promotion.id}`)
  const [seen, setSeen] = useState(newest)
  const [decisions, setDecisions] = useState<StudioPromotionDecision[]>([])
  const [open, setOpen] = useState<{ conflicts: StudioPromotionConflict[]; total: number } | null>(null)
  const [isThrough, setThrough] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<unknown>(null)
  const once = useOnce()
  const problemOf = useCallback<ProblemOf>((_, caught) => promotionProblem(t, caught, host), [t, host])
  const press = usePress(problemOf)
  const names = useMemo(() => ({ theirs: t('studio.promotions.undo.now', { name: target.name }), mine: t('studio.promotions.undo.before', { name: target.name }) }), [t, target.name])
  const submit = async () => {
    if (busy) return
    const now = press()
    setBusy(true)
    setFailed(null)
    try {
      const body = { target: seen, message, decisions }
      const undone = await once(body, (idempotencyKey) => client.call('studio.promotions.undo', { params: { ...params, promotionId: promotion.id }, body }, { idempotencyKey }))
      setMessage('')
      onDone(undone)
    } catch (caught) {
      const refusal = refusalOf(caught)
      if (refusal?.reason === 'both_changed') setOpen({ conflicts: refusal.conflicts ?? [], total: refusal.open ?? 0 })
      if (refusal?.reason === 'newer_version' && refusal.branch) setSeen(refusal.branch.version)
      setFailed(caught)
      setBusy(false)
      now.failed(caught)
    }
  }
  const left = open ? open.conflicts.filter((conflict) => !decisions.some((one) => one.seen === conflict.seen)).length : 0
  // the question itself says what is wrong
  const problem = failed === null || refusalOf(failed)?.reason === 'both_changed' ? null : promotionProblem(t, failed, host)
  if (isThrough && open) return <GoThrough conflicts={open.conflicts} total={open.total} names={names} around={around} files={files} decisions={decisions} textsOf={null} onDecide={setDecisions} onClose={() => setThrough(false)} />
  return (
    <SettingsDialog
      name="undo-promotion" title={t('studio.promotions.undo.title', { source: source.name, target: target.name })} wide busy={busy} onClose={onClose} onSubmit={() => void submit()}
      description={<><p>{t('studio.promotions.undo.about', { target: target.name, time: ended ? formatDateTime(ended.at) : '' })}</p>{target.id && target.before !== null && target.version !== null && <p><ShellLink href={comparisonPath(orgSlug, target.id, { from: target.before, to: target.version })} className={LINK}>{t('studio.promotions.undo.what')}</ShellLink></p>}</>}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || left > 0} data-undo-now="">{t(busy ? 'studio.promotions.undo.busy' : 'studio.promotions.undo.button')}</PrimaryButton></>}
    >
      <SaidHere>
        {open && (
          <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-border bg-sunken px-3 py-2 text-label-sm" data-undo-both={left}>
            <p className="min-w-0 flex-1 basis-60">{left > 0 ? t('studio.promotions.undo.both', { count: left, number: formatNumber(left) }) : t('studio.promotions.undo.decided')}</p>
            <SecondaryButton onClick={() => setThrough(true)} data-go-through="">{left > 0 ? t('studio.promotions.both.go', { count: left, number: formatNumber(left) }) : t('studio.promotions.both.again')}</SecondaryButton>
          </div>
        )}
      </SaidHere>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-message`} className="text-label-sm font-medium">{t('studio.promotions.undo.message')}</label>
        <textarea id={`${id}-message`} dir="auto" rows={2} maxLength={L.message} value={message} disabled={busy} onChange={(event) => setMessage(event.target.value)} className={TEXTAREA} data-undo-message="" />
      </div>
      {problem && !problem.silent && <div data-undo-refused={problem.key}><RequestError problem={problem} /></div>}
    </SettingsDialog>
  )
}
