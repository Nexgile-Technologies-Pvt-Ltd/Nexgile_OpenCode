/** The box beside the list in which an administrator sets up an alert: what it asks, whom it tells, how often and when not, a test of every way, and the button that keeps it. */
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { GoBack, waitsId } from '../../settings/pages/SettingButtons.tsx'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { useSaw } from '../../ui/use-saw.ts'
import { AGAIN, type AlertDraft, type AlertValue, type DraftWay, draftOf, emptyDraft, fieldOf, isSame, newName, valueOf, waysOn, wayValue } from '../form.ts'
import { type Alert, type AlertsOfArea, minutesIn, ruleOf, tellWords, whenTitle } from '../words.ts'
import { type Changing, isThere, settingOf } from './AlertList.tsx'
import { givenWords, type Tested, wayName, Ways, type Wrong } from './Ways.tsx'
import { WhenFields } from './WhenFields.tsx'
import { asSentence, WhyNot } from './WhyNot.tsx'

interface Edit {
  draft: AlertDraft
  /** The number of the change on which it was made. Null: there was none. */
  base: number | null
}
/** What nobody has saved yet stays while the person looks at another page, except the address that a chat has given. */
const kept = new Map<string, Edit>()
const withoutChats = ({ draft, base }: Edit): Edit => ({ base, draft: { ...draft, ways: draft.ways.map((way) => (way.kind === 'chat' ? { ...way, secret: '' } : way)) } })

const NONE: Wrong = new Map()
const UNTESTED: Tested = new Map()

interface AlertFormProps {
  area: AreaOfMe
  all: AlertsOfArea
  /** Null: a new one. */
  one: Alert | null
  changing: Changing
  /** `alert`: the one that was kept. */
  onSaved(text: TextKey, alert: string): void
  onRemoved(): void
}

