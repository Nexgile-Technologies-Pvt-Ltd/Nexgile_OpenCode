/** The workbench on which an agent works (TOL-4), as a try told it: how long it has worked, its last commands with the end of what they printed, and the files that it has handed out. */
import type { ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { TryStep, TryWorkbench } from '@nexgile/agent-spec/studio-link'
import { formatList, formatNumber } from '../../format'
import { Clock, stateWords } from './Computer'

type Act = TryWorkbench['acts'][number]
/** The two that are written as a shell shows them. */
const IS_COMMAND = new Set(['run', 'start_in_background'])
/** As a shell writes it, in every language. */
const PROMPT = '/work $ '
const ACT_WORDS: Readonly<Record<string, string>> = {
  look_at: 'studio.workbench.act.look_at', stop: 'studio.workbench.act.stop', read: 'studio.workbench.act.read', write: 'studio.workbench.act.write', change: 'studio.workbench.act.change', list: 'studio.workbench.act.list',
  find: 'studio.workbench.act.find', hand_out: 'studio.workbench.act.hand_out', bring_in: 'studio.workbench.act.bring_in', ask_for_package: 'studio.workbench.act.ask_for_package',
}
/** An end that needs a word. What is done, says what it printed. */
const END_WORDS: Readonly<Record<string, string>> = {
  failed: 'studio.workbench.end.failed', stopped: 'studio.workbench.end.stopped', gone: 'studio.workbench.end.gone', refused: 'studio.workbench.end.refused', runs: 'studio.workbench.end.runs', asks: 'studio.workbench.end.asks',
}
const endWords = (t: TFunction, { end, code }: Act): string | null =>
  (end === 'failed' || end === 'done') && code !== null && code !== 0 ? t('studio.workbench.end.code', { code }) : Object.hasOwn(END_WORDS, end) ? t(END_WORDS[end]!) : null
/** A newer Runtime can know more: then its own word stands there. */
const actWords = (t: TFunction, { does, on }: Act): string => (Object.hasOwn(ACT_WORDS, does) ? t(ACT_WORDS[does]!, { on: on ?? '…' }) : [does, on].filter(Boolean).join(' '))
const commandsOf = (t: TFunction, { commands, most }: TryWorkbench): string => t('studio.workbench.commands', { count: most, now: formatNumber(commands), most: formatNumber(most) })
const filesOf = (t: TFunction, { files }: TryWorkbench): string | null => (files.length > 0 ? t('studio.computer.files', { names: formatList(files.map(({ name }) => name)) }) : null)

/** The whole of it in one line, for the closed card of the step. */
export const workbenchLine = (t: TFunction, bench: TryWorkbench): string => [stateWords(t, bench), commandsOf(t, bench), filesOf(t, bench)].filter(Boolean).join(' · ')

/** `children`: what can be done with it, in front of the names of its files. Whatever a command printed is text here, and nothing else. */
export function WorkbenchBox({ step, title, children }: { step: Pick<TryStep, 'workbench'>; title: string; children?: ReactNode }) {
  const { t } = useTranslation()
  if (!step.workbench) return null
  const bench = step.workbench
  return (
    <section aria-label={`${title}: ${t('studio.workbench.shell')}`} className="flex min-w-0 max-w-2xl flex-col gap-3" data-workbench="">
      {/* the clock goes below the name where both have no room: beside it, a word of the name broke in its middle on a small phone */}
      <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1">
        <h4 dir="auto" className="min-w-0 grow basis-32 font-medium wrap-anywhere">{title}</h4>
        <Clock computer={bench} />
      </div>
      {/* dark in both looks, as the shell of a computer is */}
      <div role="group" aria-label={t('studio.workbench.shell')} dir="ltr" className="flex min-h-20 min-w-0 flex-col gap-1.5 rounded-lg bg-[#14191b] px-3 py-3 font-mono text-label-sm text-[#e6eceb]" data-shell="">
        {bench.acts.length === 0 && <p>{t('studio.workbench.nothing')}</p>}
        {bench.acts.map((act, nth) => {
          const end = endWords(t, act)
          return (
            <div key={nth} className="min-w-0" data-workbench-act={act.does}>
              {IS_COMMAND.has(act.does)
                ? <p className="whitespace-pre-wrap wrap-anywhere"><span aria-hidden="true" className="text-[#a3b3b0]">{PROMPT}</span>{act.on}</p>
                : <p className="text-[#a3b3b0] wrap-anywhere"># {actWords(t, act)}</p>}
              {act.lines.map((line, at) => <p key={at} className="ps-4 whitespace-pre-wrap wrap-anywhere" data-workbench-line="">{line}</p>)}
              {end !== null && <p className="ps-4 text-[#f4a893] wrap-anywhere" data-workbench-end={act.end}>{end}</p>}
            </div>
          )
        })}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {children}
        <p dir="auto" className="min-w-0 text-label-sm text-secondary wrap-anywhere" data-workbench-facts="">{[commandsOf(t, bench), filesOf(t, bench)].filter(Boolean).join(' · ')}</p>
      </div>
    </section>
  )
}
