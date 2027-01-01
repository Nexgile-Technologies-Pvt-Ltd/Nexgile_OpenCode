/**
 * What an agent would get from its memory for a sentence, in which order and why, and what it does not get because of its rights. Nothing is kept by it. What somebody has
 * typed, such as the number of a customer, stands in no address.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { ApiError, type Client } from '../../api/client.ts'
import { LongText } from '../../inbox/pages/Values.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Waiting } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dateIn } from '../../ui/time.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { type AgentToTry, bodyOf, MOST_VALUE, MOST_WORDS, nameOf, NOTHING, scoreText, type Tried, type TriedEntry, type Written } from '../try.ts'
import { numberOf } from '../weight.ts'
import { kindText } from '../words.ts'

/** So many entries stand in a card. The others come with one press. */
const IN_CARD = 5

interface Asked {
  written: Written
  agent: AgentToTry
}
interface State {
  asked: Asked
  /** Null as long as it is on its way. `lost`: no answer came. */
  answer: Tried | ApiError | 'lost' | null
}

/** What somebody has typed and got, for as long as the Console is open: whoever looks at an entry comes back to it. It is never written into the browser. */
const remembered = new WeakMap<Client, Map<string, { written: Written; state: State | null }>>()
function rememberedBy(client: Client): Map<string, { written: Written; state: State | null }> {
  const all = remembered.get(client) ?? new Map<string, { written: Written; state: State | null }>()
  remembered.set(client, all)
  return all
}

/** `isInCard`: there is little room, and what few people need stands on the page. */
export function Tester({ area, isInCard = false }: { area: string; isInCard?: boolean }) {
  const { t } = useTexts()
  const known = useAnswer('memory.agents', { params: { area } })
  const { data } = known
  return (
    <KnownPart known={known} isSecond={isInCard}>
      {data && (data.agents.length === 0 ? <p className="mt-1 text-label text-secondary">{t('memoryTry.noAgents')}</p> : <Form area={area} agents={data.agents} timeZone={data.timeZone} isInCard={isInCard} />)}
    </KnownPart>
  )
}

