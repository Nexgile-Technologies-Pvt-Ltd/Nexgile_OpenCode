/**
 * ActivityCardsOverlay - a tool call's Input and Output, opened from its row in the chat.
 *
 * Input: the parameters as a table of names and values (a value that is an object or a list shows
 * as a tree; long text folds), or the call as a command line when they are no object. Output: the
 * result in the form it came back as (document, code, terminal, JSON or text), with its exit code,
 * and Failed when the call failed. Each card's title bar has its icon, a count or status and copy
 * buttons. The cards start at the top of the overlay.
 */
import * as React from 'react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import JsonView from '@uiw/react-json-view'
import { vscodeTheme } from '@uiw/react-json-view/vscode'
import { githubLightTheme } from '@uiw/react-json-view/githubLight'
import { AlertTriangle, Check, ChevronDown, Copy, Layers, LogIn, LogOut, SquareTerminal } from 'lucide-react'
import { PreviewOverlay } from './PreviewOverlay'
import { ContentFrame } from './ContentFrame'
import { CopyButton } from './CopyButton'
import { ShikiCodeViewer } from '../code-viewer/ShikiCodeViewer'
import { TerminalOutput } from '../terminal/TerminalOutput'
import { Markdown, type FileOpenHandler } from '../markdown'
import { CodeBlock } from '../markdown/CodeBlock'
import { detectLanguage } from './GenericOverlay'
import { cn } from '../../lib/utils'
import type { OverlayCard, OverlayData } from '../../lib/tool-parsers'

export interface ActivityCardsOverlayProps {
  isOpen: boolean
  onClose: () => void
  cards: OverlayCard[]
  title: string
  theme?: 'light' | 'dark'
  onOpenUrl?: (url: string) => void
  onOpenFile?: FileOpenHandler
}

const craftAgentDarkTheme = {
  ...vscodeTheme,
  '--w-rjv-font-family': 'var(--font-mono, ui-monospace, monospace)',
  '--w-rjv-background-color': 'transparent',
}

const craftAgentLightTheme = {
  ...githubLightTheme,
  '--w-rjv-font-family': 'var(--font-mono, ui-monospace, monospace)',
  '--w-rjv-background-color': 'transparent',
}

type JsonTheme = typeof craftAgentLightTheme

/** What tool-parsers shows when a call returned nothing */
const NO_OUTPUT = 'No output captured for this tool call.'

/** Text past this many lines or characters folds, with "Show all" */
const FOLD_LINES = 12
const FOLD_CHARS = 1200

function deepParseJson(value: unknown): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        return deepParseJson(JSON.parse(trimmed))
      } catch {
        return value
      }
    }
    return value
  }
  if (Array.isArray(value)) return value.map(deepParseJson)
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) result[k] = deepParseJson(v)
    return result
  }
  return value
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** The text a card's copy button copies */
function copyText(data: OverlayData): string {
  switch (data.type) {
    case 'json': return data.rawContent
    case 'terminal': return data.output
    default: return data.content
  }
}

/** A small uppercase label over a part of a card */
function SectionLabel({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-2.5 flex items-center gap-2">
      <span className="text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-tertiary">{children}</span>
      {aside}
    </div>
  )
}

/** A count or a status beside a card's title */
function Chip({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'success' | 'danger' }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 text-[0.6875rem] font-medium',
        tone === 'danger' ? 'bg-destructive-tint text-destructive' : tone === 'success' ? 'bg-success-tint text-success' : 'bg-foreground/[0.06] text-secondary',
      )}
    >
      {children}
    </span>
  )
}

/** The call as a command line: a prompt, the command, and copy */
function CommandLine({ command }: { command: string }) {
  return (
    <div className="group flex items-start gap-3 rounded-lg bg-foreground/[0.035] py-2.5 pl-4 pr-2 ring-1 ring-inset ring-foreground/[0.07]">
      <span className="select-none font-mono text-[0.8125rem] font-semibold leading-6 text-accent" aria-hidden="true">$</span>
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-pre py-px font-mono text-[0.8125rem] leading-6 text-foreground">{command}</code>
      <CopyButton content={command} className="opacity-50 transition-opacity group-hover:opacity-100 focus-visible:opacity-100" />
    </div>
  )
}

/** Copies the call as a command line */
function CopyCommandButton({ command }: { command: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard.writeText(command).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }).catch(() => {})
  }
  return (
    <button
      type="button"
      onClick={copy}
      className={cn(
        'flex size-7 shrink-0 items-center justify-center rounded-[6px] transition-colors select-none',
        copied ? 'text-success' : 'text-muted-foreground hover:bg-foreground/5 hover:text-foreground',
        'focus:outline-none focus-visible:ring-1 focus-visible:ring-ring',
      )}
      title={copied ? t('common.copied') : t('terminal.copyCommand')}
      aria-label={copied ? t('common.copied') : t('terminal.copyCommand')}
    >
      {copied ? <Check className="size-3.5" /> : <SquareTerminal className="size-3.5" />}
    </button>
  )
}