export function AlertForm({ area, all, one, changing, onSaved, onRemoved }: AlertFormProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client, voice } = useConsole()
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const { timeZone, sendsMail } = all
  const place = `${area.id}/${one?.alert ?? ''}`
  const saved = useMemo(() => (one ? draftOf(language, one, sendsMail) : emptyDraft(all.kinds[0] ?? 'runs_failed', sendsMail)), [language, sendsMail, one?.change, one?.alert, JSON.stringify([one?.rule, one?.secrets])])
  const [edit, setKept] = useState<Edit | null>(() => kept.get(place) ?? null)
  const [wrong, setWrong] = useState<Wrong>(NONE)
  const [tested, setTested] = useState<Tested>(UNTESTED)
  const [isTesting, setTesting] = useState(false)
  const [notTested, setNotTested] = useState<ApiError | Lost | null>(null)
  const [isAsking, setAsking] = useState(false)
  const isHere = useRef(true)
  useEffect(() => {
    isHere.current = true
    return () => void (isHere.current = false)
  }, [])

  const draft = edit?.draft ?? saved
  const number = one?.change ?? null
  const isChanged = edit !== null && !isSame(saved, draft)
  const waits = one !== null && changing.proposals.some(({ name }) => name === settingOf(one.alert))
  const setting = one && changing.settings.find(({ name }) => name === settingOf(one.alert))

  const setEdit = (next: Edit | null): void => {
    if (next) kept.set(place, withoutChats(next))
    else kept.delete(place)
    setKept(next)
  }
  /** What stood there as wrong at this field is not any more. `all`: at every field. */
  const heal = (at: string): void => setWrong((before) => (before.size === 0 ? before : at === 'all' ? NONE : new Map([...before].filter(([field]) => field !== at && !(at.startsWith('way.') && field === 'ways')))))
  const setDraft = (at: string, next: AlertDraft): void => {
    heal(at)
    setEdit({ draft: next, base: edit ? edit.base : number })
  }
  const setWays = (at: string, ways: readonly DraftWay[]): void => {
    setDraft(at, { ...draft, ways })
    // what was tested is another way now
    const key = Number(/^way\.(\d+)/.exec(at)?.[1])
    if (tested.has(key)) setTested(new Map([...tested].filter(([one]) => one !== key)))
  }
  const undo = (): void => {
    setEdit(null)
    setWrong(NONE)
    setTested(UNTESTED)
    setNotTested(null)
  }
  useEffect(() => {
    if (!isChanged) return
    // the browser asks before it throws away what nobody has saved
    const stay = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', stay)
    return () => window.removeEventListener('beforeunload', stay)
  }, [isChanged])
  useHeard(() => (one !== null && isChanged ? t('alerts.unsaved') : ''))

  const show = (problems: Wrong): void => {
    setWrong(problems)
    if (problems.size > 0) focusOn(() => box.current?.querySelector<HTMLElement>('[aria-invalid="true"]:is(input, select, textarea), [aria-invalid="true"] input, [data-field^="way."] [aria-invalid="true"]'))
  }
  const said = (problems: ReadonlyMap<string, TextKey>): Wrong => new Map([...problems].map(([at, text]) => [at, t(text)]))
  /** Null: something is missing, and the form says what. */
  const read = (): AlertValue | null => {
    const found = valueOf(draft)
    show('problems' in found ? said(found.problems) : NONE)
    return 'problems' in found ? null : found.value
  }
  /** What the Runtime said about a field stands at that field too, for when the dialog is closed. */
  const sayAt = (error: ApiError): void =>
    show(new Map(error.fields.flatMap(({ field, message }) => {
      const at = fieldOf(field, draft)
      return at === null ? [] : [[at, <span key={at} lang="en">{asSentence(visible(message))}</span>] as const]
    })))

  const nameOfNew = (value: AlertValue): string => newName(value.rule.when, new Set([...all.alerts.map(({ alert }) => alert), ...changing.settings.map(({ name }) => name.replace(/^alerts\./, '')), ...changing.proposals.map(({ name }) => name.replace(/^alerts\./, ''))]))
  const test = async (): Promise<void> => {
    const ways = waysOn(draft.ways)
    const values = ways.map(wayValue)
    const problems = new Map(values.flatMap((one) => [...one.problems]))
    if (ways.length === 0) problems.set('ways', 'alerts.form.ways.missing')
    show(said(problems))
    if (problems.size > 0) return
    setTesting(true)
    setNotTested(null)
    voice.say(t('alerts.test.runs'))
    try {
      const alert = one?.alert ?? 'new-alert'
      const { ways: answers } = await client('alerts.test', { params: { area: area.id, alert }, body: { tell: values.map(({ way }) => way), secrets: Object.fromEntries(values.flatMap(({ secret }, at) => (secret === null ? [] : [[String(at), secret]]))) } }, { timeoutMs: 60_000 })
      if (!isHere.current) return
      setTested(new Map(answers.map((answer, at) => [ways[at]!.key, answer])))
      voice.say(t(answers.every(({ ok }) => ok) ? 'alerts.test.good' : 'alerts.test.bad', { ways: answers.flatMap(({ ok }, at) => (ok ? [] : [wayName(t, ways[at]!)])).join(', ') }))
    } catch (error) {
      if (!isHere.current) return
      const failure = failureOf(error)
      if (failure instanceof ApiError && failure.fields.length > 0) sayAt(failure)
      setNotTested(failure)
    } finally {
      if (isHere.current) setTesting(false)
    }
  }

  const isBehind = edit !== null && one !== null && number !== edit.base
  const other = isBehind && setting?.change && (
    <Notice title={t('alerts.behind', { who: visible(setting.change.by.name ?? setting.change.by.id), at: momentIn(language, Date.parse(setting.change.at), timeZone) })}>
      <p className="wrap-anywhere">{t('changes.reason.is', { reason: visible(setting.change.reason) })}</p>
      <p>{t('alerts.behind.next')}</p>
    </Notice>
  )
  const sent = useRef<{ alert: string; replaces: number | null }>({ alert: '', replaces: null })
  /** Behind the dialog nobody reads that somebody was faster: then the Runtime refuses, the dialog says it, and the next press saves over it. */
  const saw = useSaw(number)
  const done = useRef<Answer<'alerts.save'>['state']>('changed')
  const send = async (reason: string): Promise<void> => {
    const found = valueOf(draft)
    if ('problems' in found) return
    const alert = one?.alert ?? nameOfNew(found.value)
    sent.current = { alert, replaces: saw.saw }
    try {
      done.current = (await saw.send((replaces) => client('alerts.save', { params: { area: area.id, alert }, body: { rule: { ...found.value.rule }, secrets: found.value.secrets, replaces, reason } }))).state
    } catch (error) {
      if (error instanceof ApiError) sayAt(error)
      throw error
    }
  }
  const hasArrived = ({ reason }: Failure): boolean => {
    const state = isThere(changing, sent.current.alert, reason, sent.current.replaces)
    if (state) done.current = state
    return state !== null
  }
  const now = valueOf(draft)
  const rule = 'value' in now ? now.value.rule : null
  return (
    <div ref={box} className="space-y-4">
      {waits && one && (
        <Notice>
          <span id={waitsId(settingOf(one.alert))}>{t('changes.waits')}</span>{' '}
          <Link to={areaPath(area.id, 'changes')} className="font-medium underline underline-offset-2">
            {t('alerts.toChanges')}
          </Link>
        </Notice>
      )}
      {one && !draft.on && <Notice>{t('alerts.isOff')}</Notice>}
      <WhenFields area={area} all={all} draft={draft} wrong={wrong} set={setDraft} />
      <Ways
        kind={draft.kind}
        ways={draft.ways}
        all={all}
        givenBy={(way) => {
          const secret = way.was && one?.secrets[way.was.place]
          return secret?.changedAt ? givenWords(texts, { at: secret.changedAt, by: secret.changedBy?.name ?? null, timeZone }) : null
        }}
        tested={tested}
        wrong={wrong}
        set={setWays}
      />
      <Field field="again" label={t('alerts.form.again')} error={wrong.get('again') ?? null}>
        {(shared) => (
          <select {...shared} value={draft.again} onChange={(event) => setDraft('again', { ...draft, again: event.target.value })}>
            {[...new Set([...AGAIN, draft.again])].map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes === '' ? t('alerts.form.again.never') : t('alerts.form.again.after', { time: minutesIn(texts, Number(minutes)) })}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Quiet draft={draft} timeZone={timeZone} error={wrong.get('quiet') ?? null} set={(next) => setDraft('quiet', { ...draft, ...next })} />

      <div role="alert" className="empty:hidden">
        {notTested instanceof Lost ? <Notice kind="bad">{t('alerts.test.unsure')}</Notice> : notTested && <WhyNot failure={{ error: notTested, reason: '', since: 0, isHeard: true }} />}
      </div>
      <div className={isChanged && one ? 'space-y-3 rounded-lg border border-info/40 bg-info-tint p-3' : 'space-y-3'}>
        {isChanged && one && <p className="text-label font-medium">{t('alerts.unsaved')}</p>}
        {other}
        <div className="flex flex-wrap gap-3">
          <Button look={isChanged || one === null ? 'usual' : 'main'} disabled={isTesting} onClick={() => void test()}>
            {t(isTesting ? 'alerts.test.runs' : 'alerts.test')}
          </Button>
          {(isAsking || isChanged || one === null) && (
            <ReasonDialog
              label={t('alerts.keep')}
              look="main"
              offBecause={waits && one ? waitsId(settingOf(one.alert)) : null}
              title={t(one ? 'alerts.keep.title' : 'alerts.keep.title.new')}
              confirm={t('alerts.keep.now')}
              reasonLabel={t('changes.reason')}
              mayOpen={() => read() !== null}
              onOpen={() => {
                saw.open()
                done.current = 'changed'
                setAsking(true)
              }}
              onClose={() => setAsking(false)}
              send={send}
              failed={(failure) => (
                <div className="space-y-3">
                  <WhyNot failure={failure} />
                  {other}
                </div>
              )}
              refresh={changing.refresh}
              at={changing.at}
              hasArrived={hasArrived}
              said={() => ''}
              onDone={() => {
                undo()
                changing.refresh()
                onSaved(done.current === 'waits' ? 'alerts.said.waits' : 'alerts.said.kept', sent.current.alert)
              }}
              stays={one !== null}
              goesAway={() => document.getElementById(ALERT_HEADING)}
            >
              {rule && <Summary rule={rule} hasSecret={'value' in now && draft.ways.some((way) => way.isOn && way.kind === 'webhook' && way.secret !== '')} isTwo={one?.twoPeople ?? all.twoPeople} />}
            </ReasonDialog>
          )}
          {isChanged && <Button onClick={undo}>{t(one === null ? 'alerts.clear' : isBehind ? 'alerts.takeNew' : 'alerts.undo')}</Button>}
        </div>
      </div>
      <p className="text-label text-secondary">{t('alerts.form.noCase')}</p>
      {one && one.from === 'page' && setting && (
        <GoBack
          area={area.id}
          me={changing.me}
          setting={setting}
          proposals={changing.proposals}
          at={changing.at}
          refresh={changing.refresh}
          to={0}
          words={{
            label: t(setting.file === null ? 'alerts.remove' : 'alerts.toFile'), title: t(setting.file === null ? 'alerts.remove.title' : 'alerts.toFile.title', { title: whenTitle(texts, ruleOf(one).when) }), confirm: t(setting.file === null ? 'alerts.remove.now' : 'alerts.toFile.now'),
            more: <p className="text-label">{t(setting.file === null ? 'alerts.remove.more' : 'alerts.toFile.more')}</p>, said: '',
          }}
          onDone={() => {
            undo()
            changing.refresh()
            onRemoved()
          }}
        />
      )}
    </div>
  )
}
/** The heading of the box: it gets the focus when a button in the box goes away. */
export const ALERT_HEADING = 'alert-heading'

/** What the person is about to keep, in the words of the list. */
function Summary({ rule, hasSecret, isTwo }: { rule: AlertValue['rule']; hasSecret: boolean; isTwo: boolean }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <>
      <p className="text-label wrap-anywhere">{t('alerts.keep.what', { when: whenTitle(texts, rule.when), tells: new Intl.ListFormat(texts.language).format(tellWords(texts, rule.tell)) })}</p>
      <ul className="list-disc space-y-1 ps-5 text-label">
        <li>{t('alerts.keep.more')}</li>
        {hasSecret && <li>{t('alerts.keep.secret')}</li>}
        {isTwo && <li>{t('changes.rule.second')}</li>}
        {isTwo && <li>{t('alerts.keep.second')}</li>}
      </ul>
    </>
  )
}

