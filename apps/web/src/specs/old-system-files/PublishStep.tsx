/** OLD-7: the step **Publish** of an old system (docs/specs/publish-old-system.md): choose, get the files, and see what was published before. */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { OldSystemPublication, SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useSession } from '../../shell/session'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK_WRAP } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { ProjectParams } from '../old-system/useOldSystem'
import { featurePath, requirementsPath } from '../paths'
import { CheckFile } from './CheckFile'
import { Publications } from './Publications'
import { PublishForm } from './PublishForm'
import { usePublications } from './usePublications'

export interface PublishStepProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  params: ProjectParams
  systemId: string
  /** The step in which new words for rules are accepted. */
  checkHref: string
  seq: number
  /** The step above says something else now. */
  onChanged(): void
}

export function PublishStep({ org, project, client, params, systemId, checkHref, seq, onChanged }: PublishStepProps) {
  const { t } = useTranslation()
  const { session } = useSession()
  const { view, problem, readAgain, show } = usePublications(client, params, systemId, seq)
  const list = useRef<HTMLDivElement>(null)
  /** The publishing that was just asked for: it is shown, below what may be a long form. */
  const asked = useRef<string | null>(null)
  const publications = view?.publications
  useEffect(() => {
    if (asked.current === null || !publications?.some((p) => p.id === asked.current)) return
    asked.current = null
    list.current?.scrollIntoView({ block: 'nearest' })
  }, [publications])
  const onPublished = (publication: OldSystemPublication) => {
    asked.current = publication.id
    show({ publication })
    onChanged()
  }
  if (!view) return problem ? <SpecsProblemNotice problem={problem} onRetry={readAgain} /> : <SkeletonRows rows={5} label={t('specs.oldSystemFiles.loading')} />
  return (
    <div className="@container flex min-w-0 flex-col gap-5" data-publish-step={view.enabled ? 'on' : 'off'}>
      {problem && <SpecsProblemNotice problem={problem} onRetry={readAgain} />}
      {view.enabled ? <PublishForm {...{ client, params, systemId, checkHref, view, seq, onPublished }} onNames={(names) => show({ names })} onStale={readAgain} /> : <p className="max-w-3xl text-label-sm" data-publish-off="">{t('specs.oldSystemFiles.form.off')}</p>}
      {view.enabled && <OtherFile href={requirementsPath(org.slug, project.key)} />}
      <div ref={list} className="min-w-0"><Publications {...{ client, params, systemId }} publications={view.publications} userId={session?.user.id ?? null} featureHref={(name) => featurePath(org.slug, project.key, name)} /></div>
      {view.publications.some((p) => p.files.length > 0) && <CheckFile publications={view.publications} />}
    </div>
  )
}

/** QAL-2: the other file that a project can give away has the pages themselves (`doc-files/OldSystemRules.tsx` says it the other way round). */
export function OtherFile({ href }: { href: string }) {
  const { t } = useTranslation()
  return (
    <p className="max-w-3xl text-label-sm wrap-anywhere text-foreground/70" data-publish-other="">
      {t('specs.oldSystemFiles.other.text')} <ShellLink href={href} className={SPECS_LINK_WRAP}>{t('specs.oldSystemFiles.other.link')}</ShellLink>
    </p>
  )
}
