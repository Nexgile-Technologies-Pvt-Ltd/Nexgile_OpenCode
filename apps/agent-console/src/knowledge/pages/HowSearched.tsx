/** How a knowledge base is searched: each setting with what it helps and what it costs. A change is a new version of the base, and another length of the parts reads all documents again. */
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { TextKey, Texts } from '../../i18n/index.ts'
import { isHere } from '../../pages/index.ts'
import { useAnswer, useConsole, useTexts, type Shown } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Said } from '../../ui/Voice.tsx'
import { useSaw } from '../../ui/use-saw.ts'
import { ageText, type Days } from '../age.ts'
import { LONGEST_LIST, LONGEST_NAME } from '../fields.ts'
import { changedIn, type Condition, differentIn, type HowSearched as How, isBare, KINDS, mayBeToday, MOST_CONDITIONS, needsReading, NEW_CONDITION, type SettingName, type Settings, WAYS, type WrittenCondition, type WrittenSettings, writtenOf, writtenSince, type WrongSettings, wantedOf, wrongSettings } from '../searching.ts'
import { makerName, type OneBase, standsOutside } from '../words.ts'
import type { OfBase } from './BasePage.tsx'
import { AgeFields } from './AgeFields.tsx'
import { AsMeasured } from './AsMeasured.tsx'
import { Refused } from './Refused.tsx'
import { ScansOfBase } from './ScansOfBase.tsx'

export function HowSearched({ area, base, known: ofBase }: OfBase) {
  const { t } = useTexts()
  const id = useId()
  const known = useAnswer('knowledge_bases.settings', { params: { area: area.id, base: base.id } }, { every: (last) => (last?.rebuild ? 3_000 : 30_000) })
  const { data } = known
  const isBuilding = data?.rebuild != null
  const refresh = useRef(ofBase.refresh)
  refresh.current = ofBase.refresh
  // the page around this one has the version of the base and its older documents too, and asks for them less often
  const seen = data ? `${data.version} ${isBuilding} ${data.readBefore === 0}` : null
  const lastSeen = useRef(seen)
  useEffect(() => {
    if (lastSeen.current !== null && lastSeen.current !== seen) void refresh.current()
    lastSeen.current = seen
  }, [seen])
  /** The newest version when some documents were still older ones. Null: there was none while this page was open. */
  const [before, setBefore] = useState<number | null>(null)
  if (data?.readBefore && before !== data.version) setBefore(data.version)
  /** Whoever waits for them learns what came of it: often every file gives what it gave before. */
  const isRead = before !== null && data?.readBefore === 0 && !isBuilding
  return (
    <section aria-labelledby={id} data-tour-at="how" className="max-w-3xl">
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('bases.tab.how')}
      </h2>
      <p className="mb-4 max-w-prose text-label text-secondary">{t('bases.how.about')}</p>
      <KnownPart known={known} isSecond>
        {data && (
          <div className="space-y-4">
            {data.rebuild && <Rebuild area={area.id} base={base} rebuild={data.rebuild} known={known} />}
            <Said className="empty:hidden">{isRead && <Notice kind="good">{t(data.version > before ? 'bases.before.done' : 'bases.before.same')}</Notice>}</Said>
            {!data.rebuild && !!data.readBefore && <ReadAgain area={area.id} base={base} how={data} count={data.readBefore} known={known} />}
            {data.answering && <Notice>{t('bases.how.answering', { version: data.answering.version })}</Notice>}
            {data.isEarlier && <Notice>{t('bases.how.earlier')}</Notice>}
            {base.may.change ? <Form area={area.id} base={base} how={data} known={known} refresh={async () => void (await Promise.all([known.refresh(), ofBase.refresh()]))} /> : <AsWords how={data} isOutside={standsOutside(base)} />}
          </div>
        )}
      </KnownPart>
      {/* whoever only sees the base, such as an operator, is not told what its documents hold */}
      {isHere({ feature: 'files' }, area) && !standsOutside(base) && base.may.search && <ScansOfBase area={area.id} base={base.id} refresh={ofBase.refresh} />}
    </section>
  )
}