function Quiet({ draft, timeZone, error, set }: { draft: AlertDraft; timeZone: string; error: ReactNode; set(next: Partial<AlertDraft>): void }) {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(draft.quietFrom + draft.quietTo !== '' || draft.weekends)
  const shown = isOpen || error !== null || draft.quietFrom + draft.quietTo !== '' || draft.weekends
  const field = 'min-h-9 pointer-coarse:min-h-11 rounded-lg border border-control bg-paper px-3 py-1.5 text-label-sm'
  return (
    <div className="space-y-3">
      <label className="flex min-h-8 items-center gap-3 text-label pointer-coarse:min-h-11">
        <Switch
          isOn={shown}
          onTurn={(on) => {
            setOpen(on)
            set(on ? { quietFrom: '22:00', quietTo: '07:00' } : { quietFrom: '', quietTo: '', weekends: false })
          }}
        />
        <span className="min-w-0 font-medium">{t('alerts.form.quiet')}</span>
      </label>
      {shown && (
        <div className="sm:ps-12">
          <Choices field="quiet" label={t('alerts.form.quiet.when')} hint={t('alerts.form.quiet.hint', { timeZone })} error={error}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-label">
              <label className="flex items-center gap-2">
                {t('alerts.form.quiet.from')}
                <input type="time" value={draft.quietFrom} aria-invalid={error !== null} onChange={(event) => set({ quietFrom: event.target.value })} className={field} />
              </label>
              <label className="flex items-center gap-2">
                {t('alerts.form.quiet.to')}
                <input type="time" value={draft.quietTo} aria-invalid={error !== null} onChange={(event) => set({ quietTo: event.target.value })} className={field} />
              </label>
              <label className="flex min-h-7 items-center gap-2 pointer-coarse:min-h-11">
                <input type="checkbox" className="size-4 shrink-0" checked={draft.weekends} onChange={(event) => set({ weekends: event.target.checked })} />
                {t('alerts.form.quiet.weekends')}
              </label>
            </div>
          </Choices>
        </div>
      )}
    </div>
  )
}
