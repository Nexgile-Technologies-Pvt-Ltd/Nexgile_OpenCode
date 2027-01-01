/** In the card of the reports that go out by themselves: the form in which an administrator makes one or changes it, sends it once now, and takes it away. */
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import type { Changing } from '../../alerts/pages/AlertList.tsx'
import { asSentence } from '../../alerts/pages/WhyNot.tsx'
import { roleTitle } from '../../alerts/shared.ts'
import { LANGUAGE_NAMES } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { Refused } from '../../settings/pages/Refused.tsx'
import { GoBack, waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useConsole, useNow, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { Check } from '../../ui/Check.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { type Beside, BESIDES, type By, byFor, COLUMNS, columnsShown, type TimeName, TIMES } from '../asked.ts'
import {
  beginsThen, draftOf, fieldOf, firstOf, isSame, newName, type Planned, type PlannedOfArea, type PlannedRule, type ReportDraft, rolesFor, ruleOf, ruleOfDraft, settingOf, titleIn, toIn, whatIn, whenIn, whyIn,
} from '../planned.ts'
import { besideIn } from '../report.ts'
import type { PlannedSecretProps } from './PlannedSecret.tsx'
import { ColumnChoices } from './UseColumns.tsx'

/** Only a report that goes to a program needs it. */
const SECRET = { path: 'cost/planned/secret', load: async () => (await import('./PlannedSecret.tsx')).PlannedSecret }

interface Edit {
  draft: ReportDraft
  /** The number of the change on which it was made. Null: there was none. */
  base: number | null
}
/** What nobody has kept yet stays while the person looks at another page. */
const kept = new Map<string, Edit>()

type Wrong = ReadonlyMap<string, ReactNode>
const NONE: Wrong = new Map()
/** The database may have to read a whole year for it. */
const WAITS_MS = 90_000
const NOBODY = 'none'

export interface PlannedFormProps {
  area: AreaOfMe
  all: PlannedOfArea
  /** Null: a new one. */
  one: Planned | null
  /** With what a new one begins. */
  first: ReportDraft
  changing: Changing
  close(): void
  /** It is kept, or taken away: what to say about it. */
  onDone(words: string): void
  toHeading(): HTMLElement | null
}

export function PlannedForm({ area, all, one, first, changing, close, onDone, toHeading }: PlannedFormProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client, voice } = useConsole()
  const id = useId()
  const box = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const focusOn = useFocusAfterDrawing()
  const now = useNow()
  const { timeZone, sendsMail } = all
  const place = `${area.id}/${one?.report ?? ''}`
  const start = useRef(first)
  const saved = useMemo(() => (one ? draftOf(ruleOf(one), language) : start.current), [language, one?.change, JSON.stringify(one?.rule)])
  const [edit, setKept] = useState<Edit | null>(() => kept.get(place) ?? null)
  const [wrong, setWrong] = useState<Wrong>(NONE)
  const [tested, setTested] = useState<Answer<'usage.send_planned'> | null>(null)
  const [isSending, setSending] = useState(false)
  const [notSent, setNotSent] = useState<ApiError | Lost | null>(null)
  const [isAsking, setAsking] = useState(false)
  const isHere = useRef(true)
  useEffect(() => {
    isHere.current = true
    heading.current?.focus()
    return () => void (isHere.current = false)
  }, [])

  const draft = edit?.draft ?? saved
  const number = one?.change ?? null
  const isChanged = edit !== null && !isSame(saved, draft)
  const name = one && settingOf(one.report)
  const waits = changing.proposals.some((each) => each.name === name)
  const setting = changing.settings.find((each) => each.name === name)
  const setEdit = (next: Edit | null): void => {
    if (next) kept.set(place, next)
    else kept.delete(place)
    setKept(next)
  }
  const change = (field: string, next: Partial<ReportDraft>): void => {
    if (wrong.has(field)) setWrong(new Map([...wrong].filter(([at]) => at !== field)))
    setTested(null)
    setNotSent(null)
    setEdit({ draft: { ...draft, ...next }, base: edit ? edit.base : number })
  }
  const undo = (): void => {
    setEdit(null)
    setWrong(NONE)
    setTested(null)
    setNotSent(null)
  }
  useEffect(() => {
    if (!isChanged) return
    // the browser asks before it throws away what nobody has kept
    const stay = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', stay)
    return () => window.removeEventListener('beforeunload', stay)
  }, [isChanged])

  const show = (problems: Wrong): void => {
    setWrong(problems)
    if (problems.size > 0) focusOn(() => box.current?.querySelector<HTMLElement>('[aria-invalid="true"]:is(input, select, textarea), [aria-invalid="true"] input'))
  }
  const read = ruleOfDraft(draft)
  const rule = 'rule' in read ? read.rule : null
  const isReady = (): boolean => {
    show('problems' in read ? new Map([...read.problems].map(([at, text]) => [at, t(text)])) : NONE)
    return rule !== null
  }
  /** What the Runtime says about a field stands at that field too, for when the dialog is closed. */
  const sayAt = (error: ApiError): void =>
    show(new Map(error.fields.flatMap(({ field, message }) => {
      const at = fieldOf(field)
      const person = /\.people\.(\d+)$/.exec(field)?.[1]
      const words = person === undefined || rule?.to.by !== 'email' ? asSentence(visible(message)) : `${visible(rule.to.people?.[Number(person)] ?? '')} ${visible(message)}.`
      return at === null ? [] : [[at, <span key={at} lang="en">{words}</span>] as const]
    })))

  const arrived = ({ status }: Answer<'usage.send_planned'>): string => t(draft.to === 'email' ? 'usage.plan.send.email' : 'usage.plan.send.program', { status: String(status ?? '') })
  const sendNow = async (): Promise<void> => {
    if (isSending || !isReady()) return
    setSending(true)
    setTested(null)
    setNotSent(null)
    voice.say(t('usage.plan.send.runs'))
    try {
      const answer = await client('usage.send_planned', { params: { area: area.id, report: one?.report ?? 'new-report' }, body: { rule: { ...rule } } }, { timeoutMs: WAITS_MS })
      if (!isHere.current) return
      setTested(answer)
      if (answer.ok) voice.say(arrived(answer))
    } catch (error) {
      if (!isHere.current) return
      const failure = failureOf(error)
      if (failure instanceof ApiError && failure.fields.length > 0) sayAt(failure)
      setNotSent(failure)
    } finally {
      if (isHere.current) setSending(false)
    }
  }

  const isBehind = one !== null && edit !== null && number !== edit.base
  const other = isBehind && setting?.change && (
    <Notice title={t('usage.plan.behind', { who: visible(setting.change.by.name ?? setting.change.by.id), at: momentIn(language, Date.parse(setting.change.at), timeZone) })}>
      <p className="wrap-anywhere">{t('changes.reason.is', { reason: visible(setting.change.reason) })}</p>
      <p>{t('alerts.behind.next')}</p>
    </Notice>
  )
  const sent = useRef<{ report: string; replaces: number | null }>({ report: '', replaces: null })
  /** From when the dialog opened: a newer change does not take its place while somebody writes the reason, only after the dialog has said so. */
  const seen = useRef(number)
  const isTold = useRef(false)
  const state = useRef<Answer<'settings.set'>['state']>('changed')
  const send = async (reason: string): Promise<void> => {
    if (!rule) return
    if (isTold.current) seen.current = number
    const taken = [...all.reports.map(({ report }) => report), ...[...changing.settings, ...changing.proposals].map((each) => each.name.replace(/^reports\./, ''))]
    sent.current = { report: one?.report ?? newName(rule, new Set(taken)), replaces: seen.current }
    try {
      state.current = (await client('settings.set', { params: { area: area.id, name: settingOf(sent.current.report) }, body: { value: { ...rule }, replaces: seen.current, reason } })).state
    } catch (error) {
      isTold.current = error instanceof ApiError && error.reason === 'behind'
      if (error instanceof ApiError && error.fields.length > 0) sayAt(error)
      throw error
    }
  }
  const hasArrived = ({ reason }: Failure): boolean => {
    const { report, replaces } = sent.current
    const mine = changing.settings.find((each) => each.name === settingOf(report))?.change
    if (mine && mine.number > (replaces ?? 0) && mine.by.id === changing.me && mine.reason === reason) state.current = 'changed'
    else if (changing.proposals.some((each) => each.name === settingOf(report) && each.by.id === changing.me && each.reason === reason)) state.current = 'waits'
    else return false
    return true
  }
  const nextAt = firstOf(draft, timeZone, now)
  const isTwo = one?.twoPeople ?? all.twoPeople
  const isFromFile = setting !== undefined && setting.file !== null
  return (
    <section ref={box} aria-labelledby={id} className="mx-4 mt-4 max-w-3xl space-y-4 border-t border-subtle pt-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={id} ref={heading} tabIndex={-1} className="min-w-0 flex-1 text-label-lg font-semibold wrap-anywhere">
          {one ? titleIn(texts, ruleOf(one)) : t('usage.plan.new.title')}
        </h3>
        <Button onClick={close}>{t('alerts.close')}</Button>
      </div>
      {waits && <Notice>{t('changes.waits')}</Notice>}
      <Field field="title" label={t('usage.plan.name')} hint={t('usage.plan.name.hint', { name: titleIn(texts, { what: whatOf(draft) }) })} error={wrong.get('title') ?? null}>
        {(shared) => <input {...shared} autoComplete="off" maxLength={100} value={draft.title} onChange={(event) => change('title', { title: event.target.value })} />}
      </Field>
      <What area={area} draft={draft} wrong={wrong} change={change} />
      <div>
        <p aria-hidden className="mb-1 text-label font-medium">{t('usage.plan.each')}</p>
        <div className="flex flex-wrap items-start gap-3">
          <Segments label={t('usage.plan.each')} field="each" describedBy={`${id}-next`} options={(['monday', 'month'] as const).map((each) => ({ id: each, name: t(`usage.plan.each.${each}`) }))} chosen={draft.each} onChoose={(each) => change('time', { each })} />
          <label data-field="at" className="inline-flex items-center gap-2 text-label">
            {t('usage.plan.at')}
            <input type="time" required value={draft.at} aria-invalid={wrong.has('at')} aria-describedby={`${id}-next`} onChange={(event) => change('at', { at: event.target.value })} className="min-h-9 rounded-lg border border-control bg-paper px-3 py-1.5 text-label-sm pointer-coarse:min-h-11" />
          </label>
        </div>
        <p id={`${id}-next`} className={`mt-1 text-label ${wrong.has('at') ? 'font-medium text-destructive' : 'text-secondary'}`}>
          {wrong.get('at') ?? (nextAt !== null && t('usage.plan.first', { at: momentIn(language, nextAt, timeZone), zone: timeZone }))}
        </p>
      </div>
      <To area={area} changing={changing} draft={draft} sendsMail={sendsMail} wrong={wrong} change={change} />
      {one && (
        <label className="flex min-h-8 items-center gap-3 text-label pointer-coarse:min-h-11">
          <Switch isOn={draft.on} onTurn={(on) => change('on', { on })} />
          <span className="min-w-0 font-medium">{t('usage.plan.on')}</span>
        </label>
      )}
      <div role="alert" className="empty:hidden">
        {notSent instanceof Lost ? <Notice kind="bad">{t('usage.plan.send.unsure')}</Notice> : notSent ? <Refused failure={{ error: notSent, isHeard: true }} /> : tested && !tested.ok && <Notice kind="bad" title={t('usage.plan.send.not')}>{whyIn(texts, tested)}</Notice>}
      </div>
      {tested?.ok && <Notice kind="good">{arrived(tested)}</Notice>}
      <div className={isChanged && one ? 'space-y-3 rounded-lg border border-info/40 bg-info-tint p-3' : 'space-y-3'}>
        {isChanged && one && <p className="text-label font-medium">{t('alerts.unsaved')}</p>}
        {other}
        <div className="flex flex-wrap gap-3">
          {(isChanged || isAsking || one === null) && (
            <ReasonDialog
              label={t('usage.plan.keep')}
              look="main"
              offBecause={waits && name ? waitsId(name) : null}
              title={t(one ? 'usage.plan.keep.title' : 'usage.plan.keep.title.new')}
              confirm={t('usage.plan.keep.now')}
              reasonLabel={t('changes.reason')}
              mayOpen={isReady}
              onOpen={() => {
                state.current = 'changed'
              seen.current = number
                setAsking(true)
              }}
              onClose={() => setAsking(false)}
              send={send}
              failed={(failure) => (
                <div className="space-y-3">
                  {rule?.to.by === 'webhook' && failure.error?.reason === 'in_use' ? <Notice kind="bad">{t('usage.plan.secret.notThere')}</Notice> : <Refused failure={failure} />}
                  {other}
                </div>
              )}
              refresh={changing.refresh}
              at={changing.at}
              hasArrived={hasArrived}
              said={() => ''}
              stays={one !== null}
              goesAway={toHeading}
              onDone={() => {
                undo()
                changing.refresh()
                onDone(state.current === 'waits' ? t('changes.said.waits') : !draft.on ? t('usage.plan.said.off') : t('usage.plan.said.kept', { at: nextAt === null ? '' : momentIn(language, nextAt, timeZone) }))
              }}
            >
              {rule && <Summary rule={rule} isTwo={isTwo} />}
            </ReasonDialog>
          )}
          <Button look={isChanged || one === null ? 'usual' : 'main'} aria-disabled={isSending || undefined} aria-describedby={`${id}-send`} onClick={() => void sendNow()}>
            {t(isSending ? 'usage.plan.send.runs' : 'usage.plan.send')}
          </Button>
          {isChanged && <Button onClick={undo}>{t(one === null ? 'usage.plan.clear' : isBehind ? 'alerts.takeNew' : 'alerts.undo')}</Button>}
          {one && one.from === 'page' && setting && (
            <GoBack
              area={area.id} me={changing.me} setting={setting} proposals={changing.proposals} at={changing.at} refresh={changing.refresh} to={0}
              words={{
                label: t(isFromFile ? 'alerts.toFile' : 'usage.plan.remove'), title: t(isFromFile ? 'alerts.toFile.title' : 'usage.plan.remove.title', { title: titleIn(texts, ruleOf(one)) }),
                confirm: t(isFromFile ? 'alerts.toFile.now' : 'usage.plan.remove.now'), more: <p className="text-label">{t(isFromFile ? 'usage.plan.toFile.more' : 'usage.plan.remove.more')}</p>, said: '',
              }}
              onDone={() => {
                undo()
                changing.refresh()
                toHeading()?.focus()
                onDone(t(isTwo ? 'changes.said.waits' : isFromFile ? 'usage.plan.said.toFile' : 'usage.plan.said.removed'))
              }}
            />
          )}
        </div>
        <p id={`${id}-send`} className="text-label text-secondary">
          {t(draft.to === 'email' ? 'usage.plan.send.toYou' : 'usage.plan.send.toProgram')}
        </p>
      </div>
    </section>
  )
}

