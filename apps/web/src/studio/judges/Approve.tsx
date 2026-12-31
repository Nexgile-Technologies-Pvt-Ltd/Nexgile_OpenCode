/** A version of a judge whose program nobody else has read yet (EVA-5): the program, what is new in it, and the two buttons for whoever may say yes to it. */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_JUDGE_PROGRAM_LIMITS, type StudioJudge, type StudioJudgeMayDecide } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDateTime } from '../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { hunksOf } from '../changes/comparison'
import { Lines } from '../changes/InFiles'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { useStep } from '../release/parts'
import { nameOr } from '../release/words'
import { JudgeFacts, readFile } from './JudgeFacts'
import { Refused } from './parts'
import { judgesProblem } from './words'

/** Why this person sees no buttons. */
const WHY_NOT: Readonly<Record<Exclude<StudioJudgeMayDecide, 'yes'>, string>> = {
  no_right: 'studio.judges.program.approve.noRight', own_work: 'studio.judges.program.approve.ownWork', decided: 'studio.judges.program.approve.decided', overtaken: 'studio.judges.program.approve.overtaken',
}

export function Approve({ client, orgId, shown: { judge, code, waits }, onDecided, onStale }: {
  client: StudioClient
  orgId: string
  shown: StudioJudge & { waits: NonNullable<StudioJudge['waits']> }
  onDecided(decision: 'approve' | 'refuse', version: number): void
  /** Somebody else was faster. */
  onStale(): void
}) {
  const { t } = useTranslation()
  const [reason, setReason] = useState('')
  const [isMissing, setMissing] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep(onStale, judgesProblem)
  const { version, mayDecide, note } = waits
  const read = useMemo(() => readFile(waits.file), [waits])
  // of a newer version, the lines that are other ones than in the version that the projects have
  const before = judge.version < version && judge.state === 'open' && code?.language === waits.code.language ? code.text : null
  const hunks = useMemo(() => (before === null ? null : hunksOf(before, waits.code.text)), [before, waits])
  const decide = (decision: 'approve' | 'refuse') => {
    const said = reason.trim()
    // whoever wrote it has to know what to change
    if (decision === 'refuse' && said === '') return setMissing(true)
    void run(decision, async () => {
      const body = { decision, reason: said }
      await once({ ...body, version }, (idempotencyKey) => client.call('studio.judges.decide', { params: { orgId, judgeId: judge.id, version }, body }, { idempotencyKey }))
      onDecided(decision, version)
    })
  }
  return (
    <section aria-label={t('studio.judges.program.approve.title', { version })} className="flex min-w-0 flex-col gap-3 rounded-lg border border-[color:var(--info-solid)] p-3" data-judge-waits={version}>
      <div className="min-w-0">
        <h4 className="font-medium">{t('studio.judges.program.approve.title', { version })}</h4>
        <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.judges.versions.by', { name: nameOr(t, waits.writtenBy), time: formatDateTime(waits.writtenAt) })} {written(note)}</p>
      </div>
      <p className="text-label-sm">{t(mayDecide === 'yes' ? 'studio.judges.program.approve.about' : WHY_NOT[mayDecide])}</p>
      {read ? <JudgeFacts judge={read} code={hunks ? undefined : waits.code.text} /> : <p>{t('studio.judges.unreadable')}</p>}
      {hunks && (
        <div className="flex min-w-0 flex-col gap-1" data-program-news="">
          <p className="text-label-sm font-medium text-secondary">{t('studio.judges.program.approve.news', { version: judge.version })}</p>
          {hunks.some(({ lines }) => lines.some(({ kind }) => kind !== 'same')) ? <Lines hunks={hunks} wanted={null} name={t('studio.judges.program.approve.news', { version: judge.version })} /> : <p className="text-label-sm">{t('studio.judges.program.approve.same')}</p>}
        </div>
      )}
      {mayDecide === 'yes' && (
        <>
          <TextField
            id={`judge-decide-${judge.id}`} label={t('studio.judges.program.approve.reason')} hint={t('studio.judges.program.approve.reasonHint')} value={reason} maxLength={STUDIO_JUDGE_PROGRAM_LIMITS.reason} dir="auto" autoComplete="off" disabled={busy !== null}
            error={isMissing ? t('studio.judges.program.approve.reasonMissing') : null} onChange={(event) => { setReason(event.target.value); setMissing(false) }}
          />
          <div className="flex flex-wrap gap-2">
            <PrimaryButton onClick={() => decide('approve')} disabled={busy !== null} data-approve-judge="">{t(busy === 'approve' ? 'studio.judges.saving' : 'studio.judges.program.approve.yes')}</PrimaryButton>
            <SecondaryButton onClick={() => decide('refuse')} disabled={busy !== null} data-refuse-judge="">{t(busy === 'refuse' ? 'studio.judges.saving' : 'studio.judges.program.approve.no')}</SecondaryButton>
          </div>
        </>
      )}
      <Refused error={error} />
    </section>
  )
}
