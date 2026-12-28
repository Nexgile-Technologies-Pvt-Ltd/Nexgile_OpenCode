/** One test that people of a Runtime propose: where its case ran, what the file says, what does not fit in this project, and the decision. */
import { useCallback, useEffect, useId, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioCaseTest } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { FindingLine } from '../canvas/Findings'
import { LINK, Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { studioProjectPath } from '../paths'
import { useStep } from '../release/parts'
import { Refused, Section } from '../tests/parts'
import { testsProblem } from '../tests/problems'
import { useKeptFresh } from '../tests/use-kept'
import { Decided, StateMark } from './ProposedPage'

interface ProposalProps {
  id: string
  client: StudioClient
  params: { orgId: string; projectId: string }
  onShown(): void
  onSay(words: string | null): void
  heading: RefObject<HTMLHeadingElement>
  version: number
  mayEdit: boolean
  onReload(): Promise<void>
}

export function Proposal({ id, client, params, onShown, onSay, heading, version, mayEdit, onReload }: ProposalProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const ofProposal = { ...params, proposalId: id }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- in another version of the project other things do not fit
  const ask = useCallback((signal: AbortSignal) => client.call('studio.caseTests.get', { params: { ...params, proposalId: id } }, { signal }), [client, params, id, version])
  const { value, error, again } = useKeptFresh(ask)
  const { busy, error: refused, run } = useStep(again, testsProblem)
  const isThere = value !== null
  useEffect(() => {
    if (isThere) onShown()
  }, [isThere, onShown])

  const take = () => run('take', async (press) => {
    onSay(null)
    const { taken } = await client.call('studio.caseTests.take', { params: ofProposal })
    // the buttons go, and the focus with them
    press.focus(heading.current)
    onSay(t('studio.proposed.did.taken', { path: taken?.path ?? '', version: formatNumber(taken?.version ?? 0) }))
    again()
    await onReload()
  })
  const decline = () => run('decline', async (press) => {
    onSay(null)
    await client.call('studio.caseTests.decline', { params: ofProposal })
    press.focus(heading.current)
    onSay(t('studio.proposed.did.declined'))
    again()
  })

  if (!value) return error !== null ? <Problem error={error} onRetry={again} /> : <LoadingRows label={t('studio.proposed.reading')} />
  const { state, runtime, taken } = value
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <h2 ref={heading} tabIndex={-1} dir="auto" className="min-w-0 text-title font-semibold wrap-anywhere outline-none">{written(value.title)}</h2>
        <StateMark state={state} />
      </div>
      {error !== null && <Problem error={error} onRetry={again} />}
      <Section title={t('studio.proposed.one.where')} name="where">
        <p dir="auto" className="wrap-anywhere">{t('studio.proposed.from', { runtime: written(runtime.name), package: value.package, release: value.release, time: formatDateTime(value.cameAt) })}{runtime.id === null && ` ${t('studio.proposed.one.runtimeGone')}`}</p>
        <Decided info={value} className="wrap-anywhere" />
        {taken && <p><ShellLink href={studioProjectPath(slug, params.projectId, 'code', { file: taken.path })} className={LINK} data-taken-file="">{t('studio.proposed.one.toFile')}</ShellLink></p>}
      </Section>
      {!taken && <Problems of={value} />}
      <Section title={t(taken ? 'studio.proposed.one.came' : 'studio.proposed.one.file')} name="file">
        <TheFile file={value.file} isTaken={taken !== null} />
      </Section>
      <Refused error={refused} />
      {!taken && (mayEdit
        ? (
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-label-sm text-secondary">{t('studio.proposed.one.after')}</p>
            <div className="flex min-w-0 flex-wrap gap-2">
              <PrimaryButton onClick={() => void take()} disabled={busy !== null} data-take-over="">{t(busy === 'take' ? 'studio.proposed.taking' : 'studio.proposed.take')}</PrimaryButton>
              {state === 'open' && <SecondaryButton onClick={() => void decline()} disabled={busy !== null} data-decline="">{t(busy === 'decline' ? 'studio.proposed.declining' : 'studio.proposed.decline')}</SecondaryButton>}
            </div>
          </div>
        )
        : <p className="text-label-sm text-secondary" data-may-not-decide="">{t('studio.proposed.mayNot')}</p>)}
    </>
  )
}

/** The test may be about a workflow that has other steps by now. Taken over all the same, it is repaired in the project. */
function Problems({ of: { problems, version } }: { of: StudioCaseTest }) {
  const { t } = useTranslation()
  if (problems === null) return <p data-too-large="">{t('studio.proposed.one.notChecked')}</p>
  if (problems.all === 0) return null
  const rest = problems.all - problems.first.length
  return (
    <Section title={t('studio.proposed.one.problems', { count: problems.all, number: formatNumber(problems.all), version: formatNumber(version) })} name="problems">
      <p className="text-label-sm text-secondary">{t('studio.proposed.one.problemsAbout')}</p>
      <ul role="list" className="flex min-w-0 flex-col gap-2" data-proposed-problems={problems.all}>
        {problems.first.map((finding, index) => <li key={index} className="min-w-0"><FindingLine finding={finding} /></li>)}
      </ul>
      {rest > 0 && <p className="text-label-sm">{t('studio.proposed.one.moreProblems', { count: rest, number: formatNumber(rest) })}</p>}
    </Section>
  )
}

function TheFile({ file: { path, content }, isTaken }: { file: StudioCaseTest['file']; isTaken: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <>
      <p id={id} dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-proposed-path={path}>{t(isTaken ? 'studio.proposed.one.asItCame' : 'studio.proposed.one.becomes', { path })}</p>
      <pre dir="ltr" tabIndex={0} role="group" aria-labelledby={id} className="max-h-[32rem] min-w-0 overflow-auto rounded-md border border-border bg-sunken p-3 font-mono text-[0.75rem] leading-5 outline-none focus-visible:ring-2 focus-visible:ring-accent">{written(content)}</pre>
    </>
  )
}