/** Beside the Output title: Failed, and a command's exit code */
function OutputStatus({ error, exitCode }: { error: boolean; exitCode?: number }) {
  const { t } = useTranslation()
  const failed = error || (exitCode !== undefined && exitCode !== 0)
  if (!failed && exitCode === undefined) return null
  return (
    <Chip tone={failed ? 'danger' : 'success'}>
      {failed && <AlertTriangle className="size-3" aria-hidden="true" />}
      {failed && t('activity.failed')}
      {failed && exitCode !== undefined && <span aria-hidden="true">·</span>}
      {exitCode !== undefined && t('activity.exitCode', { code: exitCode })}
    </Chip>
  )
}

/** Text in monospace that folds past a dozen lines, with "Show all" */
function FoldingText({ text }: { text: string }) {
  const { t } = useTranslation()
  const lines = text.split('\n').length
  const long = lines > FOLD_LINES || text.length > FOLD_CHARS
  const [open, setOpen] = useState(false)
  const folded = long && !open
  return (
    <div>
      <div
        className={cn('whitespace-pre-wrap break-words font-mono text-[0.8125rem] leading-6 text-foreground', folded && 'max-h-72 overflow-hidden')}
        style={folded ? { maskImage: 'linear-gradient(to bottom, black 75%, transparent)', WebkitMaskImage: 'linear-gradient(to bottom, black 75%, transparent)' } : undefined}
      >
        {text}
      </div>
      {long && (
        <button
          type="button"
          onClick={() => setOpen(o => !o)}
          aria-expanded={open}
          className="-ml-1.5 mt-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[0.75rem] font-medium text-accent hover:bg-fill-hover"
        >
          <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} aria-hidden="true" />
          {open ? t('activity.showLess') : t('activity.showAllLines', { count: lines })}
        </button>
      )}
    </div>
  )
}

/** An object or a list as a tree, with a copy button on each node */
function JsonTree({ value, theme }: { value: object; theme: JsonTheme }) {
  return (
    <JsonView value={value} style={theme} collapsed={3} enableClipboard displayDataTypes={false} shortenTextAfterLength={120}>
      <JsonView.Copied
        render={(props) => {
          const isCopied = (props as Record<string, unknown>)['data-copied']
          return isCopied ? (
            <Check className="ml-1.5 inline-flex cursor-pointer text-success" size={10} onClick={props.onClick} />
          ) : (
            <Copy className="ml-1.5 inline-flex cursor-pointer text-tertiary hover:text-foreground" size={10} onClick={props.onClick} />
          )
        }}
      />
    </JsonView>
  )
}

/** One parameter's value, styled by its kind */
function ParamValue({ value, theme }: { value: unknown; theme: JsonTheme }) {
  const mono = 'font-mono text-[0.8125rem] leading-6'
  if (value === null || value === undefined) return <span className={cn(mono, 'italic text-tertiary')}>{String(value)}</span>
  if (typeof value === 'boolean') return <span className={cn(mono, 'text-accent')}>{String(value)}</span>
  if (typeof value === 'number') return <span className={cn(mono, 'text-info')}>{value}</span>
  if (typeof value === 'string') return value === '' ? <span className={cn(mono, 'text-tertiary')}>""</span> : <FoldingText text={value} />
  return <div className="py-0.5"><JsonTree value={value as object} theme={theme} /></div>
}

