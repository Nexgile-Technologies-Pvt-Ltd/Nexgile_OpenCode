/**
 * DPH-5: an open question under its requirement (docs/specs/checks.md#is-it-complete): what nobody says, two or three answers, each one press, and the
 * person who might know, whom one more press asks. The answer writes its criterion as a suggestion, or into the text at once for whoever chose that.
 *
 * The editor has the places in its text (`question-hosts.ts`), and each question is drawn into its own. Everything else that can be done
 * with one (own words, somebody else, "It stays as it is, because …") is in its comment, which the last button opens.
 */
import { useId, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { LoaderCircle } from 'lucide-react'
import type { PlatformClient } from '@nexgile/platform-client'
import { toast } from '@/lib/host-toast'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { codeOf } from '../../shell/errors'
import type { SpecDocumentContext } from '../editor/registries'
import { langOf } from '../text-lang'
import { openThread } from './attach'
import { COMMENT_BUTTON } from './buttons'
import { answersOf, askWords, isFlagged, isOpenQuestion, questionOf, wasAsked, type Flagged } from './flags'
import { commentErrorKey } from './model'
import { WaitingLine } from './OfferActions'
import { questionHostsOf } from './question-hosts'
import { commentStoreFor, type CommentStore } from './store'
import { offerDeskFor, useOffers, type Offers } from './useOffers'

type Client = Pick<PlatformClient, 'call'>

export function OpenQuestions({ ctx, client }: { ctx: SpecDocumentContext; client: Client }) {
  const store = commentStoreFor(client, ctx.orgId, ctx.documentId)
  const hosts = questionHostsOf(store)
  const places = useSyncExternalStore(hosts.subscribe, hosts.snapshot, hosts.snapshot)
  useSyncExternalStore(store.subscribe, store.version, store.version)
  return places.size > 0 && <Questions ctx={ctx} client={client} store={store} places={places} />
}

function Questions({ ctx, client, store, places }: { ctx: SpecDocumentContext; client: Client; store: CommentStore; places: ReadonlyMap<string, HTMLElement> }) {
  const offers = useOffers(client, ctx, store)
  return [...places].map(([id, host]) => {
    const finding = store.get(id)
    return finding && isFlagged(finding) && isOpenQuestion(finding) && createPortal(<OpenQuestion finding={finding} ctx={ctx} client={client} store={store} offers={offers} />, host, id)
  })
}

export interface OpenQuestionProps {
  finding: Flagged
  ctx: Pick<SpecDocumentContext, 'orgId' | 'documentId' | 'allowed' | 'editor'>
  client: Client
  store: CommentStore
  /** Null until it is known who is signed in. */
  offers: Offers | null
}

const boxOf = (id: string) => document.querySelector<HTMLElement>(`[data-open-question="${CSS.escape(id)}"] [data-question-box]`)
/** Where the keyboard goes on once a question is gone: to the next one on the page, else back into the text. */
function goOn(from: string, before: readonly string[], editor: SpecDocumentContext['editor']): void {
  const next = before[before.indexOf(from) + 1]
  focusSoon(() => (next ? boxOf(next) : null) ?? (editor && !editor.isDestroyed ? editor.view.dom : null))
}
const questionsHere = () => [...document.querySelectorAll('[data-open-question]')].map((one) => one.getAttribute('data-open-question')!)

export function OpenQuestion({ finding, ctx, client, store, offers }: OpenQuestionProps) {
  const { t } = useTranslation()
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  // the same question to the same person: one whose answer was lost on the way is not asked twice
  const askKey = useRef<string | null>(null)
  const [pressed, setPressed] = useState<number | 'ask' | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const { flag } = finding
  const question = questionOf(finding)
  const waits = finding.suggestion?.status === 'pending'
  const isBusy = pressed !== null || (offers?.isBusy(finding) ?? false)
  const mayAnswer = offers?.maySuggest === true && !waits
  const isOld = offers?.isOld(finding, { side: 'here' }) ?? false
  const answers = mayAnswer && !isOld ? answersOf(finding) : []
  const first = Math.max(0, answers.findIndex((one) => one.isRecommended))
  const { who } = flag
  const isAsked = who !== undefined && wasAsked(finding, who.id)
  const mayAsk = who !== undefined && who.id !== offers?.userId && !isAsked && !waits && ctx.allowed.includes('document.comment')
  const replies = finding.comments.length - 1

  const answer = async (n: number) => {
    const one = answers[n]
    if (isBusy || !offers || !one) return
    setPressed(n)
    setProblem(null)
    const before = questionsHere()
    const desk = offerDeskFor(client, store)
    const done = await desk.decide(finding, t('specs.comments.questions.label'), { madeAt: flag.question!.madeAt, n, isKept: one.change === null, side: one.change?.side ?? 'here', accept: offers.atOnce, also: [] })
    setPressed(null)
    const step = desk.step()
    if (done.length === 0) return setProblem(step?.failed ?? step?.notes[0]?.key ?? 'specs.comments.questions.failed')
    // it waits here: the box says so, and keeps the keyboard
    if (step && step.waits > 0) return focusSoon(() => box.current)
    const undo = step?.undo ?? []
    toast.success(t(one.change ? 'specs.comments.questions.inText' : 'specs.comments.questions.stays'), { ...(undo.length > 0 ? { action: { label: t('specs.comments.offers.undo'), onClick: () => void desk.takeBack(undo) } } : {}) })
    goOn(finding.id, before, ctx.editor)
  }
  const ask = async () => {
    if (isBusy || !who) return
    setPressed('ask')
    setProblem(null)
    try {
      store.upsert(await client.call('specs.comments.reply', { params: { orgId: ctx.orgId, threadId: finding.id }, body: { body: askWords(finding, { userId: who.id, name: who.name }, '') } }, { idempotencyKey: (askKey.current ??= crypto.randomUUID()) }))
      focusSoon(() => box.current)
    } catch (error) {
      setProblem(codeOf(error) === 'mention_not_member' ? 'specs.comments.walk.ask.cannotRead' : commentErrorKey(error))
    }
    setPressed(null)
  }

  return (
    <div ref={box} role="group" tabIndex={-1} aria-labelledby={`${id}-question`} aria-busy={isBusy || undefined} data-question-box="">
      <p id={`${id}-question`} data-question-words="">
        <strong>{t('specs.comments.questions.label')}</strong>{' '}
        <span lang={langOf(question)} dir="auto">{question}</span>
        {flag.says && <>{' '}<span lang={langOf(flag.says)} dir="auto" data-question-says="">{flag.says}</span></>}
      </p>
      {offers && waits && <WaitingLine finding={finding} offers={offers} />}
      {mayAnswer && isOld && <p data-question-old="">{t('specs.comments.questions.old')}</p>}
      {isAsked && !waits && <p data-question-asked="">{t('specs.comments.questions.asked', { name: who.name })}</p>}
      <div className="spec-question-actions">
        {answers.map(({ title }, n) => {
          const Press = n === first ? PrimaryButton : SecondaryButton
          return (
            <Press key={title} className={`${COMMENT_BUTTON} h-auto min-h-7 max-w-full min-w-0 py-1 text-start wrap-anywhere`} aria-disabled={isBusy || undefined} onClick={() => void answer(n)} data-question-answer={n}>
              {pressed === n && <LoaderCircle aria-hidden="true" className="me-1.5 size-3.5 shrink-0 motion-safe:animate-spin" />}
              <span lang={langOf(title)} dir="auto">{title}</span>
            </Press>
          )
        })}
        {mayAsk && (
          <SecondaryButton className={`${COMMENT_BUTTON} h-auto min-h-7 max-w-full min-w-0 py-1 text-start wrap-anywhere`} aria-disabled={isBusy || undefined} onClick={() => void ask()} data-question-ask={who.id}>
            {pressed === 'ask' && <LoaderCircle aria-hidden="true" className="me-1.5 size-3.5 shrink-0 motion-safe:animate-spin" />}
            {t('specs.comments.questions.ask', { name: who.name })}
          </SecondaryButton>
        )}
        <button type="button" className="spec-question-more" onClick={() => openThread(store, finding.id)} data-question-more="">
          {replies > 0 ? t('specs.comments.panel.replies', { count: replies }) : t(mayAnswer ? 'specs.comments.questions.other' : 'specs.comments.questions.open')}
        </button>
      </div>
      {problem && <p role="alert" className="text-destructive" data-question-problem={problem}>{t(problem)}</p>}
    </div>
  )
}
