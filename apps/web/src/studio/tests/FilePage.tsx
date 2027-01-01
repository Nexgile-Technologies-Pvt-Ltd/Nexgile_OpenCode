/**
 * A file with settled cases becomes tests (EVL-4): choose it, say which column holds what, look at the cases, keep them. Nothing is stored
 * before the last step. The file stays in this page and is sent again each time, so a page that is closed leaves nothing behind.
 */
import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_PAST_CHARACTERS, STUDIO_PAST_SEPARATORS, STUDIO_TESTS_LIMITS, type StudioPastKept, type StudioPastLook, type StudioPastLooked, type StudioTestSet } from '@nexgile/platform-client'
import { isSavedSet } from '@nexgile/agent-spec/make-tests'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatBytes, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import { ShellLink } from '../../shell/ShellLink'
import { allWritten } from '../all-written'
import { FOCUS, SaidHere } from '../changes/parts'
import { contentOf } from '../content-of'
import type { StudioClient } from '../home-store'
import { usePress, type TakeFocus } from '../meanwhile'
import { useOnce } from '../once'
import { useNameInTitle } from '../project/title'
import { ColumnsForm } from './ColumnsForm'
import { FileCases } from './FileCases'
import { FIELD, LABEL, NotLooked, Refused, Section } from './parts'
import { testsProblem } from './problems'
import type { TestsPlace } from './place'
import { formOf, readingOf, startPlaces, wrongIn, type ReadingForm } from './reading-form'

interface FilePageProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  hrefOf(to: Partial<TestsPlace>): string
  onMove(): void
  heading: RefObject<HTMLHeadingElement>
  set: StudioTestSet
  testedTitle: string
  model: Parameters<typeof startPlaces>[0]
  onKept(): void
  /** For a file that was saved from a test set (EVA-6): the page that takes it in goes on with it. Left out while this part is switched off. */
  onSaved?: ((file: File) => void) | undefined
}

type Look = Pick<StudioPastLook, 'content' | 'characters' | 'separator'>
const LARGEST = STUDIO_TESTS_LIMITS.fileBytes
/** The first lines say it. A file that cannot be read says so where it is opened. */
const isSaved = async (file: File): Promise<boolean> => {
  try {
    return isSavedSet(new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer()))
  } catch {
    return false
  }
}

