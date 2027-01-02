/**
 * What was measured of the system that runs today, `/o/:orgSlug/specs/:projectKey/measurements` (IMP-8,
 * docs/specs/measurements.md): each measurement with its average, its worst day and its period, how it changed since the
 * file before, and the requirements that were set from it, those first whose values got worse.
 *
 * Whoever writes the project's tests brings a file (**Import a file**) and deletes one; whoever may suggest in its documents
 * makes targets out of the values (**Suggest targets**), or has the agent ask for the margins. A project without values
 * starts with what is worth measuring for its kind of system, and a file to fill in.
 */
import { unlessGone } from '../specs-errors'
import { byTitle } from '../by-name'
import { SPECS_LINK as LINK } from '../components/specs-styles'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import type { ImportedMeasurements, Measurement, MeasurementImport, Measurements, MeasuredPlace, SpecProjectDetail } from '@nexgile/platform-client'
import { measurementTemplate, TO_MEASURE } from '@nexgile/spec-model/measured-targets'
import { QUALITY_SYSTEMS, type QualitySystem } from '@nexgile/spec-model/quality-catalogue'
import { formatDate, formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import { useProjectSpecs, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { featuresPath, placeHref, sourcesToCheckPath, specPath } from '../paths'
import { SYSTEM_KEYS } from '../quality/labels'
import { spreadsheetOf } from '../spreadsheet'
import { askAboutMeasurements, useMeasurementsAgent } from './ask-agent'
import { ImportDialog, TargetsDialog } from './dialogs'
import { MapTargets } from './MapTargets'
import { canHaveTarget, measurementsProblem, openPlaces, periodWords, valueWords } from './model'
import { ChangeBadge, NoMonthEnd, SeriesFacts } from './parts'

const TAG = 'inline-flex w-fit items-center rounded border px-1.5 py-0.5'

interface Place {
  orgSlug: string
  projectKey: string
}

/** A requirement that was set from a measurement, with what the newest values say about it. */
function PlaceRow({ place, measurement, at }: { place: MeasuredPlace; measurement: Measurement; at: Place }) {
  const { t } = useTranslation()
  const id = useId()
  const { series } = measurement
  const name = place.specTitle ?? t('specs.measurements.places.document')
  const href = place.specSlug ? placeHref(specPath(at.orgSlug, at.projectKey, place.specSlug, 'requirements'), place.anchor) : null
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-measured-place={place.anchor}>
      {href && !place.proposed ? <ShellLink href={href} className={`${LINK} min-w-0 wrap-anywhere`}><span dir="auto">{t('specs.measurements.places.name', { spec: name, criterion: place.anchor })}</span></ShellLink> : <span className="min-w-0 wrap-anywhere" dir="auto">{t('specs.measurements.places.name', { spec: name, criterion: place.anchor })}</span>}
      <span className="text-foreground/70">{t(place.reworded ? 'specs.measurements.places.limitThen' : 'specs.measurements.places.limit', { limit: valueWords(place.limit, series) })}</span>
      {place.proposed && <span className={`${TAG} border-border`}>{t('specs.measurements.places.proposed')}</span>}
      {place.beyond && <span className={`${TAG} border-destructive/40 bg-destructive/10`} data-measured-beyond="">{t('specs.measurements.places.beyond')}</span>}
      {place.changed && (
        <ShellLink href={sourcesToCheckPath(at.orgSlug, at.projectKey, place.documentId)} aria-describedby={id} className={LINK} data-measured-look="">
          {t('specs.measurements.places.look')}
        </ShellLink>
      )}
    </li>
  )
}

export function MeasurementRow({ measurement, at }: { measurement: Measurement; at: Place }) {
  const { t } = useTranslation()
  const { series, before, change, places } = measurement
  return (
    <li className="flex min-w-0 flex-col gap-2 px-4 py-4 text-label-sm sm:px-5" data-measurement={series.name}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h3 className="min-w-0 text-label font-semibold wrap-anywhere" dir="auto">{series.name}</h3>
        {change && <ChangeBadge change={change} series={series} />}
        {!series.hasMonthEnd && <NoMonthEnd />}
      </div>
      <SeriesFacts series={series} />
      {before && <p className="text-foreground/70">{t('specs.measurements.before', { value: valueWords(before.average, before), period: periodWords(before) })}</p>}
      {series.sources.length > 0 && <p className="text-foreground/70 wrap-anywhere">{t('specs.measurements.source', { names: formatList(series.sources) })}</p>}
      {places.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-medium">{t('specs.measurements.places.title')}</p>
          <ul className="flex min-w-0 flex-col gap-1">
            {places.map((place) => <PlaceRow key={`${place.documentId}/${place.anchor}`} place={place} measurement={measurement} at={at} />)}
          </ul>
        </div>
      )}
    </li>
  )
}

