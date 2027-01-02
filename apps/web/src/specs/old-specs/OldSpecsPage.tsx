/**
 * RUL-9, `/o/:orgSlug/specs/:projectKey/old-specs` (and `/<plan>`): all old specs of a folder or a connected source,
 * compared with today's documents.
 *
 * - Somebody who may edit the project's documents chooses the place. The files are sorted at once, which costs nothing;
 *   the page says how many are compared and what that costs, and starts the agent only when somebody presses the button.
 * - The runs follow one another by themselves (docs/specs/old-specs.md). Everyone who reads the documents reads the result,
 *   of the files that they may read.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Files as FilesIcon } from 'lucide-react'
import type { OldSpecPlace, OldSpecPlanHead, OldSpecPlans, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { PrimaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { wayFromHere, useShellSearch } from '../../shell/router'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { useSendOf } from '../hooks/use-send'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { describedBy, Field } from '../parity/parts'
import { backToOldSystemPath, knowledgePath, oldSpecsPath, oldSpecsPlanPath } from '../paths'
import { doneOf, filesOf, oldSpecsProblem, placeGroups, placeName, placeValue, type OldSpecsProblem } from './model'
import { LINK, PlanBadge, type Place } from './parts'
import { PlanView } from './PlanView'

/** Where the old specs are. A place without files that can be read is not in the list. */
export function PlaceForm({ places, busy, problem, planHref, onChoose }: { places: readonly OldSpecPlace[]; busy: boolean; problem: OldSpecsProblem | null; planHref(id: string): string; onChoose(place: Pick<OldSpecPlace, 'kind' | 'id'>): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [chosen, setChosen] = useState('')
  const [touched, setTouched] = useState(false)
  const place = places.find((p) => placeValue(p) === chosen) ?? null
  const fault = touched && !place ? t('specs.oldSpecs.place.missing') : null
  return (
    <form
      className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        setTouched(true)
        if (!place) return void document.getElementById(id)?.focus()
        onChoose({ kind: place.kind, id: place.id })
      }}
      data-old-specs-new=""
    >
      <Field id={id} label={t('specs.oldSpecs.place.label')} hint={t('specs.oldSpecs.place.hint')} fault={fault}>
        <select id={id} className={`${SPECS_FIELD} truncate`} value={place ? chosen : ''} disabled={busy} onChange={(event) => setChosen(event.target.value)} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(id, true, fault !== null)}>
          <option value="">{t('specs.oldSpecs.place.choose')}</option>
          {placeGroups(places).map((g) => (
            <optgroup key={g.key} label={t(g.key)}>
              {g.places.map((p) => <option key={placeValue(p)} value={placeValue(p)}>{t('specs.oldSpecs.place.option', { name: placeName(p), count: p.files, number: formatNumber(p.files, { locale }) })}</option>)}
            </optgroup>
          ))}
        </select>
      </Field>
      <SpecsProblemNotice problem={problem} />
      {problem?.planId && <p className="text-label-sm"><ShellLink href={planHref(problem.planId)} className={LINK} data-old-specs-there="">{t('specs.oldSpecs.refused.open')}</ShellLink></p>}
      <PrimaryButton type="submit" className="self-start" disabled={busy} aria-disabled={busy} data-old-specs-look="">{t(busy ? 'specs.oldSpecs.place.busy' : 'specs.oldSpecs.place.button')}</PrimaryButton>
    </form>
  )
}

