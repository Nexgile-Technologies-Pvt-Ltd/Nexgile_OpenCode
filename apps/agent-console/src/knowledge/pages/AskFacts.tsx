/** A question in plain words over the facts of a knowledge base (KBS-9): the answer with the facts that it needs, the document of each, and the path that was gone. */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { ApiError, type Client } from '../../api/client.ts'
import { inWords } from '../../i18n/in-words.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Waiting } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { CANNOT, type FactsAnswer, type FactsView, type FoundThing, kindName, linkWords, LONGEST_ASKED, MISSING, NOT_ASKED, type FactSource, sourcesOf } from '../facts.ts'
import type { OneBase } from '../words.ts'
import { FactSourceLink, Quoted, Sentence, ThingName } from './fact-parts.tsx'
import { NotAsked } from './NotAsked.tsx'
import { Refused } from './Refused.tsx'

interface State {
  sent: string
  /** Of the question before, until the new one is there. */
  answer: FactsAnswer | null
  isBusy: boolean
  /** `lost`: no answer came. */
  failure: ApiError | 'lost' | null
}
export interface AskedFacts {
  question: string
  state: State | null
  write(question: string): void
  ask(question: string): Promise<void>
}

/** What somebody has asked, for as long as the Console is open: whoever looks at a document comes back to the answer. It is never written into the browser. */
const remembered = new WeakMap<Client, Map<string, Pick<AskedFacts, 'question' | 'state'>>>()
function rememberedBy(client: Client): Map<string, Pick<AskedFacts, 'question' | 'state'>> {
  const all = remembered.get(client) ?? new Map<string, Pick<AskedFacts, 'question' | 'state'>>()
  remembered.set(client, all)
  return all
}

/** `onAnswer`: the picture shows what the question has gone over. */
export function useAskedFacts(area: string, base: string, me: string, onAnswer: (answer: FactsAnswer) => void): AskedFacts {
  const { client } = useConsole()
  const place = JSON.stringify([me, area, base])
  const before = useRef(rememberedBy(client).get(place)).current
  const [question, write] = useState(before?.question ?? '')
  const [state, setState] = useState<State | null>(before?.state && (before.state.answer || before.state.failure) ? { ...before.state, isBusy: false } : null)
  useEffect(() => void rememberedBy(client).set(place, { question, state }), [client, place, question, state])
  const last = useRef<AbortController | null>(null)
  useEffect(() => () => last.current?.abort(), [])
  const ask = async (sent: string): Promise<void> => {
    last.current?.abort()
    const own = new AbortController()
    last.current = own
    setState((now) => ({ sent, answer: now?.answer ?? null, isBusy: true, failure: null }))
    const settle = (next: Pick<State, 'answer' | 'failure'>): void => {
      if (last.current === own && !own.signal.aborted) setState({ sent, ...next, isBusy: false })
    }
    try {
      const answer = await client('knowledge_facts.ask', { params: { area, base }, body: { question: sent, limit: 200 } }, { signal: own.signal, timeoutMs: 90_000 })
      if (last.current === own) onAnswer(answer)
      settle({ answer, failure: null })
    } catch (error) {
      settle({ answer: null, failure: error instanceof ApiError ? error : 'lost' })
    }
  }
  return { question, state, write, ask }
}

