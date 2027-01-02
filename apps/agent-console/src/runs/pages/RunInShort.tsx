/** What a run began with, what came out of it and what the judges say, in a few lines: beside the list of the runs, and where somebody looks at a case again. */
import type { Json } from '@nexgile/agent-runtime/contracts'
import type { Texts } from '../../i18n/index.ts'
import { resultText, scoreIn, worstFirst } from '../../quality/results.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { MayCome } from '../../ui/Page.tsx'
import { SeverityMark } from '../../ui/SeverityMark.tsx'
import { sizeOf } from '../../ui/size.ts'
import { columnName, type Row } from '../arranged.ts'
import type { RunEventView } from '../types.ts'
import type { Fact, Words } from '../words.ts'
import { useWords } from './useWords.ts'

/** An event never changes. */
const NEVER_MS = 86_400_000

type Got = Parameters<typeof useWords>[1] & { id: string; package: string; events: number; state: string; endedAt: string | null }

/** What the run began with, and what came out of it: from its first event and its last one. */
export function Values({ area, run, times, conversation }: { area: string; run: Got; times: Parameters<typeof useWords>[3]; conversation: Row['conversation'] }) {
  const texts = useTexts()
  const params = { area, run: run.id }
  const isOver = run.endedAt !== null
  const first = useAnswer('runs.events', { params, query: { limit: 1 } }, { every: NEVER_MS })
  const last = useAnswer('runs.events', { params, query: { after: Math.max(run.events - 1, 0), limit: 1 } }, { every: NEVER_MS, waits: !isOver || run.events < 2 })
  const words = useWords(area, run, { people: {}, keys: {} } as never, times)
  const [began, ended] = [first.data?.events[0], last.data?.events[0]] as Array<RunEventView | undefined>
  // an answer in a conversation begins with the numbers of its messages, which say nothing to a person
  const ofTalk = ({ title, agentTitle }: NonNullable<Row['conversation']>): Fact => ({ label: columnName(texts, 'conversation'), values: [{ name: '', value: title ?? agentTitle }] })
  // whoever may not read a conversation hears that once, not once for the question and once for the answer
  const isSaid = began?.event.type === 'run.started' && ended !== undefined && notShown(texts, began) !== null && notShown(texts, began) === notShown(texts, ended)
  return (
    <>
      <MayCome known={first} />
      {isOver && run.events > 1 && <MayCome known={last} />}
      {began?.event.type === 'run.started' && <Shown view={began} words={words} fact={(event) => (conversation === null ? words.fact('runs.fact.input', event.input) : ofTalk(conversation))} isQuote />}
      {ended?.event.type === 'run.finished' && !isSaid && <Shown view={ended} words={words} fact={(event) => words.fact('runs.fact.output', event.output)} />}
    </>
  )
}

const notShown = ({ t, language }: Texts, { values, bytes }: RunEventView): string | null => (values === 'shown' ? null : t(`runs.values.${values}`, { size: sizeOf(language, bytes ?? 0) }))

function Shown({ view, words, fact: factOf, isQuote = false }: { view: RunEventView; words: Words; fact(event: { input: Json; output: Json }): Fact | null; isQuote?: boolean }) {
  const texts = useTexts()
  const fact = view.values === 'shown' ? factOf(view.event as never) : null
  const hidden = notShown(texts, view)
  if (hidden !== null) return <p className="text-secondary">{hidden}</p>
  if (fact === null) return null
  return (
    <div>
      <h3 className="mb-1 font-semibold">{fact.label}</h3>
      {fact.values.length === 1 ? (
        <p className={`wrap-anywhere whitespace-pre-line ${isQuote ? 'border-s-2 border-subtle ps-3' : ''}`}>
          <bdi>{visible(fact.values[0]!.value)}</bdi>
        </p>
      ) : (
        <dl className="grid grid-cols-[minmax(6rem,auto)_minmax(0,1fr)] gap-x-4 gap-y-1">
          {fact.values.map(({ name, value }) => (
            <div key={name} className="contents">
              <dt className="text-secondary wrap-anywhere">{visible(name)}</dt>
              <dd className="min-w-0 wrap-anywhere">
                <bdi>{visible(value)}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {fact.more && <p className="text-secondary">{fact.more}</p>}
    </div>
  )
}

/** What the judges say about it, the worst first. */
export function Judges({ area, run }: { area: string; run: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const { data } = useAnswer('quality.run', { params: { area, run } })
  const judged = data?.judged.filter(({ judges }) => judges.length > 0) ?? []
  if (judged.length === 0) return null
  return (
    <div>
      <h3 className="mb-1 font-semibold">{t('runs.panel.judges')}</h3>
      {judged.map(({ package: name, agent, agentTitle, score, judges }) => (
        <div key={`${name}/${agent}`} className="mb-2 last:mb-0">
          <p>
            {judged.length > 1 && `${visible(agentTitle ?? agent)}: `}
            {score !== null && t('quality.result.score', { score: scoreIn(language, score) })}
          </p>
          <ul>
            {worstFirst(judges).map((judge) => (
              <li key={judge.id} className="wrap-anywhere">
                {visible(judge.title)}: <span className="font-medium">{resultText(texts, judge)}</span> {judge.severity !== null && <SeverityMark severity={judge.severity} />}
                {judge.reason !== null && <bdi className="block text-secondary">{visible(judge.reason)}</bdi>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}