export function PlanList({ plans, hrefOf }: { plans: readonly OldSpecPlanHead[]; hrefOf(id: string): string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <h2 id={id} className="text-label-lg font-semibold">{t('specs.oldSpecs.list.title')}</h2>
      <ul role="list" className={`${SPECS_PANEL} min-w-0 divide-y divide-border`} data-old-specs-plans={plans.length}>
        {plans.map((p) => (
          <li key={p.id} className="flex min-w-0 flex-col gap-1 px-4 py-3 text-label-sm">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <ShellLink href={hrefOf(p.id)} className={`${LINK} text-label font-medium wrap-anywhere`} data-old-specs-link={p.id}><bdi>{p.name}</bdi></ShellLink>
              <PlanBadge state={p.state} />
            </div>
            <p className="min-w-0 text-foreground/70">
              {t('specs.oldSpecs.now.files', { done: formatNumber(doneOf(p), { locale }), count: filesOf(p), number: formatNumber(filesOf(p), { locale }) })}{' '}
              {p.counts.differs > 0 && <>{t('specs.oldSpecs.list.differs', { count: p.counts.differs, number: formatNumber(p.counts.differs, { locale }) })} </>}
              {t('specs.oldSpecs.now.madeOn', { date: formatDate(p.createdAt, { locale }) })}
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Plans({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const at: Place = { orgSlug: org.slug, projectKey: project.key }
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const [data, setData] = useState<OldSpecPlans | null>(null)
  const [unread, setUnread] = useState<OldSpecsProblem | null>(null)
  const round = useRef(0)
  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const answer = await client.call('specs.oldSpecs.list', { params })
      if (mine !== round.current) return
      setData(answer)
      setUnread(null)
    } catch (error) {
      if (mine === round.current) setUnread(oldSpecsProblem(error))
    }
  }, [client, params])
  useEffect(() => {
    void read()
    return () => {
      // an answer after the page is left is nobody's
      round.current += 1
    }
  }, [read])
  const readAgain = useCallback(() => void read(), [read])
  useProjectEvents(org.orgId, project.id, readAgain)
  const { busy, problem, send } = useSendOf(oldSpecsProblem, readAgain)
  const hrefOf = (id: string) => oldSpecsPlanPath(at.orgSlug, at.projectKey, id)
  const choose = (place: Pick<OldSpecPlace, 'kind' | 'id'>) => void send(async () => {
    const leadOn = wayFromHere()
    leadOn(hrefOf((await client.call('specs.oldSpecs.create', { params, body: { place } })).id))
  })

  if (!data) return unread ? <SpecsProblemNotice problem={unread} onRetry={readAgain} /> : <SkeletonRows rows={5} label={t('specs.oldSpecs.loading')} />
  const { plans, places, enabled, mayRun } = data
  return (
    <>
      {!enabled && <p className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-old-specs-off="">{t('specs.oldSpecs.off')}</p>}
      {unread && <SpecsProblemNotice problem={unread} onRetry={readAgain} />}
      {mayRun && places.length > 0 && <PlaceForm places={places} busy={busy} problem={problem} planHref={hrefOf} onChoose={choose} />}
      {mayRun && places.length === 0 && (
        <ProjectEmpty icon={FilesIcon} data-old-specs-no-place="">
          <h2 className="text-label-lg font-semibold">{t('specs.oldSpecs.place.none')}</h2>
          <p className="max-w-xl text-label-sm text-foreground/70">{t('specs.oldSpecs.place.noneHow')}</p>
          <ShellLink href={knowledgePath(at.orgSlug, at.projectKey)} className={`${LINK} text-label-sm`}>{t('specs.oldSpecs.place.toKnowledge')}</ShellLink>
        </ProjectEmpty>
      )}
      {plans.length > 0 && <PlanList plans={plans} hrefOf={hrefOf} />}
      {plans.length === 0 && !mayRun && (
        <ProjectEmpty icon={FilesIcon} data-old-specs-none="">
          <h2 className="text-label-lg font-semibold">{t('specs.oldSpecs.list.none')}</h2>
          {enabled && <p className="max-w-xl text-label-sm text-foreground/70">{who('specs.oldSpecs.list.noneReader')}</p>}
        </ProjectEmpty>
      )}
    </>
  )
}

function OldSpecs({ org, project, client, planId }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; planId: string | null }) {
  const { t } = useTranslation()
  const system = backToOldSystemPath(org.slug, project.key, useShellSearch())
  const back = system ? { href: system, label: t('specs.oldSystem.title') } : planId === null ? { href: knowledgePath(org.slug, project.key), label: t('specs.oldSpecs.backToKnowledge') } : { href: oldSpecsPath(org.slug, project.key), label: t('specs.oldSpecs.back') }
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="knowledge" title={t('specs.oldSpecs.title')}>
      <nav aria-label={t('specs.parity.backLabel')}>
        <ShellLink href={back.href} className="text-label-sm text-foreground/70 hover:text-accent">{back.label}</ShellLink>
      </nav>
      <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.oldSpecs.intro')}</p>
      {planId === null ? <Plans org={org} project={project} client={client} /> : <PlanView key={planId} org={org} project={project} client={client} planId={planId} />}
    </ProjectFrame>
  )
}

export default function OldSpecsPage({ projectKey, planId = null, client = platform }: { projectKey: string; planId?: string | null; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <OldSpecs key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} planId={planId} />} />
}