/** How far the new index is. Until it is done, everybody finds what they found before. */
function Rebuild({ area, base, rebuild: { what, settings, by, at, documents, read, waiting }, known }: { area: string; base: OneBase; rebuild: NonNullable<How['rebuild']>; known: Shown<How> }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  // the last documents wait for their vectors, and a bar that is full would say that it is over
  const part = documents === 0 ? 0 : Math.min(0.99, (read - waiting / 2) / documents)
  const isOlder = what === 'read_again'
  const title = t(isOlder ? 'bases.before.reads' : 'bases.rebuild')
  return (
    <Notice title={title}>
      <p>{isOlder ? t('bases.before.until') : t('bases.rebuild.parts', { length: settings.length, shared: settings.shared })}</p>
      <div role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={documents} aria-valuenow={read} aria-valuetext={t('bases.rebuild.done', { read, count: documents })} className="my-2 h-1.5 overflow-hidden rounded-full bg-fill-selected">
        <div className="h-full bg-accent-solid motion-safe:transition-[width]" style={{ width: `${Math.max(0, Math.round(part * 100))}%` }} />
      </div>
      <p>
        {t('bases.rebuild.done', { read, count: documents })} {waiting > 0 && read === documents && t('bases.rebuild.meaning', { count: waiting })}
      </p>
      <p className="mb-2 text-secondary">{t('bases.byAt', { who: makerName(texts, by), at: momentIn(language, Date.parse(at), base.timeZone) })}</p>
      {base.may.change && (
        <ReasonDialog
          label={t('bases.rebuild.stop')}
          title={t(isOlder ? 'bases.before.stop.title' : 'bases.rebuild.stop.title')}
          confirm={t('bases.rebuild.stop')}
          confirmLook="danger"
          reasonLabel={null}
          send={() => client('knowledge_bases.stop_rebuild', { params: { area, base: base.id } })}
          failed={(failure) => <Refused failure={failure} />}
          refresh={() => void known.refresh()}
          at={known.at}
          hasArrived={() => known.data?.rebuild === null}
          said={() => t(isOlder ? 'bases.before.stopped' : 'bases.rebuild.stopped')}
          onDone={() => void known.refresh()}
          goesAway
        >
          <p className="text-label">{t('bases.rebuild.stop.more')}</p>
        </ReasonDialog>
      )}
    </Notice>
  )
}