/** What today's system can say about the questions people have to answer with a number, and a file to write it in. */
export function WhatToMeasure({ system, onSystem, onTemplate }: { system: QualitySystem; onSystem(system: QualitySystem): void; onTemplate(system: QualitySystem): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 text-label-sm sm:px-5`} data-to-measure={system}>
      <h3 id={`${id}-title`} className="text-lg font-semibold tracking-tight">{t('specs.measurements.toMeasure.title')}</h3>
      <p className="max-w-3xl text-foreground/70">{t('specs.measurements.toMeasure.intro')}</p>
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-system`} className="font-medium">{t('specs.measurements.toMeasure.system')}</label>
          <select id={`${id}-system`} className={SPECS_FIELD} value={system} onChange={(event) => onSystem(event.target.value as QualitySystem)} data-to-measure-system="">
            {QUALITY_SYSTEMS.map((s) => <option key={s} value={s}>{t(SYSTEM_KEYS[s])}</option>)}
          </select>
        </div>
        <SecondaryButton className="gap-2" onClick={() => onTemplate(system)} data-to-measure-template=""><Download aria-hidden="true" className="size-4 shrink-0" />{t('specs.measurements.toMeasure.template')}</SecondaryButton>
      </div>
      <ul className="flex min-w-0 flex-col gap-2">
        {TO_MEASURE.filter((m) => m.systems.includes(system)).map((m) => (
          <li key={m.id} className="min-w-0 wrap-anywhere">
            <span className="font-medium">{m.name}</span> <span className="text-foreground/70">({m.unit})</span>
            <span className="block text-foreground/80">{m.what}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function ImportList({ imports, total, mayEdit, onDelete }: { imports: readonly MeasurementImport[]; total: number; mayEdit: boolean; onDelete(one: MeasurementImport): void }) {
  const { t } = useTranslation()
  const id = useId()
  if (imports.length === 0) return null
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} flex min-w-0 flex-col`} data-measurement-imports={total}>
      <h3 id={`${id}-title`} className="border-b border-border px-4 py-3 text-lg font-semibold tracking-tight sm:px-5">{t('specs.measurements.imports.title')}</h3>
      <ul className="flex min-w-0 flex-col divide-y divide-border">
        {imports.map((one) => (
          <li key={one.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-4 py-3 text-label-sm sm:px-5" data-measurement-import={one.id}>
            <span className="flex min-w-0 flex-1 basis-56 flex-col">
              <span className="font-medium wrap-anywhere">{periodWords(one)}</span>
              <span className="text-foreground/70 wrap-anywhere">
                {t(one.by?.name ? 'specs.measurements.imports.by' : 'specs.measurements.imports.on', {
                  names: t('specs.measurements.names', { count: one.names, formatted: formatNumber(one.names) }),
                  rows: t('specs.measurements.rows', { count: one.rows, formatted: formatNumber(one.rows) }),
                  person: one.by?.name ?? '',
                  date: formatDate(one.importedAt),
                })}
                {one.sources.length > 0 && ` ${t('specs.measurements.source', { names: formatList(one.sources) })}`}
              </span>
            </span>
            {mayEdit && <SecondaryButton onClick={() => onDelete(one)} aria-label={t('specs.measurements.imports.deleteOf', { period: periodWords(one), date: formatDate(one.importedAt) })} data-measurement-delete="">{t('specs.measurements.imports.delete')}</SecondaryButton>}
          </li>
        ))}
      </ul>
      {total > imports.length && <p className="px-4 py-3 text-label-sm text-foreground/70 sm:px-5">{t('specs.measurements.imports.more', { count: total - imports.length, formatted: formatNumber(total - imports.length) })}</p>}
    </section>
  )
}

/** The measurements of the page, those first that a requirement needs a look for. */
export function MeasurementList({ value, at }: { value: Measurements; at: Place }) {
  const { t } = useTranslation()
  const items = [...value.items].sort((a, b) => Math.sign(openPlaces(b)) - Math.sign(openPlaces(a)))
  if (items.length === 0) return <p className="text-label-sm" data-measurements-empty="">{t('specs.measurements.empty')}</p>
  return (
    <>
      <ul className={`${SPECS_PANEL} flex min-w-0 flex-col divide-y divide-border`} aria-label={t('specs.measurements.title')} data-measurement-list={value.itemsInAll}>
        {items.map((m) => <MeasurementRow key={m.series.key} measurement={m} at={at} />)}
      </ul>
      {value.itemsInAll > items.length && <p className="text-label-sm text-foreground/70">{t('specs.measurements.more', { count: value.itemsInAll - items.length, formatted: formatNumber(value.itemsInAll - items.length) })}</p>}
    </>
  )
}

type Dialog = { kind: 'import' } | { kind: 'targets' } | { kind: 'delete'; one: MeasurementImport } | null
type Said = { text: string; href?: string; link?: string }

function MeasurementsOf({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const { orgId } = org
  const params = { orgId, projectId: project.id }
  const at = { orgSlug: org.slug, projectKey: project.key }
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; value: Measurements } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [dialog, setDialog] = useState<Dialog>(null)
  const [system, setSystem] = useState<QualitySystem>('batch')
  const [said, setSaid] = useState<Said | null>(null)
  const saidLine = useRef<HTMLParagraphElement>(null)
  const reads = useRef(0)
  const specs = useProjectSpecs(orgId, project.id, client).snapshot
  const agentOn = useMeasurementsAgent(orgId)

  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const value = await client.call('specs.measurements.list', { params: { orgId, projectId: project.id } })
      if (mine === reads.current) setState({ status: 'ready', value })
    } catch (error) {
      if (mine === reads.current) setState((now) => (now.status === 'ready' ? now : { status: 'error', error }))
    }
  }, [client, orgId, project.id])
  useEffect(() => {
    void load()
    return () => {
      reads.current += 1
    }
  }, [load])
  // somebody else's file, a decision on a suggestion with targets, "Still right" on one of them
  useProjectEventsOf(orgId, project.id, (event) => event.type === 'measurements.changed' || event.type === 'requirement_source.changed' || event.type === 'suggestion.changed', () => void load())
  // an effect, because a dialog that is still open keeps the focus from the page behind it
  useEffect(() => {
    if (said) saidLine.current?.focus()
  }, [said])

  const value = state.status === 'ready' ? state.value : null
  const maySuggest = value?.enabled === true && project.allowed.includes('document.suggest') && value.items.some((m) => canHaveTarget(m.series))
  const done = (what: Said) => {
    setDialog(null)
    setSaid(what)
    void load()
  }
  const imported = (answer: ImportedMeasurements) => {
    const text = t('specs.measurements.done.imported', { names: t('specs.measurements.names', { count: answer.items.length, formatted: formatNumber(answer.items.length) }), period: periodWords(answer) })
    done(answer.marked > 0 ? { text: `${text} ${t('specs.measurements.done.marked', { count: answer.marked, formatted: formatNumber(answer.marked) })}`, href: sourcesToCheckPath(org.slug, project.key), link: t('specs.measurements.places.look') } : { text })
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.measurements.title')}>
      <nav aria-label={t('specs.parity.backLabel')}>
        <ShellLink href={featuresPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.parity.back')}</ShellLink>
      </nav>
      <section className="flex min-w-0 flex-col gap-4" aria-label={t('specs.measurements.title')} data-measurements={state.status}>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <p className="max-w-3xl flex-1 basis-64 text-label-sm text-muted-foreground">{t('specs.measurements.intro')}</p>
          {value?.enabled && (
            <div className="flex min-w-0 flex-wrap gap-2">
              {maySuggest && agentOn && <SecondaryButton onClick={(event) => askAboutMeasurements(params, t('specs.measurements.agentRequest'), event.currentTarget)} data-measurements-ask="">{t('specs.measurements.ask')}</SecondaryButton>}
              {maySuggest && <SecondaryButton onClick={() => setDialog({ kind: 'targets' })} data-measurements-targets="">{t('specs.measurements.targets.button')}</SecondaryButton>}
              {value.mayEdit && <PrimaryButton onClick={() => setDialog({ kind: 'import' })} data-measurements-import="">{t('specs.measurements.import.button')}</PrimaryButton>}
            </div>
          )}
        </div>
        <div role="status" data-press-result="" className="empty:hidden">
          {said && (
            <p ref={saidLine} tabIndex={-1} className="rounded-md border border-border bg-accent-tint px-3 py-2 text-label-sm wrap-anywhere focus:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-measurements-said="">
              {said.text}
              {said.href && <> <ShellLink href={said.href} className={LINK}>{said.link}</ShellLink></>}
            </p>
          )}
        </div>
        {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.measurements.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={measurementsProblem(state.error)} onRetry={() => void load()} />}
        {value && (
          <>
            {!value.enabled && <Notice tone="info">{t('specs.measurements.off')}</Notice>}
            <MeasurementList value={value} at={at} />
            <MapTargets org={org} projectId={project.id} projectKey={project.key} client={client} />
            {value.enabled && value.mayEdit && <WhatToMeasure system={system} onSystem={setSystem} onTemplate={(s) => saveBlobAs(new Blob([spreadsheetOf(measurementTemplate(s))], { type: 'text/csv' }), 'measurements.csv')} />}
            <ImportList imports={value.imports} total={value.importsInAll} mayEdit={value.mayEdit} onDelete={(one) => setDialog({ kind: 'delete', one })} />
          </>
        )}
      </section>
      {dialog?.kind === 'import' && <ImportDialog client={client} params={params} onClose={() => setDialog(null)} onStale={() => void load()} onImported={imported} />}
      {dialog?.kind === 'targets' && value && (
        <TargetsDialog
          client={client}
          params={params}
          measurements={value.items}
          specs={byTitle(specs.items)}
          specsLoading={specs.status === 'loading'}
          onClose={() => setDialog(null)}
          onStale={() => void load()}
          onSuggested={(answer, spec) => done({ text: t('specs.measurements.done.suggested', { count: answer.criteria.length, formatted: formatNumber(answer.criteria.length), spec: spec.title }), href: specPath(org.slug, project.key, spec.slug, 'requirements'), link: t('specs.measurements.done.open') })}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          name="measurements-delete"
          title={t('specs.measurements.imports.deleteTitle')}
          description={<p>{t('specs.measurements.imports.deleteText', { period: periodWords(dialog.one) })}</p>}
          confirmLabel={t('specs.measurements.imports.delete')}
          busyLabel={t('specs.measurements.imports.deleting')}
          danger
          describe={measurementsProblem}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await unlessGone(client.call('specs.measurements.delete', { params: { ...params, importId: dialog.one.id } }))
            done({ text: t('specs.measurements.done.deleted') })
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function MeasurementsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <MeasurementsOf key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
