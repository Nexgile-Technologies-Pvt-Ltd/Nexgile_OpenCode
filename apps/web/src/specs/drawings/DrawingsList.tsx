/** The clickable designs and slides of a project, `…/knowledge/drawings` (KNW-5): one row each, and the two ways to a new one. */
import { useCallback, useState, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { FileUp, MousePointerClick, Presentation, Sparkles } from 'lucide-react'
import type { Drawing, DrawingList as Drawings } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { useWayFromHere } from '../../shell/router'
import type { RowWords } from '../components/ListRow'
import { EmptyWays } from '../components/EmptyWays'
import { PageBar } from '../components/PageBar'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { RowList } from '../components/RowList'
import { InFrame } from '../editor/DocumentFrame'
import type { ReadState } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { drawingPath } from '../paths'
import { askForDrawing, useDrawingAgent } from './ask-agent'
import { UploadDrawingDialog } from './dialogs'
import { drawingProblem, drawnOf, KIND_KEYS } from './model'

export function DrawingsList({ client, orgId, orgSlug, project, read, reload, headingRef }: {
  client: SpecsClient
  orgId: string
  orgSlug: string
  project: { id: string; key: string }
  read: ReadState<Drawings>
  reload(quiet: boolean): Promise<void>
  headingRef?: Ref<HTMLHeadingElement>
}) {
  const leadOn = useWayFromHere()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const agentOn = useDrawingAgent(orgId)
  const [isUploading, setUploading] = useState(false)
  const list = read.status === 'ready' ? read.value : null
  const mayMake = list !== null && list.mayEdit && list.enabled
  const ask = (from: Element | null) => void askForDrawing({ orgId, projectId: project.id, request: t('specs.drawings.ask.any'), from })
  const rowOf = useCallback((drawing: Drawing): RowWords => {
    const Icon = drawing.kind === 'slides' ? Presentation : MousePointerClick
    return {
      id: drawing.id,
      name: drawing.title,
      second: drawnOf(drawing) ?? t(KIND_KEYS[drawing.kind]),
      symbol: <Icon aria-hidden="true" className="size-4" />,
      chips: drawing.isDraft ? [<span key="draft" className="drawing-draft" data-drawing-row-draft="">{t('specs.drawings.draft.short')}</span>] : [],
      facts: [
        ...(drawing.openComments > 0 ? [t('specs.drawings.list.comments', { count: drawing.openComments })] : []),
        t('specs.drawings.list.version', { version: formatNumber(drawing.version, { locale }), when: formatDate(drawing.updatedAt, { locale }) }),
      ] as unknown as RowWords['facts'],
      href: drawingPath(orgSlug, project.key, drawing.id),
    }
  }, [t, locale, orgSlug, project.key])
  const upload = { label: t('specs.drawings.upload.open'), onPress: () => setUploading(true) }
  return (
    <>
      <InFrame part="bar">
        <PageBar
          headingRef={headingRef}
          title={t('specs.drawings.title')}
          actions={list && list.items.length > 0 && mayMake ? [
            agentOn && { id: 'make', label: t('specs.drawings.make'), icon: Sparkles, primary: true, onSelect: ask, data: { 'data-drawing-make': '' } },
            { id: 'upload', label: upload.label, icon: FileUp, onSelect: upload.onPress, data: { 'data-drawing-upload': '' } },
          ] : []}
        />
      </InFrame>
      <div className="flex min-w-0 flex-col gap-4 font-sans text-foreground" data-drawings-page={list?.items.length ?? ''}>
        {read.status === 'loading' && <SkeletonRows rows={4} label={t('specs.drawings.list.loading')} />}
        {read.status === 'error' && <SpecsProblemNotice problem={drawingProblem(read.error)} onRetry={() => void reload(false)} />}
        {list && !list.enabled && <Notice tone="info">{t('specs.drawings.errors.off')}</Notice>}
        {list && list.items.length === 0 && (
          mayMake && agentOn ? <EmptyWays icon={MousePointerClick} heading={t('specs.drawings.empty.title')} sentence={t('specs.drawings.empty.text')} main={{ label: t('specs.drawings.make'), onPress: () => ask(document.activeElement) }} others={[upload]} />
            : mayMake ? <EmptyWays icon={MousePointerClick} heading={t('specs.drawings.empty.title')} sentence={t('specs.drawings.empty.text')} main={upload} />
              : <p className="text-label-sm">{t('specs.drawings.empty.nothing')}</p>
        )}
        {list && list.items.length > 0 && <RowList items={list.items} rowOf={rowOf} label={t('specs.drawings.title')} />}
      </div>
      {isUploading && (
        <UploadDrawingDialog
          client={client}
          orgId={orgId}
          projectId={project.id}
          onClose={() => setUploading(false)}
          onMade={(drawing) => {
            setUploading(false)
            void reload(true)
            leadOn(drawingPath(orgSlug, project.key, drawing.id))
          }}
        />
      )}
    </>
  )
}
