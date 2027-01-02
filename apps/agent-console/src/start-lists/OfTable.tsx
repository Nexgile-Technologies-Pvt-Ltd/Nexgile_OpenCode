/**
 * `areas/<area>/starts/<start>/table`: a run begins for each line of a table. The table, which of its columns fills which field, what would begin and what does not fit, and then the button
 * (docs/agents/start-lists.md). Nothing begins before it is pressed.
 */
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { Answer, ApiError } from '../api/client.ts'
import { newUuid } from '../api/names-of-requests.ts'
import { type Chosen, missingIn, said, usualOf } from '../choices/chosen.ts'
import type { ClassFieldProps } from '../classes/ClassField.tsx'
import type { NamedClass } from '../classes/words.ts'
import { withLateTexts } from '../i18n/index.ts'
import { useSend } from '../inbox/use-send.ts'
import type { ConsolePageProps } from '../pages/index.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import type { Draft } from '../starts/input.ts'
import { InYourName } from '../starts/pages/InYourName.tsx'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, useTexts, useWayOn } from '../state/console.tsx'
import { failureOf, Lost } from '../state/lost.ts'
import { ForNow } from '../stopped/ForNow.tsx'
import { Button } from '../ui/Button.tsx'
import { CARD } from '../ui/card.ts'
import { Check } from '../ui/Check.tsx'
import { ErrorWords } from '../ui/ErrorNotice.tsx'
import { FIELD } from '../ui/field.ts'
import { NoRealWork } from '../ui/ForTests.tsx'
import { inQuotes } from '../ui/in-quotes.ts'
import { Link } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Page } from '../ui/Page.tsx'
import { toldSentence } from '../runs/budget.ts'
import { momentIn } from '../ui/time.ts'
import { Said } from '../ui/Voice.tsx'
import { Look } from './Look.tsx'
import { Mapping } from './Mapping.tsx'
import { listPath, listsPath } from './paths.ts'
import { beginsOf, type Checked, FIRST, fieldsToSend, formFields, linesOf, MANY, nameOfFile, placeOf, type Repairs, type TableBody, type Taken, titleOf } from './table.ts'
import { type GivenTable, TheTable } from './TheTable.tsx'
import { refusedKey } from './reasons.ts'
import { numberIn, WAY } from './words.ts'

type Form = Answer<'starts.form'>
const CHOOSE = { path: 'starts/choose', load: async () => (await withLateTexts(import('../choices/pages/ChooseConnections.tsx'), 'choices', 'chosen', 'connect.kind', 'starts.form')).ChooseConnections }
const CLASS = { path: 'starts/class', load: async () => (await withLateTexts(import('../classes/ClassField.tsx'), 'classes')).ClassField }

/** Whoever chooses the next column is not asked to wait for each of them. */
const SOON_MS = 250
/** 2,000 lines with a lot of text, on a slow line. */
const LONGEST_MS = 120_000
const LONGEST_NAME = 200

export function OfTable({ area, rest: [start = ''] }: ConsolePageProps) {
  const { t } = useTexts()
  const known = useAnswer('starts.form', { params: { area: area.id, start } })
  // as on the page for one run: what somebody has done here stays, also when the start is gone meanwhile
  const [form, setForm] = useState(known.data)
  if (known.data && known.data !== form) setForm(known.data)
  return (
    <Page
      title={form ? t('lists.begin.title', { title: visible(form.workflowTitle) }) : t('lists.begin')} known={{ ...known, data: form, error: form ? null : known.error }}
      above={
        <p className="mb-3 flex flex-wrap gap-x-4 text-label">
          <Link to={areaPath(area.id, 'starts', start)} className={WAY}>{t('lists.ways.one')}</Link>
          <Link to={listsPath(area.id)} className={WAY}>{t('lists.title')}</Link>
        </p>
      }
    >
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('lists.begin.what')}</p>
      {form && (form.kind === 'manual' ? <Steps area={area.id} start={start} form={form} refresh={known.refresh} /> : <Notice>{t('starts.form.notByHand')}</Notice>)}
    </Page>
  )
}

