/** What stands in one cell of the table of the runs: of one run, or of those of a conversation or of a case together. */
import type { ReactNode } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { channelName } from '../../channels/kinds.ts'
import { useTexts } from '../../state/console.tsx'
import { languageName } from '../../ui/language-name.ts'
import { visible } from '../../ui/outside.ts'
import { SeverityMark } from '../../ui/SeverityMark.tsx'
import type { ColumnId, Row, RowsBy } from '../arranged.ts'
import { centreWords, choiceWords, errorWords, numberIn, shortId } from '../find-words.ts'
import { NONE } from '../filter.ts'
import { amountIn, lengthIn } from '../lengths.ts'
import { nameOfRun, workflowOfRun } from '../name.ts'
import { isOfCall } from '../of-call.ts'
import type { Times } from '../times.ts'
import { CameBack, StateMark } from './StateMark.tsx'

/** What a row is called: a conversation by its title, which only its person sees, and for everybody else by its agent. */
export function nameOfRow({ run, conversation }: Row, by: RowsBy): string {
  if (by === 'run' || !conversation) return nameOfRun(run)
  return conversation.title ?? conversation.agentTitle
}

/** The answers in a conversation have no workflow of the package: their agent says what they are. */
function nameOfWorkflow(t: ReturnType<typeof useTexts>['t'], { agents, conversation }: Row, { id, title }: Row['workflows'][number]): string {
  const agent = title === null && id.startsWith('chat:') ? id.slice('chat:'.length) : null
  const known = agent === null ? null : conversation?.agent === agent ? conversation.agentTitle : agents.find((one) => one.id === agent)?.title
  return visible(known ?? workflowOfRun(t, { workflow: id, workflowTitle: title }))
}

/** Nothing is there. */
const None = () => <span className="text-secondary">–</span>

/** Of a list the first one, and how many there are beside it. The rest stands in the title, and on the page of the run. */
function First({ words }: { words: readonly string[] }) {
  const { t } = useTexts()
  const [first, ...others] = words
  if (first === undefined) return <None />
  return (
    <span title={others.length > 0 ? words.join(' · ') : undefined} data-more-inside>
      {first}
      {others.length > 0 && <span className="block text-secondary">{t('runs.find.tools.more', { count: others.length })}</span>}
    </span>
  )
}

export interface CellProps {
  column: ColumnId
  row: Row
  by: RowsBy
  times: Times
  /** The other columns that stand there: what has one of its own is not said twice. */
  others: ReadonlySet<ColumnId>
}

