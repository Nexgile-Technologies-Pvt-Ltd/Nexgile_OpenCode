/**
 * Renewing a secret: the new value stands beside the one that holds, every place that uses it says whether it takes the new one, and only then it holds. Whoever
 * may not renew it sees who uses it.
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { type Answer, ApiError } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, isHeard, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useSaw } from '../../ui/use-saw.ts'
import { Said } from '../../ui/Voice.tsx'
import { keepWords, type Look, lookWords, missingOf, type OneSecret, pageOf, titleOf, type Use, useWords, whoWords } from '../words.ts'
import { Refused } from './Refused.tsx'
import { TakeNew } from './TakeNew.tsx'
import { type Doing, wasDone } from '../lost.ts'
import { bodyOf, lackingIn, ValueFields } from './ValueFields.tsx'

/** Of a day, of a week, and of whoever has systems that somebody else changes. */
export const KEEP_HOURS = [0, 1, 24, 48, 168, 720, 2160] as const
export const USUAL_HOURS = 24
/** Every place that uses it is asked, and each may take half a minute. */
const TEST_MS = 60_000

export interface CardProps {
  area: AreaOfMe
  one: OneSecret
  /** When the page heard last what holds. */
  at: number | null
  refresh(): Promise<void>
}
type State = 'idle' | 'puts' | 'tests' | 'busy' | 'given' | 'taken' | 'dropped' | 'ended' | { tested: number; missing: number } | Lost | ApiError

