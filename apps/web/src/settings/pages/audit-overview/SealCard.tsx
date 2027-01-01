/** Whether the audit log is whole, and until when (SEE-6): the last check of its hash chain, and a new one for whoever asks. */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, CircleDashed, ShieldAlert, ShieldCheck } from 'lucide-react'
import { sealWords } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { codeOf } from '../../../shell/errors'
import { platform } from '../../../shell/platform'
import { LoadFailed } from '../../components/LoadFailed'
import { SettingsCard } from '../../components/SettingsCard'
import { SettingsTableSkeleton } from '../../components/SettingsLoading'
import { useLoaded } from '../../components/use-loaded'
import { settingsProblem } from '../../settings-errors'
import { useKept } from './use-kept'
import { auditText, KEY, momentWords } from './words'

const TONES = { whole: 'bg-success-tint text-success', broken: 'bg-destructive-tint text-destructive', unknown: 'bg-sunken text-foreground/80' } as const
const ICONS = { whole: CircleCheck, broken: ShieldAlert, unknown: CircleDashed } as const
/** While a check is at work, the page asks how far it is. */
const EVERY_MS = 2000

export function SealCard({ orgId, onOpenList }: { orgId: string; onOpenList(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const loaded = useLoaded(orgId, () => platform.call('audit.seal', { params: { orgId } }))
  const { data, error } = useKept(loaded.state)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const waits = data?.waits !== null && data !== null
  const { refresh, set } = loaded
  useEffect(() => {
    if (!waits) return
    const timer = setInterval(refresh, EVERY_MS)
    return () => clearInterval(timer)
  }, [waits, refresh])
  const prove = () => {
    if (busy || waits) return
    setBusy(true)
    setProblem(null)
    platform.call('audit.seal.prove', { params: { orgId } }).then(set, (caught: unknown) => {
      const { key, values, silent } = settingsProblem(caught)
      if (!silent) setProblem(codeOf(caught) === 'rate_limited' ? t(`${KEY}.seal.tooOften`) : codeOf(caught) === 'forbidden' ? t(key, values) : t(`${KEY}.seal.proveFailed`))
    }).finally(() => setBusy(false))
  }
  const words = data && sealWords(data, { t: auditText(t), number: formatNumber, moment: momentWords })
  const Icon = words ? ICONS[words.tone] : CircleDashed
  return (
    <SettingsCard icon={ShieldCheck} id={id} title={t(`${KEY}.seal.title`)} subtitle={t(`${KEY}.seal.intro`)}>
      {error !== null && <LoadFailed error={error} onRetry={loaded.reload} name="audit-seal" />}
      {data === null && error === null && <SettingsTableSkeleton />}
      {words && (
        <div className="flex min-w-0 flex-col items-start gap-2 text-label-sm" data-audit-seal={words.tone}>
          <p className={`inline-flex min-w-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 font-medium ${TONES[words.tone]}`} data-seal-headline=""><Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />{words.headline}</p>
          {words.lines.map((line) => <p key={line} className="min-w-0 wrap-anywhere">{line}</p>)}
        </div>
      )}
      <p role="status" className="text-label-sm text-secondary empty:hidden" data-seal-waits={waits ? '' : undefined}>{waits ? t(`${KEY}.seal.proving`) : data?.isStopped ? t(`${KEY}.seal.stopped`) : ''}</p>
      {problem && <Notice>{problem}</Notice>}
      <div className="flex min-w-0 flex-wrap gap-2">
        <SecondaryButton onClick={prove} aria-disabled={busy || waits || data === null} data-seal-prove="">{t(`${KEY}.seal.prove`)}</SecondaryButton>
        <SecondaryButton onClick={onOpenList} data-seal-list="">{t(`${KEY}.seal.openList`)}</SecondaryButton>
      </div>
    </SettingsCard>
  )
}