const whatOf = ({ time, beside, by, then }: ReportDraft): PlannedRule['what'] => ({ time, beside, by, ...(then !== null && { then }) })

/** What the person is about to keep, in the words of the list. */
function Summary({ rule, isTwo }: { rule: PlannedRule; isTwo: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const { to } = rule
  const goes = to.by === 'webhook' ? toIn(texts, rule, null) : new Intl.ListFormat(texts.language).format([...(to.roles ?? []).map((role) => t('usage.plan.keep.role', { role: roleTitle(texts, role) })), ...(to.people ?? []).map(visible)])
  return (
    <>
      <p className="text-label wrap-anywhere">{t('usage.plan.keep.what', { title: titleIn(texts, rule), what: whatIn(texts, rule.what), when: whenIn(texts, rule), to: goes })}</p>
      <ul className="list-disc space-y-1 ps-5 text-label">
        <li>{t('usage.plan.keep.notNow')}</li>
        {isTwo && <li>{t('changes.rule.second')}</li>}
      </ul>
    </>
  )
}

interface PartProps {
  draft: ReportDraft
  wrong: Wrong
  /** `field`: the one whose mistake is gone with this. */
  change(field: string, next: Partial<ReportDraft>): void
}

function What({ area, draft, wrong, change }: PartProps & { area: AreaOfMe }) {
  const texts = useTexts()
  const { t } = texts
  const { time, beside, by, then, to, columns } = draft
  const offered = byFor(area, draft)
  const usual = columnsShown(null, true)
  const shown = columns ?? usual
  const groupBy = (next: By): void => change('by', { by: next, then: then === next ? by : then })
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field field="time" label={t('usage.time')} hint={beginsThen(draft) ? t('usage.plan.begins') : undefined} error={wrong.get('time') ?? null}>
          {(shared) => (
            <select {...shared} value={time} onChange={(event) => change('time', { time: event.target.value as TimeName })}>
              {TIMES.map((one) => (
                <option key={one} value={one}>
                  {t(`usage.time.${one}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        {to === 'email' && (
          <Field field="beside" label={t('usage.plan.beside')} error={wrong.get('beside') ?? null}>
            {(shared) => (
              <select {...shared} value={beside} onChange={(event) => change('beside', { beside: event.target.value as Beside })}>
                {BESIDES.map((one) => (
                  <option key={one} value={one}>
                    {besideIn(texts, one, { name: time })}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        <Field field="by" label={t('usage.plan.by')} error={wrong.get('by') ?? null}>
          {(shared) => (
            <select {...shared} value={by} onChange={(event) => groupBy(event.target.value as By)}>
              {offered.map((one) => (
                <option key={one} value={one}>
                  {t(`usage.by.${one}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field field="then" label={t('usage.plan.then')} error={wrong.get('then') ?? null}>
          {(shared) => (
            <select {...shared} value={then ?? NOBODY} onChange={(event) => change('then', { then: event.target.value === NOBODY ? null : (event.target.value as By) })}>
              <option value={NOBODY}>{t('usage.then.none')}</option>
              {offered.filter((one) => one !== by).map((one) => (
                <option key={one} value={one}>
                  {t(`usage.by.${one}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      {to === 'email' && (
        <details data-field="columns" className="text-label">
          <summary className="inline-flex min-h-8 cursor-pointer items-center underline underline-offset-2 pointer-coarse:min-h-11">
            {t(columns === null ? 'usage.plan.columns.usual' : 'usage.columns', { count: shown.length, of: COLUMNS.length })}
          </summary>
          <div className="mt-2 space-y-3 rounded-lg border p-3">
            <ColumnChoices chosen={shown} onChange={(next) => change('columns', { columns: next.join() === usual.join() || next.length === 0 ? null : next })} />
            <Button onClick={() => change('columns', { columns: null })}>{t('usage.columns.usual')}</Button>
          </div>
        </details>
      )}
    </>
  )
}

function To({ area, changing, draft, sendsMail, wrong, change }: PartProps & { area: AreaOfMe; changing: Changing; sendsMail: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const { to, roles, people, as, language, address, secret } = draft
  const offered = rolesFor(draft)
  const turn = (role: string, isOn: boolean): void => change('roles', { roles: offered.filter((one) => (one === role ? isOn : roles.includes(one))) })
  return (
    <div className="space-y-3">
      <div>
        <p aria-hidden className="mb-1 text-label font-medium">{t('usage.plan.to')}</p>
        <Segments label={t('usage.plan.to')} field="to" options={(['email', 'webhook'] as const).map((way) => ({ id: way, name: t(`usage.plan.to.${way}`) }))} chosen={to} onChoose={(way) => change('to', { to: way })} />
        {to === 'email' && !sendsMail && <p className="mt-1 text-label font-medium text-destructive">{t('usage.plan.noMail')}</p>}
      </div>
      {to === 'email' ? (
        <>
          <Choices field="roles" label={t('alerts.form.who')} hint={offered.length < 4 ? t('usage.plan.people.only') : undefined} error={wrong.get('roles') ?? null}>
            <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
              {offered.map((role) => (
                <Check key={role} label={roleTitle(texts, role)} isOn={roles.includes(role)} set={(isOn) => turn(role, isOn)} />
              ))}
            </div>
          </Choices>
          <Field field="people" label={t('alerts.form.people')} hint={t('alerts.form.people.hint')} error={wrong.get('people') ?? null}>
            {(shared) => <textarea {...shared} rows={2} maxLength={13_000} spellCheck={false} autoCapitalize="none" value={people} onChange={(event) => change('people', { people: event.target.value })} />}
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field field="as" label={t('usage.plan.as')} error={null}>
              {(shared) => (
                <select {...shared} value={as} onChange={(event) => change('as', { as: event.target.value as ReportDraft['as'] })}>
                  <option value="xlsx">{t('usage.plan.as.xlsx')}</option>
                  <option value="csv">{t('usage.plan.as.csv')}</option>
                </select>
              )}
            </Field>
            <Field field="language" label={t('usage.plan.language')} error={null}>
              {(shared) => (
                <select {...shared} value={language} onChange={(event) => change('language', { language: event.target.value as ReportDraft['language'] })}>
                  {(['en', 'de'] as const).map((one) => (
                    <option key={one} value={one} lang={one}>
                      {LANGUAGE_NAMES[one]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
        </>
      ) : (
        <>
          <p className="text-label text-secondary">{t('usage.plan.program.gets')}</p>
          <Field field="address" label={t('alerts.form.address')} error={wrong.get('address') ?? null}>
            {(shared) => <input {...shared} type="url" inputMode="url" autoComplete="off" spellCheck={false} maxLength={2000} value={address} onChange={(event) => change('address', { address: event.target.value })} />}
          </Field>
          <OpenPage<PlannedSecretProps> page={SECRET} area={area} changing={changing} chosen={secret} error={wrong.get('secret') ?? null} choose={(next) => change('secret', { secret: next })} />
        </>
      )}
    </div>
  )
}
