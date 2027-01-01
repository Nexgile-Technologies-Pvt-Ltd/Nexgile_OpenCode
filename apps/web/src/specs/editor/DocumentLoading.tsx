/**
 * PGE-1: the page of a document while its project, or the document, is read: tree and agent stand where they stood, and only the text waits.
 * On the pages of the knowledge files (KNW-1) and of the skills, which have a tree of their own, that waits too.
 */
import { useTranslation } from 'react-i18next'
import { DocumentTree } from '../contents/DocumentTree'
import { ProjectFrame } from '../components/ProjectFrame'
import { documentLoading, type DocumentLoadingProps } from '../components/project-frame-context'
import { SkeletonRows } from '../components/parts'
import { AlertsToCome } from './DocumentAlerts'
import { DocumentFrame, InFrame, TREE_TITLE_ID } from './DocumentFrame'

/** The places with another tree than that of the documents. */
const OWN_TREES = {
  knowledge: { title: 'specs.project.tabs.knowledge', words: 'specs.knowledge.loading', treeOf: 'files' },
  skills: { title: 'specs.project.tabs.skills', words: 'specs.project.spec.loadingDocument', treeOf: 'skills' },
} as const

documentLoading.Page = function DocumentLoading({ client, orgId, orgSlug, project, current }: DocumentLoadingProps) {
  const { t } = useTranslation()
  const own = current === 'knowledge' || current === 'skills' ? OWN_TREES[current] : null
  const words = t(own?.words ?? 'specs.project.spec.loadingDocument')
  const tree = own ? (
    <>
      <InFrame part="tree"><h2 id={TREE_TITLE_ID}>{t(own.title)}</h2></InFrame>
      <SkeletonRows rows={6} label={words} />
    </>
  ) : (
    <DocumentTree client={client} orgId={orgId} orgSlug={orgSlug} project={project} />
  )
  return (
    <ProjectFrame orgSlug={orgSlug} project={project} current={current} loading whole>
      <DocumentFrame label={words} tree={tree} treeOf={own?.treeOf ?? 'requirements'}>
        <SkeletonRows rows={8} label={words} />
        <AlertsToCome />
      </DocumentFrame>
    </ProjectFrame>
  )
}
