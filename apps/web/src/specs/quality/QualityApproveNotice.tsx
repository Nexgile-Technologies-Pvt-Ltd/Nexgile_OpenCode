/**
 * What the Approve dialog says about the quality targets of requirements (SCP-5): how many there are, which of them
 * nothing proves yet, and what the document calls not relevant, each with its reason: whoever approves agrees to that
 * too. Nothing for requirements without a word about quality targets, and it never keeps anyone from approving.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { qualityTargetsOf, type QualityNotRelevant, type QualityTarget } from '@nexgile/spec-model/quality-targets'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { qualityTargetsOn } from './open-state'
import { testedCriteria } from './tested'

export interface QualityApproval {
  targets: number
  /** Null: whether a test case proves them could not be read. */
  unproven: readonly Pick<QualityTarget, 'criterionId' | 'name'>[] | null
  notRelevant: readonly Pick<QualityNotRelevant, 'name' | 'reason'>[]
}

/** What the requirements say, read when the dialog opens; null: nothing, or they could not be read (the dialog asks nothing more of them). */
export async function readQualityApproval(client: Pick<SpecsClient, 'call'>, orgId: string, documentId: string): Promise<QualityApproval | null> {
  const doc = await client.call('specs.document.get', { params: { orgId, documentId } })
  const says = qualityTargetsOf(doc.markdown)
  if (says.targets.length === 0 && says.notRelevant.length === 0) return null
  const open = says.targets.filter((t) => !t.measuredBy)
  const tested = open.length > 0 && doc.specId ? await testedCriteria(client, { orgId, projectId: doc.projectId, specId: doc.specId }) : []
  return {
    targets: says.targets.length,
    unproven: tested === null ? null : open.filter((t) => !tested.includes(t.criterionId)).map(({ criterionId, name }) => ({ criterionId, name })),
    notRelevant: says.notRelevant.map(({ name, reason }) => ({ name, reason })),
  }
}

export function QualityApproveView({ value }: { value: QualityApproval }) {
  const { t } = useTranslation()
  const { targets, unproven, notRelevant } = value
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" data-approve-quality={targets}>
      <p>{t('specs.quality.approve.targets', { count: targets })}</p>
      {unproven && unproven.length > 0 && (
        <div data-approve-unproven={unproven.length}>
          <p>{t('specs.quality.approve.unproven', { count: unproven.length })}</p>
          <ul className="ms-4 list-disc">
            {unproven.map((u) => <li key={u.criterionId} className="wrap-anywhere">{u.criterionId} {u.name}</li>)}
          </ul>
        </div>
      )}
      {notRelevant.length > 0 && (
        <div data-approve-not-relevant={notRelevant.length}>
          <p>{t('specs.quality.approve.notRelevant', { count: notRelevant.length })}</p>
          <ul className="ms-4 list-disc">
            {notRelevant.map((n, i) => <li key={`${i}:${n.name}`} className="wrap-anywhere"><span className="font-medium">{`${n.name}:`}</span> {n.reason || t('specs.quality.approve.noReason')}</li>)}
          </ul>
        </div>
      )}
    </div>
  )
}

export function QualityApproveNotice({ client, orgId, documentId, on = qualityTargetsOn }: { client: Pick<SpecsClient, 'call'>; orgId: string; documentId: string; on?: (orgId: string) => boolean }) {
  const [value, setValue] = useState<QualityApproval | null>(null)
  const shown = on(orgId)
  useEffect(() => {
    if (!shown) return
    let live = true
    readQualityApproval(client, orgId, documentId).then(
      (read) => live && setValue(read),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [client, documentId, orgId, shown])
  return shown && value ? <QualityApproveView value={value} /> : null
}
