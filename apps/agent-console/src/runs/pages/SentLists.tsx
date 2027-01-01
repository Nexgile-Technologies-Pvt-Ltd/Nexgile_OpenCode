/**
 * What the models of a run were sent (STP-4, docs/agents/short-lists.md): each list in the form that went out and in the other one, about how many tokens it had and
 * what that saved, how the agent wants its lists, and whether an answer came in the short form. The setting stands in the signed release, so nobody changes it here.
 */
import type { Json } from '@nexgile/agent-runtime/contracts'
import { type ReactNode, useId, useMemo, useState } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { dollarsIn } from '../../ui/dollars.ts'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { sizeOf } from '../../ui/size.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { tagOf } from '../lengths.ts'
import { type ListForm, type ListOfCall, linesOfList, type ListsOfRun, listsOf } from '../sent-lists.ts'
import type { RunEventView, ValueState } from '../types.ts'
import type { Words } from '../words.ts'

/** Before somebody asks for the others. */
const FIRST_LINES = 6
const FORMS: readonly ListForm[] = ['json', 'table']
const SETTINGS = ['json', 'table', 'itself'] as const

function Card({ title, beside, children }: { title: string; beside?: ReactNode; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-lg border bg-paper px-4 py-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={id} className="min-w-0 font-semibold wrap-anywhere">{title}</h2>
        {beside}
      </div>
      {children}
    </section>
  )
}

export function SentLists({ area, run, events, words }: { area: string; run: string; events: readonly RunEventView[]; words: Words }) {
  const found = useMemo(() => listsOf(events), [events])
  const [key, setKey] = useState<string | null>(null)
  const { lists, answers } = found
  if (lists.length === 0 && answers.length === 0) return null
  // the list from which the most was saved says the most
  const most = lists.reduce<ListOfCall | undefined>((best, one) => (best === undefined || one.list.asJson - one.list.tokens > best.list.asJson - best.list.tokens ? one : best), undefined)
  const chosen = lists.find((one) => one.key === key) ?? most
  return (
    <div className="mb-8 grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,23rem)]">
      {chosen && <List key={chosen.key} area={area} run={run} found={found} chosen={chosen} onChoose={setKey} words={words} />}
      <div className="grid min-w-0 gap-4">
        {chosen && <Setting chosen={chosen} />}
        <AnswerInShort answers={answers} step={chosen?.step} />
      </div>
    </div>
  )
}

/** What it is, in the words of the package. */
function sourceOf({ list: { place, source } }: ListOfCall, words: Words): string {
  if (place === 'input') return words.t(source === 'input' ? 'runs.lists.input' : 'runs.lists.memory')
  const [kind = '', id = ''] = source.split(/ (.*)/s)
  if (kind === 'read' || kind === 'action') return words.tool({ kind, id })
  return kind === 'helper' ? words.agent(id) : kind === 'rule' ? words.toolOfModel(`rule-${id}`) : words.quoted(id)
}

function List({ area, run, found: { lists, saved }, chosen, onChoose, words }: { area: string; run: string; found: ListsOfRun; chosen: ListOfCall; onChoose(key: string): void; words: Words }) {
  const { t, language } = useTexts()
  const [look, setLook] = useState<ListForm>(chosen.list.form)
  const { list, call } = chosen
  const number = new Intl.NumberFormat(tagOf(language))
  const less = (tokens: number, asJson: number): string => new Intl.NumberFormat(tagOf(language), { style: 'percent' }).format(1 - tokens / asJson)
  const isShort = list.form === 'table'
  const why: TextKey = list.rows > 10 ? 'runs.lists.why.longer' : 'runs.lists.why.few'
  return (
    <Card
      title={t('runs.lists.title', { count: list.rows, name: sourceOf(chosen, words) })}
      beside={<Segments<ListForm> label={t('runs.lists.look')} field="form" options={FORMS.map((id) => ({ id, name: t(`runs.lists.as.${id}`) }))} chosen={look} onChoose={setLook} />}
    >
      {lists.length > 1 && (
        <select aria-label={t('runs.lists.choose', { count: lists.length })} value={chosen.key} onChange={({ target }) => onChoose(target.value)} className={`${FIELD} mb-2 w-full`}>
          {lists.map((one) => (
            <option key={one.key} value={one.key}>
              {visible(t('runs.lists.option', { count: one.list.rows, name: sourceOf(one, words), step: words.stepTitle(one.step), tokens: number.format(one.list.tokens) }))}
            </option>
          ))}
        </select>
      )}
      {chosen.from === null && chosen.list.source !== 'input' ? (
        <p className="text-secondary">{t('runs.lists.elsewhere')}</p>
      ) : chosen.from === null ? (
        <OfInput area={area} run={run} step={chosen.step} form={look} order={chosen.order} />
      ) : (
        <Text value={(chosen.from.event as { output?: Json }).output ?? null} state={chosen.from.values} bytes={chosen.from.bytes} form={look} order={chosen.order} />
      )}
      {look !== list.form && <p className="mt-2 text-label text-secondary">{t(`runs.lists.other.${look}`)}</p>}
      <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-label">
        <Pill tone={isShort && list.tokens < list.asJson ? 'good' : 'none'}>
          {isShort ? t('runs.lists.tokens', { tokens: number.format(list.tokens), json: number.format(list.asJson) }) : t('runs.lists.tokensOfJson', { json: number.format(list.asJson) })}
        </Pill>
        <span className="text-secondary">
          {!isShort ? t(why) : call.savedUsd === null || list.tokens >= list.asJson ? t('runs.lists.less', { less: less(list.tokens, list.asJson) }) : t('runs.lists.saved', { count: call.of, less: less(call.tokens, call.asJson), usd: dollarsIn(language, call.savedUsd) })}
        </span>
      </p>
      {saved.calls > 1 && (
        <p className="mt-2 text-label text-secondary">
          {saved.usd === null ? t('runs.lists.wholeWithoutPrice', { count: saved.calls, tokens: number.format(saved.tokens) }) : t('runs.lists.whole', { count: saved.calls, tokens: number.format(saved.tokens), usd: dollarsIn(language, saved.usd) })}
        </p>
      )}
    </Card>
  )
}

