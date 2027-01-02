/** What is different between two versions (STU-7): in words, in the picture and in the files, each with an address of its own. */
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { LoadingRows } from '../../shell/LoadingState'
import { ArrowLeftRight, FileCode, Text, Workflow, type LucideIcon } from 'lucide-react'
import type { StudioVersion } from '@nexgile/platform-client'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { formatDateTime } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import type { StudioClient } from '../home-store'
import { studioProjectPath } from '../paths'
import { useNameInTitle } from '../project/title'
import { studioProblem } from '../studio-errors'
import { comparisonPath, FORMS, stepTitles, type Form, type Pair, type Place } from './comparison'
import { InFiles } from './InFiles'
import { InPicture } from './InPicture'
import { InWords, talkOf } from './InWords'
import { LINK, makerWords, Problem, SCROLLS } from './parts'
import { useRead } from './use-read'

const VIEWS: Readonly<Record<Form, { label: string; icon: LucideIcon }>> = {
  words: { label: 'studio.changes.form.words', icon: Text },
  picture: { label: 'studio.changes.form.picture', icon: Workflow },
  files: { label: 'studio.changes.form.files', icon: FileCode },
}

export interface ComparisonPageProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  projectId: string
  pair: Pair
  query: URLSearchParams
  newest: { version: number; files: PackageFiles; model: PackageModel }
}

/** One of the two sides. Who made it, and when, `comes` with the comparison: its line has its place from the beginning. */
function End({ title, version, comes }: { title: string | null; version: StudioVersion | undefined; comes: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="min-w-0 flex-1 basis-60" data-end={version?.version ?? 0}>
      {title && <p className="text-label-sm font-semibold">{title}</p>}
      {version && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{makerWords(t, version)}, {formatDateTime(version.at)}</p>}
      {!version && comes && <p aria-hidden="true" className="text-label-sm" data-answer-waits="">&nbsp;</p>}
      {version?.message && <p dir="auto" className="text-label-sm wrap-anywhere">{version.message}</p>}
    </div>
  )
}

export function ComparisonPage({ client, orgId, orgSlug, projectId, pair: { from, to, of = null }, query, newest }: ComparisonPageProps) {
  const { t } = useTranslation()
  const shown = query.get('show')
  const form: Form = FORMS.find((one) => one === shown) ?? FORMS[0]
  const pathOf = useCallback((place: Partial<Place>) => comparisonPath(orgSlug, projectId, { of, from, to, ...place }), [orgSlug, projectId, of, from, to])
  const read = useCallback((signal: AbortSignal) => client.call('studio.versions.compare', { params: { orgId, projectId }, query: { to, ...(from !== null && { from }), ...(of !== null && { of }) } }, { signal }), [client, orgId, projectId, of, from, to])
  const { value: comparison, error, again } = useRead(read)
  const comes = comparison === null && error === null
  const other = comparison?.of ?? null
  const title = from === null ? t('studio.changes.title.whole', { version: to }) : of === null ? t('studio.changes.title.pair', { from, to }) : t('studio.branches.compare.title', { from, to, branch: other?.name ?? t('studio.branches.another') })
  useNameInTitle(title)
  const titles = useMemo(() => stepTitles(newest.model), [newest.model])
  const talk = useMemo(() => comparison && talkOf(comparison, pathOf), [comparison, pathOf])
  const versionOf = (number: number | null) => comparison?.versions.find(({ version }) => version === number)

  const line = Number(query.get('line'))
  const side = query.get('side') === 'before' ? 'before' : 'after'
  // The files can be compared when the words cannot
  const isTooLarge = error !== null && studioProblem(error).key === 'studio.changes.note.tooLarge'
  const files = <InFiles client={client} orgId={orgId} projectId={projectId} pair={{ from, to, of }} file={query.get('file')} wanted={line > 0 ? { side, line } : null} pathOf={pathOf} />
  return (
    <div className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0" data-comparison={`${from ?? 0}-${to}`} data-comparison-of={of ?? undefined} data-comparison-form={form} data-ready={comparison ? '' : undefined}>
      <div className="flex min-w-0 flex-col gap-2 border-b border-border bg-background px-3 py-3 sm:px-4">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 tabIndex={-1} className="text-label-lg font-semibold outline-none">{title}</h2>
          <nav aria-label={t('studio.changes.form.label')} className="flex min-w-0 flex-wrap gap-1">
            {FORMS.map((name) => {
              const { label, icon: Icon } = VIEWS[name]
              return (
                <ShellLink key={name} href={pathOf({ form: name })} aria-current={name === form ? 'page' : undefined} className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-label-sm font-medium hover:bg-fill-hover ${name === form ? 'bg-accent-tint text-accent' : ''}`} data-comparison-view={name}>
                  <Icon aria-hidden="true" className="size-4" />{t(label)}
                </ShellLink>
              )
            })}
          </nav>
        </div>
        <div className="flex min-w-0 flex-wrap items-start gap-x-6 gap-y-2">
          {from !== null && <End title={other ? t('studio.branches.versionOf', { version: from, branch: other.name }) : t('studio.changes.title.from', { version: from })} version={other ? other.version : versionOf(from)} comes={comes} />}
          <End title={from === null ? null : t('studio.changes.title.to', { version: to })} version={versionOf(to)} comes={comes} />
          <p className="flex shrink-0 flex-wrap gap-x-4 gap-y-2">
            {from !== null && (from !== to || of !== null) && <ShellLink href={of === null ? pathOf({ from: to, to: from, form }) : comparisonPath(orgSlug, of, { of: projectId, from: to, to: from, form })} className={`${LINK} inline-flex items-center gap-1`} data-swap=""><ArrowLeftRight aria-hidden="true" className="size-4" />{t('studio.changes.swap')}</ShellLink>}
            <ShellLink href={studioProjectPath(orgSlug, projectId, 'versions')} className={LINK} data-all-versions="">{t('studio.changes.allVersions')}</ShellLink>
          </p>
        </div>
      </div>
      {form === 'files' ? <div className={SCROLLS} data-keeps-place="page">{files}</div>
      : error !== null ? <div className={SCROLLS}>{isTooLarge ? <p className="text-label" data-too-large="">{t('studio.changes.note.tooLarge')} <ShellLink href={pathOf({ form: 'files' })} className={LINK}>{t('studio.changes.note.toFiles')}</ShellLink></p> : <Problem error={error} onRetry={again} />}</div>
      : !comparison || !talk ? <div className={SCROLLS}><LoadingRows label={t('studio.changes.reading')} /></div>
      : form === 'words' ? <div className={SCROLLS} data-keeps-place="page"><InWords comparison={comparison} talk={talk} titles={titles} /></div>
      : <InPicture client={client} orgId={orgId} projectId={projectId} comparison={comparison} newest={newest} talk={talk} titles={titles} place={{ workflow: query.get('workflow'), step: query.get('step'), side }} pathOf={pathOf} />}
    </div>
  )
}
