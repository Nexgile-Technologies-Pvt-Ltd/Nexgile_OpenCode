/**
 * TRC-5: a question about what a source says. The dialog says first whom it goes to, and why when that is not who keeps the
 * file; a question about the same source that waits for its answer is linked instead of a second one. The passage is shown to
 * the asker only: the comment is read by everybody who reads the document, and not all of them may open the file.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { SOURCE_QUESTION_LIMITS, type RequirementSource, type SourceQuestionTo, type SpecCommentThread } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useSession } from '../../shell/session'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { PersonalDataHint } from '../personal-data/PersonalDataHint'
import type { SpecsProblem } from '../specs-errors'
import { goesToWords, questionProblem, reasonWords } from './model'

export interface AskOwnerDialogProps {
  client: Pick<SpecsClient, 'call'>
  orgId: string
  source: Pick<RequirementSource, 'id' | 'documentId' | 'name' | 'quote'>
  /** Where the source is, in words. */
  place: string
  /** The document's page on a thread; null where it has none. */
  hrefOf(threadId: string): string | null
  /** Opens a thread of the document that is shown already; absent where the link leads to another page. */
  onShow?(threadId: string): void
  onAsked(thread: SpecCommentThread): void
  onClose(): void
  /** A test draws it without a portal. */
  Frame?: typeof SettingsDialog
}

type Load = { status: 'loading' } | { status: 'ready'; to: SourceQuestionTo } | { status: 'error'; problem: SpecsProblem }

export function AskOwnerDialog({ client, orgId, source, place, hrefOf, onShow, onAsked, onClose, Frame = SettingsDialog }: AskOwnerDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const me = useSession().session?.user.id ?? ''
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  // one key for one question: pressed again after a lost answer, it is not asked twice
  const sent = useRef<{ question: string; key: string } | null>(null)
  const { documentId, id: sourceId } = source
  useEffect(() => {
    let over = false
    setLoad({ status: 'loading' })
    client.call('specs.sourceQuestions.get', { params: { orgId, documentId, sourceId } }).then(
      (to) => { if (!over) setLoad({ status: 'ready', to }) },
      (error: unknown) => { if (!over) setLoad({ status: 'error', problem: questionProblem(error) }) },
    )
    return () => {
      over = true
    }
  }, [client, documentId, orgId, round, sourceId])

  const to = load.status === 'ready' ? load.to : null
  const used = [...question.trim()].length
  const tooLong = used > SOURCE_QUESTION_LIMITS.chars
  const yours = to?.reason === 'owner' && to.to?.userId === me
  const mayAsk = to !== null && !to.open && !yours
  const send = async () => {
    if (busy || !mayAsk || used === 0 || tooLong) return
    setBusy(true)
    setProblem(null)
    const words = question.trim()
    if (sent.current?.question !== words) sent.current = { question: words, key: crypto.randomUUID() }
    try {
      onAsked(await client.call('specs.sourceQuestions.ask', { params: { orgId, documentId, sourceId }, body: { question: words } }, { idempotencyKey: sent.current.key }))
    } catch (error) {
      setProblem(questionProblem(error))
      setBusy(false)
      // somebody else asked first, or somebody else keeps it now
      setRound((n) => n + 1)
    }
  }
  return (
    <Frame
      name="ask-owner"
      title={t('specs.sourceQuestions.ask.title')}
      description={<p className="wrap-anywhere">{t('specs.sourceQuestions.ask.about', { name: source.name ?? '', place })}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void send()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          {(to === null || mayAsk) && (
            <PrimaryButton type="submit" disabled={busy || !mayAsk || used === 0 || tooLong} aria-disabled={busy || !mayAsk || used === 0 || tooLong} data-question-send="">
              {t(busy ? 'specs.sourceQuestions.ask.sending' : 'specs.sourceQuestions.ask.send')}
            </PrimaryButton>
          )}
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-3 text-label-sm">
        {source.quote && (
          <blockquote className="max-h-40 min-w-0 overflow-auto rounded-sm border-l-2 border-border bg-foreground/5 px-2 py-1 whitespace-pre-wrap wrap-anywhere" dir="auto" tabIndex={0} aria-label={t('specs.sourceQuestions.ask.passage')} data-question-passage="">
            {source.quote}
          </blockquote>
        )}
        {load.status === 'loading' && <SkeletonRows rows={1} label={t('specs.sourceQuestions.ask.loading')} />}
        {load.status === 'error' && <SpecsProblemNotice problem={load.problem} onRetry={() => setRound((n) => n + 1)} />}
        {to && (to.open ? <OpenQuestion open={to.open} href={hrefOf(to.open.threadId)} onShow={onShow} /> : <GoesTo to={to} me={me} yours={yours} />)}
        {mayAsk && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-question`} className="font-medium">{t('specs.sourceQuestions.ask.question')}</label>
            <textarea
              id={`${id}-question`}
              rows={4}
              autoFocus
              value={question}
              disabled={busy}
              maxLength={SOURCE_QUESTION_LIMITS.chars + 200}
              aria-invalid={tooLong || undefined}
              aria-describedby={`${id}-hint`}
              onChange={(event) => setQuestion(event.target.value)}
              className={`rounded-md border bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-accent ${tooLong ? 'border-destructive' : 'border-border'}`}
              data-question-text=""
            />
            <p id={`${id}-hint`} className={tooLong ? 'text-destructive' : 'text-foreground/70'}>{t('specs.sourceQuestions.ask.hint', { used, max: SOURCE_QUESTION_LIMITS.chars })}</p>
            <PersonalDataHint text={question} onHide={setQuestion} />
          </div>
        )}
        {load.status !== 'error' && <SpecsProblemNotice problem={problem} />}
      </div>
    </Frame>
  )
}

function GoesTo({ to, me, yours }: { to: SourceQuestionTo; me: string; yours: boolean }) {
  const { t } = useTranslation()
  const goes = yours ? { key: 'specs.sourceQuestions.errors.yours' } : goesToWords(to.to, me, t('specs.members.unnamed'))
  const why = yours ? null : reasonWords(to)
  return (
    <div className="flex min-w-0 flex-col gap-1 wrap-anywhere" data-question-reason={to.reason}>
      <p className="font-medium" data-question-to={to.to?.userId ?? ''}>{t(goes.key, goes.values)}</p>
      {why && <p className="text-foreground/70" data-question-why="">{t(why.key, why.values)}</p>}
    </div>
  )
}

function OpenQuestion({ open, href, onShow }: { open: NonNullable<SourceQuestionTo['open']>; href: string | null; onShow: AskOwnerDialogProps['onShow'] }): ReactNode {
  const { t } = useTranslation()
  return (
    <p className="min-w-0 wrap-anywhere" data-question-open={open.threadId}>
      {t('specs.sourceQuestions.ask.open', { name: open.askedByName ?? t('specs.members.unnamed'), date: formatDate(open.askedAt) })}{' '}
      {href && (
        <ShellLink
          href={href}
          className="rounded-sm font-medium text-accent underline underline-offset-2"
          onClick={(event) => {
            if (!onShow || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
            event.preventDefault()
            onShow(open.threadId)
          }}
        >
          {t('specs.sourceQuestions.show')}
        </ShellLink>
      )}
    </p>
  )
}
