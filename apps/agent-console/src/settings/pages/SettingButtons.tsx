/** The two ways to change a setting: a new value, and the value of before. Each has a reason, and names the change that the person has seen, so nobody writes over another one. */
import { type ReactNode, useRef, useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { isOneOfMany, nameInQuotes, personName, type Proposal, readValue, type Setting, writtenValue } from '../words.ts'
import { Differences, Value } from './Differences.tsx'
import { useKnown } from './known.tsx'
import { Refused } from './Refused.tsx'

export interface SettingButtonProps {
  area: string
  /** Of the person who is signed in. */
  me: string
  setting: Setting
  /** What waits for another administrator in this area. */
  proposals: ReadonlyArray<Pick<Proposal, 'name' | 'reason'> & { by: { id: string } }>
  /** When the page heard last what holds. */
  at: number | null
  /** Asks for everything on the page that a change can change. */
  refresh(): void
}
type Done = Answer<'settings.set'>

/** Of the sentence that says that a change of it waits. The page has it once. */
export const waitsId = (name: string): string => `waits-${name}`

const numberOf = ({ change }: Setting): number | null => change?.number ?? null
const isNumeric = ({ value, file }: Setting): boolean => typeof (value ?? file) === 'number'
const draftOf = ({ value, file }: Setting): string => (value === null && file === null ? '' : writtenValue(value ?? file))

/**
 * What both ways share: the change that the person has before them, what came of it, and what to do when somebody else was faster.
 *
 * `isUntouched`: for a dialog that changes one part of a value and sends the rest as the page knows it now. True: that part is in the newer setting as it was, so
 * nothing gets lost, and nobody has to be told. So somebody who adds one entry after the other is not told that they were faster than themselves.
 */
export function useSending({ me, setting, proposals }: SettingButtonProps, isUntouched?: (before: Setting, now: Setting) => boolean) {
  const { t } = useTexts()
  /** From when the dialog opened: a newer change does not take its place while somebody writes. */
  const [seen, setSeen] = useState(setting)
  const [isBehind, setBehind] = useState(false)
  const known = useKnown()
  const done = useRef<Done | null>(null)
  const before = useRef<number | null>(null)
  const mineWaits = (reason: string): boolean => proposals.some((one) => one.name === setting.name && one.by.id === me && one.reason === reason)
  const newest = isBehind && numberOf(setting) !== numberOf(seen) ? setting.change : null
  return {
    /** Nobody changes it while another change of it waits. */
    offBecause: proposals.some((one) => one.name === setting.name) ? waitsId(setting.name) : null,
    /** For the body: what the person has read and ticked. */
    knows: known.knows,
    isNew: numberOf(seen) !== numberOf(setting),
    open() {
      setSeen(setting)
      setBehind(false)
      known.begin()
      done.current = null
    },
    /** `send` is given the number of the change that this one replaces: the one that the dialog shows now. */
    async send(send: (replaces: number | null) => Promise<Done>): Promise<void> {
      before.current = numberOf(isBehind || isUntouched?.(seen, setting) ? setting : seen)
      done.current = null
      try {
        done.current = await send(before.current)
      } catch (error) {
        setBehind(error instanceof ApiError && error.reason === 'behind')
        throw error
      }
    },
    /** No answer came, and what the page knows now says that it was done after all. */
    hasArrived: ({ reason }: Failure): boolean => {
      const { change } = setting
      const isThere = change !== null && change.number > (before.current ?? 0) && change.by.id === me && change.reason === reason
      if (!isThere && !mineWaits(reason)) return false
      done.current ??= { state: isThere ? 'changed' : 'waits', number: change?.number ?? null, proposal: null }
      return true
    },
    /** Another administrator has to agree to what was sent. */
    waits: (): boolean => done.current?.state === 'waits',
    said: (): string => (done.current?.state === 'waits' ? t('changes.said.waits') : t('changes.said.changed')),
    failed: (failure: Failure) => (
      <div className="space-y-3">
        {known.asks(failure) ?? <Refused failure={failure} />}
        {newest && <Newer setting={setting} />}
      </div>
    ),
  }
}

/** What somebody else has made of it in the meantime. */
function Newer({ setting: { name, change, value } }: { setting: Setting }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <Notice title={t('changes.newer', { who: personName(texts, change!.by), number: String(change!.number) })}>
      <p className="wrap-anywhere">{t('changes.reason.is', { reason: visible(change!.reason) })}</p>
      <p>{t('changes.newer.value')}</p>
      <Value name={name} value={value} />
      <p className="mt-2">{t('changes.newer.next')}</p>
    </Notice>
  )
}

/** Who has to agree, and what it does to runs that have begun. */
export function Rules({ setting: { may, file, second, forRuns } }: { setting: Setting }) {
  const { t } = useTexts()
  return (
    <ul className="space-y-1 text-label">
      {may === 'stricter' && <li>{t(file === null ? 'changes.rule.stricter.program' : 'changes.rule.stricter')}</li>}
      {second !== 'never' && <li>{t(second === 'always' ? 'changes.rule.second' : 'changes.rule.second.looser')}</li>}
      <li>{t(forRuns === 'kept' ? 'changes.rule.kept' : 'changes.rule.atOnce')}</li>
    </ul>
  )
}

