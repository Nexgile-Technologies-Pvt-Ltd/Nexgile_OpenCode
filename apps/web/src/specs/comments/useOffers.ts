/**
 * RVW-4: what the cards of the findings and the open thread do with an offered change: who may take it, whether one press accepts it too (a
 * choice of each person), where the change is to be seen, and **Write it again**, which asks the agent for the change of one finding.
 */
import { useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformClient, SpecCommentThread } from '@nexgile/platform-client'
import { focusSoon, hasGoneOn } from '@nexgile/ui/focus-soon'
import { useFlag } from '../../shell/flags'
import { sessionStore, useSession } from '../../shell/session'
import { selectionText } from '../agent/model'
import type { SpecDocumentContext } from '../editor/registries'
import { suggestionHref } from '../paths'
import { useDecideRight, type DecideRight } from '../suggestions/decide'
import { openSuggestion } from '../suggestions/in-view'
import { openChatWithSkill, watchDrawerClose } from '../tests/draft-with-agent'
import { KIND_LOOK } from '../components/KindChip'
import { showThreadText } from './attach'
import type { Translate } from './model'
import { createOfferDesk, type FlagPress, type OfferDesk, type OfferedChange, type OfferPick, type OfferStep } from './offers'
import { otherHref } from './other-place'
import type { CommentStore } from './store'
import { shortText } from '../../short-text'

const desks = new WeakMap<CommentStore, OfferDesk>()

/** The page's presses of a document: the answer to the last one stays while the person looks at another tab beside the text. */
export function offerDeskFor(client: Pick<PlatformClient, 'call'>, store: CommentStore): OfferDesk {
  let desk = desks.get(store)
  if (!desk) {
    const me = () => {
      const user = sessionStore.snapshot().session?.user
      return { id: user?.id ?? '', name: user?.displayName ?? null }
    }
    desk = createOfferDesk({ client, store, me })
    desks.set(store, desk)
  }
  return desk
}

/** Where a suggestion is to be seen: in this document, on the page of the other one, or nowhere that the person may open. */
export type ShownAt = { href: string; onShow: (() => void) | null } | null

export interface Offers {
  userId: string
  /** Without it the person reads only what became of a change. */
  maySuggest: boolean
  /** Whether the person decides on suggestions in this document. */
  right: DecideRight
  isApproved: boolean
  /** One press accepts the change too. */
  atOnce: boolean
  onAtOnce(isOn: boolean): void
  /** The choice could not be saved. */
  isNotSaved: boolean
  step: OfferStep | null
  isUndoing: boolean
  isBusy(finding: SpecCommentThread): boolean
  isOld(finding: SpecCommentThread, change: Pick<OfferedChange, 'side'>): boolean
  /** Answers the findings that are settled or wait now. */
  onTake(picks: readonly OfferPick[], accept?: boolean): Promise<readonly string[]>
  /** Accepts the change that waits for the finding. */
  onAccept(finding: SpecCommentThread, name: string): Promise<readonly string[]>
  /** SOU-2: takes one of the answers of a flag. */
  onDecide(finding: SpecCommentThread, name: string, answer: Omit<FlagPress, 'accept'>): Promise<readonly string[]>
  onTakeBack(suggestionId: string): void
  onUndo(): void
  onPutAway(): void
  mayWriteAgain(finding: SpecCommentThread): boolean
  /** Asks the agent for the change of this finding. */
  onWriteAgain(finding: SpecCommentThread, change: OfferedChange): void
  shownAt(finding: SpecCommentThread): ShownAt
}

const cardOf = (id: string) => document.querySelector<HTMLElement>(`[data-finding-card="${CSS.escape(id)}"]`)
const HEADING = '[data-findings-title], [data-findings-none]'

/** The finding to go on with after a press on `ids`: the next one of the list, else the last one before them. */
export function nextOf(list: readonly string[], ids: readonly string[]): string | null {
  const last = Math.max(...ids.map((id) => list.indexOf(id)))
  const isLeft = (id: string) => !ids.includes(id)
  return list.slice(last + 1).find(isLeft) ?? list.slice(0, Math.max(last, 0)).findLast(isLeft) ?? null
}

/**
 * Goes on to the next finding once `answer` says which ones are done with, unless the person went somewhere else meanwhile.
 * Without one it goes to the sentence above the list.
 */
async function goOnAfter(answer: Promise<readonly string[]>): Promise<readonly string[]> {
  const pressed = document.activeElement
  const place = pressed?.closest('[data-finding-card], [data-comment-thread-view], [data-findings]') ?? null
  const list = [...document.querySelectorAll('[data-finding-card]')].map((card) => card.getAttribute('data-finding-card')!)
  const done = await answer
  if (done.length === 0) return done
  const isHere = !hasGoneOn() || document.activeElement === pressed || (place?.contains(document.activeElement) ?? false)
  if (isHere) {
    const next = nextOf(list, done)
    focusSoon(() => (next ? cardOf(next) : null) ?? document.querySelector<HTMLElement>(HEADING))
  }
  return done
}

