/**
 * The block "Do not touch" of a page (MAP-5): of a design document what belongs to the part or the piece that it is about, of a component what
 * belongs to it. What belongs to one of the components that a document describes stands in the card of that one (`MarksInCards`).
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { designBlockNameKey } from '@nexgile/spec-model/design-blocks'
import { SpecsProblemNotice } from '../components/parts'
import { blockNamesOf, type CardRoom } from '../design-docs/DesignBlockView'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectAllows, seesLess } from '../permissions'
import { specsProblem } from '../specs-errors'
import { MarksBlock, type MarksBlockProps } from './MarksBlock'
import { useMarksBeside } from './use-marks'

export interface MarksBesideProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  project: SpecProjectDetail
  of: { documentId: string } | { component: string }
  heading?: MarksBlockProps['heading']
}

export function MarksBeside({ client, orgId, orgSlug, project, of, heading = 'h2' }: MarksBesideProps) {
  const { t } = useTranslation()
  const { state, reload } = useMarksBeside(client, orgId, project.id, of)
  if (state.status === 'loading') return <div data-answer-waits="" />
  if (state.status === 'error') {
    const problem = specsProblem(state.error)
    // a document that the map does not have, and rights that changed, are said by the page
    if (problem.gone || problem.notAllowed) return null
    return <div data-marks-problem=""><p className="text-label-sm">{t('specs.doNotTouch.notRead')}</p><SpecsProblemNotice problem={problem} onRetry={() => void reload(false)} /></div>
  }
  return <MarksBlock at={{ orgSlug, projectKey: project.key }} marks={state.value.filter((m) => m.isOfDocument)} mayDecide={projectAllows(project, 'document.edit') && !seesLess(project)} heading={heading} />
}

export interface MarksInCardsProps {
  client: SpecsClient
  orgId: string
  projectId: string
  documentId: string
  at: MarksBlockProps['at']
  mayDecide: boolean
  editor: Editor
}

/** Draws into the cards of a document's components what must not be touched at each. */
export function MarksInCards({ client, orgId, projectId, documentId, at, mayDecide, editor }: MarksInCardsProps) {
  const { state } = useMarksBeside(client, orgId, projectId, { documentId })
  const [rooms, setRooms] = useState<readonly CardRoom[]>([])
  useEffect(() => (editor.isDestroyed ? undefined : blockNamesOf(editor.view).onRooms(setRooms)), [editor])
  if (state.status !== 'ready') return null
  return rooms.map(({ id, key, element }) => {
    const marks = state.value.filter((m) => m.components.some((name) => designBlockNameKey(name) === key))
    return marks.length > 0 && createPortal(<MarksBlock at={at} marks={marks} mayDecide={mayDecide} heading="h4" />, element, id)
  })
}
