/** EAS-4: the page of Knowledge with the files that the person is adding. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderUp, Plus, Square } from 'lucide-react'
import { KNOWLEDGE_FILES_AT_ONCE } from '@nexgile/platform-client'
import { EmptyWays } from '../../components/EmptyWays'
import { PageBar } from '../../components/PageBar'
import { InFrame } from '../../editor/DocumentFrame'
import { knowledgePath } from '../../paths'
import type { KnowledgeAdds, KnowledgeWhere } from '../KnowledgeMiddle'
import { sizeWords } from '../model'
import { countsOf } from './entry-words'
import { isUnsent, type AddLine, type AddLineState } from './line'

export function AddingPage({ where, line, now, isElsewhere, adds, canAdd, locale, children }: {
  where: KnowledgeWhere
  line: AddLine
  now: AddLineState
  /** Another tab sends files, or did not send all of its own. */
  isElsewhere: boolean
  adds: KnowledgeAdds
  canAdd: boolean
  locale: string
  /** The list. */
  children: ReactNode
}) {
  const { t } = useTranslation()
  const { entries } = now
  const counts = countsOf(entries)
  const isWorking = counts.looking + counts.waits + counts.sending + counts.reading > 0
  const values = { count: counts.all, size: sizeWords(counts.bytes, locale) }
  const canStop = entries.some((e) => isUnsent(e.state))
  const hasFolders = adds.onAddFolder !== null
  return (
    <>
      <InFrame part="bar">
        <PageBar
          headingRef={where.headingRef}
          title={t('specs.project.tabs.knowledge')}
          fact={counts.all === 0 ? null : t(isWorking ? 'specs.knowledge.adding.fact' : 'specs.knowledge.adding.factDone', values)}
          actions={[
            canStop && { id: 'stop', label: t('specs.knowledge.adding.stop'), icon: Square, onSelect: () => line.stop(), data: { 'data-knowledge-adding-stop': '' } },
            canAdd && { id: 'add-files', label: t('specs.knowledge.tree.add.files'), icon: Plus, primary: true, onSelect: adds.onAddFiles },
          ]}
          menu={canAdd && hasFolders ? [{ id: 'add', entries: [{ id: 'add-folder', label: t('specs.knowledge.adding.addFolder'), icon: FolderUp, onSelect: () => adds.onAddFolder?.() }] }] : []}
        />
      </InFrame>
      {entries.length === 0 && now.later === 0 && !isElsewhere ? (
        <div data-knowledge-adding-empty="">
          <EmptyWays
            icon={FolderUp}
            heading={t('specs.knowledge.adding.empty.title')}
            sentence={canAdd ? t('specs.knowledge.adding.empty.text', { max: KNOWLEDGE_FILES_AT_ONCE }) : t('specs.knowledge.adding.empty.reader')}
            main={canAdd ? { label: t('specs.knowledge.tree.add.files'), onPress: adds.onAddFiles } : { label: t('specs.knowledge.page.gone.back'), href: knowledgePath(where.orgSlug, where.projectKey) }}
            {...(canAdd && hasFolders ? { others: [{ label: t('specs.knowledge.adding.addFolder'), onPress: () => adds.onAddFolder?.() }] as const } : {})}
          />
        </div>
      ) : children}
    </>
  )
}