/** After **Undo** the focus goes to the first of the findings that are open again. */
async function goBackTo(answer: Promise<readonly string[]>): Promise<void> {
  const pressed = document.activeElement
  const [first] = await answer
  if (first && (!hasGoneOn() || document.activeElement === pressed)) focusSoon(() => cardOf(first))
}

const MAX_QUOTED = 500
const quoted = (text: string) => shortText(text, MAX_QUOTED)

/** What the agent is asked for one finding whose change does not fit any more. */
export function againRequest(finding: SpecCommentThread, change: OfferedChange, now: string | null, t: Translate): string {
  const { place } = change
  return [
    t(place ? 'specs.comments.offers.again.requestThere' : 'specs.comments.offers.again.request', { kind: finding.kind ? t(KIND_LOOK[finding.kind].word) : '', name: place?.name }),
    t('specs.comments.offers.again.comment', { text: finding.comments[0]?.body ?? '' }),
    t('specs.comments.offers.again.was', { text: quoted(change.before) }),
    ...(now ? [t('specs.comments.offers.again.now', { text: quoted(now) })] : []),
  ].join('\n\n')
}

export function useOffers(client: Pick<PlatformClient, 'call'>, ctx: SpecDocumentContext, store: CommentStore): Offers | null {
  const { t } = useTranslation()
  const desk = offerDeskFor(client, store)
  useSyncExternalStore(desk.subscribe, desk.version, desk.version)
  const { session } = useSession()
  const right = useDecideRight(client, ctx)
  // a guest is not of the organisation, whose switches are not theirs to read
  const flagsOf = ctx.guest ? null : ctx.orgId
  const isOn = useFlag('specs.suggestion_answers', flagsOf)
  const hasChat = useFlag('specs.agent_chat', flagsOf)
  const hasWrites = useFlag('specs.agent_writes', flagsOf)
  // what was chosen, until the session that is read again says so
  const [chosen, setChosen] = useState<boolean | null>(null)
  const [isNotSaved, setIsNotSaved] = useState(false)
  const user = session?.user ?? null
  const atOnce = chosen ?? user?.acceptsAtOnce ?? false
  if (!user) return null

  const onAtOnce = async (isWanted: boolean) => {
    setChosen(isWanted)
    setIsNotSaved(false)
    try {
      await client.call('me.update', { body: { acceptsAtOnce: isWanted } })
      await sessionStore.refresh()
      if (sessionStore.snapshot().session?.user.acceptsAtOnce === isWanted) setChosen(null)
    } catch {
      setIsNotSaved(true)
      setChosen(null)
    }
  }
  const maySuggest = isOn && ctx.allowed.includes('document.suggest')
  const mayAsk = hasChat && hasWrites && !ctx.shared && !ctx.guest && ctx.allowed.includes('document.comment')
  return {
    userId: user.id,
    maySuggest,
    right,
    isApproved: ctx.locked === true,
    atOnce,
    onAtOnce: (isWanted) => void onAtOnce(isWanted),
    isNotSaved,
    step: desk.step(),
    isUndoing: desk.isUndoing(),
    isBusy: (finding) => desk.isBusy(finding.id),
    isOld: (finding, change) => desk.isOld(finding, change.side),
    onTake: (picks, accept = atOnce) => {
      const [first] = picks
      // where the text changes is in view, for whoever pressed one
      if (first && picks.length === 1 && first.change.side === 'here') showThreadText(ctx.editor, store, first.thread.id)
      return goOnAfter(desk.take(picks, accept))
    },
    onAccept: (finding, name) => {
      if (finding.suggestion?.side === 'here') showThreadText(ctx.editor, store, finding.id)
      return goOnAfter(desk.accept(finding, name))
    },
    onDecide: (finding, name, answer) => {
      if (answer.side === 'here') showThreadText(ctx.editor, store, finding.id)
      return goOnAfter(desk.decide(finding, name, { ...answer, accept: atOnce }))
    },
    onTakeBack: (suggestionId) => void desk.takeBack([suggestionId]),
    onUndo: () => void goBackTo(desk.undo()),
    onPutAway: desk.putAway,
    // the agent writes the change of a finding of its own again, never that of a person's comment
    // (RVW-6: a comment without a kind has "Ask agent" for that)
    mayWriteAgain: (finding) => mayAsk && finding.byAgent && finding.kind !== null && finding.suggestion === null,
    onWriteAgain: (finding, change) => {
      const from = document.activeElement
      const place = store.placed().get(finding.id)
      const now = change.side === 'here' && place && ctx.editor && !ctx.editor.isDestroyed ? selectionText(ctx.editor.state.doc, place) : null
      const watch = watchDrawerClose()
      void openChatWithSkill({ orgId: ctx.orgId, projectId: ctx.projectId, request: againRequest(finding, change, now, t), source: null, from, watch }).finally(() => watch.stop())
    },
    shownAt: ({ suggestion, other }) => {
      if (!suggestion?.id || ctx.guest) return null
      const { id, documentId } = suggestion
      if (documentId === ctx.documentId) return { href: suggestionHref(window.location.pathname, id), onShow: () => openSuggestion(ctx.editor, id) }
      const href = other?.readable && other.document?.id === documentId ? otherHref(other, window.location.pathname) : null
      return href ? { href: suggestionHref(href, id), onShow: null } : null
    },
  }
}
