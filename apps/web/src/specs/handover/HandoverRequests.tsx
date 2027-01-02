/**
 * Connections somebody asks the person to look after (SGN-9): they work with the rights of whoever looks after them, so
 * nobody gets one without saying yes. Shown on the organisation's Members page, where the notice leads, while there is
 * a question; an answer takes it away for everybody who asked.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { HandoverRequest } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { focusPlace } from '../../settings/components/focus-place'
import { ProblemNotice } from '../../settings/components/ProblemNotice'
import type { SettingsProblem } from '../../settings/settings-errors'
import { useLoaded } from '../../settings/components/use-loaded'
import { formatDate } from '../../settings/format'
import { useFlag } from '../../shell/flags'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { connectionKey, HANDOVER_FLAG, handoverProblem, KIND_KEYS } from './model'

export function useHandoverRequests(client: SpecsClient, orgId: string): { items: readonly HandoverRequest[]; error: unknown; refresh(): void } {
  const on = useFlag(HANDOVER_FLAG, orgId)
  const { state, refresh } = useLoaded(`handover-requests:${orgId}:${on}`, async (): Promise<HandoverRequest[]> => (on ? (await client.call('handover.requests.list', { params: { orgId } })).items : []))
  return { items: state.status === 'ready' ? state.data : [], error: state.status === 'error' ? state.error : null, refresh }
}

export function HandoverRequestsList({ client, orgId, items, onAnswered }: { client: SpecsClient; orgId: string; items: readonly HandoverRequest[]; onAnswered(request: HandoverRequest, accepted: boolean): void }) {
  const { t, i18n } = useTranslation()
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const running = useRef(false)

  async function answer(request: HandoverRequest, accept: boolean) {
    if (running.current) return
    running.current = true
    // the question goes away with its answer
    const pressed = focusPlace(document.activeElement)
    setBusy(request.id)
    setProblem(null)
    try {
      await client.call('handover.requests.answer', { params: { orgId, requestId: request.id }, body: { accept } })
      onAnswered(request, accept)
      pressed.restore()
    } catch (error) {
      setProblem(handoverProblem(error))
    } finally {
      running.current = false
      setBusy(null)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border" data-handover-requests="">
        {items.map((request) => {
          const title = request.title ?? t(KIND_KEYS[request.kind], { count: 1 })
          const leadsTo = request.kind === 'connection' ? connectionKey(request.ref ?? null) : null
          const spoken = leadsTo ? `${title}, ${t(leadsTo)}` : title
          return (
            <li key={request.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2 first:pt-0 last:pb-0" data-handover-request={request.id}>
              <span className="min-w-0 flex-1 basis-48 text-label-sm wrap-anywhere">
                <span className="block">
                  <span className="font-medium" dir="auto">{title}</span>
                  {leadsTo && <span className="text-foreground/70"> · {t(leadsTo)}</span>}
                </span>
                <span className="text-foreground/70">
                  {t('specs.handover.requests.asked', {
                    by: request.by?.name ?? t('specs.handover.somebody'),
                    from: request.from?.name ?? t('specs.handover.somebody'),
                    date: formatDate(request.at, i18n.language || 'en') ?? '',
                  })}
                </span>
              </span>
              <span className="flex flex-wrap gap-2">
                <PrimaryButton disabled={busy !== null} aria-disabled={busy !== null} onClick={() => void answer(request, true)} aria-label={t('specs.handover.requests.acceptOf', { title: spoken })}>{t('specs.handover.requests.accept')}</PrimaryButton>
                <SecondaryButton disabled={busy !== null} aria-disabled={busy !== null} onClick={() => void answer(request, false)} aria-label={t('specs.handover.requests.declineOf', { title: spoken })}>{t('specs.handover.requests.decline')}</SecondaryButton>
              </span>
            </li>
          )
        })}
      </ul>
      {problem && <ProblemNotice problem={problem} />}
    </div>
  )
}
