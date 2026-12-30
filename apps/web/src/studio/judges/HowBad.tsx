/**
 * How bad the findings of the judges of a project are (EVA-2, docs/agents/judges.md#how-bad-a-finding-is): beside the list of judges, and beside a release that a finding holds. The
 * organisation says it for all; a project may be stricter and never looser, and where its agents see people, only whoever writes the rules says that a finding is less bad than before.
 */
import { Fragment, useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { looserThan, rangesOf, rankOf } from '@nexgile/agent-spec/judges'
import type { JudgeSeverity } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioJudgeCounts, StudioProjectJudge, StudioProjectJudges } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { focusLater, type TakeFocus } from '../meanwhile'
import { useKept } from '../tests/use-kept'
import { Card, Refused } from './parts'
import { markWords, saysTheSame, severityProblem } from './severity-fields'
import { SeverityInput } from './SeverityInput'
import { SeverityMark } from './Severity'

type Judge = StudioProjectJudge & { counts: StudioJudgeCounts }
const readable = (judges: readonly StudioProjectJudge[]): Judge[] => judges.filter((one): one is Judge => one.counts !== null)
const titleOf = ({ title, name }: StudioProjectJudge): string => written(title ?? name)
const theirs = ({ severity }: Judge) => (severity.organization ?? undefined) as JudgeSeverity | undefined
const mine = ({ severity }: Judge) => (severity.own ?? undefined) as JudgeSeverity | undefined

/** Each judge with how bad its results are, the worst first. */
function Table({ judges }: { judges: readonly Judge[] }) {
  const { t } = useTranslation()
  const lines = judges.map((judge) => ({ judge, ranges: rangesOf(mine(judge), judge.counts) })).filter(({ ranges }) => ranges.length > 0)
    .map((line, index) => ({ ...line, index })).sort((a, b) => rankOf(a.ranges[0]!.severity) - rankOf(b.ranges[0]!.severity) || a.index - b.index)
  if (lines.length === 0) return null
  return (
    <table className="w-full border-collapse text-start" data-how-bad={lines.length}>
      <thead>
        <tr className="border-b border-border text-label-sm text-secondary">
          <th scope="col" className="py-2 pe-3 text-start font-medium">{t('studio.judges.list.judge')}</th>
          <th scope="col" className="py-2 pe-3 text-start font-medium">{t('studio.judges.severity.mark')}</th>
          <th scope="col" className="py-2 text-start font-medium">{t('studio.judges.severity.severity')}</th>
        </tr>
      </thead>
      <tbody>
        {lines.map(({ judge, ranges }) => (
          <Fragment key={judge.name}>
            {ranges.map((range, index) => (
              <tr key={range.severity} className={`align-top ${index === ranges.length - 1 ? 'border-b border-border last:border-0' : ''}`} data-how-bad-of={judge.name}>
                {index === 0 && (
                  <th scope="rowgroup" rowSpan={ranges.length} className="min-w-0 py-2 pe-3 text-start font-normal">
                    <span dir="auto" className="wrap-anywhere">{titleOf(judge)}</span>
                    {judge.severity.isLooser
                      ? <span className="block text-label-sm text-destructive" data-looser="">{t('studio.judges.severity.isLooser')}</span>
                      : judge.severity.organization && !saysTheSame(judge.severity.own, judge.severity.organization, judge.counts) && <span className="block text-label-sm text-secondary" data-stricter="">{t('studio.judges.severity.isStricter')}</span>}
                  </th>
                )}
                <td className="py-2 pe-3 tabular-nums">{markWords(t, judge.counts, range)}</td>
                <td className="py-2"><SeverityMark severity={range.severity} /></td>
              </tr>
            ))}
          </Fragment>
        ))}
      </tbody>
    </table>
  )
}

type Changes = Record<string, JudgeSeverity | undefined>

