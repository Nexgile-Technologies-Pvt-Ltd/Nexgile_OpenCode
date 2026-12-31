/**
 * MAP-4: how the features work inside, all of them in one list: which have a design, how new each is, and with a mark in front of them
 * the ones that the agent shall write or bring up to date. What it writes waits in each design as suggestions.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FEATURE_DESIGN_LIMITS, type FeatureDesign, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useSetFlag } from '../../shell/flags'
import type { AgentProblem } from '../agent/model'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useOneAction } from '../hooks/useOneAction'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { designDocPath } from '../paths'
import { projectAllows } from '../permissions'
import { specsProblem } from '../specs-errors'
import { behindLine, canWrite, chosenAtFirst, stateLine, writeProblem, writtenSum, type WrittenSum } from './model'
import { useFeatureDesigns } from './useFeatureDesigns'

export function FeatureDesignsDialog({ client, orgId, orgSlug, project, onClose }: { client: SpecsClient; orgId: string; orgSlug: string; project: SpecProjectDetail; onClose(): void }) {
  const { t } = useTranslation()
  const { state, reload, refresh } = useFeatureDesigns(client, orgId, project.id)
  /** Null until the person chose something: what is behind or was never written. */
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null)
  const [sum, setSum] = useState<WrittenSum | null>(null)
  const { busy, problem, run } = useOneAction<AgentProblem>(writeProblem)
  const onePage = useSetFlag('specs.full_depth', orgId)
  const mayWrite = projectAllows(project, 'document.edit')
  const answer = useRef<HTMLDivElement>(null)
  // the answer stands under a list that is longer than the window
  useEffect(() => {
    if (sum || problem) answer.current?.scrollIntoView({ block: 'nearest' })
  }, [sum, problem])
  const designs = state.status === 'ready' ? state.data : []
  /** The design, or its place (DGN-5). */
  const designAt = ({ design, place }: FeatureDesign) => (design ?? place ? designDocPath(orgSlug, project.key, (design ?? place)!.name) : null)
  const wanted = picked ?? new Set(chosenAtFirst(designs))
  // what somebody else started, or finished, meanwhile is not asked for
  const chosen = designs.filter((d) => wanted.has(d.featureId) && canWrite(d)).map((d) => d.featureId)
  const isFull = chosen.length >= FEATURE_DESIGN_LIMITS.chosen
  const write = () =>
    run(async () => {
      setSum(null)
      const { items } = await client.call('specs.featureDesigns.write', { params: { orgId, projectId: project.id }, body: { featureIds: chosen } })
      setSum(writtenSum(items, (id) => designs.find((d) => d.featureId === id)?.featureTitle ?? ''))
      setPicked(new Set())
      refresh()
    })
  return (
    <SettingsDialog
      name="feature-designs"
      title={t('specs.featureDesigns.dialog.title')}
      description={<p>{t(onePage ? 'specs.featureDesigns.dialog.introOnePage' : 'specs.featureDesigns.dialog.intro')}</p>}
      wide="lg"
      scrollBody
      busy={busy}
      onClose={onClose}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.featureDesigns.dialog.close')}</SecondaryButton>
          {mayWrite && designs.some(canWrite) && (
            <PrimaryButton disabled={busy || chosen.length === 0} onClick={() => void write()} data-feature-designs-write={chosen.length}>
              {busy ? t('specs.featureDesigns.dialog.starting') : chosen.length === 0 ? t('specs.featureDesigns.dialog.chooseFirst') : t('specs.featureDesigns.dialog.write', { count: chosen.length })}
            </PrimaryButton>
          )}
        </>
      }
    >
      {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.featureDesigns.dialog.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={reload} />}
      {state.status === 'ready' && designs.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.featureDesigns.dialog.none')}</p>}
      {designs.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" data-feature-designs={designs.length}>
          {designs.map((design) => (
            <DesignRow
              key={design.featureId}
              design={design}
              href={designAt(design)}
              hasChoices={mayWrite}
              choice={mayWrite && canWrite(design) ? { isChosen: chosen.includes(design.featureId), isLocked: busy || (isFull && !chosen.includes(design.featureId)) } : null}
              onChoose={(isChosen) => setPicked(new Set(isChosen ? [...chosen, design.featureId] : chosen.filter((id) => id !== design.featureId)))}
            />
          ))}
        </ul>
      )}
      {isFull && <p className="text-label-sm text-foreground/70" data-feature-designs-full="">{t('specs.featureDesigns.dialog.full', { count: FEATURE_DESIGN_LIMITS.chosen })}</p>}
      <div ref={answer} className="flex min-w-0 flex-col gap-2">
        <div role="status" className="flex min-w-0 flex-col gap-1 text-label-sm empty:hidden" data-feature-designs-sum={sum?.started ?? ''}>
          {sum && sum.started > 0 && <p className="font-medium">{t('specs.featureDesigns.dialog.started', { count: sum.started })}</p>}
          {sum?.not.map((row) => (
            <p key={row.reason} className="wrap-anywhere" data-feature-designs-not={row.reason}>
              <span className="font-medium">{row.titles.join(', ')}:</span> {t(row.key)}
            </p>
          ))}
        </div>
        <SpecsProblemNotice problem={problem} />
      </div>
    </SettingsDialog>
  )
}

function DesignRow({ design, href, hasChoices, choice, onChoose }: { design: FeatureDesign; href: string | null; hasChoices: boolean; choice: { isChosen: boolean; isLocked: boolean } | null; onChoose(isChosen: boolean): void }) {
  const { t } = useTranslation()
  const line = stateLine(design)
  const older = design.state === 'behind' ? behindLine(design, formatDate) : null
  return (
    <li className="flex min-w-0 items-start gap-3 px-3 py-2.5 text-label-sm" data-feature-designs-row={design.featureName} data-state={design.state}>
      {hasChoices && (
        <span className="flex h-5 w-4 shrink-0 items-center">
          {choice && <input type="checkbox" checked={choice.isChosen} disabled={choice.isLocked} onChange={(event) => onChoose(event.target.checked)} aria-label={t('specs.featureDesigns.dialog.choose', { title: design.featureTitle })} className="size-4" data-feature-designs-choose="" />}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-medium wrap-anywhere">{design.featureTitle}</span>
        <span className="text-foreground/70 wrap-anywhere">{t(line.key, line.values)}</span>
        {older && <span className="text-foreground/70 wrap-anywhere">{t(older.key, older.values)}</span>}
      </span>
      {href && <ShellLink href={href} aria-label={t('specs.featureDesigns.dialog.openOf', { title: design.featureTitle })} className="shrink-0 rounded-sm underline underline-offset-2 hover:text-accent">{t('specs.featureDesigns.dialog.open')}</ShellLink>}
    </li>
  )
}
