/** The shell of a workbench (TOL-4) as it stands on a screen: the last commands with the end of what they printed, and the one that is at work now. It is dark in both themes. */
import { type ReactNode, useLayoutEffect, useRef } from 'react'
import { useNow, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { clockOf } from '../lengths.ts'
import { lastLines, saysMore, type Workbench, type WorkbenchAct } from '../workbench.ts'

/** So many acts stand in it. All of them stand in the list below. */
const SHOWN = 20
const DIM = 'text-[#a3b3b0]'
const BAD = 'text-[#f4a893]'

export interface ShellProps {
  title: string
  /** The newest first. */
  acts: readonly WorkbenchAct[]
  running: Workbench['running']
  /** It waits for the next command, and this is the folder in which that begins. */
  isOpen: boolean
  place: string
}

export function Shell({ title, acts, running, isOpen, place }: ShellProps) {
  const { t } = useTexts()
  const now = useNow(1000)
  const box = useRef<HTMLDivElement>(null)
  /** Whoever reads further up is not pulled down by the next line. */
  const isAtEnd = useRef(true)
  const shown = acts.slice(0, SHOWN).toReversed()
  const last = shown.at(-1)
  useLayoutEffect(() => {
    if (isAtEnd.current && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [last?.number, running])
  const isWaiting = isOpen && !running.some(({ isInBackground }) => !isInBackground)
  return (
    <div
      ref={box} role="region" aria-label={t('workbenches.terminal', { step: t('runs.quoted', { text: visible(title) }) })} tabIndex={0} data-shell
      onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => (isAtEnd.current = scrollHeight - scrollTop - clientHeight < 24)}
      className="max-h-112 min-h-40 overflow-y-auto rounded-lg bg-[#14191b] px-4 py-3 font-mono text-mono-ui leading-relaxed text-[#e6eceb] [font-variant-ligatures:none] print:max-h-none print:border print:text-foreground print:**:text-foreground"
    >
      {shown.length === 0 && running.length === 0 ? <p className={DIM}>{t('workbenches.terminal.empty')}</p> : (
        <ol className="space-y-1">
          {shown.map((act) => <li key={act.number} data-line={act.act}><Line act={act} /></li>)}
          {running.map(({ number, command, folder, by, isInBackground, since, output }) => (
            <li key={`${number} ${since}`} data-running>
              <Prompt folder={folder} by={by?.name ?? null}>{command}</Prompt>
              <Printed text={output} />
              <p className={`pl-[2ch] ${DIM}`}>{t(isInBackground ? 'workbenches.running.background' : 'workbenches.running', { clock: clockOf(Math.max(0, now - Date.parse(since))) })}</p>
            </li>
          ))}
        </ol>
      )}
      {isWaiting && <p aria-hidden className="mt-1"><span className={DIM}>{visible(place)} $ </span><span className="inline-block h-[1.1em] w-[1ch] bg-[#7fd6c2] align-text-bottom forced-colors:bg-[CanvasText] motion-safe:animate-pulse" /></p>}
    </div>
  )
}

function Prompt({ folder, by, children }: { folder: string | null; by: string | null; children: string }) {
  const { t } = useTexts()
  return (
    <p className="whitespace-pre-wrap wrap-anywhere">
      <span className={DIM}>{visible(folder ?? '/work')} $ </span>
      {visible(children)}
      {by !== null && <span className={DIM}>{`  # ${t('workbenches.by', { who: visible(by) })}`}</span>}
    </p>
  )
}

/** The end of an output, a little to the right of its command. */
function Printed({ text }: { text: string | null }) {
  const { t } = useTexts()
  if (text === null || text.trim() === '') return null
  const { text: shown, before } = lastLines(text)
  return (
    <div className="pl-[2ch]">
      {before > 0 && <p className={DIM}>{t('workbenches.lines', { count: before })}</p>}
      <p className="whitespace-pre-wrap wrap-anywhere">{visible(shown)}</p>
    </div>
  )
}

const note = (text: string, tone = DIM): ReactNode => <p className={`pl-[2ch] break-words ${tone}`}>{text}</p>

function Line({ act: { does, on, folder, by, end, code, says: said, output, refused } }: { act: WorkbenchAct }) {
  const { t } = useTexts()
  const says = saysMore({ says: said })
  const isCommand = does === 'run' || does === 'start'
  // what is refused has its reason in the next line
  const why = end === 'done' || end === 'asks' ? null : end === 'failed' && code !== null ? t('workbenches.end.code', { code }) : t(`workbenches.end.${end}`)
  return (
    <>
      {isCommand ? <Prompt folder={folder} by={by?.name ?? null}>{on ?? ''}</Prompt> : <p className={`wrap-anywhere ${DIM}`}># {t(`workbenches.act.${does}`, { on: visible(on ?? '') })}</p>}
      {isCommand && <Printed text={output} />}
      {refused.map(({ what, why }, nth) => <p key={nth} className={`pl-[2ch] wrap-anywhere ${BAD}`}>{t('workbenches.refused', { what: visible(what) })}. {visible(why)}</p>)}
      {why && note(says && end !== 'runs' && refused.length === 0 ? `${why}. ${visible(says)}` : why, end === 'refused' || end === 'gone' ? BAD : DIM)}
    </>
  )
}