export interface HowBadProps {
  value: Pick<StudioProjectJudges, 'judges' | 'severity'>
  /** How many agents the project has. */
  agents: number
  /** Null: this person may not change it. A string: the page where it is changed. */
  change: string | { isOpen: boolean; onOpen(isOpen: boolean): void; onSave(changes: ReadonlyArray<{ name: string; severity: JudgeSeverity }>): Promise<boolean>; isBusy: boolean; error: unknown } | null
  onMove?(): void
}

export function HowBad({ value: { judges: all, severity: about }, agents, change, onMove }: HowBadProps) {
  const { t } = useTranslation()
  const button = useRef<HTMLButtonElement>(null)
  const fields = useRef<HTMLDivElement>(null)
  // The focus goes with the person: into the form, and back to its button
  const moving = useRef<TakeFocus | null>(null)
  const isOpen = typeof change === 'object' && change !== null && change.isOpen
  useEffect(() => {
    moving.current?.(isOpen ? (fields.current?.querySelector<HTMLElement>('select, input') ?? null) : button.current)
    moving.current = null
  }, [isOpen])
  // Whoever comes from a release to change it finds the form, and not the top of a long page
  useEffect(() => {
    if (isOpen) focusLater()(fields.current?.querySelector<HTMLElement>('select, input') ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page opens
  }, [])
  const judges = readable(all)
  if (judges.length === 0) return null
  const unsaid = judges.filter(({ severity }) => severity.own === null)
  const ready = unsaid.filter(({ severity }) => severity.organization !== null)
  const isOwn = judges.some(({ severity: { own, organization }, counts }) => own !== null && organization !== null && !saysTheSame(own, organization, counts))
  const form = typeof change === 'object' ? change : null
  const open = (to: boolean) => {
    moving.current = focusLater()
    form!.onOpen(to)
  }
  const isOld = about.olderRuntimes.length > 0
  return (
    <Card name="how-bad" title={t('studio.judges.severity.title')}>
      {form?.isOpen
        ? <div ref={fields} className="min-w-0"><Form {...form} judges={judges} about={about} onClose={() => open(false)} /></div>
        : (
          <>
            <Table judges={judges} />
            {unsaid.length > 0 && <p dir="auto" className="text-label-sm wrap-anywhere" data-unsaid={unsaid.length}>{t('studio.judges.severity.unsaid', { count: unsaid.length, names: formatList(unsaid.map(titleOf)) })}</p>}
            {isOld && <p dir="auto" className="text-label-sm wrap-anywhere" data-older-runtimes={about.olderRuntimes.length}>{t('studio.judges.severity.older', { count: about.olderRuntimes.length, names: formatList(about.olderRuntimes) })}</p>}
            <p className="text-label-sm text-secondary">{t(isOwn ? 'studio.judges.severity.aboutOwn' : 'studio.judges.severity.about', { count: Math.max(1, agents) })}</p>
            {form && <Refused error={form.error} />}
            <div className="flex min-w-0 flex-wrap gap-2">
              {typeof change === 'string' && <ShellLink href={change} {...(onMove && { onClick: onMove })} className={`${SECONDARY_BUTTON_CLASS} w-fit`} data-change-severity="">{t('studio.judges.severity.change', { count: Math.max(1, agents) })}</ShellLink>}
              {form && <SecondaryButton ref={button} aria-disabled={form.isBusy || undefined} onClick={() => { if (!form.isBusy) open(true) }} data-change-severity="">{t('studio.judges.severity.change', { count: Math.max(1, agents) })}</SecondaryButton>}
              {form && ready.length > 0 && !isOld && (
                <SecondaryButton aria-disabled={form.isBusy || undefined} onClick={() => { if (!form.isBusy) void form.onSave(ready.map((one) => ({ name: one.name, severity: theirs(one)! }))) }} data-take-severity={ready.length}>
                  {t('studio.judges.severity.takeTheirs', { count: ready.length, number: formatNumber(ready.length) })}
                </SecondaryButton>
              )}
            </div>
          </>
        )}
    </Card>
  )
}

function Form({ judges, about, onSave, onClose, isBusy, error }: Exclude<HowBadProps['change'], string | null> & { judges: readonly Judge[]; about: StudioProjectJudges['severity']; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const root = useRef<HTMLFormElement>(null)
  const [changes, setChanges] = useState<Changes>({})
  const [isSent, setIsSent] = useState(false)
  const nowOf = (judge: Judge): JudgeSeverity | undefined => (Object.hasOwn(changes, judge.name) ? changes[judge.name] : mine(judge))
  const changed = judges.filter((one) => Object.hasOwn(changes, one.name) && !saysTheSame(changes[one.name], one.severity.own, one.counts))
  const problemOf = (judge: Judge): string | null => {
    const now = nowOf(judge)
    if (!now) return null
    const { counts } = judge
    const wrong = severityProblem(t, now, counts)
    if (wrong) return wrong
    const organization = theirs(judge)
    const own = mine(judge)
    if (organization && looserThan({ severity: now, goodFrom: counts.goodFrom }, { severity: organization, goodFrom: counts.goodFrom }, counts.least).length > 0) return t('studio.judges.severity.mayNotBeLooser')
    if (own && about.seesPeople !== null && !about.mayLower && looserThan({ severity: now, goodFrom: counts.goodFrom }, { severity: own, goodFrom: counts.goodFrom }, counts.least).length > 0) return t('studio.judges.severity.mayNotLower', { what: written(about.seesPeople) })
    return null
  }
  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (isBusy) return
    setIsSent(true)
    if (changed.length === 0) return onClose()
    if (changed.some((one) => problemOf(one) !== null)) return root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    if (await onSave(changed.map(({ name }) => ({ name, severity: changes[name]! })))) onClose()
  }
  return (
    <form ref={root} noValidate className="flex min-w-0 flex-col gap-4" onSubmit={(event) => void send(event)} data-severity-form={isSent ? 'sent' : ''}>
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
        {judges.map((judge, index) => {
          const organization = theirs(judge)
          return (
            <li key={judge.name} className="flex min-w-0 flex-col gap-1.5 py-3 first:pt-0" data-severity-judge={judge.name}>
              <p dir="auto" aria-hidden="true" className="font-medium wrap-anywhere">{titleOf(judge)}</p>
              <SeverityInput
                id={`${id}-${index}`} title={titleOf(judge)} scale={judge.counts} value={nowOf(judge)} start={organization} mayBeUnsaid={judge.severity.own === null} problem={problemOf(judge)} disabled={isBusy}
                onChange={(next) => setChanges((before) => ({ ...before, [judge.name]: next }))}
              />
            </li>
          )
        })}
      </ul>
      <p className="text-label-sm text-secondary">{t('studio.judges.severity.newVersion')}</p>
      <Refused error={error} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <PrimaryButton type="submit" aria-disabled={isBusy || undefined} data-save-severity="">{t(isBusy ? 'studio.judges.saving' : 'studio.judges.severity.save')}</PrimaryButton>
        <SecondaryButton type="button" aria-disabled={isBusy || undefined} onClick={() => { if (!isBusy) onClose() }}>{t('common.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

interface OfProjectProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  agents: number
  /** Where it is changed. Null: this person may not. */
  changeHref: string | null
}
/** The same beside a release (EVA-2): what the project says now, which is what its next tests go by. */
export function HowBadOfProject({ client, params: { orgId, projectId }, agents, changeHref }: OfProjectProps) {
  const { t } = useTranslation()
  const ask = useCallback((signal: AbortSignal) => client.call('studio.judges.ofProject', { params: { orgId, projectId } }, { signal }), [client, orgId, projectId])
  const { value, error, again } = useKept(ask)
  if (value) return <HowBad value={value} agents={agents} change={changeHref} />
  return <Card name="how-bad" title={t('studio.judges.severity.title')}>{error !== null ? <Problem error={error} onRetry={again} /> : <LoadingRows label={t('studio.judges.reading')} />}</Card>
}
