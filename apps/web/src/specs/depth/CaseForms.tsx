/** The two answers to an open case that need words (DPH-6): **Not needed**, with one sentence why, and **Ask somebody**, a comment at the requirement with a name in it. What was typed is kept for the tab until it is sent. */
import { useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { REQUIREMENT_CASE_LIMITS } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { NotRead } from '../components/choices'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { COMMENT_BUTTON } from '../comments/buttons'
import { selectionAnchor } from '../comments/CommentHighlights'
import { CommentComposer } from '../comments/MentionPicker'
import { draftKey, sessionDrafts, shownComment, type DraftStore } from '../comments/model'
import { useCommentPeople } from '../comments/people'
import { commentStoreFor } from '../comments/store'
import type { SpecDocumentContext } from '../editor/registries'
import { placesIn } from '../sources/useRequirementSources'
import type { PageCase, RequirementCases } from './model'
import { requirementName } from './words'
import { sayProblem, type CasesClient, type SaidOfCase } from './use-page-cases'

export interface CaseFormProps {
  client: CasesClient
  ctx: SpecDocumentContext
  requirement: RequirementCases
  one: PageCase
  /** Before anything is sent: the key of a sentence when somebody else said something of the case while this one wrote, once for each time. */
  onLook(): string | null
  onSay(said: SaidOfCase): Promise<string | null>
  /** Closed; the focus goes back to the case. */
  onClose(): void
}

let drafts: DraftStore | null = null
const draftsOfTab = (): DraftStore => (drafts ??= sessionDrafts())
const keyOf = (what: 'ask' | 'not-needed', { ctx, requirement, one }: Pick<CaseFormProps, 'ctx' | 'requirement' | 'one'>) => draftKey(ctx.documentId, `case.${what}.${requirement.anchor}.${one.id}`)

/** One line without control characters, as the server takes it. */
const oneLine = (text: string, max: number): string => Array.from(text.replace(/[\p{Cc}\u2028\u2029\s]+/gu, ' ').trim()).slice(0, max).join('')

const closesWithEscape = (close: () => void) => (event: KeyboardEvent) => {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  event.preventDefault()
  event.stopPropagation()
  close()
}

export function NotNeededForm(props: CaseFormProps) {
  const { requirement, one, onLook, onSay, onClose } = props
  const { t } = useTranslation()
  const id = useId()
  const key = keyOf('not-needed', props)
  const [reason, setReason] = useState(() => draftsOfTab().get(key))
  const [problem, setProblem] = useState<string | null>(null)
  const [isSending, setSending] = useState(false)
  const isUnderWay = useRef(false)
  const keep = (words: string) => {
    setReason(words)
    draftsOfTab().set(key, words)
  }
  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (isUnderWay.current) return
    const words = oneLine(reason, REQUIREMENT_CASE_LIMITS.reasonChars)
    if (words === '') return setProblem('specs.depth.notNeeded.missing')
    const news = onLook()
    if (news) return setProblem(news)
    isUnderWay.current = true
    setSending(true)
    setProblem(null)
    const failed = await onSay({ state: 'not_needed', reason: words })
    isUnderWay.current = false
    setSending(false)
    if (failed) return setProblem(failed)
    draftsOfTab().set(key, '')
    onClose()
  }
  return (
    <form onSubmit={(event) => void send(event)} onKeyDown={closesWithEscape(onClose)} aria-busy={isSending} className="flex flex-col gap-1.5" data-case-form="not-needed">
      <label htmlFor={id} className="font-medium">{t('specs.depth.notNeeded.label', { requirement: requirementName(requirement.anchor, t), name: one.name })}</label>
      <input id={id} type="text" autoFocus maxLength={REQUIREMENT_CASE_LIMITS.reasonChars} value={reason} readOnly={isSending} onChange={(event) => keep(event.target.value)} aria-invalid={problem ? true : undefined} aria-describedby={`${id}-about`} className={`${SPECS_FIELD} pointer-coarse:h-11`} autoComplete="off" />
      <p id={`${id}-about`} role={problem ? 'alert' : undefined} className={problem ? 'text-destructive' : 'text-secondary'} data-case-problem={problem ?? undefined}>{t(problem ?? 'specs.depth.notNeeded.hint')}</p>
      <span className="flex flex-wrap gap-1.5">
        <PrimaryButton type="submit" className={COMMENT_BUTTON} aria-disabled={isSending || undefined} data-case-send="">{t('specs.depth.notNeeded.action')}</PrimaryButton>
        <SecondaryButton className={COMMENT_BUTTON} onClick={onClose} disabled={isSending}>{t('specs.depth.cancel')}</SecondaryButton>
      </span>
    </form>
  )
}