/** Documents with the parts that an older version of the Runtime has made of them. Somebody says when they are read again: with some models it costs money. */
function ReadAgain({ area, base, how, count, known }: { area: string; base: OneBase; how: How; count: number; known: Shown<How> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  return (
    <Notice title={t('bases.before', { count })}>
      <p className="mb-2">{t('bases.before.more')}</p>
      <ReasonDialog
        label={t('bases.before.do')}
        title={t('bases.before.title')}
        confirm={t('bases.before.do')}
        reasonLabel={null}
        send={() => client('knowledge_bases.read_again', { params: { area, base: base.id } })}
        failed={(failure) => <Refused failure={failure} />}
        refresh={() => void known.refresh()}
        at={known.at}
        hasArrived={() => known.data?.rebuild != null || known.data?.readBefore === 0}
        said={() => t('bases.before.said')}
        onDone={() => void known.refresh()}
        goesAway
      >
        <p className="text-label">{t('bases.before.how')}</p>
        <p className="text-label">{t(base.needsApproval && !base.may.approve ? 'bases.before.waits' : 'bases.before.version')}</p>
        {how.models.meaning && <p className="text-label">{t('bases.before.cost')}</p>}
      </ReasonDialog>
    </Notice>
  )
}

/** What somebody writes into the settings, beside what holds. */
export interface WrittenHow {
  written: WrittenSettings
  change(more: Partial<WrittenSettings>): void
  wrong: WrongSettings
  setWrong(wrong: WrongSettings): void
  /** What the last change asked for, as the Runtime says it now. */
  now: Settings
  /** Null: something is wrong in it. */
  changed: Partial<Settings> | null
  isDirty: boolean
  /** What somebody else has changed since this person began. */
  others: SettingName[]
  takeNew(): void
  /** They were kept: from now on the page shows what holds, and what somebody has written since. */
  kept(): void
}

export function useWrittenHow(how: How): WrittenHow {
  /** What the person began with. */
  const [first, setFirst] = useState(how)
  const [written, setWritten] = useState<WrittenSettings>(() => writtenOf(wantedOf(how)))
  /** What was written when it was kept, until the page knows what holds since then. */
  const [kept, setKept] = useState<WrittenSettings | null>(null)
  const [wrong, setWrong] = useState<WrongSettings>({})
  const isWrong = Object.keys(wrongSettings(written)).length > 0
  const [before, now] = [wantedOf(first), wantedOf(how)]
  const changed = isWrong ? null : changedIn(before, written)
  const isDirty = changed === null || Object.keys(changed).length > 0
  const takeNew = (since = written): void => {
    setFirst(how)
    setWritten({ ...writtenOf(now), ...writtenSince(since, written) })
    setWrong({})
    setKept(null)
  }
  // this person has just changed them, or has not begun to: the page shows what holds
  if (first.seen !== how.seen && (kept !== null || !isDirty)) takeNew(kept ?? written)
  return { written, change: (more) => setWritten({ ...written, ...more }), wrong, setWrong, now, changed, isDirty, others: differentIn(before, now), takeNew: () => takeNew(), kept: () => setKept(written) }
}

function Form({ area, base, how, known, refresh }: { area: string; base: OneBase; how: How; known: Shown<How>; refresh(): Promise<void> }) {
  const mine = useWrittenHow(how)
  const form = useRef<HTMLDivElement>(null)
  const days = useAnswer('knowledge_bases.days', { params: { area, base: base.id } })
  return (
    <div>
      <div ref={form}>
        <SettingsPanel isOutside={standsOutside(base)} written={mine.written} wrong={mine.wrong} models={how.models} drafts={how.drafts} days={days.data?.days} onChange={mine.change} />
      </div>
      <KeepSettings area={area} base={base} how={how} known={known} mine={mine} form={form} refresh={refresh} />
    </div>
  )
}

/** The buttons below the settings, as soon as one of them is another one. `form`: where the fields are. */
export function KeepSettings({ area, base, how, known, mine, form, refresh }: { area: string; base: OneBase; how: How; known: Shown<How>; mine: WrittenHow; form: RefObject<HTMLElement | null>; refresh(): Promise<void> }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const focusOn = useFocusAfterDrawing()
  const { written, setWrong, now, changed, isDirty, others, takeNew } = mine
  const waits = base.needsApproval && !base.may.approve
  const isReading = changed !== null && needsReading(changed)
  /** As it was sent: afterwards there is no difference any more. */
  const sentReading = useRef(false)
  const { open, send } = useSaw(how.seen)
  return (
    <>
      <div role="alert" className="mt-4 empty:hidden">
        {isDirty && others.length > 0 && (
          <Notice title={t('bases.how.faster')}>
            <p>{t('bases.change.faster.what', { settings: new Intl.ListFormat(language, { type: 'conjunction' }).format(others.map((one) => t(NAMES[one]))) })}</p>
            <p>{t('bases.change.faster.next')}</p>
          </Notice>
        )}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {isDirty && (
          <>
            <ReasonDialog
              label={t('bases.how.keep')}
              look="main"
              title={t('bases.how.keep')}
              confirm={t('bases.how.keep.go')}
              reasonLabel={null}
              mayOpen={() => {
                const found = wrongSettings(written)
                setWrong(found)
                const [field] = Object.keys(found)
                if (field) focusOn(() => form.current?.querySelector<HTMLElement>(found.where && field === 'where' ? `[data-condition="${found.where.at}"] input` : `[data-field="${field === 'age' ? `age.${found.age!.at}` : field}"] input`))
                return field === undefined
              }}
              onOpen={() => {
                open()
                sentReading.current = isReading
              }}
              send={() => send((seen) => client('knowledge_bases.set_settings', { params: { area, base: base.id }, body: { ...changed!, seen } }))}
              failed={(failure) => <Refused failure={failure} />}
              refresh={() => void refresh()}
              at={known.at}
              hasArrived={() => changed !== null && differentIn({ ...now, ...changed }, now).length === 0}
              said={() => t(sentReading.current ? 'bases.how.said.reads' : waits ? 'bases.how.said.waits' : 'bases.how.said')}
              onDone={() => {
                mine.kept()
                void refresh()
              }}
              stays
              goesAway
            >
              {changed && (
                <ul className="list-disc space-y-1 ps-5 text-label">
                  {(Object.keys(changed) as SettingName[]).map((name) => (
                    <li key={name} className="wrap-anywhere">
                      {t('bases.how.fromTo', { setting: t(NAMES[name]), before: settingText(texts, name, now), after: settingText(texts, name, { ...now, ...changed }) })}
                    </li>
                  ))}
                </ul>
              )}
              {changed && !isReading && !standsOutside(base) && <AsMeasured area={area} base={base} now={now} wanted={{ ...now, ...changed }} />}
              <p className="text-label">{t(standsOutside(base) && base.latest === 0 ? 'bases.how.keep.outside' : isReading ? 'bases.how.keep.reads' : waits ? 'bases.how.keep.waits' : 'bases.how.keep.more')}</p>
            </ReasonDialog>
            <Button onClick={takeNew}>{t(others.length > 0 ? 'bases.how.takeNew' : 'bases.how.undo')}</Button>
          </>
        )}
      </div>
    </>
  )
}

export const NAMES: Record<SettingName, TextKey> = {
  by: 'bases.how.by', meaning: 'bases.how.meaning', limit: 'bases.how.limit', least: 'bases.how.least', alike: 'bases.how.alike', sort: 'bases.how.sort', age: 'bases.age', draft: 'bases.how.draft', draftUsd: 'bases.how.usd', where: 'bases.how.where', length: 'bases.how.length', shared: 'bases.how.shared',
}

/** `country is DE or AT`. */
export function conditionText({ t, language }: Pick<Texts, 't' | 'language'>, { field, is, values, today, orEmpty }: Condition): string {
  const value = today ? t('bases.how.today') : new Intl.ListFormat(language, { type: 'disjunction' }).format(values.map(visible))
  return [`${visible(field)} ${t(`bases.how.is.${is}`)}${isBare(is) ? '' : ` ${value}`}`, orEmpty && t('bases.how.orEmpty.short')].filter(Boolean).join(', ')
}

export function settingText(texts: Texts, name: SettingName, settings: Settings): string {
  const { t, language } = texts
  const number = (value: number): string => new Intl.NumberFormat(language).format(value)
  if (name === 'by') return t(`bases.how.by.${settings.by}`)
  if (name === 'alike') return t(`bases.how.alike.${settings.alike}`)
  if (name === 'sort' || name === 'draft') return t(settings[name] ? 'bases.how.on' : 'bases.how.off')
  if (name === 'age') return ageText(texts, settings.age)
  if (name === 'where') return settings.where.length === 0 ? t('bases.how.where.none') : settings.where.map((one) => conditionText(texts, one)).join('; ')
  return number(settings[name])
}

/** For whoever looks at it and does not change it. */
function AsWords({ how: { settings }, isOutside }: { how: How; isOutside: boolean }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <dl className="grid gap-x-6 gap-y-2 text-label sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
      {(Object.keys(NAMES) as SettingName[])
        .filter((name) => (name !== 'draftUsd' || settings.draft) && (name !== 'meaning' || settings.by === 'both') && !(isOutside && OF_PARTS.includes(name)))
        .map((name) => (
          <div key={name} className="contents">
            <dt className="text-secondary">{t(NAMES[name])}</dt>
            <dd className="min-w-0 wrap-anywhere max-sm:mb-2">{settingText(texts, name, settings)}</dd>
          </div>
        ))}
    </dl>
  )
}

