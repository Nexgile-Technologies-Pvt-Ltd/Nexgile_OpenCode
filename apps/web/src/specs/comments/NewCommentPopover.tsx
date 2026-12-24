/**
 * A new comment (SPC-05 step 5), opened from the selection menu's **Comment** or with Ctrl+Alt+M (Cmd+Option+M on
 * macOS): the selected text it will be on (or "On the whole document" without a selection) and the text box, at the
 * top of the Comments panel. Posting makes the thread and opens it; a failure keeps the draft with the reason and
 * Retry.
 */
import { useTranslation } from 'react-i18next'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { shownText } from '../editor/shown-text'
import { CommentComposer, type SendAgain } from './MentionPicker'
import { draftKey, type DraftStore, type MentionCandidate } from './model'
import type { NewThreadDraft } from './store'

export interface NewCommentPopoverProps {
  documentId: string
  draft: NewThreadDraft
  people: readonly MentionCandidate[]
  drafts: DraftStore
  busy: boolean
  error: string | null
  mac?: boolean
  onPost(body: string): Promise<boolean>
  onCancel(): void
  onRetry(): void
  sendAgain?: SendAgain
}

export function NewCommentPopover(props: NewCommentPopoverProps) {
  const { t } = useTranslation()
  return (
    <section className="flex flex-col gap-2 rounded-md border border-accent/60 p-2" aria-labelledby="spec-new-comment-heading" data-new-comment="">
      <h3 id="spec-new-comment-heading" className="text-label-sm font-semibold">
        {t('specs.comments.new.heading')}
      </h3>
      {props.draft.quote ? (
        <blockquote className="border-l-2 border-accent pl-2 text-label-sm italic text-foreground/80" data-new-comment-quote="">
          {shownText(props.draft.quote.length > 280 ? `${props.draft.quote.slice(0, 280)}…` : props.draft.quote, t)}
        </blockquote>
      ) : (
        <p className="text-label-sm text-foreground/70">{t('specs.comments.thread.wholeDocument')}</p>
      )}
      {props.error !== null && (
        <div data-comment-error={props.error}>
          <Notice>
            <span className="flex flex-col items-start gap-1.5">
              <span>{t(props.error)}</span>
              <SecondaryButton className="h-7 px-2 text-label-sm" onClick={props.onRetry} disabled={props.busy} data-comment-retry="">
                {t('specs.comments.panel.retry')}
              </SecondaryButton>
            </span>
          </Notice>
        </div>
      )}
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
      />
    </section>
  )
}
