import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, SquareTerminal } from 'lucide-react'
import type { SkillCommandsRan } from '@nexgile/core'
import { cn } from '../../../lib/utils'
import { ROW_ICON_SLOT, SIZE_CONFIG, WORK_LOG_ROW, WORK_LOG_ROW_INTERACTIVE, WORK_LOG_ROW_WRAPPER } from './turn-classes'

/**
 * What a skill's or command's `!` commands did (SKL-07), as in the Coding Agent's
 * `SkillCommandsRanRow`: "Ran 2 commands for git-context", which opens to each command, its exit
 * code and its output (or why it did not run).
 */
export function SkillCommandsRanRow({ ran, className, style }: { ran: SkillCommandsRan; className?: string; style?: React.CSSProperties }) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const entries = ran.entries
  const done = entries.filter(entry => entry.notRun === undefined).length
  const name = ran.of === 'command' ? `/${ran.name}` : ran.name
  const title = done === entries.length
    ? t('chat.skillCommands.ran', { count: entries.length, name })
    : done === 0
      ? t('chat.skillCommands.ranNone', { count: entries.length, name })
      : t('chat.skillCommands.ranSome', { ran: done, count: entries.length, name })

  return (
    <div className={cn(WORK_LOG_ROW_WRAPPER, 'flex-col items-stretch', className)} style={style} data-testid="skill-commands-ran">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className={cn(WORK_LOG_ROW, WORK_LOG_ROW_INTERACTIVE)}
      >
        <span className={ROW_ICON_SLOT}>
          <SquareTerminal aria-hidden className={cn(SIZE_CONFIG.iconSize, 'text-tertiary')} />
        </span>
        <span className="min-w-0 flex-1 truncate text-left">{title}</span>
        {open
          ? <ChevronDown aria-hidden className="size-3.5 shrink-0 text-tertiary" />
          : <ChevronRight aria-hidden className="size-3.5 shrink-0 text-tertiary" />}
      </button>
      {open && (
        <div className="flex flex-col gap-2 pb-1 pl-7 pr-2">
          {entries.map((entry, index) => (
            <div key={index} className="flex min-w-0 flex-col gap-0.5" data-testid="skill-command-ran">
              <div className="flex min-w-0 flex-wrap items-baseline gap-2">
                <code className="whitespace-pre-wrap break-all font-mono text-mono-ui text-foreground">{entry.command}</code>
                <span className="text-label-sm text-tertiary" data-testid="skill-command-ran-status">
                  {entry.notRun !== undefined
                    ? t('chat.skillCommands.notRun', { reason: entry.notRun })
                    : entry.exitCode === 'timeout'
                      ? t('chat.skillCommands.timedOut')
                      : t('chat.skillCommands.exitCode', { code: entry.exitCode ?? '?' })}
                </span>
              </div>
              {entry.notRun === undefined && entry.output && (
                <pre className="m-0 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-[6px] border border-border/60 bg-foreground/[0.03] px-2 py-1 font-mono text-mono-ui text-foreground">
                  {entry.output}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