/** How our own documents are cut. In an index of the company that is done already. */
const OF_PARTS: readonly SettingName[] = ['length', 'shared']

interface PanelProps {
  written: WrittenSettings
  wrong: WrongSettings
  models: How['models']
  drafts: How['drafts']
  /** Beside something else: each setting without what it helps and costs, which stands on the page of its own. */
  isShort?: boolean
  /** The documents stand in an index of the company. */
  isOutside?: boolean
  /** How many documents have which day. `elsewhere`: how much their age counts stands beside this. */
  days: Days | null | undefined | 'elsewhere'
  onChange(more: Partial<WrittenSettings>): void
}

/** All settings, in the order in which a search uses them. */
export function SettingsPanel({ written, wrong, models, drafts, isShort = false, isOutside = false, days, onChange }: PanelProps) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const say = (text: TextKey | undefined): string | null => (text ? t(text) : null)
  const more = (text: TextKey): string | undefined => (isShort ? undefined : t(text))
  return (
    <div className={isShort ? 'space-y-4' : 'space-y-5'}>
      <Field field="by" label={t('bases.how.by')} hint={more('bases.how.by.more')} error={null}>
        {(shared) => (
          <select {...shared} value={written.by} onChange={(event) => onChange({ by: event.target.value as WrittenSettings['by'] })}>
            {WAYS.map((way) => (
              <option key={way} value={way}>
                {t(`bases.how.by.${way}`)}
              </option>
            ))}
          </select>
        )}
      </Field>
      {written.by !== 'words' && !models.meaning && <Lacks text={t('bases.how.noMeaning')} />}
      {written.by === 'both' && <Slider name={t('bases.how.meaning')} more={more('bases.how.meaning.more')} value={written.meaning} most={1} onChange={(meaning) => onChange({ meaning })} />}
      <Field field="limit" label={t('bases.how.limit')} hint={more('bases.how.limit.more')} error={say(wrong.limit)}>
        {({ className, ...shared }) => <input {...shared} inputMode="numeric" maxLength={6} value={written.limit} onChange={(event) => onChange({ limit: event.target.value })} className={`${className} max-w-32`} />}
      </Field>
      <Slider name={t('bases.how.least')} more={more('bases.how.least.more')} value={written.least} most={0.95} onChange={(least) => onChange({ least })} />
      <Field field="alike" label={t('bases.how.alike')} hint={more('bases.how.alike.more')} error={null}>
        {(shared) => (
          <select {...shared} value={written.alike} onChange={(event) => onChange({ alike: event.target.value as WrittenSettings['alike'] })}>
            {(['keep', 'once'] as const).map((way) => (
              <option key={way} value={way}>
                {t(`bases.how.alike.${way}`)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <OnOff name={t('bases.how.sort')} more={more('bases.how.sort.more')} isOn={written.sort} onTurn={(sort) => onChange({ sort })}>
        {written.sort && !models.sorts && <Lacks text={t('bases.how.noSorts')} />}
      </OnOff>
      {days !== 'elsewhere' && <AgeFields written={written.age} wrong={wrong.age} days={days} more={more('bases.age.more')} onChange={(age) => onChange({ age })} />}
      <OnOff name={t('bases.how.draft')} more={more('bases.how.draft.more')} isOn={written.draft} onTurn={(draft) => onChange({ draft })}>
        {written.draft && !models.drafts && <Lacks text={t('bases.how.noDrafts')} />}
        {written.draft && (
          <Field field="draftUsd" label={t('bases.how.usd')} hint={t('bases.how.usd.today', { spent: new Intl.NumberFormat(language, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }).format(Number(drafts.usd)), count: drafts.drafts })} error={say(wrong.draftUsd)}>
            {({ className, ...shared }) => <input {...shared} inputMode="decimal" maxLength={10} value={written.draftUsd} onChange={(event) => onChange({ draftUsd: event.target.value })} className={`${className} max-w-32`} />}
          </Field>
        )}
      </OnOff>
      <Conditions where={written.where} wrong={wrong.where} isShort={isShort} onChange={(where) => onChange({ where })} />
      {!isOutside && <div role="group" aria-labelledby={id} className="space-y-3">
        <p id={id} className="text-label font-medium">
          {t('bases.how.parts')}
        </p>
        {!isShort && <p className="-mt-2 text-label text-secondary">{t('bases.how.parts.more')}</p>}
        <div className={`grid gap-3 ${isShort ? '' : 'sm:grid-cols-2'}`}>
          <Field field="length" label={t('bases.how.length')} error={say(wrong.length)}>
            {(shared) => <input {...shared} inputMode="numeric" maxLength={6} value={written.length} onChange={(event) => onChange({ length: event.target.value })} />}
          </Field>
          <Field field="shared" label={t('bases.how.shared')} error={say(wrong.shared)}>
            {(shared) => <input {...shared} inputMode="numeric" maxLength={6} value={written.shared} onChange={(event) => onChange({ shared: event.target.value })} />}
          </Field>
        </div>
        <p className="text-label font-medium">{t('bases.how.parts.cost')}</p>
      </div>}
    </div>
  )
}

const Lacks = ({ text }: { text: string }) => <p className="text-label font-medium">{text}</p>

/** Nobody needs a finer step: the results are the same. */
const STEP = 0.05

function Slider({ name, more, value, most, onChange }: { name: string; more: string | undefined; value: number; most: number; onChange(value: number): void }) {
  const { t, language } = useTexts()
  const id = useId()
  const own = new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(value)
  return (
    <div className="min-w-0 text-label">
      <label htmlFor={id} className="font-medium">
        {t('bases.how.value', { name, value: own })}
      </label>
      {more !== undefined && (
        <p id={`${id}-more`} className="mt-1 text-secondary">
          {more}
        </p>
      )}
      <input id={id} type="range" min={0} max={most} step={STEP} value={value} aria-valuetext={own} aria-describedby={more === undefined ? undefined : `${id}-more`} onChange={(event) => onChange(Number(event.target.value))} className="mt-1 block h-8 w-full max-w-md min-w-0 cursor-pointer accent-accent-solid pointer-coarse:h-11" />
    </div>
  )
}

function OnOff({ name, more, isOn, onTurn, children }: { name: string; more: string | undefined; isOn: boolean; onTurn(isOn: boolean): void; children?: ReactNode }) {
  const id = useId()
  return (
    <div>
      <label className="flex min-h-9 items-center gap-3 text-label font-medium pointer-coarse:min-h-11">
        <Switch isOn={isOn} onTurn={onTurn} aria-describedby={more === undefined ? undefined : id} />
        <span className="min-w-0">{name}</span>
      </label>
      {more !== undefined && (
        <p id={id} className="ps-12 text-label text-secondary">
          {more}
        </p>
      )}
      <div className="mt-2 space-y-2 ps-12 empty:hidden">{children}</div>
    </div>
  )
}

function Conditions({ where, wrong, isShort, onChange }: { where: readonly WrittenCondition[]; wrong: WrongSettings['where']; isShort: boolean; onChange(where: WrittenCondition[]): void }) {
  const { t } = useTexts()
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const change = (at: number, more: Partial<WrittenCondition>): void => onChange(where.map((one, index) => (index === at ? { ...one, ...more } : one)))
  return (
    <div ref={box}>
      <Choices field="where" label={t('bases.how.where')} hint={isShort ? undefined : t('bases.how.where.more')} error={wrong ? t(wrong.text, { number: wrong.at + 1 }) : null}>
        {where.map((one, at) => (
          <div key={at} data-condition={at} className="mb-3 rounded-lg border border-subtle bg-paper p-3">
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 basis-32 text-label">
                <span className="mb-1 block text-secondary">{t('bases.about.field')}</span>
                <input value={one.field} maxLength={LONGEST_NAME} aria-invalid={wrong?.at === at} onChange={(event) => change(at, { field: event.target.value })} className={FIELD} />
              </label>
              <label className="min-w-0 flex-1 basis-32 text-label">
                <span className="mb-1 block text-secondary">{t('bases.how.compared')}</span>
                <select value={one.is} onChange={(event) => change(at, { is: event.target.value as Condition['is'] })} className={FIELD}>
                  {KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {t(`bases.how.is.${kind}`)}
                    </option>
                  ))}
                </select>
              </label>
              {!isBare(one.is) && !(one.today && mayBeToday(one.is)) && (
                <label className="min-w-0 flex-2 basis-40 text-label">
                  <span className="mb-1 block text-secondary">{t('bases.about.values')}</span>
                  <input value={one.values} maxLength={LONGEST_LIST} aria-invalid={wrong?.at === at} onChange={(event) => change(at, { values: event.target.value })} className={FIELD} />
                </label>
              )}
              <Button aria-label={t('bases.how.where.remove', { number: at + 1 })} onClick={() => onChange(where.filter((_, index) => index !== at))}>
                {t('sending.takeOut')}
              </Button>
            </div>
            {!isBare(one.is) && (
              <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
                {mayBeToday(one.is) && <Tick name={t('bases.how.today.choose')} isOn={one.today} onTurn={(today) => change(at, { today })} />}
                <Tick name={t('bases.how.orEmpty')} isOn={one.orEmpty} onTurn={(orEmpty) => change(at, { orEmpty })} />
              </div>
            )}
          </div>
        ))}
        {where.length < MOST_CONDITIONS && (
          <Button
            onClick={() => {
              onChange([...where, NEW_CONDITION])
              focusOn(() => box.current?.querySelector<HTMLElement>(`[data-condition="${where.length}"] input`))
            }}
          >
            {t('bases.how.where.add')}
          </Button>
        )}
      </Choices>
    </div>
  )
}

const Tick = ({ name, isOn, onTurn }: { name: string; isOn: boolean; onTurn(isOn: boolean): void }) => (
  <label className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
    <input type="checkbox" checked={isOn} onChange={(event) => onTurn(event.target.checked)} className="size-4 shrink-0" />
    {name}
  </label>
)
