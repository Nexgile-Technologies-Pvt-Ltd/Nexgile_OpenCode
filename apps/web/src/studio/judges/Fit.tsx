/**
 * Which judges fit the agents of a project (EVA-2, docs/agents/judges.md#which-one-to-take): each with a sentence that says why, and what it costs for 100 runs. One press takes them.
 * Nothing here turns one on by itself, and one with nothing to look at is not offered and says why.
 */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import type { StudioJudgeProposal, StudioProjectJudges } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { PrimaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { useGap } from '../gaps'
import type { StudioClient } from '../home-store'
import { SUMMARY } from '../layout'
import { useKept } from '../tests/use-kept'
import { hundredWords, togetherWords, whyWords } from './fit-words'
import { BADGE, Card } from './parts'

type Titles = ReadonlyMap<string, string>
/** For whom it is, where a project has several agents. */
const forWhom = ({ agents }: StudioJudgeProposal, all: number): string | null => (all > 1 && agents.length > 0 && agents.length < all ? formatList(agents) : null)

interface FitProps {
  value: Pick<StudioProjectJudges, 'proposal' | 'since' | 'severity'>
  /** How many agents the project has. */
  agents: number
  /** The titles of the judges of the library, by their ids. */
  titles: Titles
  hrefOf(judge: string): string
  onMove(): void
  mayEdit: boolean
  /** Something of this page is on its way to the platform. */
  isBusy: boolean
  isTaking: boolean
  onTake(judges: string[]): void
}

export function Fit({ value: { proposal, since, severity }, agents, titles, hrefOf, onMove, mayEdit, isBusy, isTaking, onTake }: FitProps) {
  const { t } = useTranslation()
  const titleOf = (one: StudioJudgeProposal) => titles.get(one.ready) ?? one.ready
  const link = (one: StudioJudgeProposal, look = LINK) => <ShellLink href={hrefOf(one.ready)} onClick={onMove} dir="auto" className={look}>{titleOf(one)}</ShellLink>
  const fits = proposal.filter(({ state }) => state === 'offered')
  const open = fits.filter(({ isTaken }) => !isTaken)
  const taken = fits.filter(({ isTaken }) => isTaken)
  const others = proposal.filter(({ state, isTaken }) => state === 'possible' && !isTaken)
  const never = proposal.filter(({ state }) => state === 'nothing')
  const reasons = (these: readonly StudioJudgeProposal[], name: string) => (
    <ul role="list" className="mt-1 flex min-w-0 flex-col gap-1.5 text-label-sm" data-fit-list={name}>
      {these.map((one) => <li key={one.ready} className="min-w-0 wrap-anywhere" data-fit-one={one.ready}>{link(one)} <span className="text-secondary">{whyWords(t, one)}</span></li>)}
    </ul>
  )
  return (
    <Card
      name="fit" title={t('studio.judges.fit.title', { count: Math.max(1, agents) })}
      aside={mayEdit && open.length > 0 && <PrimaryButton aria-disabled={isBusy || undefined} onClick={() => { if (!isBusy) onTake(open.map(({ ready }) => ready)) }} data-take-all={open.length}>{isTaking ? t('studio.judges.fit.taking') : t('studio.judges.fit.takeAll', { count: open.length, number: formatNumber(open.length) })}</PrimaryButton>}
    >
      {proposal.length === 0 && <p className="text-secondary" data-fit-none="">{t('studio.judges.fit.noAgent')}</p>}
      {proposal.length > 0 && fits.length === 0 && <p className="text-secondary" data-fit-none="">{t('studio.judges.fit.none')}</p>}
      {fits.length > 0 && open.length === 0 && <p data-fit-all="">{t('studio.judges.fit.all')}</p>}
      {open.length > 0 && (
        <>
          <table className="w-full border-collapse text-start" data-fit={open.length}>
            <thead>
              <tr className="border-b border-border text-label-sm text-secondary">
                {/* wide enough for a word such as Followed on the narrowest phone */}
                <th scope="col" className="min-w-22 py-2 pe-3 text-start font-medium">{t('studio.judges.list.judge')}</th>
                <th scope="col" className="py-2 pe-3 text-start font-medium">{t('studio.judges.fit.why')}</th>
                <th scope="col" className="py-2 text-end font-medium">{t('studio.judges.fit.hundred')}</th>
              </tr>
            </thead>
            <tbody>
              {open.map((one) => {
                const whom = forWhom(one, agents)
                return (
                  <tr key={one.ready} className="border-b border-border align-top last:border-0" data-fit-one={one.ready} data-new={one.isNew || undefined}>
                    <th scope="row" className="min-w-0 py-2.5 pe-3 text-start font-normal wrap-anywhere">
                      {link(one, 'rounded-sm font-medium outline-none hover:text-accent focus-visible:ring-2 focus-visible:ring-accent')}
                      {one.isNew && since !== null && <span className={`${BADGE} ms-2 bg-accent-tint text-accent`}>{t('studio.judges.fit.new', { version: since })}</span>}
                    </th>
                    <td className="min-w-0 py-2.5 pe-3 wrap-anywhere">
                      <span dir="auto">{whyWords(t, one)}</span>
                      {whom && <span dir="auto" className="block text-label-sm text-secondary">{whom}</span>}
                    </td>
                    <td className="py-2.5 text-end tabular-nums" data-fit-cost={one.cost?.usd ?? 'unknown'}>{hundredWords(t, one.cost)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {open.length > 1 && <p className="text-label-sm" data-fit-together="">{togetherWords(t, open)}</p>}
          {open.some(({ cost }) => cost === null) && <p className="text-label-sm text-secondary" data-fit-unknown="">{t('studio.judges.fit.unknownHint')}</p>}
          {open.some(({ cost }) => cost?.isAbout) && <p className="text-label-sm text-secondary">{t('studio.judges.fit.aboutHint')}</p>}
        </>
      )}
      {severity.olderRuntimes.length > 0 && open.length > 0 && <p className="text-label-sm wrap-anywhere" data-older-runtimes={severity.olderRuntimes.length}>{t('studio.judges.severity.older', { count: severity.olderRuntimes.length, names: formatList(severity.olderRuntimes) })}</p>}
      {taken.length > 0 && open.length > 0 && <p className="flex min-w-0 items-start gap-1.5 text-label-sm text-secondary" data-fit-taken={taken.length}><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0" /><span dir="auto" className="min-w-0 wrap-anywhere">{t('studio.judges.fit.taken', { count: taken.length, names: formatList(taken.map(titleOf)) })}</span></p>}
      {others.length > 0 && <details className="min-w-0"><summary className={SUMMARY}>{t('studio.judges.fit.possible', { count: others.length, number: formatNumber(others.length) })}</summary>{reasons(others, 'possible')}</details>}
      {never.length === 1 && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-fit-never="1">{t('studio.judges.fit.never', { title: titleOf(never[0]!) })} {whyWords(t, never[0]!)}</p>}
      {never.length > 1 && (
        <details className="min-w-0" data-fit-never={never.length}>
          <summary className={SUMMARY}>{t('studio.judges.fit.neverMany', { count: never.length, number: formatNumber(never.length) })}</summary>
          {reasons(never, 'never')}
        </details>
      )}
    </Card>
  )
}

interface HintProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  /** Another one is a reason to ask again. */
  version: number
}
/** On the page of all tests: an agent that got a tool or a base since the last release needs other judges than before. Without an answer it says nothing. */
export function FitHint({ client, params: { orgId, projectId }, version }: HintProps) {
  const { t } = useTranslation()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- another version of the project has other files
  const ask = useCallback((signal: AbortSignal) => client.call('studio.judges.ofProject', { params: { orgId, projectId } }, { signal }), [client, orgId, projectId, version])
  const { value, error } = useKept(ask)
  const isOn = useGap('qua', orgId)
  if (isOn && !value && error === null) return <div data-answer-waits="" />
  if (!isOn || !value) return null
  const open = value.proposal.filter(({ state, isTaken }) => state === 'offered' && !isTaken)
  const fresh = open.filter(({ isNew }) => isNew)
  if (fresh.length > 0 && value.since !== null) return <p className="text-label-sm" data-fit-hint="new">{t('studio.judges.fit.hintNew', { count: fresh.length, number: formatNumber(fresh.length), version: value.since })}</p>
  return value.judges.length === 0 && open.length > 0 ? <p className="text-label-sm" data-fit-hint="none">{t('studio.judges.fit.hintNone', { count: open.length, number: formatNumber(open.length) })}</p> : null
}
