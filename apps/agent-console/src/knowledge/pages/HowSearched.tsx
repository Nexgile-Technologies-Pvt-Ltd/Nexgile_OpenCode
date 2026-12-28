/** How a knowledge base is searched: each setting with what it helps and what it costs. A change is a new version of the base, and another length of the parts reads all documents again. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { TextKey, Texts } from '../../i18n/index.ts'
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
import { changedIn, type Condition, differentIn, type HowSearched as How, isBare, KINDS, mayBeToday, MOST_CONDITIONS, needsReading, NEW_CONDITION, type SettingName, type Settings, WAYS, type WrittenCondition, type WrittenSettings, writtenOf, type WrongSettings, wrongSettings } from '../searching.ts'
import { makerName, type OneBase } from '../words.ts'
import type { OfBase } from './BasePage.tsx'
import { Refused } from './Refused.tsx'

export function HowSearched({ area, base, known: ofBase }: OfBase) {
  const { t } = useTexts()
  const id = useId()
  const known = useAnswer('knowledge_bases.settings', { params: { area: area.id, base: base.id } }, { every: (last) => (last?.rebuild ? 3_000 : 30_000) })
  const { data } = known
  const isBuilding = data?.rebuild != null
  const wasBuilding = useRef(isBuilding)
  const refresh = useRef(ofBase.refresh)
  refresh.current = ofBase.refresh
  useEffect(() => {
    // the new index answers now, and that is another version
    if (wasBuilding.current && !isBuilding) void refresh.current()
    wasBuilding.current = isBuilding
  }, [isBuilding])
  return (
    <section aria-labelledby={id} className="max-w-3xl">
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('bases.tab.how')}
      </h2>
      <p className="mb-4 max-w-prose text-label text-secondary">{t('bases.how.about')}</p>
      <KnownPart known={known} isSecond>
        {data && (
          <div className="space-y-4">
            {data.rebuild && <Rebuild area={area.id} base={base} rebuild={data.rebuild} known={known} />}
            {data.answering && <Notice>{t('bases.how.answering', { version: data.answering.version })}</Notice>}
            {data.isEarlier && <Notice>{t('bases.how.earlier')}</Notice>}
            {base.may.change ? <Form area={area.id} base={base} how={data} known={known} refresh={async () => void (await Promise.all([known.refresh(), ofBase.refresh()]))} /> : <AsWords how={data} />}
          </div>
        )}
      </KnownPart>
    </section>
  )
}

/** How far the new index is. Until it is done, everybody finds what they found before. */
function Rebuild({ area, base, rebuild: { settings, by, at, documents, read, waiting }, known }: { area: string; base: OneBase; rebuild: NonNullable<How['rebuild']>; known: Shown<How> }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  // the last documents wait for their vectors, and a bar that is full would say that it is over
  const part = documents === 0 ? 0 : Math.min(0.99, (read - waiting / 2) / documents)
  return (
    <Notice title={t('bases.rebuild')}>
      <p>{t('bases.rebuild.parts', { length: settings.length, shared: settings.shared })}</p>
      <div role="progressbar" aria-label={t('bases.rebuild')} aria-valuemin={0} aria-valuemax={documents} aria-valuenow={read} aria-valuetext={t('bases.rebuild.done', { read, count: documents })} className="my-2 h-1.5 overflow-hidden rounded-full bg-fill-selected">
        <div className="h-full bg-accent-solid motion-safe:transition-[width]" style={{ width: `${Math.max(0, Math.round(part * 100))}%` }} />
      </div>
      <p>
        {t('bases.rebuild.done', { read, count: documents })} {waiting > 0 && read === documents && t('bases.rebuild.meaning', { count: waiting })}
      </p>
      <p className="mb-2 text-secondary">{t('bases.byAt', { who: makerName(texts, by), at: momentIn(language, Date.parse(at), base.timeZone) })}</p>
      {base.may.change && (
        <ReasonDialog
          label={t('bases.rebuild.stop')}
          title={t('bases.rebuild.stop.title')}
          confirm={t('bases.rebuild.stop')}
          confirmLook="danger"
          reasonLabel={null}
          send={() => client('knowledge_bases.stop_rebuild', { params: { area, base: base.id } })}
          failed={(failure) => <Refused failure={failure} />}
          refresh={() => void known.refresh()}
          at={known.at}
          hasArrived={() => known.data?.rebuild === null}
          said={() => t('bases.rebuild.stopped')}
          onDone={() => void known.refresh()}
          goesAway
        >
          <p className="text-label">{t('bases.rebuild.stop.more')}</p>
        </ReasonDialog>
      )}
    </Notice>
  )
}