function Form({ area, agents, timeZone, isInCard }: { area: string; agents: readonly AgentToTry[]; timeZone: string; isInCard: boolean }) {
  const { t } = useTexts()
  const { client, lasting } = useConsole()
  const id = useId()
  const before = useRef(rememberedBy(lasting).get(area)).current
  const [written, setWritten] = useState<Written>(before?.written ?? NOTHING)
  const [state, setState] = useState<State | null>(before?.state?.answer ? before.state : null)
  useEffect(() => void rememberedBy(lasting).set(area, { written, state }), [lasting, area, written, state])
  const [isMissing, setMissing] = useState(false)
  const about = useRef<HTMLInputElement>(null)
  // a package that is not active any more has no agent here
  const agent = agents.find((one) => nameOf(one) === written.agent) ?? agents[0]!
  const last = useRef<AbortController | null>(null)
  useEffect(() => () => last.current?.abort(), [])

  const ask = async (asked: Asked): Promise<void> => {
    last.current?.abort()
    const own = new AbortController()
    last.current = own
    setState({ asked, answer: null })
    const settle = (answer: State['answer']): void => {
      if (last.current === own && !own.signal.aborted) setState({ asked, answer })
    }
    try {
      settle(await client('memory.try', { params: { area }, body: bodyOf(asked.written, asked.agent) }, { signal: own.signal, timeoutMs: 60_000 }))
    } catch (error) {
      settle(error instanceof ApiError ? error : 'lost')
    }
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const isWithout = agent.field !== null && written.about.trim() === ''
    setMissing(isWithout)
    if (isWithout) return about.current?.focus()
    void ask({ written, agent })
  }
  const choose = (name: string): void => {
    const to = agents.find((one) => nameOf(one) === name)
    setMissing(false)
    // the number of a customer is not the number of an order
    setWritten({ ...written, agent: name, about: to?.field === agent.field ? written.about : '' })
  }
  const isBusy = state !== null && state.answer === null
  const field = isInCard ? 'min-w-0 basis-40 flex-1' : 'min-w-0 basis-56 flex-1'
  return (
    <>
      <form role="search" aria-label={t('memoryTry.title')} onSubmit={submit} noValidate className="mt-2 flex flex-wrap items-end gap-3 text-label">
        <label className={field}>
          <span className="mb-1 block font-medium">{t('memory.agent')}</span>
          <select value={nameOf(agent)} onChange={({ target }) => choose(target.value)} className={FIELD}>
            {agents.map((one) => (
              <option key={nameOf(one)} value={nameOf(one)}>
                {nameOf(one)}
              </option>
            ))}
          </select>
        </label>
        {agent.field !== null && (
          <label className={field}>
            <span className="mb-1 block font-medium wrap-anywhere">{t('memoryTry.about', { field: agent.field })}</span>
            <input
              ref={about} maxLength={MOST_VALUE} autoComplete="off" value={written.about} aria-required="true" aria-invalid={isMissing} aria-describedby={isMissing ? `${id}-about` : undefined}
              onChange={({ target }) => setWritten({ ...written, about: target.value })} className={FIELD}
            />
          </label>
        )}
        {!isInCard && (
          <label className={field}>
            <span className="mb-1 block font-medium">{t('memoryTry.case')}</span>
            <input maxLength={200} autoComplete="off" value={written.caseKey} aria-describedby={`${id}-case`} onChange={({ target }) => setWritten({ ...written, caseKey: target.value })} className={FIELD} />
          </label>
        )}
        <label className="min-w-0 flex-1 basis-full">
          <span className="mb-1 block font-medium">{t('memoryTry.words')}</span>
          <input maxLength={MOST_WORDS} autoComplete="off" value={written.words} aria-describedby={`${id}-words`} onChange={({ target }) => setWritten({ ...written, words: target.value })} className={FIELD} />
        </label>
        {isMissing && (
          <p id={`${id}-about`} role="alert" className="basis-full font-medium text-destructive">
            {t('memoryTry.about.missing', { field: agent.field ?? '' })}
          </p>
        )}
        <div className="basis-full space-y-1 text-secondary">
          {agent.field === null && <p>{t('memoryTry.oneMemory')}</p>}
          {!isInCard && <p id={`${id}-case`}>{t('memoryTry.case.more')}</p>}
          <p id={`${id}-words`}>{t('memoryTry.words.more')}</p>
        </div>
        <Button type="submit" look={isInCard ? 'usual' : 'main'} disabled={isBusy}>
          {t('memoryTry.go')}
        </Button>
      </form>
      {state && <Answered area={area} state={state} timeZone={timeZone} isInCard={isInCard} again={() => void ask(state.asked)} />}
      {/* the page around a card says it itself */}
      {state && !isInCard && <AreaClock timeZone={timeZone} />}
    </>
  )
}

function Answered({ area, state: { asked, answer }, timeZone, isInCard, again }: { area: string; state: State; timeZone: string; isInCard: boolean; again(): void }) {
  const { t } = useTexts()
  const got = answer !== null && answer !== 'lost' && !(answer instanceof ApiError) ? answer : null
  useHeard(() => got && (got.entries.length === 0 ? t('memoryTry.nothing') : t('memoryTry.heard', { count: got.entries.length })), { when: answer, isAnswer: true })
  if (answer === null) return <div className="mt-4"><Waiting label={t('memoryTry.looks')} /></div>
  if (got === null) {
    return (
      <div role="alert" className="mt-4">
        {answer === 'lost' ? <Notice kind="bad">{t('memoryTry.lost')}</Notice> : answer instanceof ApiError && answer.code === 'not_found' ? <Notice kind="bad">{t('memoryTry.gone')}</Notice> : <ErrorWords error={answer as ApiError} />}
        <Button className="mt-2" onClick={again}>
          {t('shell.again')}
        </Button>
      </div>
    )
  }
  return <Got area={area} asked={asked} got={got} timeZone={timeZone} isInCard={isInCard} />
}