export function AskFacts({ area, base, view, asked, onPress }: { area: string; base: OneBase; view: FactsView; asked: AskedFacts; onPress(thing: string): void }) {
  const { t } = useTexts()
  const { question, state, write, ask } = asked
  const [isMissing, setMissing] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const id = useId()
  const answer = state?.isBusy === false ? state.answer : null
  useHeard(() => answer && (answer.cannot ? t(CANNOT[answer.cannot], { graph: visible(view.theirs?.title ?? '') }) : t('bases.facts.heard', { count: answer.answers.length })), { when: answer, isAnswer: true })
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const sent = question.trim()
    setMissing(sent === '')
    if (sent === '') return field.current?.focus()
    // the same once more while it is on its way costs nothing and changes nothing
    if (state?.isBusy && state.sent === sent) return
    void ask(sent)
  }
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3">
      <h2 id={id} className="text-label-lg font-semibold">
        {t('bases.facts.ask')}
      </h2>
      <form role="search" onSubmit={submit} noValidate className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <input ref={field} name="question" aria-label={t('bases.facts.question')} placeholder={t('bases.facts.question.example')} maxLength={LONGEST_ASKED} autoComplete="off" value={question} aria-invalid={isMissing} aria-describedby={isMissing ? `${id}-missing` : undefined} onChange={(event) => write(event.target.value)} className={FIELD} />
          {isMissing && (
            <p id={`${id}-missing`} role="alert" className="mt-1 text-label font-medium text-destructive">
              {t('bases.facts.question.missing')}
            </p>
          )}
        </div>
        <Button type="submit" look="main">
          {t('bases.facts.ask.go')}
        </Button>
      </form>
      {state?.isBusy && <Waiting label={t('bases.facts.asking')} />}
      {state?.failure && (
        <div role="alert">
          {state.failure === 'lost' ? <Notice kind="bad">{t('bases.facts.lost')}</Notice> : <Refused failure={{ error: state.failure, isHeard: true }} />}
          <Button className="mt-2" onClick={() => void ask(state.sent)}>
            {t('shell.again')}
          </Button>
        </div>
      )}
      {answer && <AnswerOfFacts area={area} base={base} view={view} answer={answer} onPress={onPress} />}
      {!view.hasModel && <Notice>{t('bases.facts.why.noModel')}</Notice>}
      {!answer?.path && (
        <p className="text-label text-secondary">
          {t('bases.facts.ask.about')}
          {view.theirs && ` ${t('bases.facts.ask.theirs', { graph: visible(view.theirs.title) })}`}
        </p>
      )}
    </section>
  )
}

/** So many answers show their facts at once, and so many names stand in the heading. */
const FIRST_ANSWERS = 3
const FIRST_NAMES = 12

interface OfAnswer {
  area: string
  base: OneBase
  view: FactsView
  answer: FactsAnswer
  onPress(thing: string): void
}

function AnswerOfFacts({ area, base, view, answer, onPress }: OfAnswer) {
  const { t, language } = useTexts()
  const [isWhole, setWhole] = useState(false)
  const { answers, cannot, why, more, gone, isUndecided, isComparing, notAsked, missing, path } = answer
  const sources = sourcesOf(answer)
  const id = useId()
  const kinds = new Set(answers.map(({ thing }) => thing.kind))
  const names = answers.slice(0, FIRST_NAMES).map(({ thing }) => visible(thing.name))
  const hidden = answers.length - FIRST_ANSWERS
  const hasContradiction = [...sources.values()].some(({ fact }) => fact.contradicts)
  return (
    <>
      <div data-answer={cannot ?? 'found'} className="space-y-3 rounded-lg border bg-fill-selected p-4">
        {cannot ? (
          <>
            <h3 className="font-semibold">{t('bases.facts.cannot')}</h3>
            <p className="text-label">{t(CANNOT[cannot], { graph: visible(view.theirs?.title ?? '') })}</p>
            {why && <p className="text-label">{inWords(t, NOT_ASKED, why)}</p>}
          </>
        ) : (
          <>
            <h3 id={id} dir="auto" className="font-semibold wrap-anywhere">
              {t(more ? 'bases.facts.found.more' : 'bases.facts.found', { number: new Intl.NumberFormat(language).format(answers.length), kind: [...kinds].map((kind) => kindName(view, kind)).join(', '), names: [...names, ...(answers.length > FIRST_NAMES ? ['…'] : [])].join(', ') })}
            </h3>
            <ol aria-labelledby={id} className="space-y-3">
              {(isWhole ? answers : answers.slice(0, FIRST_ANSWERS)).map((one) => (
                <OneAnswer key={one.thing.id} area={area} base={base} version={answer.version} view={view} one={one} sources={sources} isAlone={answers.length === 1} onPress={onPress} />
              ))}
            </ol>
            {hidden > 0 && (
              <Button aria-expanded={isWhole} onClick={() => setWhole(!isWhole)}>
                {isWhole ? t('bases.facts.fewer') : t('bases.facts.all', { count: answers.length })}
              </Button>
            )}
          </>
        )}
        {hasContradiction && <p className="text-label font-medium">{t('bases.facts.contradict.more')}</p>}
        {gone > 0 && <p className="text-label font-medium">{t('bases.facts.gone', { count: gone })}</p>}
        {isUndecided && <p className="text-label font-medium">{t('bases.facts.undecided')}</p>}
        {isComparing && <p className="text-label font-medium">{t('bases.facts.comparing')}</p>}
        {missing && <p className="text-label font-medium">{t(MISSING[missing], { graph: visible(view.theirs?.title ?? '') })}</p>}
        <NotAsked sources={notAsked} />
      </div>
      {path && <LookedUp view={view} path={path} />}
    </>
  )
}

