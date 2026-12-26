/**
 * A Word file or a PDF someone asked for, `/o/:orgSlug/specs/:KEY/files/:fileId` (SGN-3), where the notification leads: being made,
 * ready to download, or why it could not be made. Only that person has the page; a file that is gone after its seven
 * days says so.
 */
import { useTranslation } from 'react-i18next'
import type { PlatformClient } from '@nexgile/platform-client'
import { Notice, PRIMARY_BUTTON_CLASS } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { useSpecsTitle } from '../components/page-title'
import { KeyBadge, ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { projectPath } from '../paths'
import { FileProgress } from './FileProgress'
import { fileDownloadPath } from './model'
import { useDocumentFile } from './useDocumentFile'

export default function DocumentFilePage({ projectKey, fileId, client = platform }: { projectKey: string; fileId: string; client?: Pick<PlatformClient, 'call'> }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const { file, problem, retry } = useDocumentFile(client, org.orgId, fileId)
  useSpecsTitle(t('specs.docFiles.page.title'), projectKey)
  return (
    <div className="flex w-full min-w-0 max-w-full flex-col gap-4 px-4 pt-3 pb-6 font-sans text-foreground sm:px-8 sm:pt-6 sm:pb-10" data-document-file-page={fileId}>
      <nav aria-label={t('specs.project.home.title')} className="text-label-sm">
        <ShellLink href={projectPath(org.slug, projectKey)} className="inline-flex items-center gap-2 hover:text-accent">
          {t('specs.docFiles.page.back')} <KeyBadge projectKey={projectKey} />
        </ShellLink>
      </nav>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('specs.docFiles.page.title')}</h1>
      {!file && !problem && <SkeletonRows rows={2} />}
      {problem?.gone && (
        <div data-document-file="gone">
          <Notice tone="info">{t('specs.docFiles.page.gone')}</Notice>
        </div>
      )}
      {problem && !problem.gone && <SpecsProblemNotice problem={problem} onRetry={retry} />}
      {file && !problem && <FileProgress file={file} />}
      {file?.status === 'ready' && !problem && (
        <p>
          <a href={fileDownloadPath(org.orgId, file.id)} download className={PRIMARY_BUTTON_CLASS} data-document-file-download="">{t('specs.docFiles.download')}</a>
        </p>
      )}
    </div>
  )
}