interface StepsProps { area: string; start: string; form: Form; refresh(): Promise<void> }

function Steps({ area, start, form, refresh }: StepsProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  // the form is read again after each try to begin: as long as it says the same, this is the same table, and another press means the same list
  const input = JSON.stringify(form.input)
  const schema = useMemo(() => JSON.parse(input) as ObjectData, [input])
  const fields = useMemo(() => formFields(schema), [schema])
  const nameOf = (field: string): string => titleOf(fields, field)
  const [table, setTable] = useState<GivenTable | null>(null)
  /** Null: as the headings say it. */
  const [taken, setTaken] = useState<Taken | null>(null)
  const [draft, setDraft] = useState<Draft>({})
  const [writing, setWriting] = useState<TableBody['writing']>(undefined)
  const [repairs, setRepairs] = useState<Repairs>(new Map())
  const [answer, setAnswer] = useState<{ of: TableBody; checked: Checked } | null>(null)
  const [trouble, setTrouble] = useState<ApiError | Lost | null>(null)
  const [round, setRound] = useState(0)
  const [isSending, setSending] = useState(false)

  const ofTable = useMemo(() => {
    if (!table) return null
    const own = taken === null ? null : fieldsToSend(schema, taken, draft)
    const lines = linesOf(table.sheet, { withHidden: table.withHidden, repairs })
    const body: TableBody = { start, columns: table.sheet.columns, lines, ...(own && { fields: own.fields }), ...(writing && { writing }) }
    return { body, lines, missing: own?.missing ?? [], unclear: own?.unclear ?? [] }
  }, [table, taken, draft, writing, repairs, schema, start])
  const body = ofTable && ofTable.lines.length > 0 ? ofTable.body : null
  useEffect(() => {
    if (!body) return
    const stop = new AbortController()
    const timer = setTimeout(() => {
      void client('start_lists.check', { params: { area }, body }, { signal: stop.signal, timeoutMs: LONGEST_MS }).then(
        (checked) => {
          if (stop.signal.aborted) return
          setAnswer({ of: body, checked })
          setTrouble(null)
        },
        (error: unknown) => void (stop.signal.aborted || setTrouble(failureOf(error))),
      )
    }, SOON_MS)
    return () => {
      clearTimeout(timer)
      stop.abort()
    }
  }, [body, round, area, client])

  const onTable = (next: GivenTable | null): void => {
    setRepairs(new Map())
    // the same sheet with its hidden lines has the same columns
    if (next?.sheet !== table?.sheet) {
      setTaken(null)
      setWriting(undefined)
      setAnswer(null)
    }
    setTrouble(null)
    setTable(next)
  }
  const checked = answer?.checked ?? null
  const isNew = answer !== null && answer.of === body && trouble === null
  const shownTaken: Taken = taken ?? (checked ? Object.fromEntries(Object.entries(checked.taken).flatMap(([field, from]) => ('column' in from ? [[field, { column: from.column }]] : []))) : {})
  const lacks = new Map([...(ofTable?.missing ?? []).map((field) => [field, t('starts.field.missing')] as const), ...(ofTable?.unclear ?? []).map((field) => [field, t('unsure.number')] as const)])
  const isMapped = checked !== null && checked.problems.length === 0 && lacks.size === 0
  return (
    <div className="grid max-w-5xl gap-6">
      <div className="empty:hidden"><ForNow stopped={form.stopped} words={{ waits: 'starts.form.stopped', until: 'starts.form.stopped.until', ends: 'starts.form.stopped.end' }} /></div>
      <TheTable area={area} isOff={isSending} onTable={onTable} />
      {table && ofTable && ofTable.lines.length === 0 && <Notice kind="bad">{t('lists.error.all_hidden')}</Notice>}
      {table && ofTable && checked && (
        <>
          <Mapping
            schema={schema} checked={checked} columns={table.sheet.columns} sample={ofTable.lines[0]} taken={shownTaken} draft={draft} problems={lacks} isOff={isSending} nameOf={nameOf}
            onTake={setTaken} onDraft={(next) => { setTaken(shownTaken); setDraft(next) }} onWriting={setWriting}
          />
          {/* What would begin is nothing that anybody has to read before the columns are right. */}
          {isMapped && (
            <Look
              checked={checked} columns={table.sheet.columns} lines={ofTable.lines} taken={shownTaken} fields={fields} isOff={isSending} nameOf={nameOf}
              onRepair={(line, column, text) => setRepairs(new Map([...repairs, [placeOf(line, column), text]]))}
            />
          )}
        </>
      )}
      {trouble && (
        <div role="alert">
          {trouble instanceof Lost ? <Notice kind="bad"><p>{t('lists.look.lost')}</p><Button className="mt-2" onClick={() => setRound(round + 1)}>{t('lists.again')}</Button></Notice> : <Refused error={trouble} />}
        </div>
      )}
      <Said className="text-label text-secondary empty:hidden">{body && !isNew && !trouble && t('lists.look.looks')}</Said>
      {table && body && checked && (
        <div hidden={!isMapped}>
          <Begin key={table.name ?? ''} area={area} form={form} name={nameOfFile(table.name ?? '')} body={body} checked={checked} isReady={isNew && isMapped && checked.fits > 0} refresh={refresh} onSending={setSending} />
        </div>
      )}
    </div>
  )
}

