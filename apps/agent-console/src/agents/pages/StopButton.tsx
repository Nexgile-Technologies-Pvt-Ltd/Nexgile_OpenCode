/**
 * The stop button. It stands beside the heading of every page about agents: one click, a reason, one confirmation. The Runtime sets the same
 * stop of the same person only once, so to press again after a failure does no harm.
 */
import { useId, useState } from 'react'
import { useConsole, useTexts, type Shown } from '../../state/console.tsx'
import type { Answer } from '../../api/client.ts'
import { type TextKey, withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import type { BeforeEndProps } from '../../runs/pages/BeforeEnd.tsx'
import { useWasSignedOut } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { ReasonDialog, type Failure } from '../../ui/ReasonDialog.tsx'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { canEnd, effectOf, stopCommand, type OpenStop, type StopTarget } from '../words.ts'
import { NO_END, PauseEnd } from './PauseEnd.tsx'

/** What the runs have done until now is only asked for when somebody is about to end them. */
const BEFORE_END = { path: 'runs/before-end', load: async () => (await withLateTexts(import('../../runs/pages/BeforeEnd.tsx'), 'runs.actions', 'runs.behind', 'undo')).BeforeEnd }
/** Whoever stops something does not wait long for an answer: there is a command on the server. */
const LONGEST_MS = 8000

export interface StopButtonProps {
  area: Pick<AreaOfMe, 'id' | 'features'>
  me: { id: string }
  /** What can be stopped from here. The first one is what the page is about. */
  targets: readonly [StopTarget, ...StopTarget[]]
  /** Said beside the first one: what else this stop holds. */
  note?: string
  stops: Shown<Answer<'stops.list'>>
  onStopped(): void
}

export function StopButton({ area, me, targets, note, stops, onStopped }: StopButtonProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const id = useId()
  const [chosen, setChosen] = useState(0)
  const [wanted, setForm] = useState<OpenStop['form']>('pause')
  const [mayAnswer, setMayAnswer] = useState(false)
  const target = targets[chosen] ?? targets[0]
  const form = canEnd(target) ? wanted : 'pause'
  const allowsReserve = target.covers === 'model' && mayAnswer
  const { timeZone } = useTimes(undefined, undefined)
  const [end, setEnd] = useState(NO_END)
  const [tried, setTried] = useState(0)
  const { until, isWrong } = form === 'pause' ? end : NO_END

  const send = (reason: string): Promise<unknown> => client('stops.set', { params: { area: area.id }, body: { covers: target.covers, id: target.id, form, allowsReserve, reason, until } }, { timeoutMs: LONGEST_MS })
  const hasArrived = (): boolean =>
    stops.data?.stops.some((stop) => stop.by === me.id && stop.covers === target.covers && stop.id === target.id && stop.form === form && stop.allowsReserve === allowsReserve && stop.until === until) ?? false

  return (
    <ReasonDialog
      label={t('agents.stop')}
      look="danger"
      title={t('agents.stop.title', { what: target.name })}
      confirm={t('agents.stop.now')}
      reasonLabel={t('agents.stop.reason')}
      isReady={() => {
        setTried(tried + 1)
        return !isWrong
      }}
      send={send}
      failed={(failure) => <NotStopped failure={failure} command={stopCommand(area.id, target, { form, allowsReserve, until, reason: failure.reason })} />}
      refresh={() => void stops.refresh()}
      at={stops.at}
      hasArrived={hasArrived}
      said={() => `${t(`agents.stop.held.${form}`, { what: target.name })}.`}
      onDone={() => {
        setEnd(NO_END)
        setTried(0)
        onStopped()
      }}
    >
      {targets.length > 1 && (
        <label className="block text-label">
          <span className="mb-1 block font-medium">{t('agents.stop.what')}</span>
          <select value={chosen} onChange={(event) => setChosen(Number(event.target.value))} className={FIELD}>
            {targets.map(({ covers, id: which, name }, index) => (
              <option key={`${covers} ${which}`} value={index}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      {canEnd(target) && (
        <fieldset className="text-label">
          <legend className="mb-1 font-medium">{t('agents.stop.form')}</legend>
          {(['pause', 'end'] as const).map((one) => (
            <label key={one} className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
              <input type="radio" name={`${id}-form`} checked={form === one} onChange={() => setForm(one)} />
              {t(`agents.stop.form.${one}`)}
            </label>
          ))}
        </fieldset>
      )}
      {form === 'pause' && <PauseEnd first={null} timeZone={timeZone} tried={tried} onChange={setEnd} />}
      {target.covers === 'model' && (
        <label className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
          <input type="checkbox" checked={mayAnswer} onChange={(event) => setMayAnswer(event.target.checked)} />
          {t('agents.stop.reserve')}
        </label>
      )}
      <div aria-live="polite" className="space-y-1 text-label">
        <p>{effectOf(texts, target, form)}</p>
        {form === 'end' && <OpenPage<BeforeEndProps> page={BEFORE_END} area={area} target={target} isQuiet />}
        {note !== undefined && chosen === 0 && <p>{note}</p>}
        <p>{t('agents.stop.atWork')}</p>
      </div>
    </ReasonDialog>
  )
}

/** Said loudly, because whoever pressed the button turns to something else. */
function NotStopped({ failure: { error, isHeard }, command }: { failure: Failure; command: string }) {
  const { t } = useTexts()
  const wasSignedOut = useWasSignedOut(error)
  // whether it was stopped, nobody knows until the Runtime answers. Then the dialog goes away, or this says that it was not
  const isUnsure = error === null && !isHeard
  const why = (): TextKey => {
    if (error === null) return isUnsure ? 'agents.stop.unsure.more' : 'agents.stop.failed.lost'
    if (error.code === 'not_signed_in') return wasSignedOut ? 'shell.error.wasSignedOut' : 'shell.error.notSignedIn'
    return error.code === 'forbidden' ? 'shell.error.forbidden' : 'agents.stop.failed.refused'
  }
  return (
    <div className="space-y-2 rounded-lg border-2 border-destructive bg-destructive-tint px-4 py-3">
      <p className="text-label-lg font-semibold">{t(isUnsure ? 'agents.stop.unsure' : 'agents.stop.failed')}</p>
      <p className="text-label">{t(why())}</p>
      {!wasSignedOut && error?.requestId && <p className="text-label wrap-anywhere text-secondary">{t('shell.error.number', { number: error.requestId })}</p>}
      <p className="text-label">{t('agents.stop.failed.server')}</p>
      <code className="block font-mono text-mono-ui wrap-anywhere whitespace-pre-wrap select-all">{command}</code>
    </div>
  )
}
