/**
 * A new comment (SPC-05 step 5), opened from the selection menu's **Comment** or with Ctrl+Alt+M (Cmd+Option+M on
 * macOS): the selected text it will be on (or "On the whole document" without a selection) and the text box, at the
 * top of the Comments panel. Posting makes the thread and opens it; a failure keeps the draft with the reason and
 * Retry. Where guests read the document it says so, and the comment can be for members only. RVW-2: it can say what is wrong with
 * the words (its kind), and starts without.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { FindingKind } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { NotRead } from '../components/choices'
import { shownText } from '../editor/shown-text'
import { COMMENT_BUTTON } from './buttons'
import { KindField } from './KindField'
import { CommentComposer, type SendAgain } from './MentionPicker'
import { draftKey, type DraftStore, type MentionCandidate, type UnreadPeople } from './model'
import type { NewThreadDraft } from './store'
import { shortText } from '../../short-text'

export interface NewCommentPopoverProps {
  documentId: string
  draft: NewThreadDraft
  /** RVW-6: `@agent` in the comment asks the agent about it. */
  hasAgent?: boolean
  people: readonly MentionCandidate[]
  drafts: DraftStore
  busy: boolean
  error: string | null
  /** What the sentence of the error names, such as how many comments there can be. */
  errorValues?: Record<string, string | number>
  mac?: boolean
  /** Guests read the document: the comment says so, and can be kept from them. */
  guestsRead: boolean
  /** Whether they do, and whom one can mention, could not be read. */
  unread?: UnreadPeople | undefined
  membersOnly: boolean
  onMembersOnly(only: boolean): void
  onPost(body: string): Promise<boolean>
  onCancel(): void
  onRetry(): void
  sendAgain?: SendAgain
  /** RVW-2: what is wrong with the words, chosen by the person; absent where the kinds are not shown. */
  kind?: { value: FindingKind | null; onKind(kind: FindingKind | null): void } | undefined
  /** Opens the open thread that says the same already, when the comment was refused for it. */
  onExisting?: (() => void) | undefined
}

export function NewCommentPopover(props: NewCommentPopoverProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section className="flex flex-col gap-2 rounded-md border border-accent/60 p-2" aria-labelledby="spec-new-comment-heading" data-new-comment="">
      <h3 id="spec-new-comment-heading" className="text-label-sm font-semibold">
        {t('specs.comments.new.heading')}
      </h3>
      {props.draft.quote ? (
        <blockquote className="border-l-2 border-accent pl-2 text-label-sm italic text-foreground/80" data-new-comment-quote="">
          {shortText(shownText(props.draft.quote, t), 280)}
        </blockquote>
      ) : (
        <p className="text-label-sm text-foreground/70">{t('specs.comments.thread.wholeDocument')}</p>
      )}
      {props.error !== null && (
        <div data-comment-error={props.error}>
          <Notice>
            <span className="flex flex-col items-start gap-1.5">
              <span>{t(props.error, props.errorValues)}</span>
              {props.onExisting ? (
                <SecondaryButton className={COMMENT_BUTTON} onClick={props.onExisting} data-comment-existing="">
                  {t('specs.comments.kinds.openExisting')}
                </SecondaryButton>
              ) : (
                <SecondaryButton className={COMMENT_BUTTON} onClick={props.onRetry} disabled={props.busy} data-comment-retry="">
                  {t('specs.comments.panel.retry')}
                </SecondaryButton>
              )}
            </span>
          </Notice>
        </div>
      )}
      {props.unread && <NotRead choices={props.unread} />}
      {(props.guestsRead || props.membersOnly) && (
        <div className="flex flex-col gap-0.5 text-label-sm" data-new-comment-audience={props.membersOnly ? 'members' : 'all'}>
          <label className="flex w-fit items-center gap-1.5 font-medium">
            <input type="checkbox" checked={props.membersOnly} disabled={props.busy} aria-describedby={`${id}-audience`} onChange={(e) => props.onMembersOnly(e.target.checked)} data-new-comment-members-only="" />
            {t('specs.comments.audience.only')}
          </label>
          <p id={`${id}-audience`} className="text-foreground/70">
            {t(props.membersOnly ? 'specs.comments.audience.onlyHint' : 'specs.comments.audience.guestsRead')}
          </p>
        </div>
      )}
      {props.kind && <KindField kind={props.kind.value} disabled={props.busy} onKind={props.kind.onKind} />}
      <CommentComposer
        label={t('specs.comments.new.label')}
        sendLabel={t('specs.comments.new.post')}
        people={props.people}
        drafts={props.drafts}
        draftKey={draftKey(props.documentId, null)}
        busy={props.busy}
        mac={props.mac}
        autoFocus
        onSend={props.onPost}
        onCancel={props.onCancel}
        sendAgain={props.sendAgain}
        hasAgent={props.hasAgent}
      />
    </section>
  )
}