export function RenewCard({ area, one, at, refresh }: CardProps) {
  const { client, texts: { t, language } } = useConsole()
  const id = useId()
  const box = useRef<HTMLElement>(null)
  const focusOn = useFocusAfterDrawing()
  const [given, setGiven] = useState<Readonly<Record<string, string>>>({})
  const [keep, setKeep] = useState<number>(USUAL_HOURS)
  const [isTyping, setTyping] = useState(false)
  const [wrong, setWrong] = useState<ReadonlyMap<string, ReactNode>>(new Map())
  const [state, setState] = useState<State>('idle')
  /** What the places said of the value that holds: it was asked here, and nobody else needs to know. */
  const [ofHolding, setOfHolding] = useState<Answer<'secrets.test'>['places'] | null>(null)
  const { next, uses, isWritable, mayChange } = one
  /** The value that waits, while this person types another one in its place. */
  const waiting = useSaw(next?.id ?? null)
  const title = titleOf(one)
  const mayGive = mayChange && isWritable
  const hasForm = mayGive && (next === null || isTyping)
  const isBusy = state === 'puts' || state === 'tests' || state === 'busy'
  const params = { area: area.id, secret: one.name }
  const missing = missingOf(one)
  const toHeading = (): HTMLElement | null => box.current?.querySelector<HTMLElement>('h2') ?? null

  /** An answer that never came: the next one of the Runtime says whether it was done, and the page goes on as after the answer. */
  const lost = useRef<{ what: Doing; since: number; before: OneSecret } | null>(null)
  const isLost = (what: Doing, error: unknown): void => {
    if (!(error instanceof ApiError)) lost.current = { what, since: serverNow(), before: one }
  }
  const fail = (what: Doing, error: unknown): void => {
    isLost(what, error)
    setState(failureOf(error))
    void refresh()
  }
  const goesOn: Record<Doing, () => unknown> = {
    put: () => {
      hasGone()
      return one.next === null ? setState('given') : test()
    },
    test: () => setState(testedOf(next!.tested!.places)),
    drop: () => (setState('dropped'), focusOn(toHeading)),
    end: () => (setState('ended'), focusOn(toHeading)),
    // its dialog has moved the focus already
    take: () => setState('taken'),
  }
  useEffect(() => {
    const open = lost.current
    if (open === null || !isHeard(at, open.since)) return
    lost.current = null
    if (wasDone(open.what, open.before, one)) void goesOn[open.what]()
  }, [at])
  /** The new value has arrived, so nothing of it stays here, and the field is gone. */
  const hasGone = (): void => {
    setGiven({})
    setTyping(false)
    focusOn(toHeading)
  }
  const test = async (): Promise<void> => {
    setState('tests')
    try {
      const { places, isNew } = await client('secrets.test', { params }, { timeoutMs: TEST_MS })
      setOfHolding(isNew ? null : places)
      await refresh()
      setState(testedOf(places))
    } catch (error) {
      fail('test', error)
    }
  }
  const put = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (isBusy) return
    const lacks = lackingIn(one.fields, given)
    setWrong(new Map(lacks.map((field) => [field, t('secrets.value.lacks')])))
    if (lacks.length > 0) return focusOn(() => box.current?.querySelector<HTMLElement>('[aria-invalid="true"]'))
    setState('puts')
    try {
      const give = (replaces: string | null) => client('secrets.put_value', { params, body: { ...bodyOf(one.fields, given), keepHours: keep, replaces } })
      const { state: now } = await (isTyping ? waiting.send(give) : give(null))
      await refresh()
      hasGone()
      if (now === 'waits') await test()
      else setState('given')
    } catch (error) {
      fail('put', error)
    }
  }
  const drop = async (next: string): Promise<void> => {
    setState('busy')
    try {
      await client('secrets.drop', { params, query: { id: next } })
      await refresh()
      // the button that the person has pressed is gone
      void goesOn.drop()
    } catch (error) {
      fail('drop', error)
    }
  }
  /** Its dialog is gone as soon as the page hears that it was done, also when no answer came. */
  const endOld = async (): Promise<void> => {
    try {
      await client('secrets.end_old', { params })
    } catch (error) {
      isLost('end', error)
      throw error
    }
    await refresh()
  }
  const change = (field: string, value: string): void => {
    setGiven((before) => ({ ...before, [field]: value }))
    setWrong(new Map())
  }
  const looks = next ? (next.tested?.places ?? null) : ofHolding
  const problem = typeof state === 'object' && !('tested' in state) ? state : null
  return (
    <section ref={box} aria-labelledby={id} className="min-w-0 space-y-4 rounded-lg border bg-paper p-4">
      <h2 id={id} tabIndex={-1} className="text-title wrap-anywhere">
        {t(mayGive ? (one.hasValue ? 'secrets.renew.title' : 'secrets.give.title') : 'secrets.uses.title', { name: title })}
      </h2>
      {mayChange && !isWritable && <p className="text-label text-secondary">{t('secrets.renew.outside')}</p>}
      {hasForm && (
        <form onSubmit={(event) => void put(event)} noValidate className="space-y-3">
          <div className={one.fields === null && one.hasValue ? 'grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(10rem,1fr)]' : 'space-y-3'}>
            <ValueFields label={t(one.hasValue ? 'secrets.value.new' : 'secrets.value')} fields={one.fields} given={given} change={change} wrong={wrong} />
            {one.hasValue && (
              <Field field="keepHours" label={t('secrets.keep')} error={null}>
                {(shared) => (
                  <select {...shared} value={keep} onChange={(event) => setKeep(Number(event.target.value))}>
                    {KEEP_HOURS.map((hours) => (
                      <option key={hours} value={hours}>
                        {keepWords(t, hours)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
          </div>
          {one.hasValue && <p className="text-label text-secondary">{t('secrets.renew.beside')}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" look="main" disabled={isBusy}>
              {t(one.hasValue ? 'secrets.renew.test' : 'secrets.give.now')}
            </Button>
            {isTyping && (
              <Button
                onClick={() => {
                  setTyping(false)
                  setGiven({})
                  setWrong(new Map())
                  focusOn(toHeading)
                }}
              >
                {t('secrets.renew.keepWaiting')}
              </Button>
            )}
          </div>
        </form>
      )}
      {/* also while this person types another one in its place: somebody else can put yet another one there */}
      {next && (
        <div className="space-y-1 text-label">
          <p className="font-medium wrap-anywhere">{t('secrets.next.by', { who: whoWords(t, next.by), at: momentIn(language, Date.parse(next.at), one.timeZone) })}</p>
          <p className="text-secondary">{next.keepHours === 0 ? t('secrets.next.keep.not') : t('secrets.next.keep', { time: keepWords(t, next.keepHours) })}</p>
          {mayGive && !isTyping && (
            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                disabled={isBusy}
                onClick={() => {
                  waiting.open()
                  setTyping(true)
                  setState('idle')
                  focusOn(() => box.current?.querySelector<HTMLElement>('input, textarea'))
                }}
              >
                {t('secrets.next.other')}
              </Button>
              <Button disabled={isBusy} onClick={() => void drop(next.id)}>
                {t('secrets.next.drop')}
              </Button>
            </div>
          )}
        </div>
      )}
      <Uses area={area} uses={uses} opensFiles={one.purposes?.includes('files') === true} looks={looks} isNew={next !== null} />
      {next && missing.length > 0 && next.tested && <p className="text-label">{t('secrets.next.stays')}</p>}
      {mayChange && !isTyping && (next !== null || (uses.length > 0 && one.hasValue)) && (
        <div className="flex flex-wrap items-center gap-2">
          {uses.length > 0 && one.hasValue && (
            <Button disabled={isBusy} onClick={() => void test()}>
              {t(next === null ? 'secrets.test.holding' : next.tested ? 'secrets.test.again' : 'secrets.test')}
            </Button>
          )}
          {next && <TakeNew area={area.id} one={{ ...one, next }} missing={missing} isOff={isBusy} at={at} refresh={refresh} onLost={(error) => isLost('take', error)} onDone={() => setState('taken')} toHeading={toHeading} />}
        </div>
      )}
      {one.oldUntil !== null && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label">
          <p className="min-w-0">{t('secrets.old', { at: momentIn(language, Date.parse(one.oldUntil), one.timeZone) })}</p>
          {mayChange && (
            <ReasonDialog
              label={t('secrets.old.end')} confirmLook="danger"
              title={t('secrets.old.end.title', { name: title })}
              confirm={t('secrets.old.end')}
              reasonLabel={null}
              send={endOld}
              failed={(failure) => <Refused failure={failure} />}
              refresh={() => void refresh()}
              at={at}
              said={() => ''}
              onDone={() => void goesOn.end()}
              goesAway={toHeading}
            >
              <p className="text-label">{t('secrets.old.end.more')}</p>
              <p className="text-label">{t('connect.secret.old.end.gone')}</p>
            </ReasonDialog>
          )}
        </div>
      )}
      <Outcome state={state} />
      <div role="alert" className="empty:hidden">
        {problem instanceof Lost ? <NoAnswer text="secrets.unsure" at={at} lost={problem} /> : problem && <Refused failure={{ error: problem, isHeard: true }} isValue />}
      </div>
    </section>
  )
}

const testedOf = (places: readonly Look[]): { tested: number; missing: number } => ({ tested: places.length, missing: places.filter(({ state }) => state === 'refused' || state === 'no_answer').length })

/** What came of the last thing that the person did, or what is going on now. */
function Outcome({ state }: { state: State }) {
  const { t } = useTexts()
  return (
    <Said isResult when={state} className="text-label font-medium empty:hidden">
      {state === 'tests' || state === 'puts'
        ? t(`secrets.${state}`)
        : state === 'given' || state === 'taken' || state === 'dropped' || state === 'ended'
          ? t(`secrets.said.${state}`)
          : typeof state === 'object' && 'tested' in state && (state.missing === 0 ? t('secrets.said.allTake') : t('secrets.said.someNot', { count: state.missing }))}
    </Said>
  )
}

/** Every place that uses it, as a link to its page, and what it says to the value. */
function Uses({ area, uses, opensFiles, looks, isNew }: { area: AreaOfMe; uses: readonly Use[]; /** A password, and no place names it. */ opensFiles: boolean; looks: readonly Look[] | null; isNew: boolean }) {
  const { t } = useTexts()
  if (uses.length === 0) return <p className="text-label text-secondary">{t(opensFiles ? 'secrets.for.files.hint' : 'secrets.uses.none')}</p>
  const said = new Map(looks?.map((look) => [look.id, look]))
  const hasLooks = looks !== null || isNew
  const columns = [{ id: 'place', name: t('secrets.uses') }, ...(hasLooks ? [{ id: 'look', name: t(isNew ? 'secrets.look.new' : 'secrets.look.holding'), className: 'w-[45%]' }] : [])]
  return (
    <div className="-mx-4 border-y border-subtle">
      <Table label={t('secrets.uses')} columns={columns} look="short" isInCard>
        {uses.map((use) => {
          const look = said.get(use.id)
          const page = pageOf(area, use)
          const words = useWords(t, use)
          const found = look && lookWords(t, look.state)
          return (
            <Row key={use.id}>
              <RowName>
                {page === null ? (
                  words
                ) : (
                  <Link to={page} className="underline underline-offset-2">
                    {words}
                  </Link>
                )}{' '}
                {use.from === 'file' && <Pill>{t('secrets.fixed')}</Pill>}
              </RowName>
              {hasLooks && (
                <Cell>
                  <Pill tone={found?.tone ?? 'none'}>{found?.text ?? t('secrets.look.notYet')}</Pill>
                  {look?.message && (
                    <span lang="en" className="mt-1 block text-secondary">
                      {visible(look.message)}
                    </span>
                  )}
                </Cell>
              )}
            </Row>
          )
        })}
      </Table>
    </div>
  )
}
