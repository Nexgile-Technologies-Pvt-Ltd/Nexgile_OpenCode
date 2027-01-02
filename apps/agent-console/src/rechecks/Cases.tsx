/** The cases of a recheck in their order: what came of each, who said it, and who has one before them now. Several can be ticked, for what holds of all of them. */
import { useEffect, useId, useRef, useState } from 'react'
import { type Answer, ApiError } from '../api/client.ts'
import { caseInWords } from '../runs/name.ts'
import { tagOf } from '../runs/lengths.ts'
import { timesIn } from '../runs/times.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { useOpened } from '../state/use-opened.ts'
import { Button } from '../ui/Button.tsx'
import { FIELD } from '../ui/field.ts'
import { Link } from '../ui/Link.tsx'
import { ListField, ListForm } from '../ui/ListForm.tsx'
import { ListPages } from '../ui/ListPages.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { KnownPart } from '../ui/Page.tsx'
import { type Failure, ReasonDialog } from '../ui/ReasonDialog.tsx'
import { Cell, Row, RowName, Table } from '../ui/Table.tsx'
import { useKeptBar } from '../ui/use-kept-bar.ts'
import { Said } from '../ui/Voice.tsx'
import { Refused } from './parts.tsx'
import { isOutcome, isState, LONGEST_NOTE, MOST_TOGETHER, nameIn, type Outcome, OUTCOMES, type RecheckPageOf, type RunState, seenOf, STATES } from './words.ts'

const ON_A_PAGE = 50
/** What stood there when somebody ticked it: nobody says something else about a case than what they have seen. */
type Ticked = ReadonlyMap<string, Outcome | null>
const NONE: Ticked = new Map()

export interface CasesProps {
  area: string
  page: RecheckPageOf
  /** `state`, `by` and `after` of the address. */
  asked: URLSearchParams
  /** The one that stands open above. */
  open: string | null
  pathOf(more: Readonly<Record<string, string>>): string
  refresh(): Promise<void>
}

