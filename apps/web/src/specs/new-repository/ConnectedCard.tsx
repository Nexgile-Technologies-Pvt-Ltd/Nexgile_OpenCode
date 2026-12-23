/**
 * What connecting a new repository made (SCP-9): its default branch and whether the host protects it, the pull request
 * with the product and steering documents (read until it is there), the first work item, and, when the host says so,
 * that the repository was not made from the template. Shown until the person leaves the page.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { Notice } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { workItemPath } from '../paths'
import { followExport, type ExportEnd } from '../repo/follow-export'
import { exportRequestKeys, repoProblem } from '../repo/model'
import { hostName, protectionUrl } from './model'
import type { Connected } from './NewRepository'

export function ConnectedCard({ org, project, client, connected }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; connected: Connected }) {
  const { t } = useTranslation()
  const id = useId()
  const { creation, answer } = connected
  const host = hostName(creation.provider)
  const heading = useRef<HTMLHeadingElement>(null)
  const [end, setEnd] = useState<ExportEnd | null>(null)
  const exportId = answer.export.state === 'started' ? answer.export.exportId : null
  useEffect(() => heading.current?.focus(), [])
  useEffect(() => (exportId ? followExport(client, org.orgId, exportId, setEnd) : undefined), [client, org.orgId, exportId])

  const failed =
    answer.export.state !== 'not_started'
      ? end?.kind === 'failed'
        ? end.problem
        : null
      : answer.export.reason === 'base_branch_not_found'
        ? { key: 'specs.newRepository.done.noBranch', values: undefined }
        : answer.export.reason === 'restricted_sources'
          ? { key: 'specs.newRepository.done.restricted', values: undefined }
        : repoProblem({ code: 'conflict', details: { reason: answer.export.reason, provider: creation.provider } })
  const link = 'font-medium text-accent underline underline-offset-4'
  return (
    <article aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3 rounded-lg border border-accent/30 bg-accent-tint p-4 text-label-sm" data-repository-connected={answer.repository.fullName}>
      <h4 id={`${id}-title`} ref={heading} tabIndex={-1} className="font-semibold wrap-anywhere focus-visible:outline-none">{t('specs.newRepository.done.title', { name: answer.repository.fullName })}</h4>
      {answer.fromTemplate === false && <Notice tone="info">{t('specs.newRepository.done.notFromTemplate', { host, template: creation.templateName })}</Notice>}
      <ul className="flex list-disc flex-col gap-1.5 ps-5">
        <li data-branch-protection={answer.protected === null ? 'unknown' : answer.protected ? 'on' : 'off'}>
          {answer.defaultBranch === null
            ? t('specs.newRepository.done.empty')
            : answer.protected
              ? t('specs.newRepository.done.protected', { branch: answer.defaultBranch })
              : t(answer.protected === null ? 'specs.newRepository.done.protectionUnknown' : 'specs.newRepository.done.unprotected', { branch: answer.defaultBranch, host })}
          {answer.defaultBranch !== null && !answer.protected && <>{' '}<a href={protectionUrl(creation.url, creation.provider)} target="_blank" rel="noopener noreferrer" className={link}>{t('specs.newRepository.done.protect')}</a></>}
        </li>
        <li data-export-state={failed ? 'failed' : end?.kind === 'pullRequest' ? 'opened' : 'running'}>
          <span role="status">
            {failed
              ? <>{t('specs.newRepository.done.noExport')} {t(failed.key, failed.values)}</>
              : end?.kind === 'pullRequest'
                ? <>{t('specs.newRepository.done.exported')} <a href={end.url} target="_blank" rel="noopener noreferrer" className={link}>{t(exportRequestKeys(end.url).open, { number: end.number })}</a></>
                : t(creation.provider === 'github' ? 'specs.newRepository.done.exporting' : 'specs.newRepository.done.exportingGitLab')}
          </span>
        </li>
        {answer.workItem && (
          <li>
            {t('specs.newRepository.done.workItem')}{' '}
            <ShellLink href={workItemPath(org.slug, project.key, answer.workItem.key)} className={link}>{t('specs.newRepository.done.workItemLink', { key: answer.workItem.key })}</ShellLink>
          </li>
        )}
      </ul>
    </article>
  )
}