export function RunCell({ column, row, by, times, others }: CellProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { run, numbers } = row
  const isUntold = (name: Row['untold'][number]): boolean => row.untold.includes(name)
  /** Some of the runs did not tell it, so it is at least so much. Nobody has told it, though a model was at work: that is another thing than none. */
  const counted = (name: Exclude<Row['untold'][number], 'cost' | 'saved' | 'score' | 'severity' | 'runs' | 'errors'>, shown: (value: number) => string): ReactNode => {
    const value = numbers[name]
    if (value === null) return isUntold(name) && row.models.length > 0 ? <span className="text-secondary">{t('runs.rows.untold')}</span> : <None />
    return isUntold(name) ? t('runs.rows.atLeast', { value: shown(value) }) : shown(value)
  }
  const count = (value: number): string => numberIn(language, value)
  const length = (ms: number): string => lengthIn(language, ms)
  /** A narrow column breaks it behind the currency, and never inside the number. */
  const dollars = (usd: string | null): ReactNode => (usd === null || Number(usd) === 0 ? <None /> : amountIn(language, usd).replace('\u00a0', ' '))
  const moment = (at: string | null): ReactNode => (at === null ? <None /> : <time dateTime={at}>{times.moment(at)}</time>)
  const names = (all: ReadonlyArray<{ id: string; title: string | null }>): ReactNode => <First words={all.map(({ id, title }) => visible(title ?? id))} />
  switch (column) {
    case 'name': return visible(nameOfRow(row, by))
    case 'state': return <><StateMark state={run.state} /><CameBack run={run} /></>
    case 'begun': return moment(row.firstAt)
    case 'last': return moment(row.lastAt)
    case 'ended': return moment(run.endedAt)
    case 'runs': return row.of === row.runs ? count(row.runs) : t('runs.rows.of', { count: row.runs, of: count(row.of) })
    case 'errors': return row.errors === 0 ? <None /> : count(row.errors)
    case 'agent': return (
      <>
        <First words={row.workflows.map((workflow) => nameOfWorkflow(t, row, workflow))} />
        {!others.has('package') && row.packages.length === 1 && !isOfCall({ package: row.packages[0]!.id }) && <span className="block text-secondary">{visible(row.packages[0]!.id)}</span>}
      </>
    )
    case 'package': return names(row.packages)
    // the program itself has made the release of a call, and its number says nothing to a person
    case 'version': return <First words={row.versions.map(({ version }) => version).filter((version) => !version.includes('+call.'))} />
    case 'agents': return names(row.agents)
    case 'models': return <First words={row.models.map((model) => visible(model.slice(model.indexOf('/') + 1)))} />
    case 'tools': return <First words={row.tools.map(({ id, title, tookMs }) => `${visible(title ?? id)}${tookMs > 0 ? ` ${length(tookMs)}` : ''}`)} />
    case 'tool_calls': return numbers.tool_calls === 0 ? <None /> : counted('tool_calls', count)
    // a run that works has a time until now, which goes on
    case 'worked': return numbers.worked !== null && run.endedAt === null && run.state === 'running' ? t('runs.find.untilNow', { time: length(numbers.worked) }) : counted('worked', length)
    case 'waited': return numbers.waited === 0 ? <None /> : counted('waited', length)
    case 'first_word': return counted('first_word', length)
    case 'cost': return dollars(row.costUsd)
    case 'saved': return dollars(row.savedUsd)
    case 'tokens': case 'tokens_in': case 'tokens_cached': case 'tokens_out': case 'tokens_thinking': return counted(column, count)
    case 'score': return row.score === null ? <None /> : t('runs.rows.score', { score: numberIn(language, row.score, 1) })
    case 'severity': return row.severity === null ? <None /> : <SeverityMark severity={row.severity} />
    case 'mark': return !row.marks || row.marks.good + row.marks.bad === 0 ? <None /> : [row.marks.good > 0 && t('runs.rows.good', { count: row.marks.good }), row.marks.bad > 0 && t('runs.rows.bad', { count: row.marks.bad })].filter(Boolean).join(', ')
    case 'error': return <First words={row.errorCodes.map((code) => errorWords(texts, code))} />
    case 'started_by': return <First words={row.startedBy.map(({ kind, name }) => (name === null ? t(`runs.find.by.${kind}` as TextKey) : visible(name)))} />
    case 'person': return <First words={row.people.map(({ name }) => (name === null ? t('runs.find.who.gone') : visible(name)))} />
    case 'tags': return <First words={row.tags.map(visible)} />
    case 'cost_centre': return <First words={row.costCentres.map((centre) => centreWords(texts, centre))} />
    case 'choices': return <First words={row.choices.map((choice) => choiceWords(texts, choice))} />
    case 'channel': return <First words={row.channels.filter((one) => one !== NONE).map((one) => channelName(texts, one))} />
    case 'language': return <First words={row.languages.filter((one) => one !== NONE).map((one) => languageName(language, one))} />
    case 'files': return row.files === 0 ? <None /> : count(row.files)
    case 'case': return visible(run.caseKey)
    case 'conversation': return row.conversation === null ? <None /> : row.conversation.title === null ? shortId(row.conversation.id) : visible(row.conversation.title)
  }
}
