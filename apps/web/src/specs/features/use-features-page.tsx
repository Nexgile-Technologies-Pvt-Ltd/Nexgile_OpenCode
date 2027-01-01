/**
 * What the page of the features does, whichever way it shows them (`FeaturesPage`, `in-depth/FeaturesInDepth`): the tree of the project, the feature that
 * was chosen, the moves, and the dialogs for a new feature, another name and a delete.
 */
import { useEffect, useState, type ReactNode } from 'react'
import type { FeatureTreeNode, MoveFeatureBody, SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useWayFromHere } from '../../shell/router'
import { useMoveQuestion } from '../areas/PartReaders'
import { FeatureDesignsDialog } from '../feature-designs/FeatureDesignsDialog'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { featurePath } from '../paths'
import { DeleteFeatureDialog, NewFeatureDialog, RenameFeatureDialog } from './FeatureDialogs'
import type { FeatureTreeProps, MoveOutcome } from './FeatureTree'
import { keyMove, type MovePlan } from './tree-model'
import { useFeatureTree, type FeatureTreeState } from './useFeatureTree'

export type MoveArrow = Parameters<typeof keyMove>[2]

export interface FeaturesPageParts {
  state: FeatureTreeState
  /** The features, once they are read. */
  nodes: FeatureTreeNode[] | null
  reload(quiet: boolean): Promise<void>
  selected: FeatureTreeNode | null
  select(feature: FeatureTreeNode | null): void
  request: { plan: MovePlan; seq: number } | null
  /** Moves a feature as Alt with this arrow does, among those that are shown. */
  moveBy(feature: FeatureTreeNode, arrow: MoveArrow, shown: ReadonlySet<string> | null): void
  onMove(featureId: string, body: MoveFeatureBody): Promise<MoveOutcome>
  /** Absent where nobody has to be asked. */
  askMove: FeatureTreeProps['askMove']
  open(dialog: 'new' | 'designs'): void
  rename(feature: FeatureTreeNode): void
  remove(feature: FeatureTreeNode): void
  dialogs: ReactNode
}

function focusAfterDelete(): void {
  const target = document.querySelector<HTMLElement>('[data-features-list] [role="tree"] [tabindex="0"]') ?? document.querySelector<HTMLElement>('[data-new-feature]')
  target?.focus()
}

/** `onRemoved`: right after a feature was deleted here. */
export function useFeaturesPage(org: CurrentOrg, project: SpecProjectDetail, client: SpecsClient, onRemoved?: () => void): FeaturesPageParts {
  const leadOn = useWayFromHere()
  const { state, reload, move } = useFeatureTree(client, org.orgId, project.id)
  const { ask, question } = useMoveQuestion(client, org.orgId, project)
  const [selected, setSelected] = useState<FeatureTreeNode | null>(null)
  const [request, setRequest] = useState<{ plan: MovePlan; seq: number } | null>(null)
  const [dialog, setDialog] = useState<{ kind: 'new' | 'designs' } | { kind: 'rename' | 'delete'; feature: FeatureTreeNode } | null>(null)
  // After a delete, Delete is off once nothing is selected: the focus goes to the tree (or New feature when none is
  // left) once the tree no longer shows the deleted feature. Not when this page's own reload answers: the delete's
  // project event starts another, which replaces that answer, and the old rows were still there to take the focus
  // and lose it with them (Firefox, Cloud CI, 21 Dec). The tree may also be without it already, and then nothing of it
  // changes any more: a colleague was first, or the answer to the press before was lost.
  const [focusWhenGone, setFocusWhenGone] = useState<string | null>(null)
  useEffect(() => {
    if (focusWhenGone === null || state.status !== 'ready' || state.nodes.some((n) => n.id === focusWhenGone)) return
    setFocusWhenGone(null)
    focusAfterDelete()
  }, [state, focusWhenGone])

  // the selected feature as the tree has it now (renamed, moved or deleted by someone)
  const nodes = state.status === 'ready' ? state.nodes : null
  useEffect(() => {
    if (!nodes || !selected) return
    const now = nodes.find((n) => n.id === selected.id) ?? null
    if (now !== selected) setSelected(now)
  }, [nodes, selected])

  return {
    state,
    nodes,
    reload,
    selected,
    select: setSelected,
    request,
    moveBy: (feature, arrow, shown) => {
      if (!nodes) return
      const plan = keyMove(nodes, feature.id, arrow, shown)
      setRequest((prev) => ({ plan, seq: (prev?.seq ?? 0) + 1 }))
    },
    onMove: move,
    askMove: ask,
    open: (kind) => setDialog({ kind }),
    rename: (feature) => setDialog({ kind: 'rename', feature }),
    remove: (feature) => setDialog({ kind: 'delete', feature }),
    dialogs: (
      <>
        {question}
        {dialog?.kind === 'designs' && <FeatureDesignsDialog client={client} orgId={org.orgId} orgSlug={org.slug} project={project} onClose={() => setDialog(null)} />}
        {dialog?.kind === 'new' && (
          <NewFeatureDialog
            orgId={org.orgId}
            projectId={project.id}
            client={client}
            onClose={() => setDialog(null)}
            onCreated={(doc) => {
              setDialog(null)
              leadOn(featurePath(org.slug, project.key, doc.name))
            }}
          />
        )}
        {dialog?.kind === 'rename' && (
          <RenameFeatureDialog
            orgId={org.orgId}
            client={client}
            feature={dialog.feature}
            onClose={() => setDialog(null)}
            onRenamed={() => {
              setDialog(null)
              void reload(true)
            }}
          />
        )}
        {dialog?.kind === 'delete' && (
          <DeleteFeatureDialog
            orgId={org.orgId}
            projectId={project.id}
            client={client}
            feature={dialog.feature}
            onClose={() => setDialog(null)}
            onDeleted={() => {
              setFocusWhenGone(dialog.feature.id)
              setDialog(null)
              setSelected(null)
              onRemoved?.()
              void reload(true)
            }}
          />
        )}
      </>
    ),
  }
}
