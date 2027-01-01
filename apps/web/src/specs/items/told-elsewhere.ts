/**
 * A change to a work item that was not stored, told to a person who is on another page by then: a field saves when it is left, and the press
 * that leaves it can be a link. It stays in the corner until they close it, because it is their work that is missing.
 */
import i18n from 'i18next'
import { toast } from 'sonner'
import { currentPath, navigateShell } from '../../shell/router'
import { sessionStore } from '../../shell/session'
import { wordingOfSpace } from '../../shell/space-wording'
import { workItemPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { projectKeyOf } from '../views/cells'

const idOf = (key: string) => `item-left-behind-${key}`
const STAYS = { duration: Number.POSITIVE_INFINITY, closeButton: true }

/** What was refused in an item's own fields. The way back leads to the item, which has the words again (`item-memory.ts`). */
export function tellLeftBehind(org: { orgId: string; slug: string }, key: string, problem: SpecsProblem): void {
  const path = workItemPath(org.slug, projectKeyOf(key), key)
  const isThere = currentPath() === path
  toast.error(`${i18n.t('specs.workItems.sheet.leftBehind', { key })} ${i18n.t(problem.key, { ...problem.values, ...wordingOfSpace(sessionStore.snapshot().session?.memberships, org.orgId) })}`, {
    ...STAYS,
    id: idOf(key),
    action: isThere ? undefined : { label: i18n.t('specs.workItems.sheet.backTo', { key }), onClick: () => navigateShell(path) },
  })
}

/** The item is open again and says it itself. */
export const takeBackSaid = (key: string): void => void toast.dismiss(idOf(key))
