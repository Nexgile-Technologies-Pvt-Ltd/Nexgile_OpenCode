/** PGE-1: the page of a document while its project, or the document, is read: tree and agent stand where they stood, and only the text waits. */
import { useTranslation } from 'react-i18next'
import { DocumentTree } from '../contents/DocumentTree'
import { ProjectFrame } from '../components/ProjectFrame'
import { documentLoading, type DocumentLoadingProps } from '../components/project-frame-context'
import { SkeletonRows } from '../components/parts'
import { DocumentFrame } from './DocumentFrame'

documentLoading.Page = function DocumentLoading({ client, orgId, orgSlug, project, current }: DocumentLoadingProps) {
  const { t } = useTranslation()
  return (
    <ProjectFrame orgSlug={orgSlug} project={project} current={current} loading whole>
      <DocumentFrame label={t('specs.project.spec.loadingDocument')} tree={<DocumentTree client={client} orgId={orgId} orgSlug={orgSlug} project={project} />}>
        <SkeletonRows rows={8} label={t('specs.project.spec.loadingDocument')} />
      </DocumentFrame>
    </ProjectFrame>
  )
}