function Form({ area, base, how, known, refresh }: { area: string; base: OneBase; how: How; known: Shown<How>; refresh(): Promise<void> }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  /** What the person began with. */
  const [first, setFirst] = useState(how)
  const [written, setWritten] = useState<WrittenSettings>(() => writtenOf(how.settings))
  const [wrong, setWrong] = useState<WrongSettings>({})
  const form = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const isWrong = Object.keys(wrongSettings(written)).length > 0
  const changed = isWrong ? null : changedIn(first.settings, written)
  // of a base from before there were settings, one that is kept as it stands is a change too
  const isDirty = changed === null || Object.keys(changed).length > 0
  const others = first.seen === how.seen ? [] : differentIn(first.settings, how.settings)
  const takeNew = (now: How): void => {
    setFirst(now)
    setWritten(writtenOf(now.settings))
    setWrong({})
  }
  useEffect(() => {
    // nobody has begun to change anything, so the page shows what holds
    if (first.seen !== how.seen && !isDirty) takeNew(how)
  }, [how.seen, isDirty])
  const waits = base.needsApproval && !base.may.approve
  const isReading = changed !== null && needsReading(changed)
  const kept = useRef<{ isReading: boolean }>({ isReading: false })
  return (
    <div>
      <div ref={form}>
        <SettingsPanel written={written} wrong={wrong} models={how.models} drafts={how.drafts} onChange={(more) => setWritten({ ...written, ...more })} />
      </div>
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
                if (field) focusOn(() => form.current?.querySelector<HTMLElement>(found.where && field === 'where' ? `[data-condition="${found.where.at}"] input` : `[data-field="${field}"] input`))
                return field === undefined
              }}
              onOpen={() => (kept.current = { isReading })}
              send={() => client('knowledge_bases.set_settings', { params: { area, base: base.id }, body: { ...changed!, seen: how.seen } })}
              failed={(failure) => <Refused failure={failure} />}
              refresh={() => void refresh()}
              at={known.at}
              hasArrived={() => changed !== null && differentIn({ ...(how.rebuild?.settings ?? how.settings), ...changed }, how.rebuild?.settings ?? how.settings).length === 0}
              said={() => t(kept.current.isReading ? 'bases.how.said.reads' : waits ? 'bases.how.said.waits' : 'bases.how.said')}
              onDone={() => void refresh().then(() => setFirst((was) => ({ ...was, seen: '' })))}
              goesAway
            >
              {changed && (
                <ul className="list-disc space-y-1 ps-5 text-label">
                  {(Object.keys(changed) as SettingName[]).map((name) => (
                    <li key={name} className="wrap-anywhere">
                      {t('bases.how.fromTo', { setting: t(NAMES[name]), before: valueText(texts, name, first.settings), after: valueText(texts, name, { ...first.settings, ...changed }) })}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-label">{t(isReading ? 'bases.how.keep.reads' : waits ? 'bases.how.keep.waits' : 'bases.how.keep.more')}</p>
            </ReasonDialog>
            <Button onClick={() => takeNew(how)}>{t(others.length > 0 ? 'bases.how.takeNew' : 'bases.how.undo')}</Button>
          </>
        )}
      </div>
    </div>
  )
}

const NAMES: Record<SettingName, TextKey> = {
  by: 'bases.how.by', meaning: 'bases.how.meaning', limit: 'bases.how.limit', least: 'bases.how.least', alike: 'bases.how.alike', sort: 'bases.how.sort', draft: 'bases.how.draft', draftUsd: 'bases.how.usd', where: 'bases.how.where', length: 'bases.how.length', shared: 'bases.how.shared',
}

/** `country is DE or AT`. */
export function conditionText({ t, language }: Pick<Texts, 't' | 'language'>, { field, is, values, today, orEmpty }: Condition): string {
  const value = today ? t('bases.how.today') : new Intl.ListFormat(language, { type: 'disjunction' }).format(values.map(visible))
  return [`${visible(field)} ${t(`bases.how.is.${is}`)}${isBare(is) ? '' : ` ${value}`}`, orEmpty && t('bases.how.orEmpty.short')].filter(Boolean).join(', ')
}

function valueText(texts: Texts, name: SettingName, settings: Settings): string {
  const { t, language } = texts
  const number = (value: number): string => new Intl.NumberFormat(language).format(value)
  if (name === 'by') return t(`bases.how.by.${settings.by}`)
  if (name === 'alike') return t(`bases.how.alike.${settings.alike}`)
  if (name === 'sort' || name === 'draft') return t(settings[name] ? 'bases.how.on' : 'bases.how.off')
  if (name === 'where') return settings.where.length === 0 ? t('bases.how.where.none') : settings.where.map((one) => conditionText(texts, one)).join('; ')
  return number(settings[name])
}

/** For whoever looks at it and does not change it. */
function AsWords({ how: { settings } }: { how: How }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <dl className="grid gap-x-6 gap-y-2 text-label sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
      {(Object.keys(NAMES) as SettingName[])
        .filter((name) => (name !== 'draftUsd' || settings.draft) && (name !== 'meaning' || settings.by === 'both'))
        .map((name) => (
          <div key={name} className="contents">
            <dt className="text-secondary">{t(NAMES[name])}</dt>
            <dd className="min-w-0 wrap-anywhere max-sm:mb-2">{valueText(texts, name, settings)}</dd>
          </div>
        ))}
    </dl>
  )
}