function Got({ area, asked: { written, agent }, got: { entries, all, without, leftOut }, timeZone, isInCard }: { area: string; asked: Asked; got: Tried; timeZone: string; isInCard: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [words, value] = [written.words.trim(), written.about.trim()]
  const Heading = isInCard ? 'h3' : 'h2'
  const [first, rest] = isInCard ? [entries.slice(0, IN_CARD), entries.slice(IN_CARD)] : [entries, []]
  const isByWeight = entries.length > 0 && entries.every(({ score }) => score.fits === null)
  return (
    <section aria-labelledby={id} className="mt-4 space-y-3">
      <Heading id={id} className="font-medium wrap-anywhere">
        {/* the form can say something else by now */}
        {t(agent.field === null ? 'memoryTry.got.all' : 'memoryTry.got', { agent: nameOf(agent), field: agent.field ?? '', value: visible(value) })}
      </Heading>
      {words !== '' && <p className="text-label wrap-anywhere">{t('memoryTry.got.words', { words: visible(words) })}</p>}
      {without !== null && without !== 'only_codes' && <Notice>{t(`memories.found.without.${without}`)}</Notice>}
      {entries.length === 0 ? (
        <Notice>{t(all === 0 ? 'memoryTry.nothing' : 'memoryTry.none')}</Notice>
      ) : (
        <Given area={area} entries={first} timeZone={timeZone} hasWords={words !== ''} isWordsOnly={without !== null} isInCard={isInCard} />
      )}
      {rest.length > 0 && (
        <details>
          <summary className="cursor-pointer text-label underline-offset-2 hover:underline">{t('memoryTry.rest', { count: rest.length })}</summary>
          <div className="mt-2">
            <Given area={area} entries={rest} timeZone={timeZone} hasWords={words !== ''} isWordsOnly={without !== null} isInCard={isInCard} />
          </div>
        </details>
      )}
      <ul className="space-y-1 text-label text-secondary">
        {isByWeight && <li>{t(words === '' ? 'memoryTry.order.newest' : 'memoryTry.order.weight')}</li>}
        {all > entries.length && entries.length > 0 && <li>{t('memoryTry.more', { count: all - entries.length })}</li>}
        {leftOut.map(({ kind, entries: count }) => (
          <li key={kind ?? ''} className="wrap-anywhere">
            {kind === null ? t('memoryTry.leftOut.others', { count }) : t('memoryTry.leftOut', { count, kind: kindText(texts, kind) })}
          </li>
        ))}
        <li>{t('memoryTry.nothingKept')}</li>
      </ul>
    </section>
  )
}

interface GivenProps {
  area: string
  timeZone: string
  /** Somebody has written a sentence. */
  hasWords: boolean
  isWordsOnly: boolean
}

function Given({ entries, isInCard, ...of }: GivenProps & { entries: readonly TriedEntry[]; isInCard: boolean }) {
  const { t } = useTexts()
  return (
    <Table label={t('memoryTry.table')} look={isInCard ? 'tiny' : 'short'} columns={[{ id: 'entry', name: t('memoryTry.given') }, { id: 'score', name: t('memoryTry.score'), className: 'w-2/5' }]}>
      {entries.map((one, index) => (
        <GivenRow key={one.entry ? `${one.entry.memory} ${one.entry.number}` : index} one={one} {...of} />
      ))}
    </Table>
  )
}

function GivenRow({ area, one, timeZone, hasWords, isWordsOnly }: GivenProps & { one: TriedEntry }) {
  const texts = useTexts()
  const { t, language } = texts
  const { entry, by, score } = one
  return (
    <Row>
      <RowName>
        {entry === null ? (
          <span className="text-secondary">{t('memoryTry.notYours')}</span>
        ) : (
          <>
            <LongText text={entry.text} label={t('memory.text')} />
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-secondary">
              {entry.kind !== null && <Pill tone="good">{kindText(texts, entry.kind)}</Pill>}
              <Link to={areaPath(area, 'memory', entry.memory)} className="underline underline-offset-2">
                {entry.program ? t('memories.programs.from', { source: visible(entry.program.source), at: dateIn(language, Date.parse(entry.at), timeZone) }) : dateIn(language, Date.parse(entry.at), timeZone)}
              </Link>
            </p>
          </>
        )}
      </RowName>
      <Cell of="score">
        <span className="font-semibold tabular-nums">{numberOf(language, score.score)}</span>
        <p className="text-secondary">{scoreText(texts, one, isWordsOnly)}</p>
        {hasWords && by === null && score.fits !== null && <p className="text-secondary">{t('memoryTry.room')}</p>}
      </Cell>
    </Row>
  )
}
