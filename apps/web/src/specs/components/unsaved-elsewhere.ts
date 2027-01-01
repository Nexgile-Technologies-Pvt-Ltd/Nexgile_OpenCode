/**
 * A change that was not stored, told to a person who is on another page by then: a field saves when it is left, and the press that leaves it
 * can be a link; or they pressed Approve and went on before the answer was there. It is said in the corner, and stays there until they close it, because it is their work that is missing.
 */
import i18n from 'i18next'
import { toast } from 'sonner'
import { currentPath, navigateShell } from '../../shell/router'
import { sessionStore } from '../../shell/session'
import { wordingOfSpace } from '../../shell/space-wording'
import type { SpecsProblem } from '../specs-errors'

/** Why it was refused, as the words of any page say it. */
type Said = Pick<SpecsProblem, 'key' | 'values' | 'silent' | 'retryable'>

/** What is said, and the one button beside it. */
export interface Unsaved {
  orgId: string
  /** What was changed, as its page names it, such as "SHOP-1". */
  name: string
  /** What was pressed, in the words of its page, such as "Approve requirements.md": where nothing was changed yet that could be saved. */
  action?: string
  problem: Said
  /** Sends the same change again, also from another page. It says itself when that is refused too. */
  again?: (() => void) | null
  /** The page of it, where a second try would not help. */
  path?: string
}

const idOf = (name: string) => `not-saved-${name}`
const retryOf = (again: (() => void) | null | undefined) => (again ? { label: i18n.t('specs.views.tryAgain'), onClick: () => again() } : undefined)

/** `id`: what it is about, said once. */
export function sayUnsaved(id: string, words: string, again: (() => void) | null, back?: { label: string; onClick(): void }): void {
  toast.error(words, { id: idOf(id), duration: Number.POSITIVE_INFINITY, closeButton: true, action: retryOf(again) ?? back })
}

export function tellUnsaved({ orgId, name, action, problem, again, path }: Unsaved): void {
  // the sign-in that ended says itself what happens next
  if (problem.silent) return
  const wording = wordingOfSpace(sessionStore.snapshot().session?.memberships, orgId)
  const back = path && currentPath() !== path ? { label: i18n.t('specs.workItems.sheet.backTo', { key: name }), onClick: () => navigateShell(path) } : undefined
  const what = action === undefined ? i18n.t('specs.workItems.sheet.leftBehind', { key: name }) : i18n.t('specs.workItems.sheet.notSent', { action })
  sayUnsaved(action === undefined ? name : `${name}: ${action}`, `${what} ${i18n.t(problem.key, { ...problem.values, ...wording })}`, again ?? null, back)
}

/** Its page is open again and says it itself. */
export const takeBackUnsaved = (name: string): void => void toast.dismiss(idOf(name))

/** For a page whose change was refused after it had gone: `send` is the same change once more. */
export function tellRefused(of: Pick<Unsaved, 'orgId' | 'name' | 'action' | 'path'>, error: unknown, problemOf: (error: unknown) => Said, send: () => Promise<unknown>): void {
  const problem = problemOf(error)
  tellUnsaved({ ...of, problem, again: problem.retryable ? () => void send().catch((next: unknown) => tellRefused(of, next, problemOf, send)) : null })
}
