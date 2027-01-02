/** What a saved knowledge base would bring into this one, and then what it has brought. Nothing comes before somebody has said so. */
import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react'
import { ApiError } from '../../api/client.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { longDateIn } from '../../ui/time.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { ROW_PROBLEMS } from '../row-problems.ts'
import { readersIn, type SavedBase, type SavedDocument, sortedFor } from '../saved-base.ts'
import type { Taker, TakingIn } from '../taking-in.ts'
import { listOf } from '../words.ts'
import type { OfBase } from './BasePage.tsx'
import { Refused } from './Refused.tsx'

/** In a list of what stays out. */
const MOST_NAMED = 5

export interface TakeInProps extends Pick<OfBase, 'area' | 'base' | 'known'> {
  taker: Taker
  /** Null: nobody has chosen one, and the last one may still be on its way. */
  saved: SavedBase | null
  /** It is over with this file: it comes, or it does not. */
  onDone(): void
}

export function TakeIn({ area, base, known, taker, saved, onDone }: TakeInProps) {
  const now = useSyncExternalStore(taker.subscribe, taker.get, taker.get)
  const isBusy = now !== null && now.step !== 'over'
  return (
    <>
      {now && <Taken now={now} base={base} onClose={() => taker.close()} refresh={() => void known.refresh()} />}
      {saved && !isBusy && (
        <Offer
          key={`${saved.area}/${saved.base.id}/${saved.version}/${saved.documents.length}`} area={area} base={base} saved={saved} onLeave={onDone}
          onTake={(documents, isFirst) => {
            void taker.take({ saved, documents, isFirst, most: base.mostOfAFile })
            onDone()
          }}
        />
      )}
    </>
  )
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} data-saved-base className="mb-4 space-y-2 rounded-lg border bg-paper p-4 text-label">
      <h2 className="text-body font-semibold wrap-anywhere">{title}</h2>
      {children}
    </section>
  )
}

/** The names of some of them, for a line that says why they stay out. */
function Named({ text, names }: { text: string; names: readonly string[] }) {
  const { t } = useTexts()
  return (
    <div>
      <p className="max-w-prose">{text}</p>
      <ul className="list-disc ps-5">
        {names.slice(0, MOST_NAMED).map((name) => (
          <li key={name} className="wrap-anywhere">
            <bdi>{visible(name)}</bdi>
          </li>
        ))}
        {names.length > MOST_NAMED && <li>{t('bases.andMore', { count: names.length - MOST_NAMED })}</li>}
      </ul>
    </div>
  )
}

