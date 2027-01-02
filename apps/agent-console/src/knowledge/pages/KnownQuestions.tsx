/** The questions of a knowledge base whose answer is known (KBS-5): written by hand, marked at a search, brought as a table, or drafted by a model, whose drafts a person looks at one by one. */
import { useEffect, useId, useRef, useState } from 'react'
import { addressOf } from '../../api/client.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button, ButtonLink } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { separatorFor } from '../../ui/spreadsheet.ts'
import { dateIn } from '../../ui/time.ts'
import { NOT_YET, useLastKnown } from '../../ui/use-last-known.ts'
import { basePath, documentPath, questionsPath } from '../address.ts'
import { draftingEnd } from '../known.ts'
import type { Drafting, KnownQuestion } from '../testing.ts'
import { makerName, type OneBase } from '../words.ts'
import { type Act, useAct } from './act.tsx'
import type { OfBase } from './BasePage.tsx'
import { BringQuestions } from './BringQuestions.tsx'
import { placeText } from '../place-text.ts'
import { BackToTest } from './BackToTest.tsx'
import { QuestionDialog } from './QuestionDialog.tsx'
import { Refused } from './Refused.tsx'

const ON_A_PAGE = 50
const STATES = ['known', 'draft'] as const
type State = (typeof STATES)[number]

export function KnownQuestions({ area, base }: OfBase) {
  const texts = useTexts()
  const { t, language } = texts
  const { address, client } = useConsole()
  usePlace()
  const id = useId()
  const asked = address.query()
  const state: State = asked.get('state') === 'draft' ? 'draft' : 'known'
  const [search, after] = [asked.get('search') ?? '', asked.get('after') ?? '']
  const params = { area: area.id, base: base.id }
  const known = useAnswer('knowledge_bases.questions', { params, query: { state, limit: ON_A_PAGE, ...(search !== '' && { search }), ...(after !== '' && { after }) } }, { every: (last) => (last?.drafting && last.drafting.endedAt === null ? 2_000 : 30_000) })
  const { data } = known
  const go = (next: { state?: State; search?: string; after?: string }): void => {
    const to = { state, search, after, ...next }
    address.go(questionsPath(area.id, base.id, { ...to, state: to.state === 'known' ? '' : to.state }))
  }
  const isLong = useIsLong(search !== '' || (data !== undefined && data.count > 10))
  const nothing = nothingOn(t, after, t(search !== '' ? 'bases.known.foundNone' : state === 'draft' ? 'bases.known.noDrafts' : 'bases.known.noneYet'))
  const refresh = (): Promise<void> => known.refresh()
  const act = useAct(known)
  const stopping = useAct(known)
  const decide = ({ id: question, changedAt }: KnownQuestion, isGood: boolean): void =>
    void act.run(() => (isGood ? client('knowledge_bases.set_question', { params: { ...params, question }, body: { isGood, seen: changedAt } }) : client('knowledge_bases.remove_questions', { params, body: { questions: [question] } })), {
      isDone: ({ questions }) => !questions.some(({ id }) => id === question), said: t(isGood ? 'bases.known.approved' : 'bases.known.removed'),
    })
  const counts = useLastKnown(data?.counts, base.id)
  const isFull = counts !== undefined && counts.known + counts.drafts >= counts.most
  return (
    <section aria-labelledby={id}>
      <BackToTest area={area.id} base={base.id} />
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('bases.known.title')}
      </h2>
      <p className="mb-4 max-w-prose text-label text-secondary">{t('bases.known.about')}</p>
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <QuestionDialog area={area.id} base={base} question={null} at={known.at} refresh={refresh} />
        <WantDrafts area={area.id} base={base} at={known.at} last={data?.drafting?.at ?? null} isOff={isFull || (data?.drafting != null && data.drafting.endedAt === null)} refresh={refresh} />
        {counts && counts.known > 0 && (
          <ButtonLink href={address.base + addressOf('knowledge_bases.questions_file', params, { language, separator: separatorFor(language) })} download>
            {t('bases.known.save')}
          </ButtonLink>
        )}
      </div>
      <BringQuestions area={area.id} base={base} refresh={refresh} />
      {isFull && <p className="mb-4 text-label font-medium">{t('bases.known.full', { most: counts.most })}</p>}
      {data?.drafting && <DraftingNote drafting={data.drafting} drafts={data.counts.drafts} stopping={stopping} onStop={() => void stopping.run(() => client('knowledge_bases.stop_drafting', { params }), { isDone: ({ drafting }) => drafting?.endedAt !== null, said: t('bases.known.drafting.stopped') })} />}
      <div role="group" aria-label={t('bases.known.which')} className="mb-4 flex flex-wrap gap-2">
        {STATES.map((one) => (
          <Button key={one} aria-pressed={one === state} onClick={() => go({ state: one, search: '', after: '' })} className="aria-pressed:border-accent aria-pressed:bg-fill-selected">
            {t(`bases.known.state.${one}`, { count: (one === 'draft' ? counts?.drafts : counts?.known) ?? NOT_YET })}
          </Button>
        ))}
      </div>
      {isLong && (
        <ListForm key={state} values={{ search }} from={after} found={data ? { count: data.questions.length, hasMore: data.next !== null, nothing } : null} send={t('bases.documents.go')} onSend={(values) => go({ search: values.search ?? '', after: '' })}>
          <ListField label={t('bases.known.search')} className="min-w-0 flex-1 basis-56 sm:max-w-100">
            <input name="search" type="search" maxLength={200} defaultValue={search} className={FIELD} />
          </ListField>
        </ListForm>
      )}
      <KnownPart known={known} isSecond>
        {data && data.questions.length === 0 && <p className="text-label text-secondary">{nothing}</p>}
        {data && data.questions.length > 0 && (
          <>
            {(search !== '' || state === 'draft') && (
              <div className="mb-2 flex flex-wrap items-center justify-between gap-3 text-label">
                <p className="text-secondary">{t(state === 'draft' ? 'bases.known.drafts.about' : 'bases.known.found', { count: data.count })}</p>
                {state === 'draft' && data.counts.drafts > 1 && (
                  <ReasonDialog
                    label={t('bases.known.drafts.remove')}
                    title={t('bases.known.drafts.remove')}
                    confirm={t('bases.known.remove.go')}
                    confirmLook="danger"
                    reasonLabel={null}
                    send={() => client('knowledge_bases.remove_questions', { params, body: { drafts: true } })}
                    failed={(failure) => <Refused failure={failure} />}
                    refresh={refresh}
                    at={known.at}
                    hasArrived={() => data.counts.drafts === 0}
                    said={() => t('bases.known.removed')}
                    onDone={refresh}
                    goesAway
                  >
                    <p className="text-label">{t('bases.known.drafts.remove.more', { count: data.counts.drafts })}</p>
                  </ReasonDialog>
                )}
              </div>
            )}
            {act.trouble && <div className="mb-3">{act.trouble}</div>}
            <ul className="space-y-3">
              {data.questions.map((one) => (
                <QuestionCard key={one.id} area={area.id} base={base} question={one} at={known.at} isThere={(which) => data.questions.some((other) => other.id === which)} refresh={refresh} isBusy={act.isBusy} onDecided={decide} />
              ))}
            </ul>
          </>
        )}
        {data && (
          <ListPages
            label={t('bases.known.pages')}
            back={after === '' ? null : { text: t('bases.known.newest'), go: () => go({ after: '' }) }}
            on={data.next === null ? null : { text: t('bases.known.next'), go: () => go({ after: data.next! }) }}
          />
        )}
      </KnownPart>
    </section>
  )
}

