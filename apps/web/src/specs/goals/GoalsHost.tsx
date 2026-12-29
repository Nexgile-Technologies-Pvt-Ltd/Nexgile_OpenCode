/** Where the dialog **Goals** opens on a requirements document (SCP-14, `open-state.ts`); it is loaded when it is first asked for. */
import { Suspense, useEffect, useMemo } from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { platform } from '../../shell/platform'
import type { SpecDocumentContext } from '../editor/registries'
import { goalsPath } from '../paths'
import { placesIn } from '../sources/useRequirementSources'
import type { DocumentGoal } from './document-goals'
import { closeRequirementGoals, useOpenRequirementGoals } from './open-state'

const RequirementGoalsDialog = lazyPart(() => import('./RequirementGoalsDialog'))

/** Whether the person may say which goals a requirement serves: whoever may edit the project's documents, not with a part of it only. */
export const mayLinkGoals = (ctx: Pick<SpecDocumentContext, 'allowed' | 'shared' | 'guest' | 'part'>): boolean => !ctx.shared && !ctx.guest && !ctx.part && ctx.allowed.includes('document.edit')

export function GoalsHost({ ctx, goals, orgSlug, projectKey }: { ctx: SpecDocumentContext; goals: readonly DocumentGoal[]; orgSlug: string | undefined; projectKey: string | undefined }) {
  const { documentId, editor } = ctx
  const open = useOpenRequirementGoals(documentId)
  useEffect(() => () => closeRequirementGoals(documentId), [documentId])
  // the requirements as they are when the dialog opens: under it the text can go on changing
  const at = useMemo(() => {
    if (!open || !editor || editor.isDestroyed) return null
    const placed = placesIn(editor, ctx.kind).filter((p) => p.anchor.kind === 'requirement')
    const caret = placed.filter((p) => p.from <= editor.state.selection.from).at(-1) ?? placed[0]
    const chosen = placed.find((p) => p.anchor.id === open.anchor) ?? caret
    return chosen ? { requirements: placed.map((p) => ({ anchor: p.anchor.id, title: p.anchor.text })), first: chosen.anchor.id } : null
  }, [open, editor, ctx.kind])
  // a text without a requirement has nothing to choose for
  useEffect(() => {
    if (open && editor && !at) closeRequirementGoals(documentId)
  }, [open, editor, at, documentId])
  if (!open || !at || goals.length === 0) return null
  return (
    <Suspense fallback={null}>
      <RequirementGoalsDialog
        orgId={ctx.orgId}
        projectId={ctx.projectId}
        documentId={documentId}
        {...at}
        mayEdit={mayLinkGoals(ctx)}
        pageHref={ctx.part || !orgSlug || !projectKey ? null : goalsPath(orgSlug, projectKey)}
        client={platform}
        onClose={() => closeRequirementGoals(documentId)}
      />
    </Suspense>
  )
}