function OneAnswer({ area, base, version, view, one: { thing, way }, sources, isAlone, onPress }: Omit<OfAnswer, 'answer'> & { version: number; one: FoundThing; sources: Map<string, FactSource>; /** The heading has its name already. */ isAlone: boolean }) {
  const { t } = useTexts()
  return (
    <li className="min-w-0 text-label">
      {!isAlone && (
        <h4>
          <ThingName map={view} thing={thing} onPress={onPress} />
        </h4>
      )}
      <ul className="space-y-1">
        {way.flatMap((id) => {
          const source = sources.get(id)
          if (!source) return []
          return (
            <li key={id} data-fact={id} className="wrap-anywhere">
              <Sentence map={view} fact={source.fact} />{' '}
              <FactSourceLink area={area} base={base} version={version} fact={source.fact} number={source.number} className="inline-block max-w-full rounded-2xl bg-accent-tint px-2.5 py-0.5 font-medium text-accent underline-offset-2 hover:underline pointer-coarse:my-1 pointer-coarse:py-2.5" />{' '}
              {source.fact.contradicts && <Pill tone="bad">{t('bases.facts.contradicts')}</Pill>}
            </li>
          )
        })}
      </ul>
    </li>
  )
}

/** The path that the question became, in words. */
function LookedUp({ view, path }: { view: FactsView; path: NonNullable<FactsAnswer['path']> }) {
  const { t, language } = useTexts()
  const id = useId()
  const { links, answers, ms } = view.limits
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="mb-1 text-label font-semibold">
        {t('bases.facts.lookedUp')}
      </h3>
      <div data-path="" className="rounded-lg border border-subtle bg-paper px-4 py-3 font-mono text-label wrap-anywhere">
        <p>
          {kindName(view, path.start.kind)}{' '}
          <Quoted>
            <bdi>{visible(path.start.name)}</bdi>
          </Quoted>
        </p>
        <ol>
          {path.steps.map(({ link, isBack, to }, at) => (
            <li key={at} className="ps-4">
              <span aria-hidden>→</span> {linkWords(view, link.id, isBack)} <span aria-hidden>→</span> {visible(to.title)}
              {at === path.steps.length - 1 && path.end && (
                <>
                  {' '}
                  <Quoted>
                    <bdi>{visible(path.end.name)}</bdi>
                  </Quoted>
                </>
              )}
            </li>
          ))}
        </ol>
        <p className="mt-1 text-secondary">{t('bases.facts.limits', { links, answers, seconds: new Intl.NumberFormat(language).format(ms / 1000) })}</p>
      </div>
      <p className="mt-2 text-label text-secondary">{t('bases.facts.lookedUp.more')}</p>
    </section>
  )
}

