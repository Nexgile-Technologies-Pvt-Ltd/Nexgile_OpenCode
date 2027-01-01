/**
 * Questions of people without an account that had no answer, or none that helped: what is missing in the help of the company. What somebody wrote is
 * read one question at a time, by whoever may read the talks of others, and each look stands in the record of the area.
 */
import { useId, useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { CARD } from '../../ui/card.ts'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import type { Question } from '../words.ts'

const ON_A_PAGE = 20

export function Unanswered({ area, id: agent }: { area: string; id: string }) {
  const { t } = useTexts()
  const id = useId()
  const [after, setAfter] = useState<string | null>(null)
  const known = useAnswer('public_agents.unanswered', { params: { area, agent }, query: { limit: ON_A_PAGE, ...(after !== null && { after }) } })
  const { data } = known
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className="mb-1.5 text-label font-semibold">
        {t('public.questions')}
      </h2>
      <KnownPart known={known} isSecond>
        {data && data.questions.length === 0 ? (
          <p className="text-label text-secondary">{t(after === null ? 'public.questions.none' : 'public.questions.no_more')}</p>
        ) : (
          <>
            <p className="mb-2 text-label text-secondary">{t('public.questions.what')}</p>
            <ul className="divide-y divide-subtle border-y border-subtle text-label">
              {data?.questions.map((one) => (
                <OneQuestion key={`${one.conversation}/${one.turn}`} area={area} question={one} />
              ))}
            </ul>
          </>
        )}
        <ListPages
          label={t('public.questions.pages')}
          back={after === null ? null : { text: t('agents.releases.newest'), go: () => setAfter(null) }}
          on={data?.next ? { text: t('agents.releases.older'), go: () => setAfter(data.next) } : null}
        />
      </KnownPart>
    </section>
  )
}

type Look = 'reads' | { said: string; answer: string } | { why: TextKey } | null

function OneQuestion({ area, question: { conversation, turn, why, at } }: { area: string; question: Question }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const [look, setLook] = useState<Look>(null)
  const isBusy = useRef(false)
  const when = momentIn(language, Date.parse(at))
  const read = async (): Promise<void> => {
    if (isBusy.current) return
    isBusy.current = true
    setLook('reads')
    try {
      const { messages } = await client('conversations.read', { params: { area, conversation }, query: { before: turn + 1, limit: 1 } })
      const textOf = (role: 'person' | 'agent'): string => messages.filter((one) => one.turn === turn && one.role === role).flatMap(({ parts }) => parts.flatMap((part) => (part.kind === 'text' ? [part.text] : []))).join('\n')
      const said = textOf('person')
      setLook(said === '' ? { why: 'public.question.gone' } : { said, answer: textOf('agent') })
    } catch (error) {
      setLook({ why: !(error instanceof ApiError) ? 'public.question.away' : error.code === 'forbidden' ? 'public.question.forbidden' : error.code === 'not_found' ? 'public.question.gone' : 'public.question.away' })
    }
    isBusy.current = false
  }
  const isRead = look !== null && look !== 'reads' && 'said' in look
  return (
    <li className="py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="min-w-0">
          {t(`public.question.${why}`)} <span className="text-secondary">{when}</span>
        </p>
        {!isRead && (
          <Button disabled={look === 'reads'} aria-label={t('public.question.read.named', { at: when })} onClick={() => void read()}>
            {t('public.question.read')}
          </Button>
        )}
      </div>
      <Said when={look}>
        {isRead && (
          <dl className="mt-2 space-y-1">
            <dt className="text-secondary">{t('public.question.said')}</dt>
            <dd dir="auto" className="wrap-anywhere whitespace-pre-line">{visible(look.said)}</dd>
            {look.answer !== '' && (
              <>
                <dt className="text-secondary">{t('public.question.answer')}</dt>
                <dd dir="auto" className="wrap-anywhere whitespace-pre-line">{visible(look.answer)}</dd>
              </>
            )}
          </dl>
        )}
        {look !== null && look !== 'reads' && 'why' in look && <p className="mt-1 text-secondary">{t(look.why)}</p>}
      </Said>
    </li>
  )
}