/** Parameters as a table: names on the left, values on the right */
function ParamsTable({ params, theme }: { params: Record<string, unknown>; theme: JsonTheme }) {
  return (
    <dl className="divide-y divide-foreground/[0.06] overflow-hidden rounded-lg ring-1 ring-inset ring-foreground/[0.08]">
      {Object.entries(params).map(([key, value]) => (
        <div key={key} className="grid grid-cols-[minmax(7rem,13rem)_minmax(0,1fr)] max-sm:grid-cols-1">
          <dt
            className="truncate border-r border-foreground/[0.06] bg-foreground/[0.025] px-4 py-2.5 font-mono text-[0.78125rem] leading-6 text-secondary max-sm:border-r-0 max-sm:pb-0"
            title={key}
          >
            {key}
          </dt>
          <dd className="min-w-0 px-4 py-2.5">
            <ParamValue value={value} theme={theme} />
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function ActivityCardsOverlay({
  isOpen,
  onClose,
  cards,
  title,
  theme = 'light',
  onOpenUrl,
  onOpenFile,
}: ActivityCardsOverlayProps) {
  const { t } = useTranslation()
  const jsonTheme = useMemo(() => (theme === 'dark' ? craftAgentDarkTheme : craftAgentLightTheme), [theme])

  const renderInput = (card: OverlayCard) => {
    const data = card.data
    const params = data.type === 'json' ? deepParseJson(data.data) : undefined
    const fields = isPlainObject(params) ? Object.keys(params).length : 0
    return (
      <ContentFrame
        title={card.label}
        icon={LogIn}
        minHeight={0}
        meta={fields > 0 ? <Chip>{t('activity.fieldCount', { count: fields })}</Chip> : undefined}
        actions={(
          <>
            {card.commandPreview && <CopyCommandButton command={card.commandPreview} />}
            <CopyButton content={copyText(data)} title={t('common.copyJson')} />
          </>
        )}
      >
        <div className="p-5">
          {isPlainObject(params) ? (
            <ParamsTable params={params} theme={jsonTheme} />
          ) : (
            <div className="space-y-5">
              {card.commandPreview && (
                <section>
                  <SectionLabel>{t('activity.command')}</SectionLabel>
                  <CommandLine command={card.commandPreview} />
                </section>
              )}
              <section>
                <SectionLabel>{t('activity.inputParams')}</SectionLabel>
                {params !== undefined && typeof params === 'object' && params !== null ? (
                  <div className="rounded-lg p-4 ring-1 ring-inset ring-foreground/[0.08]"><JsonTree value={params} theme={jsonTheme} /></div>
                ) : (
                  <div className="rounded-lg p-4 ring-1 ring-inset ring-foreground/[0.08]">
                    <FoldingText text={data.type === 'json' ? data.rawContent : copyText(data)} />
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </ContentFrame>
    )
  }

  const renderOutputBody = (data: OverlayData) => {
    if (data.type === 'json') {
      return <div className="p-5"><JsonTree value={deepParseJson(data.data) as object} theme={jsonTheme} /></div>
    }
    if (data.type === 'code') {
      return <ShikiCodeViewer code={data.content} filePath={data.filePath} language={undefined} startLine={data.startLine} theme={theme} />
    }
    if (data.type === 'terminal') {
      return (
        <TerminalOutput
          command={data.command}
          output={data.output}
          exitCode={data.exitCode}
          toolType={data.toolType}
          description={data.description}
          theme={theme}
          bare
        />
      )
    }
    if (data.content.trim() === NO_OUTPUT) {
      return <p className="px-5 py-10 text-center text-[0.8125rem] text-tertiary">{data.content}</p>
    }
    if (data.type === 'document' || detectLanguage(data.content) === 'markdown') {
      return (
        <div className="px-6 py-5 max-sm:px-5">
          <div className="max-w-[920px] text-sm leading-relaxed">
            <Markdown mode="minimal" onUrlClick={onOpenUrl} onFileClick={onOpenFile} hideFirstMermaidExpand={false}>
              {data.content}
            </Markdown>
          </div>
        </div>
      )
    }
    return (
      <div className="p-5">
        <CodeBlock code={data.content} language={detectLanguage(data.content)} mode="minimal" forcedTheme={theme} />
      </div>
    )
  }

  const renderOutput = (card: OverlayCard) => {
    const data = card.data
    const error = data.error?.trim()
    // The error said apart when the output does not already say it
    const showError = !!error && !copyText(data).includes(error)
    return (
      <ContentFrame
        title={card.label}
        icon={LogOut}
        minHeight={0}
        meta={<OutputStatus error={!!error} exitCode={data.type === 'terminal' ? data.exitCode : undefined} />}
        actions={copyText(data).trim() && copyText(data).trim() !== NO_OUTPUT ? <CopyButton content={copyText(data)} /> : undefined}
      >
        {showError && (
          <div role="alert" className="mx-5 mt-5 flex items-start gap-2.5 rounded-lg bg-destructive-tint px-4 py-3 text-[0.8125rem] leading-5 text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 whitespace-pre-wrap break-words">{error}</span>
          </div>
        )}
        {renderOutputBody(data)}
      </ContentFrame>
    )
  }

  return (
    <PreviewOverlay
      isOpen={isOpen}
      onClose={onClose}
      theme={theme}
      typeBadge={{ icon: Layers, label: 'Activity', variant: 'blue' }}
      title={title}
      className="bg-foreground-3"
      align="top"
    >
      <div className="w-full space-y-4 py-1">
        {cards.map((card) => (
          <div key={card.id}>
            {card.id === 'input' ? renderInput(card) : renderOutput(card)}
          </div>
        ))}
      </div>
    </PreviewOverlay>
  )
}