interface PanelProps {
  written: WrittenSettings
  wrong: WrongSettings
  models: How['models']
  drafts: How['drafts']
  onChange(more: Partial<WrittenSettings>): void
}

/** All settings, in the order in which a search uses them. */
export function SettingsPanel({ written, wrong, models, drafts, onChange }: PanelProps) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const say = (text: TextKey | undefined): string | null => (text ? t(text) : null)
  return (
    <div className="space-y-5">
      <Field field="by" label={t('bases.how.by')} hint={t('bases.how.by.more')} error={null}>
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
      {written.by === 'both' && <Slider name={t('bases.how.meaning')} more={t('bases.how.meaning.more')} value={written.meaning} most={1} onChange={(meaning) => onChange({ meaning })} />}
      <Field field="limit" label={t('bases.how.limit')} hint={t('bases.how.limit.more')} error={say(wrong.limit)}>
        {({ className, ...shared }) => <input {...shared} inputMode="numeric" maxLength={6} value={written.limit} onChange={(event) => onChange({ limit: event.target.value })} className={`${className} max-w-32`} />}
      </Field>
      <Slider name={t('bases.how.least')} more={t('bases.how.least.more')} value={written.least} most={0.95} onChange={(least) => onChange({ least })} />
      <Field field="alike" label={t('bases.how.alike')} hint={t('bases.how.alike.more')} error={null}>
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
      <OnOff name={t('bases.how.sort')} more={t('bases.how.sort.more')} isOn={written.sort} onTurn={(sort) => onChange({ sort })}>
        {written.sort && !models.sorts && <Lacks text={t('bases.how.noSorts')} />}
      </OnOff>
      <OnOff name={t('bases.how.draft')} more={t('bases.how.draft.more')} isOn={written.draft} onTurn={(draft) => onChange({ draft })}>
        {written.draft && !models.drafts && <Lacks text={t('bases.how.noDrafts')} />}
        {written.draft && (
          <Field field="draftUsd" label={t('bases.how.usd')} hint={t('bases.how.usd.today', { spent: new Intl.NumberFormat(language, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }).format(Number(drafts.usd)), count: drafts.drafts })} error={say(wrong.draftUsd)}>
            {({ className, ...shared }) => <input {...shared} inputMode="decimal" maxLength={10} value={written.draftUsd} onChange={(event) => onChange({ draftUsd: event.target.value })} className={`${className} max-w-32`} />}
          </Field>
        )}
      </OnOff>
      <Conditions where={written.where} wrong={wrong.where} onChange={(where) => onChange({ where })} />
      <div role="group" aria-labelledby={id} className="space-y-3">
        <p id={id} className="text-label font-medium">
          {t('bases.how.parts')}
        </p>
        <p className="-mt-2 text-label text-secondary">{t('bases.how.parts.more')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field field="length" label={t('bases.how.length')} error={say(wrong.length)}>
            {(shared) => <input {...shared} inputMode="numeric" maxLength={6} value={written.length} onChange={(event) => onChange({ length: event.target.value })} />}
          </Field>
          <Field field="shared" label={t('bases.how.shared')} error={say(wrong.shared)}>
            {(shared) => <input {...shared} inputMode="numeric" maxLength={6} value={written.shared} onChange={(event) => onChange({ shared: event.target.value })} />}
          </Field>
        </div>
        <p className="text-label font-medium">{t('bases.how.parts.cost')}</p>
      </div>
    </div>
  )
}