const MENTION = /@\[[^\]]*\]\(user:[^)]+\)/
/** What is asked, without the name it begins with: it stands beside the case. */
const askedIn = (body: string): string => oneLine(shownComment(body.replace(new RegExp(`^\\s*(?:${MENTION.source}[\\s,:]*)+`), '')).text, REQUIREMENT_CASE_LIMITS.reasonChars)

export function AskSomebodyForm(props: CaseFormProps) {
  const { client, ctx, requirement, one, onLook, onSay, onClose } = props
  const { t } = useTranslation()
  const key = keyOf('ask', props)
  const store = useMemo(() => commentStoreFor(client, ctx.orgId, ctx.documentId), [client, ctx.orgId, ctx.documentId])
  // it begins where the name goes, with the list of people open
  const [caretAt] = useState(() => {
    const kept = draftsOfTab().get(key)
    if (kept !== '') return shownComment(kept).text.length
    draftsOfTab().set(key, `@ ${one.question}`)
    return 1
  })
  const people = useCommentPeople(client, ctx.orgId, ctx.mentionPeople ?? { projectId: ctx.projectId, documentId: ctx.documentId }, key)
  const [problem, setProblem] = useState<string | null>(null)
  const [isSending, setSending] = useState(false)
  /** The comment is there and the case was not marked: sent again, no second comment is written. */
  const posted = useRef<string | null>(null)
  const close = () => {
    if (draftsOfTab().get(key) === `@ ${one.question}`) draftsOfTab().set(key, '')
    onClose()
  }
  const send = async (body: string): Promise<boolean> => {
    if (!MENTION.test(body)) {
      setProblem('specs.depth.ask.nobody')
      return false
    }
    const news = onLook()
    if (news) {
      setProblem(news)
      return false
    }
    setSending(true)
    setProblem(null)
    try {
      if (posted.current === null) {
        const thread = await client.call('specs.comments.createThread', { params: { orgId: ctx.orgId, documentId: ctx.documentId }, body: { anchor: anchorOf(ctx, requirement.anchor), body } })
        posted.current = thread.id
        store.upsert(thread)
      }
      const failed = await onSay({ state: 'question', reason: askedIn(body) || oneLine(one.question, REQUIREMENT_CASE_LIMITS.reasonChars), threadId: posted.current })
      if (failed) setProblem(failed)
      else setTimeout(onClose)
      return failed === null
    } catch (error) {
      setProblem(sayProblem(error))
      return false
    } finally {
      setSending(false)
    }
  }
  return (
    <div role="group" aria-label={t('specs.depth.ask.label', { requirement: requirementName(requirement.anchor, t), name: one.name })} onKeyDown={closesWithEscape(close)} className="flex flex-col gap-1.5" data-case-form="ask">
      <p className="font-medium">{t('specs.depth.ask.title')}</p>
      {problem ? <p role="alert" className="text-destructive" data-case-problem={problem}>{t(problem)}</p> : <p className="text-secondary">{t(people.guestsRead ? 'specs.comments.audience.guestsRead' : 'specs.depth.ask.hint')}</p>}
      {people.unread && <NotRead choices={people.unread} />}
      <CommentComposer label={t('specs.depth.ask.field')} sendLabel={t('specs.depth.ask.send')} people={people.mention} drafts={draftsOfTab()} draftKey={key} busy={isSending} onSend={send} onCancel={close} autoFocus caretAt={caretAt} />
    </div>
  )
}

/** The comment stands at the title of the requirement; on the whole page when that is not in the text any more. */
function anchorOf(ctx: SpecDocumentContext, anchor: string) {
  const place = ctx.editor && placesIn(ctx.editor, ctx.kind).find((one) => one.anchor.id === anchor)
  const draft = place && ctx.editor ? selectionAnchor(ctx.kind, ctx.editor.state, place.from, place.to) : null
  return draft === null || draft === 'tooLong' ? ({ type: 'document' } as const) : draft.anchor
}
