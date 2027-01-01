/**
 * On the page of a run, in an area with rules for classes of information: which class its case has and why, what holds for it, its files with a class, and who wants a lower one. A person gives
 * a higher class at once. A lower one needs a reason, and a second person who agrees.
 */
import { useId, useRef, useState } from 'react'
import type { AreaOfMe } from '../pages/index.ts'
import type { Times } from '../runs/times.ts'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, useTexts, useWayOn } from '../state/console.tsx'
import { FIELD } from '../ui/field.ts'
import { visible } from '../ui/outside.ts'
import { KnownPart } from '../ui/Page.tsx'
import { Pill } from '../ui/Pill.tsx'
import { type Failure, ReasonDialog } from '../ui/ReasonDialog.tsx'
import { ClassSelect } from './ClassSelect.tsx'
import { ClassFailed, DecideAboutClass } from './DecideAboutClass.tsx'
import { useHeld } from './use-held.ts'
import { askInWords, type ClassChange, type NamedClass, needsInWords, type RunClassAnswer, whyInWords } from './words.ts'

export interface RunClassProps {
  area: AreaOfMe
  run: string
  times: Times
  /** Something about the class was done: the run has new events, or is not there any more. */
  onChanged(): void
}

export function RunClass({ area, run, times, onChanged }: RunClassProps) {
  const texts = useTexts()
  const { t } = texts
  const known = useAnswer('runs.class', { params: { area: area.id, run } })
  const { data } = known
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const open = useHeld(data?.changes.filter(({ decided }) => decided === null) ?? [])
  if (!data || (data.choices.length === 0 && data.class === null && data.changes.length === 0)) return data ? null : <KnownPart known={known} isSecond>{null}</KnownPart>
  const refresh = (): void => {
    void known.refresh()
    onChanged()
  }
  const over = data.changes.filter(({ decided }) => decided !== null)
  const needs = data.needs ? needsInWords(texts, data.needs) : []
  const shared = { at: known.at, refresh, heading: () => heading.current }
  return (
    <section aria-labelledby={id} data-class={data.class?.id ?? 'none'} className="mt-4 max-w-3xl rounded-lg border bg-paper px-4 py-3 text-label print:border-0 print:px-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 ref={heading} tabIndex={-1} id={id} className="text-label font-semibold">{t('classes.title')}</h2>
        {data.class ? <Pill tone={needs.length > 0 ? 'info' : 'none'}>{data.class.name}</Pill> : <span className="text-secondary">{t('classes.none')}</span>}
        {data.mayChange && (
          <div className="ms-auto flex flex-wrap gap-2 print:hidden">
            <Raise area={area.id} run={run} data={data} {...shared} />
            {(data.class !== null || data.files.length > 0) && <AskLower area={area.id} run={run} data={data} {...shared} />}
          </div>
        )}
      </div>
      {needs.map((words) => <p key={words} className="mt-2 break-words">{words}</p>)}
      {open.length > 0 && (
        <ul className="mt-3 space-y-3">
          {open.map((one) => (
            <li key={one.change.id} data-change={one.change.id} className="space-y-2 border-t border-subtle pt-3">
              <Asked change={one.change} times={times} />
              <DecideAboutClass area={area.id} {...one} {...shared} />
            </li>
          ))}
        </ul>
      )}
      {(data.why.length > 0 || data.files.length > 0 || over.length > 0) && (
        <details className="mt-2" open={data.why.length === 1 && data.files.length === 0 && over.length === 0 ? true : undefined}>
          <summary className="cursor-pointer font-medium">{t('classes.why')}</summary>
          <ul className="mt-1 divide-y divide-subtle">
            {data.why.map((one) => (
              <li key={`${one.class.id} ${one.because} ${one.name} ${one.at}`} className="py-1.5 break-words">
                <span className={one.isSetAside ? 'line-through' : 'font-medium'}>{one.class.name}</span>: {whyInWords(texts, one)} <span className="text-secondary">{times.moment(one.at)}</span>
                {one.isSetAside && <span className="block text-secondary">{t('classes.setAside')}</span>}
              </li>
            ))}
            {data.files.map((one) => (
              <li key={one.id} data-file={one.id} className="py-1.5 break-words">
                <bdi className="font-medium">{visible(one.name)}</bdi>: {one.class.name}. <span className="text-secondary">{t(`classes.file.${one.from}`)}</span>
              </li>
            ))}
            {over.map((change) => (
              <li key={change.id} className="space-y-1 py-1.5">
                <Asked change={change} times={times} />
                <p className="break-words">
                  {t(`classes.decided.${change.decided!.decision}`, { who: change.decided!.by === null || change.decided!.by.name === null ? t('shell.somebody') : visible(change.decided!.by.name) })} <span className="text-secondary">{times.moment(change.decided!.at)}</span>
                  {change.decided!.note !== null && <bdi className="block text-secondary">{t('classes.reason', { reason: visible(change.decided!.note) })}</bdi>}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

export function Asked({ change, times }: { change: ClassChange; times: Pick<Times, 'moment'> }) {
  const texts = useTexts()
  return (
    <p className="break-words">
      {askInWords(texts, change)} <span className="text-secondary">{times.moment(change.asked.at)}</span>
      <bdi className="block text-secondary">{texts.t('classes.reason', { reason: visible(change.reason) })}</bdi>
    </p>
  )
}

interface ChangeProps {
  area: string
  run: string
  data: RunClassAnswer
  at: number | null
  refresh(): void
  heading(): HTMLElement | null
}
/** `null`: the case itself. */
type About = string | null
const classOfAbout = ({ class: ofCase, files }: RunClassAnswer, about: About): NamedClass | null => (about === null ? ofCase : (files.find(({ id }) => id === about)?.class ?? null))

/** What it is about, where the case has files with a class of their own. */
function AboutField({ id, files, about, onChoose }: { id: string; files: RunClassAnswer['files']; about: About; onChoose(about: About): void }) {
  const { t } = useTexts()
  if (files.length === 0) return null
  return (
    <div className="max-w-md">
      <label htmlFor={id} className="mb-1 block text-label font-medium">{t('classes.about')}</label>
      <select id={id} value={about ?? ''} onChange={(event) => onChoose(event.target.value || null)} className={FIELD}>
        <option value="">{t('classes.theCase')}</option>
        {files.map((one) => <option key={one.id} value={one.id}>{visible(one.name)}</option>)}
      </select>
    </div>
  )
}

function Raise({ area, run, data, at, refresh, heading }: ChangeProps) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const leadOn = useWayOn()
  const [about, setAbout] = useState<About>(null)
  const [to, setTo] = useState('')
  const [isMissing, setMissing] = useState(false)
  const id = useId()
  const now = classOfAbout(data, about)
  const higher = data.choices.slice(now === null ? 0 : data.choices.findIndex((one) => one.id === now.id) + 1)
  // of all of them: when only the answer got lost, the case has this class by now, and it is no higher one any more
  const chosen = data.choices.find((one) => one.id === to)
  /** Whoever may not see the class that they have just given does not see the run any more. */
  const isGone = useRef(false)
  if (data.files.length === 0 && higher.length === 0) return null
  const choose = (next: About): void => {
    setAbout(next)
    setTo('')
  }
  return (
    <ReasonDialog
      label={t(data.class === null ? 'classes.give' : 'classes.raise')}
      title={t(data.class === null ? 'classes.give.title' : 'classes.raise.title')}
      confirm={t('classes.raise.confirm')}
      confirmLook="main"
      reasonLabel={null}
      isForm
      onOpen={() => {
        choose(null)
        setMissing(false)
      }}
      isReady={() => {
        setMissing(!chosen)
        if (!chosen) document.getElementById(`${id}-class`)?.focus()
        return chosen !== undefined
      }}
      send={async () => {
        const { isSeen } = await client('runs.raise_class', { params: { area, run }, body: { class: chosen!.id, ...(about !== null && { file: about }) } })
        isGone.current = !isSeen
      }}
      failed={(failure: Failure) => <ClassFailed {...failure} />}
      refresh={refresh}
      at={at}
      hasArrived={() => chosen !== undefined && now?.id === chosen.id}
      said={() => (isGone.current ? null : t('classes.raised', { class: chosen?.name ?? '' }))}
      onDone={() => {
        if (!isGone.current) return refresh()
        leadOn(areaPath(area, 'runs'))
        voice.say(t('classes.raised.gone', { class: chosen?.name ?? '' }))
      }}
      goesAway={heading}
    >
      <AboutField id={`${id}-about`} files={data.files} about={about} onChoose={choose} />
      {higher.length > 0 ? (
        <ClassSelect id={`${id}-class`} label={t('classes.new')} choices={higher} none={t('classes.choose')} value={to} onChoose={(next) => (setTo(next), setMissing(false))} problem={isMissing ? t('classes.missing') : null} more={t('classes.raise.more')} />
      ) : (
        <p className="text-label">{t('classes.highest')}</p>
      )}
    </ReasonDialog>
  )
}

/** Nobody chooses "no class" by accident: it stands last, below the others. */
const NONE = 'none'
function AskLower({ area, run, data, at, refresh, heading }: ChangeProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [about, setAbout] = useState<About>(null)
  const [to, setTo] = useState('')
  const [isMissing, setMissing] = useState(false)
  const id = useId()
  const isOpen = (of: About): boolean => data.changes.some(({ decided, file }) => decided === null && (file?.id ?? null) === of)
  const now = classOfAbout(data, about)
  const lower = data.choices.slice(0, now === null ? 0 : Math.max(0, data.choices.findIndex((one) => one.id === now.id)))
  const isChosen = to === NONE || lower.some((one) => one.id === to)
  const mayAsk = now !== null && !isOpen(about)
  const choose = (next: About): void => {
    setAbout(next)
    setTo('')
  }
  return (
    <ReasonDialog
      label={t('classes.lower')}
      title={t('classes.lower.title')}
      confirm={t('classes.lower.confirm')}
      confirmLook="main"
      reasonLabel={t('classes.lower.reason')}
      isForm
      onOpen={() => {
        choose(data.class === null ? data.files[0]!.id : null)
        setMissing(false)
      }}
      isReady={() => {
        setMissing(mayAsk && !isChosen)
        if (!isChosen) document.getElementById(`${id}-class`)?.focus()
        return mayAsk && isChosen
      }}
      send={(reason) => client('runs.ask_lower_class', { params: { area, run }, body: { from: now!.id, to: to === NONE ? null : lower.find((one) => one.id === to)!.id, reason, ...(about !== null && { file: about }) } })}
      failed={(failure: Failure) => <ClassFailed {...failure} />}
      refresh={refresh}
      at={at}
      hasArrived={() => isOpen(about)}
      said={() => t('classes.lower.asked')}
      onDone={refresh}
    >
      <p className="text-label">{t('classes.lower.more')}</p>
      <AboutField id={`${id}-about`} files={data.files} about={about} onChoose={choose} />
      {isOpen(about) ? (
        <p className="text-label font-medium">{t('classes.problem.open')}</p>
      ) : now === null ? (
        <p className="text-label font-medium">{t('classes.none')}</p>
      ) : (
        <ClassSelect id={`${id}-class`} label={t('classes.lower.to', { class: now.name })} choices={[...lower, { id: NONE as NamedClass['id'], name: t('classes.noClass') }]} none={t('classes.choose')} value={to} onChoose={(next) => (setTo(next), setMissing(false))} problem={isMissing ? t('classes.missing') : null} />
      )}
    </ReasonDialog>
  )
}