const Lacks = ({ text }: { text: string }) => <p className="text-label font-medium">{text}</p>

/** Nobody needs a finer step: the results are the same. */
const STEP = 0.05

function Slider({ name, more, value, most, onChange }: { name: string; more: string; value: number; most: number; onChange(value: number): void }) {
  const { t, language } = useTexts()
  const id = useId()
  const own = new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(value)
  return (
    <div className="min-w-0 text-label">
      <label htmlFor={id} className="font-medium">
        {t('bases.how.value', { name, value: own })}
      </label>
      <p id={`${id}-more`} className="mt-1 text-secondary">
        {more}
      </p>
      <input id={id} type="range" min={0} max={most} step={STEP} value={value} aria-valuetext={own} aria-describedby={`${id}-more`} onChange={(event) => onChange(Number(event.target.value))} className="mt-1 block h-8 w-full max-w-md min-w-0 cursor-pointer accent-accent-solid pointer-coarse:h-11" />
    </div>
  )
}

function OnOff({ name, more, isOn, onTurn, children }: { name: string; more: string; isOn: boolean; onTurn(isOn: boolean): void; children?: ReactNode }) {
  const id = useId()
  return (
    <div>
      <label className="flex min-h-9 items-center gap-3 text-label font-medium pointer-coarse:min-h-11">
        <Switch isOn={isOn} onTurn={onTurn} aria-describedby={id} />
        <span className="min-w-0">{name}</span>
      </label>
      <p id={id} className="ps-12 text-label text-secondary">
        {more}
      </p>
      <div className="mt-2 space-y-2 ps-12 empty:hidden">{children}</div>
    </div>
  )
}

function Conditions({ where, wrong, onChange }: { where: readonly WrittenCondition[]; wrong: WrongSettings['where']; onChange(where: WrittenCondition[]): void }) {
  const { t } = useTexts()
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const change = (at: number, more: Partial<WrittenCondition>): void => onChange(where.map((one, index) => (index === at ? { ...one, ...more } : one)))
  return (
    <div ref={box}>
      <Choices field="where" label={t('bases.how.where')} hint={t('bases.how.where.more')} error={wrong ? t(wrong.text, { number: wrong.at + 1 }) : null}>
        {where.map((one, at) => (
          <div key={at} data-condition={at} className="mb-3 rounded-lg border border-subtle bg-paper p-3">
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 basis-32 text-label">
                <span className="mb-1 block text-secondary">{t('bases.about.field')}</span>
                <input value={one.field} maxLength={100} aria-invalid={wrong?.at === at} onChange={(event) => change(at, { field: event.target.value })} className={FIELD} />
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
                  <input value={one.values} maxLength={2000} aria-invalid={wrong?.at === at} onChange={(event) => change(at, { values: event.target.value })} className={FIELD} />
                </label>
              )}
              <Button aria-label={t('bases.how.where.remove', { number: at + 1 })} onClick={() => onChange(where.filter((_, index) => index !== at))}>
                {t('starts.form.takeOut')}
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
