/**
 * PGE-1: the page of a document while its project, or the document, is read: tree and agent stand where they stood, and only the text waits.
 * On the page of the knowledge files (KNW-1), which has another tree, that waits too.
 */
import { useTranslation } from 'react-i18next'
import { DocumentTree } from '../contents/DocumentTree'
import { ProjectFrame } from '../components/ProjectFrame'
import { documentLoading, type DocumentLoadingProps } from '../components/project-frame-context'
import { SkeletonRows } from '../components/parts'
import { DocumentFrame, InFrame, TREE_TITLE_ID } from './DocumentFrame'

documentLoading.Page = function DocumentLoading({ client, orgId, orgSlug, project, current }: DocumentLoadingProps) {
  const { t } = useTranslation()
  const isKnowledge = current === 'knowledge'
  const words = t(isKnowledge ? 'specs.knowledge.loading' : 'specs.project.spec.loadingDocument')
  const tree = isKnowledge ? (
    <>
      <InFrame part="tree"><h2 id={TREE_TITLE_ID}>{t('specs.project.tabs.knowledge')}</h2></InFrame>
      <SkeletonRows rows={6} label={words} />
    </>
  ) : (
    <DocumentTree client={client} orgId={orgId} orgSlug={orgSlug} project={project} />
  )
  return (
    <ProjectFrame orgSlug={orgSlug} project={project} current={current} loading whole>
      <DocumentFrame label={words} tree={tree} treeOf={isKnowledge ? 'files' : 'requirements'}>
        <SkeletonRows rows={8} label={words} />
      </DocumentFrame>
    </ProjectFrame>
  )
}