interface CardProps {
  area: string
  base: OneBase
  question: KnownQuestion
  at: number | null
  isThere(id: string): boolean
  refresh(): Promise<void>
  isBusy: boolean
  /** A person has looked at a draft. */
  onDecided(question: KnownQuestion, isGood: boolean): void
}

function QuestionCard({ area, base, question, at, isThere, refresh, isBusy, onDecided }: CardProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const { id, state, marks, from, by, at: madeAt } = question
  const nameId = useId()
  const isDraft = state === 'draft'
  const params = { area, base: base.id }
  return (
    <li aria-labelledby={nameId} data-question={id} className="rounded-lg border bg-paper px-4 py-3 text-label">
      <h3 id={nameId} dir="auto" className="font-semibold wrap-anywhere">
        {visible(question.question)}
      </h3>
      {marks.length === 0 ? (
        <p className="mt-1 text-secondary">{t('bases.known.noMark')}</p>
      ) : (
        <ul className="mt-1 space-y-2">
          {marks.map((mark, index) => (
            <li key={index} className="flex flex-wrap items-start gap-x-2 gap-y-1">
              <Pill tone={mark.isRight ? 'good' : 'bad'}>{t(mark.isRight ? 'bases.test.right' : 'bases.test.wrong')}</Pill>
              <div className="min-w-0 flex-1 basis-64 wrap-anywhere">
                {/* of a document of another system that this one may not open there, nobody says what it is called */}
                {mark.name !== '' && (
                  <Link to={documentPath(area, base.id, { name: mark.name })} className="font-medium underline-offset-2 hover:underline">
                    <bdi>{visible(mark.title)}</bdi>
                  </Link>
                )}
                {mark.place !== '' && mark.place !== mark.title && <span className="text-secondary"> {placeText(texts, mark.place)}</span>}
                {mark.isHidden ? (
                  <p className="text-secondary">{t('bases.known.hidden')}</p>
                ) : mark.text === null ? (
                  <p className="text-secondary">{t('bases.known.anywhere')}</p>
                ) : (
                  <p dir="auto" className="line-clamp-3 break-words whitespace-pre-wrap text-secondary">
                    {visible(mark.text)}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-secondary">
          {t(`bases.known.from.${from}`, { who: makerName(texts, by) })} · {dateIn(language, Date.parse(madeAt), base.timeZone)}
        </p>
        <div className="flex flex-wrap gap-2">
          {isDraft && (
            <>
              <Button look="main" disabled={isBusy} aria-describedby={nameId} onClick={() => onDecided(question, true)}>
                {t('bases.known.approve')}
              </Button>
              <QuestionDialog area={area} base={base} question={question} of={nameId} at={at} refresh={refresh} />
              <Button disabled={isBusy} aria-describedby={nameId} onClick={() => onDecided(question, false)}>
                {t('bases.known.reject')}
              </Button>
            </>
          )}
          {!isDraft && (
            <>
              <QuestionDialog area={area} base={base} question={question} of={nameId} at={at} refresh={refresh} />
              <ReasonDialog
                label={t('bases.known.remove')}
                of={nameId}
                title={t('bases.known.remove.title')}
                confirm={t('bases.known.remove.go')}
                confirmLook="danger"
                reasonLabel={null}
                send={() => client('knowledge_bases.remove_questions', { params, body: { questions: [id] } })}
                failed={(failed) => <Refused failure={failed} />}
                refresh={refresh}
                at={at}
                hasArrived={() => !isThere(id)}
                said={() => t('bases.known.removed')}
                onDone={refresh}
                goesAway
              >
                <p dir="auto" className="text-label font-medium wrap-anywhere">
                  {visible(question.question)}
                </p>
                <p className="text-label">{t('bases.known.remove.more')}</p>
              </ReasonDialog>
            </>
          )}
        </div>
      </div>
    </li>
  )
}

/** A model writes questions to the documents, and nobody has to believe it: each one waits for a person. */
function WantDrafts({ area, base, at, last, isOff, refresh }: { area: string; base: OneBase; at: number | null; /** When the last one began. */ last: string | null; isOff: boolean; refresh(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [count, setCount] = useState('20')
  const [isWrong, setWrong] = useState(false)
  const before = useRef(last)
  const number = /^\d{1,3}$/.test(count.trim()) ? Number(count) : 0
  const isRight = number >= 1 && number <= 100
  if (isOff) return null
  return (
    <ReasonDialog
      label={t('bases.known.draft')}
      title={t('bases.known.draft')}
      confirm={t('bases.known.draft.go')}
      look="usual"
      confirmLook="main"
      reasonLabel={null}
      isForm
      onOpen={() => {
        before.current = last
        setWrong(false)
      }}
      isReady={() => {
        setWrong(!isRight)
        return isRight
      }}
      send={() => client('knowledge_bases.draft_questions', { params: { area, base: base.id }, body: { count: number } })}
      failed={(failure) => <Refused failure={failure} />}
      refresh={refresh}
      at={at}
      hasArrived={() => last !== before.current}
      said={() => t('bases.known.drafting.begins')}
      onDone={refresh}
      goesAway
    >
      <p className="text-label">{t('bases.known.draft.more')}</p>
      <label className="block text-label">
        <span className="mb-1 block font-medium">{t('bases.known.draft.count')}</span>
        <input inputMode="numeric" maxLength={3} value={count} aria-invalid={isWrong} aria-describedby={isWrong ? id : undefined} onChange={(event) => setCount(event.target.value)} className={`${FIELD} max-w-32`} />
      </label>
      {isWrong && (
        <p id={id} role="alert" className="text-label font-medium text-destructive">
          {t('bases.known.draft.wrong')}
        </p>
      )}
    </ReasonDialog>
  )
}

function DraftingNote({ drafting, drafts, stopping, onStop }: { drafting: Drafting; drafts: number; stopping: Pick<Act<unknown>, 'isBusy' | 'trouble'>; onStop(): void }) {
  const { t } = useTexts()
  const { voice } = useConsole()
  const { wanted, written, endedAt } = drafting
  const isOpen = endedAt === null
  const wasOpen = useRef(isOpen)
  useEffect(() => {
    // whoever waits for them and does not see the page
    if (wasOpen.current && !isOpen && drafting.why !== 'stopped') voice.say(t('bases.known.drafting.over', { count: written }))
    wasOpen.current = isOpen
  }, [isOpen])
  const end = draftingEnd(drafting)
  // that all of them were written is no news once somebody has looked at them
  if (!isOpen && (end === null || (written > 0 && drafts === 0))) return null
  return (
    <div className="mb-4">
      <Notice>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p>
            {t(isOpen ? 'bases.known.drafting' : 'bases.known.drafting.over', isOpen ? { written, count: wanted } : { count: written })} {!isOpen && end !== null && t(end)}
          </p>
          {isOpen && (
            <Button disabled={stopping.isBusy} onClick={onStop}>
              {t('bases.known.stop')}
            </Button>
          )}
        </div>
        {stopping.trouble}
      </Notice>
    </div>
  )
}
