/**
 * SCP-14 on the document pages: **Goals** in the toolbar of a requirements document, in a project whose goals have IDs,
 * for people who may say which goals a requirement serves. Imported once by each document page, in the browser only.
 */
import { Goal } from 'lucide-react'
import { flagsStore } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { registerSpecDocumentAction } from '../editor/registries'
import { documentGoalsFor } from './document-goals'
import { mayLinkGoals } from './GoalsHost'
import { GOALS_FLAG } from './model'
import { openRequirementGoals } from './open-state'
import { hasGoalMarks } from './useDocumentGoals'

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentAction({
    id: 'goals.requirement',
    icon: Goal,
    labelKey: 'specs.goals.document.button',
    placement: 'toolbar',
    place: 'slash',
    // the page draws its toolbar again when the goals are read (`SpecDocumentEditor`)
    visible: (ctx) => hasGoalMarks(ctx.kind) && mayLinkGoals(ctx) && flagsStore.isOn(ctx.orgId, GOALS_FLAG) && documentGoalsFor(platform, ctx.orgId, ctx.documentId).snapshot().goals.some((g) => !g.isGone),
    run: (ctx) => openRequirementGoals(ctx.documentId),
  })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}