export function ChangeSetting(props: SettingButtonProps) {
  const { area, setting, at, refresh } = props
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const sending = useSending(props)
  const [text, setText] = useState(() => draftOf(setting))
  const [problem, setProblem] = useState<string | null>(null)
  const field = useRef<HTMLInputElement & HTMLTextAreaElement & HTMLSelectElement>(null)
  const isNumber = isNumeric(setting)
  const { areas } = setting
  const isReady = (): boolean => {
    const read = readValue(texts, text, isNumber)
    setProblem(read.ok ? null : read.problem)
    if (!read.ok) field.current?.focus()
    return read.ok
  }
  const shared = { ref: field, value: text, spellCheck: false, autoComplete: 'off' }
  return (
    <ReasonDialog
      label={t('changes.change')}
      title={t('changes.change.title', { name: nameInQuotes(texts, setting.name) })}
      confirm={t('changes.change.now')}
      offBecause={sending.offBecause}
      confirmLook="main"
      // on this page "go back" is something else: it makes a change
      leave={t('changes.back.leave')}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        // what somebody wrote before stays, as long as it is about the same value
        if (sending.isNew) setText(draftOf(setting))
        setProblem(null)
        sending.open()
      }}
      isReady={isReady}
      send={(reason) => {
        const read = readValue(texts, text, isNumber)
        return sending.send((replaces) => client('settings.set', { params: { area, name: setting.name }, body: { value: read.ok ? read.value : null, replaces, reason, ...sending.knows() } }))
      }}
      failed={sending.failed}
      refresh={refresh}
      at={at}
      hasArrived={sending.hasArrived}
      said={sending.said}
      onDone={refresh}
    >
      <Rules setting={setting} />
      <Field field="value" label={t('changes.value.new')} hint={areas ? t(areas.length === 0 ? 'changes.value.areas.none' : 'changes.value.areas') : isNumber ? undefined : t('changes.value.hint')} error={problem}>
        {(given) =>
          areas ? (
            <select {...given} {...shared} onChange={(event) => setText(event.target.value)}>
              <option value="false">{t('changes.value.areas.off')}</option>
              {areas.map(({ id, name }) => <option key={id} value={writtenValue(id)}>{t('changes.value.areas.one', { name: visible(name), id: visible(id) })}</option>)}
              {/* what holds now, although nobody could choose it any more */}
              {text !== 'false' && !areas.some(({ id }) => writtenValue(id) === text) && <option value={text}>{visible(text)}</option>}
            </select>
          ) : isNumber ? (
            <input {...given} {...shared} inputMode="numeric" maxLength={9} onChange={(event) => setText(event.target.value)} />
          ) : (
            <textarea {...given} {...shared} rows={Math.min(14, Math.max(4, text.split('\n').length))} dir="ltr" spellCheck={false} className={`${given.className} font-mono text-mono-ui`} onChange={(event) => setText(event.target.value)} />
          )
        }
      </Field>
    </ReasonDialog>
  )
}

interface GoBackProps extends SettingButtonProps {
  onOpen?(): void
  onClose?(): void
  to: number
  /** Where the settings file has nothing to go back to, such as for a connection that a page has made: what the button does there, and what is said when it was done. */
  words?: { label: string; title: string; confirm: string; more: ReactNode; said: string }
  onDone?(): void
}

/** To an older change, to the settings file, or away with it where the file says nothing. */
const WAYS = {
  change: { label: 'changes.back', title: 'changes.back.title', confirm: 'changes.back.now' },
  file: { label: 'changes.toFile', title: 'changes.toFile.title', confirm: 'changes.toFile.now' },
  nothing: { label: 'changes.toNothing', title: 'changes.toNothing.title', confirm: 'changes.toNothing.now' },
} as const

/** Back to the value of the change `to`, or with 0 to what the settings file says. */
export function GoBack({ to, words, onOpen, onClose, onDone, ...props }: GoBackProps) {
  const { area, setting, at, refresh } = props
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const sending = useSending(props)
  const name = nameInQuotes(texts, setting.name)
  const way = to > 0 ? WAYS.change : setting.file === null ? WAYS.nothing : WAYS.file
  return (
    <ReasonDialog
      label={words?.label ?? t(way.label)}
      title={words?.title ?? t(way.title, { name, number: String(to) })}
      confirm={words?.confirm ?? t(way.confirm)}
      offBecause={sending.offBecause}
      confirmLook="main"
      leave={t('changes.back.leave')}
      reasonLabel={t('changes.reason')}
      onOpen={() => {
        sending.open()
        onOpen?.()
      }}
      onClose={onClose}
      send={(reason) => sending.send((replaces) => client('settings.back', { params: { area, name: setting.name }, body: { to, replaces, reason, ...sending.knows() } }))}
      failed={sending.failed}
      refresh={refresh}
      at={at}
      hasArrived={sending.hasArrived}
      said={() => words?.said ?? sending.said()}
      onDone={onDone ?? refresh}
      // then the settings file says it, and there is nothing to go back from
      goesAway={to === 0}
    >
      {!words && <p className="text-label">{t('changes.back.more')}</p>}
      <Rules setting={setting} />
      {words ? (
        words.more
      ) : to === 0 ? (
        <div className="text-label">
          <p className="font-medium">{t(setting.file !== null ? 'changes.toFile.value' : isOneOfMany(setting.name) ? 'changes.toNothing.then' : 'changes.toFile.nothing')}</p>
          {setting.file !== null && <Value name={setting.name} value={setting.file} />}
        </div>
      ) : (
        <BesideNow key={setting.change?.number} area={area} number={to} />
      )}
    </ReasonDialog>
  )
}

function BesideNow({ area, number }: { area: string; number: number }) {
  const { t } = useTexts()
  const known = useAnswer('settings.get_change', { params: { area, number }, query: { beside: 'now' } })
  return (
    <div>
      <h3 className="mb-1 text-label font-medium">{t('changes.back.differences')}</h3>
      <KnownPart known={known} isSecond>
        {known.data && <Differences name={known.data.name} differences={known.data.differences} isCut={known.data.more} isAhead />}
      </KnownPart>
    </div>
  )
}