export function Cases({ area, page: { recheck, people, timeZone }, asked, open, pathOf, refresh }: CasesProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const id = useId()
  const state = isState(asked.get('state')) ? (asked.get('state') as RunState) : null
  const by = asked.get('by') || null
  const after = /^\d{1,5}$/.test(asked.get('after') ?? '') ? asked.get('after')! : null
  const known = useAnswer('rechecks.runs', { params: { area, recheck: recheck.id }, query: { ...(state && { state }), ...(by && { by }), ...(after && { after: Number(after) }) } }, { every: 15_000 })
  // the numbers say that somebody has said something, or has another one open now: the list says of which
  const moves = JSON.stringify([recheck.runs, recheck.counts, people])
  const seen = useRef(moves)
  useEffect(() => {
    if (seen.current === moves) return
    seen.current = moves
    void known.refresh()
  }, [moves])
  const { data } = known
  const runs = data?.runs ?? []
  const kept: Record<string, string> = { ...(state && { state }), ...(by && { by }) }
  /** The case that stands open above does not close because somebody turns a page down here. */
  const beside: Readonly<Record<string, string>> = open === null ? {} : { run: open }
  const [ticked, setTicked] = useOpened<Ticked>('ticked', NONE)
  const mayLook = recheck.may.includes('look')
  const able = runs.filter((run) => run.state !== 'working')
  const areAll = able.length > 0 && able.every(({ run }) => ticked.has(run))
  const tick = (ones: typeof runs, isTicked: boolean): void => setTicked(new Map(isTicked ? [...ticked, ...ones.map((run) => [run.run, isOutcome(run.state) ? run.state : null] as const)] : [...ticked].filter(([run]) => !ones.some((one) => one.run === run))))
  const number = (of: number): string => of.toLocaleString(tagOf(language))
  const times = timesIn(language, timeZone, runs[0]?.startedAt ?? recheck.at, runs.at(-1)?.startedAt ?? recheck.at)
  const saidTimes = timesIn(language, timeZone, recheck.at, recheck.ended?.at ?? recheck.at)
  const nothing = t(after !== null ? 'shell.list.emptyPage' : 'rechecks.cases.none')
  return (
    <section aria-labelledby={id} data-cases className="min-w-0">
      <h2 id={id} tabIndex={-1} className="mb-2 text-label-lg font-semibold">{t('rechecks.cases')}</h2>
      <ListForm
        values={{ state: state ?? '', by: by ?? '' }} from={after ?? ''} found={data ? { count: runs.length, hasMore: data.next !== null, nothing } : null} send={t('runs.list.find')} of={id}
        onSend={(values) => address.go(pathOf({ ...Object.fromEntries(Object.entries(values).filter(([, value]) => value !== '')), ...beside }))}
      >
        <ListField label={t('rechecks.column.state')} className="min-w-0 basis-56 max-sm:basis-full">
          <select name="state" defaultValue={state ?? ''} className={FIELD}>
            <option value="">{t('rechecks.cases.all', { count: seenOf(recheck) })}</option>
            {STATES.map((one) => <option key={one} value={one}>{t('rechecks.state.count', { state: t(`rechecks.state.${one}`), count: recheck.counts[one] })}</option>)}
          </select>
        </ListField>
        {(people.length > 0 || by !== null) && (
          <ListField label={t('rechecks.column.who')} className="min-w-0 basis-56 max-sm:basis-full">
            <select name="by" defaultValue={by ?? ''} className={FIELD}>
              <option value="">{t('rechecks.who.all')}</option>
              {people.map(({ person }) => <option key={person.id} value={person.id}>{nameIn(texts, person)}</option>)}
              {by !== null && !people.some(({ person }) => person.id === by) && <option value={by}>{visible(by)}</option>}
            </select>
          </ListField>
        )}
      </ListForm>
      <KnownPart known={known} isSecond>
        {data && (runs.length === 0 ? <p className="rounded-lg border bg-paper px-4 py-6 text-label text-secondary">{nothing}</p> : (
          <>
            {mayLook && able.length > 1 && (
              <label className="mb-2 inline-flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
                <input type="checkbox" className="size-4 shrink-0" checked={areAll} onChange={({ target: { checked } }) => tick(able, checked)} />
                {t('rechecks.tick.all', { count: able.length })}
              </label>
            )}
            <Table label={t('rechecks.cases')} columns={[{ id: 'case', name: t('rechecks.column.case') }, { id: 'began', name: t('rechecks.column.began'), className: 'w-40' }, { id: 'state', name: t('rechecks.column.state'), className: 'w-1/3' }, { id: 'who', name: t('rechecks.column.who'), className: 'w-36' }]}>
              {runs.map((run) => {
                const name = visible(caseInWords(t, run, false))
                return (
                  <Row key={run.run} data-run={run.run} data-state={run.state} isOpen={run.run === open}>
                    <RowName>
                      <span className="flex items-start gap-2">
                        {mayLook && (
                          <label className="-m-2 flex p-2 pt-2.5 pointer-coarse:-m-3 pointer-coarse:p-3">
                            <input type="checkbox" className="size-4 shrink-0" disabled={run.state === 'working'} checked={ticked.has(run.run)} aria-label={t('rechecks.tick', { name })} onChange={({ target: { checked } }) => tick([run], checked)} />
                          </label>
                        )}
                        <span className="min-w-0">
                          <Link to={pathOf({ ...kept, ...(after && { after }), run: run.run })} aria-current={run.run === open ? 'true' : undefined} className="font-medium underline underline-offset-2"><bdi>{name}</bdi></Link>
                          <span className="block text-secondary">{visible(run.workflowTitle ?? run.workflow)}, {visible(run.version)}</span>
                        </span>
                      </span>
                    </RowName>
                    <Cell of="began" className="tabular-nums">{times.moment(run.startedAt)}</Cell>
                    <Cell of="state">
                      {t(`rechecks.state.${run.state}`)}
                      {run.note !== null && <bdi className="line-clamp-3 whitespace-pre-line text-secondary wrap-anywhere">{visible(run.note)}</bdi>}
                      {run.decided !== null && run.note === null && run.words !== 'shown' && <span className="block text-secondary">{t('rechecks.note.hidden')}</span>}
                      {run.repeat && <span className="block text-secondary">{t('rechecks.repeat.short')}</span>}
                    </Cell>
                    <Cell of="who">
                      {run.decided ? <>{nameIn(texts, run.decided.by)}<span className="block text-secondary tabular-nums">{saidTimes.moment(run.decided.at)}</span></> : run.held && <span className="text-secondary">{t('rechecks.held', { who: nameIn(texts, run.held) })}</span>}
                    </Cell>
                  </Row>
                )
              })}
            </Table>
          </>
        ))}
        {mayLook && <Together area={area} recheck={recheck.id} ticked={ticked} refresh={async () => void (await Promise.all([known.refresh(), refresh()]))} onNone={() => setTicked(NONE)} />}
        <ListPages
          label={t('rechecks.cases.pages')} back={after === null ? null : { text: t('rechecks.cases.first'), go: () => address.go(pathOf({ ...kept, ...beside })) }}
          on={data?.next ? { text: t('rechecks.cases.next', { count: number(ON_A_PAGE) }), go: () => address.go(pathOf({ ...kept, ...beside, after: String(data.next) })) } : null}
        />
      </KnownPart>
    </section>
  )
}

