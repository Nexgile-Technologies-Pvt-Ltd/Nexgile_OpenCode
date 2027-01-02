/** "Ask for its value" beside a number of the company map, and what came back (USE-5): in the card of a word, and on the page of what was measured. */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { notesInWords } from '@nexgile/shared/databases/answer-notes'
import type { NumberTarget } from '@nexgile/spec-model/number-targets'
import { activeLanguage, formatList } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { amountWords, askNumber, daysWords, type NumberToday, reached, valueProblem, type ValueProblem } from './number-today'

type State = { is: 'not_asked' } | { is: 'asking' } | { is: 'here'; today: NumberToday } | { is: 'refused'; problem: ValueProblem }
/** More of what the source says about its answer is on the page of the map. */
const MAX_NOTES = 2

export function NumberValue({ api, orgId, id, title, target, isLarge = false }: { api: SpecsClient; orgId: string; /** The id of the number. */ id: string; title: string; target: NumberTarget | null; isLarge?: boolean }) {
  const { t } = useTranslation()
  const [state, setState] = useState<State>({ is: 'not_asked' })
  const round = useRef(0)
  const said = useRef<HTMLDivElement>(null)
  const pressed = useRef(false)
  useEffect(() => () => { round.current += 1 }, [])
  // the button that had the focus is gone
  useEffect(() => {
    if ((state.is === 'here' || state.is === 'refused') && pressed.current) {
      pressed.current = false
      said.current?.focus({ preventScroll: true })
    }
  }, [state.is])

  const ask = async () => {
    const mine = ++round.current
    pressed.current = true
    setState({ is: 'asking' })
    try {
      const today = await askNumber(api, orgId, id, serverNow(), target)
      if (mine === round.current) setState({ is: 'here', today })
    } catch (error) {
      if (mine === round.current) setState({ is: 'refused', problem: valueProblem(error) })
    }
  }

  if (state.is === 'not_asked' || state.is === 'asking') {
    return (
      <SecondaryButton onClick={() => void ask()} disabled={state.is === 'asking'} aria-label={t('specs.terms.map.value.askOf', { title })} data-number-ask={id}>
        {t(state.is === 'asking' ? 'specs.terms.map.value.asking' : 'specs.terms.map.value.ask')}
      </SecondaryButton>
    )
  }
  if (state.is === 'refused') {
    const { problem } = state
    return (
      <div ref={said} tabIndex={-1} role="alert" className="flex min-w-0 flex-wrap items-center gap-2 outline-none" data-number-refused="">
        {!problem.silent && <p className="min-w-0 text-label-sm wrap-anywhere">{t(problem.key, problem.values ?? {})}</p>}
        {problem.again && <SecondaryButton onClick={() => void ask()} data-number-again="">{t('specs.terms.map.value.again')}</SecondaryButton>}
      </div>
    )
  }
  const { answer, days } = state.today
  const amount = amountWords(answer)
  const isThere = target ? reached(target, state.today) : null
  return (
    <div ref={said} tabIndex={-1} role="status" className="flex min-w-0 flex-col gap-1 outline-none" data-number-value={answer.value ?? ''}>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className={`${isLarge ? 'text-xl' : 'text-label'} font-semibold wrap-anywhere`} dir="auto">{amount ?? t('specs.terms.map.value.none')}</span>
        <span className="text-label-sm text-muted-foreground">{days ? t('specs.terms.map.value.month', { month: daysWords(days) }) : t('specs.terms.map.value.all')}</span>
      </p>
      {target && (
        <p className="text-label-sm" data-number-target={isThere === null ? 'unknown' : isThere ? 'reached' : 'missed'}>
          <span className={`me-1.5 rounded-full px-2 py-0.5 font-medium ${isThere === null ? 'bg-foreground/10' : isThere ? 'bg-success-tint text-success' : 'bg-destructive-tint text-destructive'}`}>
            {t(isThere === null ? 'specs.terms.map.target.unknown' : isThere ? 'specs.terms.map.target.reached' : 'specs.terms.map.target.missed')}
          </span>
          {t('specs.terms.map.target.wanted', { target: target.text })}
        </p>
      )}
      {notesInWords(answer.notes, activeLanguage(), (key, values) => t(key, values)).slice(0, MAX_NOTES).map((note) => <p key={note} className="text-label-sm text-muted-foreground wrap-anywhere" dir="auto">{note}</p>)}
      {answer.sources.length > 0 && <p className="sr-only">{t('specs.terms.map.outOf', { sources: formatList(answer.sources) })}</p>}
    </div>
  )
}