export function FilePage({ client, params, hrefOf, onMove, heading, set, testedTitle, model, onKept, onSaved }: FilePageProps) {
  const { t } = useTranslation()
  const id = useId()
  const at = useMemo(() => ({ ...params, setId: set.id }), [params, set.id])
  useNameInTitle(t('studio.tests.file.title', { title: set.title }))
  const places = useMemo(() => startPlaces(model), [model])
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<{ name: string; bytes: number; look: Look } | null>(null)
  const [looked, setLooked] = useState<StudioPastLooked | null>(null)
  const [form, setForm] = useState<ReadingForm | null>(null)
  /** The reading that the cases on the page are from. After another change they are not those that would be kept. */
  const [seen, setSeen] = useState<string | null>(null)
  const [leaveOut, setLeaveOut] = useState<readonly number[]>([])
  const [isTouched, setTouched] = useState(false)
  const [busy, setBusy] = useState<'file' | 'cases' | 'keep' | null>(null)
  const [error, setError] = useState<unknown>(null)
  /** What is wrong with the file before it is sent anywhere. */
  const [refused, setRefused] = useState<string | null>(null)
  const [kept, setKept] = useState<StudioPastKept | null>(null)
  /** An answer to a file that was changed meanwhile says nothing. */
  const turn = useRef(0)

  const answer = useRef<HTMLHeadingElement>(null)
  const columns = useRef<HTMLFormElement>(null)
  const press = usePress(testsProblem)
  const once = useOnce()
  /** Of the press that the last answer is for, until the page shows it. */
  const answered = useRef<TakeFocus | null>(null)
  /** What does not fit is where the person goes on. */
  const wrongPlace = () => columns.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-part-problem]')
  useEffect(() => {
    answered.current?.(wrongPlace() ?? answer.current)
    answered.current = null
  }, [looked, kept])
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    if (asked > 0) wrongPlace()?.focus()
  }, [asked])

  /** Asks what is in the file. What the person said about its columns stays, when these are the same. */
  async function open(name: string, bytes: number, look: Look) {
    const mine = ++turn.current
    const { focus } = press()
    setFile({ name, bytes, look })
    setBusy('file')
    setError(null)
    setKept(null)
    setSeen(null)
    setLeaveOut([])
    try {
      const next = await client.call('studio.tests.lookPast', { params: at, body: look })
      if (mine !== turn.current) return
      answered.current = focus
      setLooked(next)
      setForm(form && looked && next.file.columns.join('\n') === looked.file.columns.join('\n') ? form : formOf(next))
      setTouched(false)
    } catch (caught) {
      if (mine !== turn.current) return
      setError(caught)
      setLooked(null)
      setForm(null)
    }
    setBusy(null)
  }

  async function choose(chosen: File) {
    const mine = ++turn.current
    setFile(null)
    setLooked(null)
    setForm(null)
    setKept(null)
    setError(null)
    setBusy(null)
    if (onSaved && await isSaved(chosen)) {
      if (mine === turn.current) onSaved(chosen)
      return
    }
    const problem = chosen.size === 0 ? 'studio.tests.file.empty' : chosen.size > LARGEST ? 'studio.tests.file.tooLarge' : null
    setRefused(problem && t(problem, { name: chosen.name, max: formatBytes(LARGEST) }))
    if (problem) return
    try {
      const content = await contentOf(chosen)
      // a small file that was chosen after a large one is read before it
      if (mine === turn.current) await open(chosen.name, chosen.size, { content })
    } catch {
      // the file was moved, or the browser may not read it
      if (mine === turn.current) setRefused(t('studio.tests.file.unreadable', { name: chosen.name }))
    }
  }

  const reading = looked && form ? readingOf(form, looked.fields, looked.file) : null
  const isFresh = reading !== null && seen === JSON.stringify(reading)
  const wrong = looked && form ? wrongIn(form, looked.fields) : []

  async function show() {
    setTouched(true)
    if (wrong.length > 0) setAsked(asked + 1)
    if (!file || !reading || busy || wrong.length > 0) return
    const mine = ++turn.current
    const { focus } = press()
    setBusy('cases')
    setError(null)
    try {
      const next = await client.call('studio.tests.lookPast', { params: at, body: { ...file.look, reading } })
      if (mine !== turn.current) return
      answered.current = focus
      setLooked(next)
      setSeen(JSON.stringify(reading))
      setLeaveOut([])
    } catch (caught) {
      if (mine === turn.current) setError(caught)
    }
    if (mine === turn.current) setBusy(null)
  }

  async function keep() {
    if (!file || !reading || !looked?.read || !isFresh || busy) return
    const now = press()
    setBusy('keep')
    setError(null)
    try {
      const body = { ...file.look, reading, seen: looked.read.seen, leaveOut: [...leaveOut] }
      const done = await once(body, (idempotencyKey) => client.call('studio.tests.keepPast', { params: at, body }, { idempotencyKey }))
      answered.current = now.focus
      setKept(done)
      setFile(null)
      setLooked(null)
      setForm(null)
      onKept()
    } catch (caught) {
      setError(caught)
      now.failed(caught)
      // the rules changed meanwhile: these are not the cases any more
      if (reasonOf(caught) === 'other_cases') {
        setSeen(null)
        // which locks the button that was pressed
        focusSoon(() => columns.current?.querySelector<HTMLElement>('[data-show-cases]'))
      }
    }
    setBusy(null)
  }

  const known = new Set(looked ? (['input', 'decision'] as const).flatMap((part) => [part, ...looked.fields[part].map((field) => `${part}.${field.id}`)]) : [])
  const others = looked?.problems.filter(({ field }) => !known.has(field)) ?? []
  /** What was wrong with a field says nothing any more once the person has changed it. */
  const say = (next: ReadingForm) => {
    setForm(next)
    if (!looked || !form || looked.problems.length === 0) return
    const isSame = (field: string) => (['input', 'decision'] as const).every((part) => (field === part ? form[part] === next[part] : !field.startsWith(`${part}.`) || form[part][field.slice(part.length + 1)] === next[part][field.slice(part.length + 1)]))
    setLooked({ ...looked, problems: looked.problems.filter(({ field }) => isSame(field)) })
  }
  const change = (next: Partial<Pick<Look, 'characters' | 'separator'>>) => file && void open(file.name, file.bytes, { ...file.look, ...next })
  return (
    <>
      <header>
        <h2 ref={heading} tabIndex={-1} dir="auto" className="text-label-lg font-semibold outline-none wrap-anywhere">{t('studio.tests.file.title', { title: set.title })}</h2>
        <p dir="auto" className="text-secondary wrap-anywhere">{t('studio.tests.file.about', { title: testedTitle })}</p>
      </header>
      {kept && (
        <Section title={t('studio.tests.file.kept.title')} name="kept" heading={answer}>
          <ul className="flex list-disc flex-col gap-1 ps-5" data-kept={kept.added}>
            <li>{t('studio.tests.file.kept.added', { count: kept.added, number: formatNumber(kept.added) })}</li>
            {(['known', 'open', 'leftOut', 'unusable'] as const).filter((name) => kept[name] > 0).map((name) => <li key={name}>{t(`studio.tests.file.kept.${name}`, { count: kept[name], number: formatNumber(kept[name]) })}</li>)}
          </ul>
          <ShellLink href={hrefOf({ set: set.id, list: kept.open > 0 ? 'open' : 'ready' })} onClick={onMove} className={`${SECONDARY_BUTTON_CLASS} w-fit`} data-to-cases="">{t(kept.open > 0 ? 'studio.tests.file.kept.toQuestions' : 'studio.tests.file.kept.toCases')}</ShellLink>
        </Section>
      )}
      <Section title={t('studio.tests.file.choose')} name="file" heading={looked && !looked.read && looked.problems.length === 0 ? answer : undefined}>
        <p className="text-secondary">{t('studio.tests.file.kinds', { max: formatBytes(LARGEST) })}</p>
        <input
          ref={input} type="file" accept=".csv,.tsv,.txt,.json,text/csv,application/json" className="hidden" aria-hidden="true" tabIndex={-1} data-tests-file=""
          onChange={(event) => {
            const chosen = event.target.files?.[0]
            // the same file again, after it was changed
            event.target.value = ''
            if (chosen) void choose(chosen)
          }}
        />
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <SecondaryButton onClick={() => input.current?.click()} disabled={busy === 'keep'} data-choose-file="">{t(file ? 'studio.tests.file.another' : 'studio.tests.file.pick')}</SecondaryButton>
          {file && <p dir="auto" className="min-w-0 wrap-anywhere">{t('studio.tests.file.name', { name: file.name, size: formatBytes(file.bytes) })}</p>}
        </div>
        {refused && <Notice>{refused}</Notice>}
        <SaidHere>{busy === 'file' && <p className="text-secondary">{t('studio.tests.file.reading')}</p>}</SaidHere>
        {!form && <NotLooked error={error} onRetry={() => { if (file) void open(file.name, file.bytes, file.look) }} />}
        {file && (looked || error !== null) && (
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`${id}-characters`} className={LABEL}>{t('studio.tests.file.characters')}</label>
              <select id={`${id}-characters`} value={looked?.file.characters ?? file.look.characters ?? ''} disabled={busy !== null} onChange={(event) => change({ characters: STUDIO_PAST_CHARACTERS.find((one) => one === event.target.value) })} className={`${FIELD} h-9 w-full`} data-characters="">
                {!looked && <option value="">{t('studio.tests.file.found')}</option>}
                {STUDIO_PAST_CHARACTERS.map((one) => <option key={one} value={one}>{t(`studio.tests.file.characterSets.${one}`)}</option>)}
              </select>
            </div>
            {looked?.file.kind !== 'json' && (
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-separator`} className={LABEL}>{t('studio.tests.file.separator')}</label>
                <select id={`${id}-separator`} value={looked?.file.separator ?? file.look.separator ?? ''} disabled={busy !== null} onChange={(event) => change({ separator: STUDIO_PAST_SEPARATORS.find((one) => one === event.target.value) })} className={`${FIELD} h-9 w-full`} data-separator="">
                  {!looked && <option value="">{t('studio.tests.file.found')}</option>}
                  {STUDIO_PAST_SEPARATORS.map((one) => <option key={one} value={one}>{t(`studio.tests.file.separators.${one === ',' ? 'comma' : one === ';' ? 'semicolon' : one === '|' ? 'bar' : 'tab'}`)}</option>)}
                </select>
              </div>
            )}
          </div>
        )}
        {looked && <FirstRows file={looked.file} />}
      </Section>
      {looked && form && (
        <form ref={columns} noValidate onSubmit={(event) => { event.preventDefault(); void show() }} className="flex min-w-0 flex-col gap-4" data-columns-form="">
          {others.length > 0 && <Notice><ul className="flex flex-col gap-1">{others.map(({ message }, index) => <li key={index} dir="auto" className="wrap-anywhere">{message}</li>)}</ul></Notice>}
          <ColumnsForm looked={looked} form={form} onChange={say} kind={set.tests.kind} places={places} disabled={busy !== null} wrong={isTouched ? wrong : []} />
          {!isFresh && <Refused error={error} />}
          {looked.problems.length > 0 && <p ref={answer} tabIndex={-1} className="text-destructive outline-none" data-reading-problems={looked.problems.length}>{t('studio.tests.file.problems', { count: looked.problems.length })}</p>}
          <SaidHere>{looked.read && !isFresh && <p data-not-fresh="">{t('studio.tests.file.changed')}</p>}</SaidHere>
          <PrimaryButton type="submit" disabled={busy !== null} className="w-fit" data-show-cases="">{t(busy === 'cases' ? 'studio.tests.file.showing' : 'studio.tests.file.show')}</PrimaryButton>
        </form>
      )}
      {looked?.read && form && (
        <FileCases
          looked={looked} read={looked.read} form={form} onForm={say} isFresh={isFresh} heading={answer} disabled={busy !== null} leaveOut={leaveOut} onLeaveOut={setLeaveOut}
          foot={(
            <>
              {isFresh && <Refused error={error} />}
              <PrimaryButton onClick={() => void keep()} disabled={busy !== null || !isFresh || looked.read.cases === 0} className="w-fit" data-keep-cases="">{busy === 'keep' ? t('studio.tests.file.keeping') : t('studio.tests.file.keep', { count: looked.read.cases, number: formatNumber(looked.read.cases) })}</PrimaryButton>
            </>
          )}
        />
      )}
    </>
  )
}

function FirstRows({ file: { rows, ...told } }: { file: StudioPastLooked['file'] }) {
  const { t } = useTranslation()
  const { columns, first } = allWritten(told)
  const words = t('studio.tests.file.rows', { count: rows, number: formatNumber(rows) })
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p data-file-rows={rows}>{words}</p>
      {first.length > 0 && (
        <div role="region" aria-label={t('studio.tests.file.first')} tabIndex={0} className={`max-w-full overflow-x-auto rounded-md border border-border ${FOCUS}`}>
          <table className="min-w-full border-collapse text-label-sm" data-first-rows="">
            <thead><tr>{columns.map((name, index) => <th key={index} scope="col" dir="auto" className="whitespace-nowrap border-b border-border px-2 py-1 text-start font-medium">{name}</th>)}</tr></thead>
            <tbody>{first.map((row, index) => <tr key={index} className="border-b border-border last:border-0">{columns.map((_, at) => <td key={at} dir="auto" className="max-w-60 truncate px-2 py-1">{row[at]}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}
