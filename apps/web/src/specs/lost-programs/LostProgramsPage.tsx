/**
 * The programs of the project whose source is lost, `/o/:orgSlug/specs/:projectKey/lost-programs` (DBR-10,
 * docs/specs/lost-programs.md): what is known of each, what waits for a person, and a program to add. For everyone who reads the
 * whole project; whoever edits it adds one.
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, Plus } from 'lucide-react'
import type { LostProgram, LostProgramHead, LostPrograms, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate, formatList, formatNumber } from '../../format'
import { PrimaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useWayFromHere } from '../../shell/router'
import { ProjectFrame } from '../components/ProjectFrame'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { featuresPath, lostProgramPath } from '../paths'
import { ProgramDialog } from './dialogs'
import { lostProblem } from './model'
import { OffNotice, PANEL } from './parts'

export default function LostProgramsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ProgramsOf org={org} project={project} client={client} />} />
}

export function ProgramRow({ program, href }: { program: LostProgramHead; href: string }) {
  const { t } = useTranslation()
  const facts = formatList([
    t('specs.lostPrograms.screens', { count: program.screens, formatted: formatNumber(program.screens) }),
    ...(program.waiting > 0 ? [t('specs.lostPrograms.list.waiting', { count: program.waiting, formatted: formatNumber(program.waiting) })] : []),
    ...(program.questions > 0 ? [t('specs.lostPrograms.list.questions', { count: program.questions, formatted: formatNumber(program.questions) })] : []),
  ])
  return (
    <li className="flex min-w-0 flex-col gap-1 px-4 py-3 text-label-sm sm:px-5" data-lost-program={program.name}>
      <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <ShellLink href={href} className="min-w-0 rounded-sm text-label font-semibold underline underline-offset-2 wrap-anywhere hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><span dir="auto">{program.name}</span></ShellLink>
        {program.running && <span className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5" data-lost-running=""><Bot aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.lostPrograms.list.running')}</span>}
      </span>
      {program.about && <span className="line-clamp-2 text-foreground/80 wrap-anywhere" dir="auto">{program.about}</span>}
      <span className="text-foreground/70" data-lost-facts="">{facts}</span>
      <span className="text-foreground/70">
        {t(program.kind === 'web' ? 'specs.lostPrograms.list.web' : 'specs.lostPrograms.list.pictures')} {t(program.createdBy?.name ? 'specs.lostPrograms.list.addedBy' : 'specs.lostPrograms.list.added', { name: program.createdBy?.name ?? '', date: formatDate(program.createdAt) })}
      </span>
    </li>
  )
}

function ProgramsOf({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const who = useWhoCan()
  const { orgId } = org
  const read = useCallback((): Promise<LostPrograms> => client.call('specs.lostPrograms.list', { params: { orgId, projectId: project.id } }), [client, orgId, project.id])
  const { state, reload } = useQuietRead(read, orgId, project.id)
  const [adding, setAdding] = useState(false)
  const value = state.status === 'ready' ? state.value : null
  const mayAdd = value?.enabled === true && value.mayEdit
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.lostPrograms.title')}>
      <nav aria-label={t('specs.parity.backLabel')}>
        <ShellLink href={featuresPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.parity.back')}</ShellLink>
      </nav>
      <section className="flex min-w-0 flex-col gap-4" aria-label={t('specs.lostPrograms.title')} data-lost-programs={state.status}>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <p className="max-w-3xl flex-1 basis-64 text-label-sm text-muted-foreground">{t('specs.lostPrograms.intro')}</p>
          {mayAdd && value.programs.length > 0 && <PrimaryButton className="gap-2" onClick={() => setAdding(true)} data-lost-add=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.program.add')}</PrimaryButton>}
        </div>
        {state.status === 'loading' && <SkeletonRows label={t('specs.lostPrograms.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={lostProblem(state.error)} onRetry={() => void reload(false)} />}
        {value && !value.enabled && <OffNotice />}
        {value && value.programs.length > 0 && (
          <ul className={`${SPECS_PANEL} flex min-w-0 flex-col divide-y divide-border`} aria-label={t('specs.lostPrograms.title')}>
            {value.programs.map((p) => <ProgramRow key={p.id} program={p} href={lostProgramPath(org.slug, project.key, p.id)} />)}
          </ul>
        )}
        {value?.enabled && value.programs.length === 0 && (
          <div className={PANEL} data-lost-none="">
            <h2 className="text-label-lg font-semibold">{t('specs.lostPrograms.none.title')}</h2>
            <p className="max-w-3xl">{who(value.mayEdit ? 'specs.lostPrograms.none.text' : 'specs.lostPrograms.none.reader')}</p>
            {value.mayEdit && (
              <>
                <ol className="flex max-w-3xl list-decimal flex-col gap-1 pl-5">
                  {(['one', 'two', 'three', 'four'] as const).map((step) => <li key={step}>{t(`specs.lostPrograms.none.steps.${step}`)}</li>)}
                </ol>
                <PrimaryButton className="gap-2 self-start" onClick={() => setAdding(true)} data-lost-add=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.program.add')}</PrimaryButton>
              </>
            )}
          </div>
        )}
        {value && !value.enabled && value.programs.length === 0 && <p className="text-label-sm">{t('specs.lostPrograms.none.title')}</p>}
      </section>
      {adding && (
        <ProgramDialog
          client={client}
          params={{ orgId, projectId: project.id }}
          orgSlug={org.slug}
          program={null}
          onClose={() => setAdding(false)}
          onStale={() => void reload(true)}
          onSaved={(program: LostProgram) => leadOn(lostProgramPath(org.slug, project.key, program.id))}
        />
      )}
    </ProjectFrame>
  )
}
