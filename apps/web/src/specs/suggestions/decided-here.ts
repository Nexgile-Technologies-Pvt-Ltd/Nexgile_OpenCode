/**
 * LIV-5: what the person decides in the open document, in the review bar, at the change or in the Suggestions panel. Undo knows it
 * (`undo-stack.ts`), and the bar does not say of a change that they decided themselves that it went.
 */
import type { Suggestion } from '@nexgile/platform-client'
import { useSession } from '../../shell/session'
import { useShellPath } from '../../shell/router'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import type { SpecDocumentContext } from '../editor/registries'
import { changedDocumentName } from './dock-model'
import { countedAsOne, withReviewFilters, type ReviewFilters } from './review-model'
import { undoStackFor, type Decision, type UndoStack } from './undo-stack'

const mine = new Set<string>()

export const isMine = (id: string): boolean => mine.has(id)

const takenOut = new Set<string>()

/** The marks of these went with the person's own step in the text: Undo, or a word of theirs deleted again. */
export function takesOutHere(gone: readonly string[], back: readonly string[]): void {
  for (const id of gone) takenOut.add(id)
  for (const id of back) takenOut.delete(id)
}

/** A suggestion that the person made and took out again: nobody has to tell them. */
export const isTakenBackHere = (record: Pick<Suggestion, 'id' | 'source' | 'authorUserId'>, me: string | null): boolean => takenOut.has(record.id) && record.source === 'person' && me !== null && record.authorUserId === me

/** Said before the server is asked; the function returned takes it back for those that it did not decide. */
export function decidesHere(ids: readonly string[]): (decided: readonly string[]) => void {
  const isNew = ids.filter((id) => !mine.has(id))
  for (const id of isNew) mine.add(id)
  return (decided) => {
    const done = new Set(decided)
    for (const id of isNew) if (!done.has(id)) mine.delete(id)
  }
}

/** They wait again: whoever decides now is said. */
export function waitsAgain(ids: readonly string[]): void {
  for (const id of ids) mine.delete(id)
}

type OpenDocument = Pick<SpecDocumentContext, 'orgId' | 'projectId' | 'documentId' | 'kind' | 'title' | 'specTitle'>

/** The decisions of this person, and how one in the open document is added to them. */
export function useDecidedHere(ctx: OpenDocument, filters: ReviewFilters, t: Translate, given?: UndoStack): { stack: UndoStack; remember(decision: Decision, ids: readonly string[], at: number): void } {
  const me = useSession().session?.user.id ?? null
  const pathname = useShellPath()
  const stack = given ?? undoStackFor(me)
  return {
    stack,
    remember(decision, ids, at) {
      if (ids.length === 0) return
      const name = changedDocumentName({ specName: ctx.specTitle ?? null, title: ctx.title ?? '', kind: ctx.kind }, t)
      const part = { documentId: ctx.documentId, name, href: `${pathname}${withReviewFilters('', filters)}`, id: ids[0]!, count: ids.length }
      stack.add({ orgId: ctx.orgId, projectId: ctx.projectId, chatId: countedAsOne(filters), decision, parts: [part] }, at)
    },
  }
}
