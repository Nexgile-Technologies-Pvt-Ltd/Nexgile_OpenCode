/** RPO-15: the evidence of a cell: what each side does, with the lines that show it in both repositories. */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ForkCellDetail, ForkFinding, ForkPlace, ForkSide } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { JobTrouble } from '../agent/JobTrouble'
import { costWords } from '../agent/model'
import { LINK, usePress, useRead } from '../compare-systems/parts'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { shortSha } from '../design-docs/links-model'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { VerdictBadge } from './ForksTable'
import { codeWords, findingNotes, forksProblem, hasSuggestions, notesOf, type ForksPlace } from './model'
import { Suggest, SuggestHelp, type SuggestProps } from './Suggest'

/** Lines of a file, or the folder that a file would be in, opened at the commit that was compared. */
function Side({ side, repository }: { side: ForkSide; repository: string }) {
  const { t } = useTranslation()
  const isFile = 'path' in side
  const place = isFile ? `${side.path}${side.from === null ? '' : `:${side.from}${side.to !== null && side.to > side.from ? `-${side.to}` : ''}`}` : side.folder || '/'
  const link = side.url ? (
    <a href={side.url} target="_blank" rel="noopener noreferrer nofollow" className={`rounded-sm font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${LINK}`} aria-label={t('specs.forks.cell.openOf', { place: `${repository} ${place}` })}>{place}</a>
  ) : (
    <span className="font-mono">{place}</span>
  )
  return (
    <p className="min-w-0 wrap-anywhere" data-fork-side={isFile ? 'file' : 'folder'}>
      {isFile ? link : <><span className="text-foreground/70">{t('specs.forks.cell.notThere')}</span> {link}</>}
    </p>
  )
}

function Finding({ finding: f, at, ...suggest }: SuggestProps & { finding: ForkFinding; at: number }) {
  const { detail } = suggest
  const { t } = useTranslation()
  const sides = [
    { side: 'base', name: t('specs.forks.cell.base'), said: f.base, repository: detail.base.fullName, nothing: 'specs.forks.cell.baseNothing' },
    { side: 'fork', name: detail.name, said: f.fork, repository: detail.fork.fullName, nothing: 'specs.forks.cell.forkNothing' },
  ]
  return (
    <li className="flex min-w-0 flex-col gap-2 border-s-2 border-border ps-3" data-fork-finding={f.kind}>
      <h4 className="min-w-0 font-medium wrap-anywhere">{f.ref && <span className="font-mono text-foreground/70">{f.ref} </span>}<span dir="auto">{f.title}</span></h4>
      {findingNotes(f, detail.cell).map((n) => <p key={n.key} className="min-w-0 text-foreground/70 wrap-anywhere" data-fork-cause={f.cause}>{t(n.key, n.values)}</p>)}
      <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
        {sides.map((s) => (
          <div key={s.side} className="flex min-w-0 flex-col gap-1" data-fork-said={s.side}>
            <dt className="text-foreground/70 wrap-anywhere" dir="auto">{s.name}</dt>
            <dd className="flex min-w-0 flex-col gap-1">
              <p className="min-w-0 wrap-anywhere" dir={s.said.text === null ? undefined : 'auto'}>{s.said.text ?? t(s.nothing)}</p>
              <Side side={s.said.code} repository={s.repository} />
            </dd>
          </div>
        ))}
      </dl>
      <Suggest {...suggest} finding={at} title={f.title} canSuggest={f.canSuggest} suggestion={f.suggestion} />
    </li>
  )
}