interface TogetherProps {
  area: string
  recheck: string
  ticked: Ticked
  refresh(): Promise<void>
  onNone(): void
}

/** Stays at the lower edge of the window, so that nobody has to look for it after a long list. */
function Together({ area, recheck, ticked, refresh, onNone }: TogetherProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const bar = useKeptBar()
  const [outcome, setOutcome] = useState<Outcome | 'open' | null>(null)
  const [note, setNote] = useState('')
  const [lacks, setLacks] = useState<'outcome' | 'note' | null>(null)
  const first = useRef<HTMLInputElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  /** What came of the last press. */
  const [did, setDid] = useState<{ count: number; others: number; outcome: Outcome | 'open' } | null>(null)
  const runs = [...ticked]
  /** No answer came. They can stand on other pages of the list, or in none of it as soon as it was done, so the Runtime is asked for these alone. */
  const [isUnsure, setUnsure] = useState(false)
  const there = useAnswer('rechecks.runs', { params: { area, recheck }, query: { run: runs.map(([run]) => run).join(','), limit: MOST_TOGETHER } }, { waits: !isUnsure, every: 5_000 })
  const isSaid = runs.some(([, was]) => was !== null)
  const choices = [...OUTCOMES, ...(isSaid ? (['open'] as const) : [])]
  const isReady = (): boolean => {
    const missing = outcome === null ? 'outcome' : outcome === 'stays' && note.trim() === '' ? 'note' : null
    setLacks(missing)
    if (missing === 'outcome') first.current?.focus()
    if (missing === 'note') field.current?.focus()
    return missing === null
  }
  const send = async (): Promise<void> => {
    setUnsure(false)
    try {
      await sayAll()
    } catch (error) {
      setUnsure(!(error instanceof ApiError))
      throw error
    }
  }
  const sayAll = async (): Promise<void> => {
    const words = note.trim()
    let [count, others] = [0, 0]
    // of each that was open already, nothing is to be opened again
    for (const was of [null, ...OUTCOMES]) {
      const ones = runs.filter(([, before]) => before === was).map(([run]) => run)
      if (ones.length === 0 || (outcome === 'open' && was === null)) continue
      const answer = await client('rechecks.decide', { params: { area, recheck }, body: { runs: ones, outcome: outcome === 'open' ? null : outcome, was, ...(words !== '' && outcome !== 'open' && { note: words }) } })
      count += answer.decided.length
      others += answer.others.length
    }
    setDid({ count, others, outcome: outcome! })
  }
  const hasArrived = (): boolean => there.data !== undefined && there.data.runs.length > 0 && there.data.runs.every(({ state }) => state === outcome)
  return (
    <>
      <Said when={did} className="mt-3 empty:hidden">
        {did && runs.length === 0 && <Notice>{t('rechecks.together.did', { count: did.count, outcome: t(`rechecks.state.${did.outcome}`) })}{did.others > 0 && ` ${t('rechecks.together.others', { count: did.others })}`}</Notice>}
      </Said>
      <Said when={runs.length} className="sticky bottom-2 z-10 mt-3 empty:hidden">
        {runs.length > 0 && (
          <div ref={bar} data-kept-bar className="flex flex-wrap items-center gap-3 rounded-lg border bg-floating px-4 py-2 text-label shadow-elev-2">
            <p className="font-semibold">{t('rechecks.ticked', { count: runs.length })}</p>
            {runs.length > MOST_TOGETHER ? <p className="text-secondary">{t('rechecks.ticked.tooMany', { most: MOST_TOGETHER })}</p> : (
              <ReasonDialog
                look="main" label={t('rechecks.together')} title={t('rechecks.together.title', { count: runs.length })} confirm={t('rechecks.together.now')} reasonLabel={null} isForm at={there.at} refresh={() => void Promise.all([there.refresh(), refresh()])} goesAway={() => document.querySelector<HTMLElement>('[data-cases] h2')}
                onOpen={() => { setOutcome(null); setNote(''); setLacks(null) }} isReady={isReady} send={send} hasArrived={hasArrived} said={() => null}
                failed={({ error, isHeard }: Failure) => (error === null ? <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'rechecks.unsure')}</Notice> : <Refused error={error} />)}
                onDone={() => {
                  if (isUnsure) setDid({ count: runs.length, others: 0, outcome: outcome! })
                  setUnsure(false)
                  void refresh()
                  onNone()
                }}
              >
                <p className="text-label">{t('rechecks.together.what')}</p>
                <fieldset aria-describedby={lacks === 'outcome' ? `${id}-lacks` : undefined}>
                  <legend className="mb-1 text-label font-medium">{t('rechecks.say')}</legend>
                  {choices.map((one, at) => (
                    <label key={one} className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
                      <input ref={at === 0 ? first : undefined} type="radio" name={`${id}-outcome`} value={one} checked={outcome === one} onChange={() => { setOutcome(one); setLacks(null) }} className="size-4 shrink-0" />
                      {t(one === 'open' ? 'rechecks.say.open' : `rechecks.state.${one}`)}
                    </label>
                  ))}
                  {lacks === 'outcome' && <p id={`${id}-lacks`} role="alert" className="text-label font-medium text-destructive">{t('rechecks.say.missing')}</p>}
                </fieldset>
                {outcome !== 'open' && (
                  <div className="text-label">
                    <label htmlFor={`${id}-note`} className="mb-1 block font-medium">{t('rechecks.note')}</label>
                    <textarea ref={field} id={`${id}-note`} rows={2} maxLength={LONGEST_NOTE} value={note} aria-invalid={lacks === 'note'} aria-describedby={`${lacks === 'note' ? `${id}-missing ` : ''}${id}-hint`} onChange={(event) => { setNote(event.target.value); setLacks(null) }} className={FIELD} />
                    {lacks === 'note' && <p id={`${id}-missing`} role="alert" className="font-medium text-destructive">{t('rechecks.note.missing')}</p>}
                    <p id={`${id}-hint`} className="mt-1 text-secondary">{t('rechecks.together.note')}</p>
                  </div>
                )}
              </ReasonDialog>
            )}
            <Button onClick={onNone}>{t('rechecks.ticked.none')}</Button>
          </div>
        )}
      </Said>
    </>
  )
}