function Offer({ area, base, saved, onTake, onLeave }: Pick<OfBase, 'area' | 'base'> & { saved: SavedBase; onTake(documents: readonly SavedDocument[], isFirst: boolean): void; onLeave(): void }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { data: choices } = useAnswer('knowledge_bases.choices', { params: { area: area.id } })
  const isFirst = base.latest === 0
  /** Who may read those that not everybody may read, and that are here already. Null: nobody knows it yet. */
  const [there, setThere] = useState<ReadonlyMap<string, readonly string[]> | null>(isFirst ? new Map() : null)
  const [error, setError] = useState<ApiError | null | undefined>()
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (isFirst) return
    let isGone = false
    const ask = async (): Promise<void> => {
      const all = new Map<string, readonly string[]>()
      for (let after: string | null = null; ; ) {
        const page: { documents: Array<{ name: string; readers?: string[] | null | undefined }>; next: string | null } = await client('knowledge_bases.documents', { params: { area: area.id, base: base.id }, query: { version: base.latest, only: 'own_readers', limit: 200, ...(after !== null && { after }) } })
        for (const { name, readers } of page.documents) if (readers) all.set(name, readers)
        if (page.next === null || isGone) break
        after = page.next
      }
      if (!isGone) setThere(all)
    }
    ask().catch((why: unknown) => !isGone && setError(why instanceof ApiError ? why : null))
    return () => {
      isGone = true
    }
  }, [client, area.id, base.id, base.latest, isFirst, round])
  const sorted = there && sortedFor(saved, area.classes ?? [], there)
  const some = sorted && readersIn(sorted.documents)
  const unknown = some && choices && choices.roles.length > 0 ? some.roles.filter((role) => choices.roles.every((one) => one.role !== role)) : []
  const title = t('bases.saved.title', { title: visible(saved.base.title) })
  useHeard(() => (sorted ? `${title}. ${t('bases.saved.comes', { count: sorted.documents.length })}` : ''), { when: String(sorted !== null) })
  return (
    <Card title={title}>
      <p className="text-secondary">{t('bases.saved.from', { day: longDateIn(language, Date.parse(saved.savedAt), base.timeZone), area: visible(saved.area) })}</p>
      {error !== undefined && (
        <div role="alert" className="space-y-2">
          <Refused failure={{ error, isHeard: false }} />
          <Button onClick={() => (setError(undefined), setRound(round + 1))}>{t('shell.again')}</Button>
        </div>
      )}
      {sorted && some && (
        <>
          <p className="font-medium">{t('bases.saved.comes', { count: sorted.documents.length })}</p>
          {saved.documents.length + saved.lost.length < saved.total && <Notice>{t('bases.saved.part', { count: saved.documents.length, all: saved.total })}</Notice>}
          <p className="max-w-prose">{t(isFirst ? 'bases.saved.first' : 'bases.saved.existing')}</p>
          {some.documents > 0 && <p className="max-w-prose">{t('bases.saved.some', { count: some.documents, readers: listOf(language, [...some.roles, ...(some.people > 0 ? [t('bases.saved.people', { count: some.people })] : [])]) })}</p>}
          {unknown.length > 0 && <p className="max-w-prose font-medium">{t('bases.saved.noRole', { roles: listOf(language, unknown), count: unknown.length })}</p>}
          {sorted.ofClass.length > 0 && <Named text={t('bases.saved.ofClass', { count: sorted.ofClass.length, classes: listOf(language, [...new Set(sorted.ofClass.map((one) => one.class!))]) })} names={sorted.ofClass.map(({ title: its }) => its)} />}
          {sorted.ofOthers.length > 0 && <Named text={t('bases.saved.ofOthers', { count: sorted.ofOthers.length })} names={sorted.ofOthers.map(({ title: its }) => its)} />}
          {saved.lost.length > 0 && <Named text={t('bases.saved.lost', { count: saved.lost.length })} names={saved.lost} />}
          {saved.questions.count > 0 && <p>{t('bases.saved.questions', { count: saved.questions.count })}</p>}
        </>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button look="main" disabled={!sorted || sorted.documents.length === 0} onClick={() => onTake(sorted!.documents, isFirst)}>
          {t('bases.saved.go')}
        </Button>
        <Button onClick={onLeave}>{t('bases.saved.leave')}</Button>
      </div>
    </Card>
  )
}

function Taken({ now: { title: its, step, hasOtherSearch, questions }, base, onClose, refresh }: { now: TakingIn; base: OfBase['base']; onClose(): void; refresh(): void }) {
  const { t } = useTexts()
  const isOver = step === 'over'
  const title = t(isOver ? 'bases.saved.over' : step === 'questions' ? 'bases.saved.asks' : 'bases.saved.goes', { title: visible(its) })
  useHeard(() => title, { when: step, isAnswer: true })
  useEffect(() => {
    if (isOver) refresh()
  }, [isOver])
  return (
    <Card title={title}>
      {hasOtherSearch && <p className="max-w-prose">{t('bases.saved.search', { tab: t('bases.tab.how') })}</p>}
      {questions === 'waits' ? (
        <p className="max-w-prose">{t(base.may.approve ? 'bases.saved.waits.yours' : 'bases.saved.waits')}</p>
      ) : questions === 'lost' || questions instanceof ApiError ? (
        <div role="alert" className="space-y-2">
          <p className="max-w-prose font-medium">{t('bases.saved.noQuestions')}</p>
          {questions !== 'lost' && <Refused failure={{ error: questions, isHeard: true }} />}
        </div>
      ) : (
        questions && (
          <>
            {questions.questions > 0 && <p>{t('bases.saved.came', { count: questions.questions })}</p>}
            {questions.problems.length > 0 && (
              <Named text={t('bases.saved.notCame', { count: questions.problems.length })} names={[...new Set(questions.problems.map(({ why, document }) => t(ROW_PROBLEMS[why], { document: visible(document ?? '') })))]} />
            )}
          </>
        )
      )}
      {isOver && <Button onClick={onClose}>{t('bases.adding.close')}</Button>}
    </Card>
  )
}