function Refused({ error }: { error: ApiError }) {
  const texts = useTexts()
  const { t, language } = texts
  const key = refusedKey(error)
  if (key === null) return <ErrorWords error={error} />
  return (
    <Notice kind="bad" title={t(key)}>
      {error.say !== null && <p className="break-words whitespace-pre-line">{visible(error.say)}</p>}
      {error.budget && <p className="break-words">{toldSentence(texts, error.budget, { does: 'refused', isTheirs: true, moment: (at) => momentIn(language, Date.parse(at)) })}</p>}
    </Notice>
  )
}

interface BeginProps { area: string; form: Form; name: string; body: TableBody; checked: Checked; isReady: boolean; refresh(): Promise<void>; onSending(isSending: boolean): void }

/** The last part: the name of the list, how many begin first, and what holds for all of its runs. */
function Begin({ area, form: { connections, classes, needsPerson, isInYourName, realSystems }, name: first, body, checked, isReady, refresh, onSending }: BeginProps) {
  const texts = useTexts()
  const { t } = texts
  const { client, voice } = useConsole()
  const leadOn = useWayOn()
  const id = useId()
  const { state, send } = useSend(refresh)
  const begins = beginsOf(checked)
  const [name, setName] = useState(first)
  /** Null: as the page proposes it for so many lines. */
  const [own, setOwn] = useState<'some' | 'all' | null>(null)
  const [some, setSome] = useState(String(FIRST))
  const [leavesOut, setLeavesOut] = useState(false)
  const [ofClass, setOfClass] = useState<NamedClass['id'] | null>(null)
  const [choices, setChoices] = useState<Chosen>({})
  const chosen = useMemo(() => ({ ...usualOf(connections), ...choices }), [connections, choices])
  const way = own ?? (begins > MANY ? 'some' : 'all')
  const count = /^\d{1,4}$/.test(some.trim()) ? Number(some) : 0
  const isWrongCount = way === 'some' && (count < 1 || count > 2_000)
  const without = missingIn(connections, chosen)
  const isOff = state.kind === 'sends'
  const lacks = name.trim() === '' || isWrongCount || without.length > 0 || (checked.wrong.length > 0 && !leavesOut)
  // the same list again after an answer that got lost, and another one once the table is another one
  const list = useRef<{ of: TableBody; id: string } | null>(null)
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (!isReady || lacks) return
    if (list.current?.of !== body) list.current = { of: body, id: newUuid() }
    const { id: number } = list.current
    onSending(true)
    void send(
      () =>
        client('start_lists.begin', {
          params: { area },
          body: {
            ...body, id: number, name: name.trim(), leavesOut, ...(way === 'some' && { first: count }), ...(connections.length > 0 && { connections: said(connections, chosen) }), ...(ofClass !== null && { class: ofClass }), ...(needsPerson && { inMyName: true }),
          },
        }, { timeoutMs: LONGEST_MS }),
      () => {
        voice.say(t('lists.begin.said'))
        leadOn(listPath(area, number))
      },
    ).finally(() => onSending(false))
  }
  return (
    <form aria-labelledby={id} onSubmit={submit} noValidate className={`${CARD} space-y-4 text-label`}>
      <h2 id={id} className="text-label-lg font-semibold">{t('lists.begin')}</h2>
      <div>
        <label htmlFor={`${id}-name`} className="mb-1 block font-medium">{t('lists.name')}</label>
        <input id={`${id}-name`} className={FIELD} value={name} maxLength={LONGEST_NAME} autoComplete="off" required disabled={isOff} onChange={({ target }) => setName(target.value)} />
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-1 font-medium">{t('lists.begin.how')}</legend>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex min-h-8 items-center gap-2"><input type="radio" name={`${id}-way`} className="size-4" checked={way === 'some'} disabled={isOff} onChange={() => setOwn('some')} />{t('lists.begin.some')}</label>
          <input
            aria-label={t('lists.begin.count')} inputMode="numeric" className={`${FIELD} w-20!`} value={some} disabled={isOff || way !== 'some'} aria-invalid={isWrongCount} aria-describedby={isWrongCount ? `${id}-count` : undefined} onChange={({ target }) => setSome(target.value)}
          />
        </div>
        {isWrongCount && <p id={`${id}-count`} className="font-medium text-destructive">{t('lists.begin.count.wrong')}</p>}
        <p className="ps-6 text-secondary">{t('lists.begin.some.what')}</p>
        <label className="flex min-h-8 items-center gap-2"><input type="radio" name={`${id}-way`} className="size-4" checked={way === 'all'} disabled={isOff} onChange={() => setOwn('all')} />{t('lists.begin.all', { count: begins, runs: numberIn(texts, begins) })}</label>
      </fieldset>
      {classes.length > 0 && <OpenPage<ClassFieldProps> page={CLASS} of="start" choices={classes} value={ofClass} onChoose={setOfClass} isOff={isOff} />}
      {connections.length > 0 && <OpenPage page={CHOOSE} all={connections} chosen={chosen} problems={new Map(without.map((one) => [one.name, t('starts.form.choice.missing')]))} isOff={isOff} onChoose={setChoices} />}
      {realSystems.length > 0 ? <Notice>{t('starts.form.realSystems', { count: realSystems.length, systems: inQuotes(texts, realSystems.map(visible)) })}</Notice> : <NoRealWork />}
      {(needsPerson || isInYourName) && <InYourName title={t('lists.begin.person')} connections={needsPerson?.connections ?? []} limits={needsPerson?.limits ?? []} questions={needsPerson?.questions ?? []} named={needsPerson?.named ?? []} />}
      {checked.wrong.length > 0 && <Check label={t('lists.begin.leavesOut', { count: checked.wrong.length, lines: numberIn(texts, checked.wrong.length) })} isOn={leavesOut} set={setLeavesOut} />}
      <p>{t('lists.begin.real')}</p>
      <Button type="submit" look="main" disabled={isOff || !isReady || lacks}>{t('lists.begin.go', { count: begins, runs: numberIn(texts, begins) })}</Button>
      <div role="alert" className="empty:hidden">
        {state.kind === 'unsure' && <Notice kind="bad"><p>{t('lists.begin.unsure')}</p><Link to={listsPath(area)} className={WAY}>{t('lists.title')}</Link></Notice>}
        {state.kind === 'error' && <Refused error={state.error} />}
      </div>
    </form>
  )
}
