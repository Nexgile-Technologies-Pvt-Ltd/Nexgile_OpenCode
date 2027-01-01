/** Back to an earlier version of the company map (CMP-7): what becomes of which entry, why, and then it happens all at once or not at all. */
import { useId, useRef, useState } from 'react'
import { COMPANY_MAP_LIMITS, CompanyMapBackConflict, createIdempotencyKey, type CompanyMapVersionChange, type CompanyMapVersionMark, type CompanyMapWentBack } from '@nexgile/platform-client'
import { useAnswer } from '../../cloud/use-answer'
import { useStep } from '../../cloud/use-step'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { detailsOf, statusOf } from '../../shell/errors'
import { LoadingRows } from '../../shell/LoadingState'
import { entryName } from '../../studio/ontology/entry-words'
import { useMapText } from '../../studio/ontology/map-text'
import { FIELD, LABEL, Problem } from '../../studio/ontology/parts'
import { versionInText } from './words'
import type { VersionsClient } from './use-versions'

const NAMED = 6

export interface BackDialogProps {
  client: VersionsClient
  orgId: string
  to: CompanyMapVersionMark
  /** The version that counts, as the page behind it shows it. */
  now: CompanyMapVersionMark
  /** Only this one goes back. */
  only: Pick<CompanyMapVersionChange, 'kind' | 'id' | 'title'> | null
  onClose(): void
  /** Somebody else was faster: what counts now has to be read again. */
  onOld(): void
  onWent(went: CompanyMapWentBack): void
}

export function BackDialog({ client, orgId, to, now: newest, only, onClose, onOld, onWent }: BackDialogProps) {
  const t = useMapText()
  /** What the person has read here. When another version counts meanwhile, the list does not change below their finger: the platform says no, and then it is read again. */
  const [now, setNow] = useState(newest)
  const [isBehind, setBehind] = useState(false)
  if (isBehind && newest.at !== now.at) { setNow(newest); setBehind(false) }
  const id = useId()
  const [note, setNote] = useState('')
  const { busy, error, run, clear } = useStep()
  const entry = only && `${only.kind}/${only.id}`
  // from what counts now to what counted then: so each entry says what becomes of it
  const { value, isOther, error: notRead, reading, again } = useAnswer(`${orgId} ${now.at} ${to.at} ${entry ?? ''}`, (signal) => client.call('companyMapVersions.changes', { params: { orgId }, query: { from: now.at, to: to.at, limit: NAMED, ...(entry && { entry }) } }, { signal }))
  const shown = isOther ? null : value
  const total = shown ? Object.values(shown.total).reduce((sum, count) => sum + count, 0) : 0
  const name = versionInText(t, to)
  // the same press again after a lost connection is the same one
  const press = useRef<{ of: string; key: string } | null>(null)
  const go = () => {
    const of = `${now.at} ${note}`
    if (press.current?.of !== of) press.current = { of, key: createIdempotencyKey() }
    const { key } = press.current
    run(async () => {
      try {
        onWent(await client.call('companyMapVersions.back', { params: { orgId }, body: { to: to.at, seen: now.at, note: note.trim(), ...(only && { entries: [{ kind: only.kind, id: only.id }] }) } }, { idempotencyKey: key }))
      } catch (refused) {
        // what the platform refused is not asked with the same key again; after a lost line it may have happened
        if ((statusOf(refused) ?? 500) < 500) press.current = null
        if (conflictOf(refused)?.reason === 'changed') { setBehind(true); onOld() }
        throw refused
      }
    })
  }
  return (
    <SettingsDialog
      name="map-back" wide scrollBody busy={busy} onClose={onClose} onSubmit={go}
      title={only ? t('companyMap.goBack.titleOne', { entry: entryName(only), version: name }) : t('companyMap.goBack.title', { version: name })}
      description={<p>{t('companyMap.goBack.about', { version: versionInText(t, now) })}</p>}
      actions={<>
        <SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton>
        <PrimaryButton type="submit" disabled={busy || !shown || total === 0} data-back-now="">{t(busy ? 'companyMap.goBack.busy' : 'companyMap.goBack.do')}</PrimaryButton>
      </>}
    >
      {notRead !== null && <Problem error={notRead} onRetry={again} reading={reading} />}
      {!shown && notRead === null && <LoadingRows label={t('companyMap.loading')} />}
      {shown && total === 0 && <Notice tone="info">{t('companyMap.goBack.same')}</Notice>}
      {shown && total > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border text-label-sm" data-back-changes={total}>
          {shown.entries.map((one) => (
            <li key={`${one.kind}/${one.id}`} className="flex min-w-0 flex-wrap justify-between gap-x-4 px-3 py-2" data-back-becomes={one.became}>
              <span dir="auto" className="min-w-0 font-medium wrap-anywhere">{entryName(one)}</span><span className="text-secondary">{t(`companyMap.goBack.becomes.${one.became}`)}</span>
            </li>
          ))}
          {total > shown.entries.length && <li className="px-3 py-2 text-secondary">{t('companyMap.versions.more', { count: total - shown.entries.length, number: formatNumber(total - shown.entries.length) })}</li>}
        </ul>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-note`} className={LABEL}>{t('companyMap.goBack.note')}</label>
        <textarea id={`${id}-note`} dir="auto" rows={2} maxLength={COMPANY_MAP_LIMITS.note} value={note} disabled={busy} onChange={(event) => { clear(); setNote(event.target.value) }} className={`${FIELD} py-1.5`} />
      </div>
      <Why error={error} />
    </SettingsDialog>
  )
}

const conflictOf = (error: unknown): CompanyMapBackConflict | null => CompanyMapBackConflict.safeParse(detailsOf(error)).data ?? null

/** Why nothing went back. */
function Why({ error }: { error: unknown }) {
  const t = useMapText()
  const conflict = error === null ? null : conflictOf(error)
  if (!conflict) return <Problem error={error} />
  const { reason, entries = [], total = entries.length } = conflict
  return (
    <Notice>
      <span className="flex min-w-0 flex-col gap-1" data-back-refused={reason}>
        <span>{reason === 'changed' || reason === 'some' || reason === 'more' ? t(`companyMap.goBack.refused.${reason}`) : t(`studio.map.refused.${reason}`)}</span>
        {entries.map((one) => <span key={`${one.kind}/${one.id}`} className="wrap-anywhere"><bdi className="font-medium">{entryName(one)}</bdi>: {t(`studio.map.refused.${one.reason}`)}</span>)}
        {total > entries.length && <span>{t('companyMap.versions.more', { count: total - entries.length, number: formatNumber(total - entries.length) })}</span>}
      </span>
    </Notice>
  )
}