function Places({ detail: d }: { detail: ForkCellDetail }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const isSame = d.places.every((p) => p.kind === 'same')
  const list = (
    <div className="flex min-w-0 flex-col gap-2">
      <table className="w-full table-fixed border-collapse">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="py-2 pe-3 text-left align-top font-medium wrap-anywhere">{t('specs.forks.cell.base')}</th>
            <th scope="col" className="py-2 text-left align-top font-medium wrap-anywhere" dir="auto">{d.name}</th>
          </tr>
        </thead>
        <tbody>
          {d.places.map((p: ForkPlace, i) => (
            <tr key={i} className="border-b border-border last:border-b-0" data-fork-place={p.kind}>
              <td className="py-2 pe-3 align-top"><Side side={p.base} repository={d.base.fullName} /></td>
              <td className="py-2 align-top"><Side side={p.fork} repository={d.fork.fullName} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {d.morePlaces > 0 && <p className="text-foreground/70" data-fork-more-places={d.morePlaces}>{t('specs.forks.cell.morePlaces', { count: d.morePlaces, number: formatNumber(d.morePlaces, { locale: i18n.language || 'en' }) })}</p>}
    </div>
  )
  const heading = t(isSame ? 'specs.forks.cell.sameCode' : 'specs.forks.cell.differentCode')
  // with an answer of the agent the places are the second thing to look at
  if (d.findings.length > 0) {
    return (
      <details className="min-w-0">
        <summary className="w-fit cursor-pointer rounded-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{heading}</summary>
        {list}
      </details>
    )
  }
  return <section className="flex min-w-0 flex-col gap-1" aria-labelledby={id}><h3 id={id} className="font-semibold">{heading}</h3>{list}</section>
}

/** The dialog's body, apart from the request (unit tests render it with `react-dom/server`). */
export function CellView(props: SuggestProps & { /** What the provider of the agent's AI connection said, where the agent stopped. */ trouble?: ReactNode }) {
  const { detail: d, place, trouble } = props
  const { t, i18n } = useTranslation()
  const help = hasSuggestions(d) && <SuggestHelp detail={d} place={place} />
  const failed = d.error === null || d.error === 'cut' ? null : codeWords(d.error, '', true)
  return (
    <div className="flex min-w-0 flex-col gap-4 text-label-sm" data-fork-detail={d.cell.id}>
      <div className="flex min-w-0 flex-col gap-1">
        <VerdictBadge cell={d.cell} />
        {notesOf(d.cell).map((n) => <p key={n.key} className="min-w-0 wrap-anywhere">{t(n.key, n.values)}</p>)}
        {failed && <p className="min-w-0 text-destructive wrap-anywhere" data-fork-cell-error={d.error}>{t(failed.key, failed.values)}</p>}
        {failed && trouble}
        {d.error === 'cut' && <p className="min-w-0 wrap-anywhere" data-fork-cell-error="cut">{t('specs.forks.cell.cut')}</p>}
      </div>
      {d.findings.length > 0 && (
        <section className="flex min-w-0 flex-col gap-3" aria-label={t('specs.forks.cell.findings')}>
          <ul role="list" className="flex min-w-0 flex-col gap-4">{d.findings.map((f, i) => <Finding key={i} {...props} finding={f} at={i} />)}</ul>
          {help}
        </section>
      )}
      {(d.canSuggest || d.suggestion) && (
        <div className="flex min-w-0 flex-col gap-2">
          <Suggest {...props} finding={null} title={d.feature?.title ?? ''} canSuggest={d.canSuggest} suggestion={d.suggestion} />
          {d.findings.length === 0 && help}
        </div>
      )}
      {d.places.length > 0 && <Places detail={d} />}
      <p className="min-w-0 text-foreground/70 wrap-anywhere">
        {t('specs.forks.cell.commits', { base: `${d.base.fullName} ${shortSha(d.base.commit)}`, fork: `${d.fork.fullName} ${shortSha(d.fork.commit)}` })}
        {d.costUsd > 0 && ` ${t('specs.forks.cell.cost', { cost: costWords(d.costUsd, i18n.language || 'en') })}`}
      </p>
    </div>
  )
}

export function CellDialog({ client, params, place, cellId, row, fork, comparedAt, onClose }: { client: SpecsClient; params: { orgId: string; projectId: string }; place: ForksPlace; cellId: string; row: string; fork: string; /** The agent read it after that. */ comparedAt: string | null; onClose(): void }) {
  const { t } = useTranslation()
  const { value, problem, load, keep } = useRead<ForkCellDetail>(cellId, () => client.call('specs.forks.cell', { params: { ...params, cellId } }), forksProblem)
  const { busy, problem: refused, press } = usePress(() => void load(), forksProblem)
  return (
    <SettingsDialog
      name="fork-cell"
      wide="lg"
      scrollBody
      title={t('specs.forks.cell.title', { row, fork })}
      onClose={onClose}
      onSubmit={onClose}
      actions={<SecondaryButton type="submit">{t('specs.forks.cell.close')}</SecondaryButton>}
    >
      {!value && !problem && <SkeletonRows rows={4} label={t('specs.forks.cell.loading')} />}
      {/* a new comparison took the place of the one that this cell was of, or its feature was deleted */}
      {problem && <SpecsProblemNotice problem={problem.gone ? { key: 'specs.forks.cell.gone' } : problem} onRetry={problem.gone ? undefined : () => void load()} />}
      {value && !problem && (
        <CellView
          detail={value}
          place={place}
          busy={busy}
          trouble={<JobTrouble client={client} projectId={params.projectId} errorCode={value.error} at={comparedAt} />}
          onSuggest={(finding) => void press(async () => keep(await client.call('specs.forks.suggest', { params: { ...params, cellId }, body: { finding } })))}
        />
      )}
      {refused && !problem?.gone && <SpecsProblemNotice problem={refused} />}
    </SettingsDialog>
  )
}