interface TextProps {
  form: ListForm
  order: readonly string[]
}

function OfInput({ area, run, step, ...look }: TextProps & { area: string; run: string; step: string }) {
  const known = useAnswer('runs.step_input', { params: { area, run }, query: { step } }, { every: 60_000 })
  return <KnownPart known={known} isSecond>{known.data && <Text value={(known.data.input ?? null) as Json} state={known.data.values} {...look} />}</KnownPart>
}

function Text({ value, state, bytes, form, order }: TextProps & { value: Json; state: ValueState; bytes?: number }) {
  const { t, language } = useTexts()
  const [isWhole, setWhole] = useState(false)
  const lines = useMemo(() => (state === 'shown' ? linesOfList(value, form, order) : []), [value, state, form, order])
  if (state !== 'shown') return <p className="text-secondary">{t(`runs.values.${state}`, state === 'too_large' ? { size: sizeOf(language, bytes ?? 0) } : {})}</p>
  const shown = isWhole ? lines : lines.slice(0, FIRST_LINES)
  return (
    <>
      <pre tabIndex={0} role="region" aria-label={t(`runs.lists.as.${form}`)} dir="ltr" className="max-h-112 overflow-auto rounded-lg border bg-sunken px-3 py-2 font-mono text-label">
        {visible(shown.join('\n'))}
      </pre>
      {lines.length > FIRST_LINES && (
        <Button className="mt-2" aria-expanded={isWhole} onClick={() => setWhole(!isWhole)}>
          {isWhole ? t('runs.lists.fewer') : t('runs.lists.more', { count: lines.length - FIRST_LINES })}
        </Button>
      )}
    </>
  )
}

function Setting({ chosen: { list } }: { chosen: ListOfCall }) {
  const { t } = useTexts()
  return (
    <Card title={t('runs.lists.setting')}>
      <p className="text-label text-secondary">{t(`runs.lists.place.${list.place}`)}</p>
      <ul className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        {SETTINGS.map((one) => (
          <li key={one} aria-current={one === list.setting || undefined}>
            {one === list.setting ? <Pill tone="good">{t(`runs.lists.setting.${one}`)}</Pill> : <span className="text-label text-secondary">{t(`runs.lists.setting.${one}`)}</span>}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-label">{t(`runs.lists.setting.${list.setting}.says`)}</p>
      <p className="mt-2 text-label text-secondary">{t('runs.lists.setting.where')}</p>
    </Card>
  )
}

/** The last answer of this step that came in the short form, and how many before it could not be read. */
function AnswerInShort({ answers, step }: { answers: ListsOfRun['answers']; step: string | undefined }) {
  const { t, language } = useTexts()
  const own = step !== undefined && answers.some((one) => one.step === step) ? answers.filter((one) => one.step === step) : answers
  const last = own.at(-1)
  if (last === undefined) return null
  const refused = own.filter(({ isRead }) => !isRead).length
  const count = last.lists.reduce((sum, { rows }) => sum + rows, 0)
  const number = new Intl.NumberFormat(tagOf(language))
  return (
    <Card title={t(last.isRead ? 'runs.lists.answer' : 'runs.lists.answer.refused')}>
      {last.isRead && <p className="text-label">{t('runs.lists.answer.rows', { count })}</p>}
      {refused > 0 && <p className="mt-1 text-label text-secondary">{t('runs.lists.answer.again', { count: refused })}</p>}
      {last.isRead && (
        <div className="mt-2">
          <Table isInCard look="tiny" label={t('runs.lists.answer')} columns={[{ id: 'check', name: t('runs.lists.check') }, { id: 'result', name: t('runs.lists.result') }]}>
            {last.lists.map(({ field, rows }) => (
              <Row key={field}>
                <RowName>{t(last.lists.length === 1 ? 'runs.lists.check.rows' : 'runs.lists.check.rowsOf', { field })}</RowName>
                <Cell><Pill tone="good">{t('runs.lists.check.same', { named: number.format(rows), found: number.format(rows) })}</Pill></Cell>
              </Row>
            ))}
            <Row>
              <RowName>{t('runs.lists.check.fields')}</RowName>
              <Cell><Pill tone="good">{t('runs.lists.check.fit')}</Pill></Cell>
            </Row>
          </Table>
        </div>
      )}
    </Card>
  )
}
