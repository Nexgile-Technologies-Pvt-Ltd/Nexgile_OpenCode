import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Circle, CodeXml, Ellipsis, GitBranch, Globe, Info, List, Share, SquareTerminal, X } from 'lucide-react'
import { TextWithSigns } from '@nexgile/ui/hidden-sign'
import { settingsPath } from '../../settings/registry'
import { ShellLink } from '../../shell/ShellLink'
import { TalkLink } from '../../talk/TalkLink'
import type { Thread } from './direct-chat'
import { agentsPath } from './agents-model'
import { takeFocus } from './take-focus'

const tools = [
  ['terminal', SquareTerminal], ['editor', CodeXml], ['git', GitBranch], ['browser', Globe],
] as const
type Panel = 'info' | 'details' | 'more' | 'copy' | typeof tools[number][0]

interface Props {
  slug: string
  thread?: Thread
  model?: string
  repository?: string
  busy: boolean
  mayConnect: boolean
  mayTalk: boolean
  onOpenWorkspace: () => Promise<void>
}

const LINK = 'flex items-center text-accent pointer-coarse:min-h-11'

export function DirectChatHeader({ slug, thread, model, repository, busy, mayConnect, mayTalk, onOpenWorkspace }: Props) {
  const { t } = useTranslation()
  const [panel, setPanel] = useState<Panel | null>(null)
  const [opening, setOpening] = useState(false)
  const [failed, setFailed] = useState(false)
  const [copied, setCopied] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  /** The button that opened the panel: it has the focus again when the panel closes. */
  const opener = useRef<HTMLButtonElement | null>(null)
  const title = thread?.turns[0]?.question.split('\n')[0] || t('cloud.cowork.newChat')
  const label = (key: Panel) => t(key === 'details' ? 'sessionDetails.title' : 'cloud.cowork.direct.' + key)
  const toggle = (key: Panel, button: HTMLButtonElement) => {
    setFailed(false)
    if (!panel) opener.current = button
    setPanel(previous => previous === key ? null : key)
  }
  const close = () => {
    // somebody who went on to write keeps their place
    if (root.current?.contains(document.activeElement)) opener.current?.focus()
    setPanel(null)
  }
  useEffect(() => { setPanel(null); setCopied(false) }, [thread?.id])
  useEffect(() => {
    if (!panel) return
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setPanel(null) }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [panel])
  const transcript = () => thread?.turns.map(turn => [turn.question, turn.answer].join('\n\n')).join('\n\n') ?? ''
  const copy = async (button: HTMLButtonElement) => {
    try {
      await navigator.clipboard.writeText(transcript())
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      opener.current = button
      setPanel('copy')
    }
  }
  const icon = (key: Panel, Icon: typeof Info) => (
    <button key={key} type="button" className="direct-action" aria-label={label(key)} title={label(key)}
      aria-expanded={panel === key} onClick={event => toggle(key, event.currentTarget)}><Icon /></button>
  )
  return <div ref={root} className="home-chat-heading relative z-10 shrink-0 !gap-1 !px-3">
    <Circle aria-hidden className="me-1 size-3.5 shrink-0 text-tertiary" />
    <h1 className="truncate text-label font-normal" title={title}><TextWithSigns text={title} /></h1>
    <span className="ms-2 hidden shrink-0 rounded-md bg-surface-sunken px-1.5 py-0.5 text-label-sm font-normal text-secondary md:inline">
      {t(repository ? 'cloud.cowork.direct.code' : 'cloud.cowork.direct.chat')}
    </span>
    {repository && <span className="hidden truncate text-label-sm font-normal text-secondary md:inline">{repository}</span>}
    <div className="ms-auto flex shrink-0 items-center gap-0.5">
      {mayTalk && <TalkLink slug={slug} className="direct-action" />}
      {icon('info', Info)}
      <button type="button" className="direct-action" disabled={!thread || busy} onClick={event => void copy(event.currentTarget)}
        aria-label={label('copy')} title={label('copy')}>{copied ? <Check className="text-accent" /> : <Share />}</button>
      {icon('details', List)}
      {icon('more', Ellipsis)}
      <div className="ms-1 hidden items-center gap-0.5 border-s border-border ps-1 sm:flex">
        {tools.map(([key, Icon]) => icon(key, Icon))}
      </div>
    </div>
    {panel && <section key={panel} ref={panel === 'copy' ? undefined : takeFocus} tabIndex={-1} role="dialog" aria-label={label(panel)} className="outline-none absolute end-2 top-full grid max-h-[55dvh] w-[min(21rem,95%)] gap-3 overflow-auto rounded-xl border border-border bg-background p-4 text-label font-normal shadow-elev-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">{label(panel)}</h3>
        <button type="button" className="direct-action" onClick={close} aria-label={t('common.close')}><X /></button>
      </div>
      {panel === 'more' ? <>
        <ShellLink className={LINK} href={agentsPath(slug)}>{t('cloud.agents.switcher.all')}</ShellLink>
        {mayConnect && <ShellLink className={LINK} href={settingsPath(slug, 'ai')}>{t('cloud.cowork.direct.models')}</ShellLink>}
        <div className="flex items-center gap-2 sm:hidden">{tools.map(([key, Icon]) => icon(key, Icon))}</div>
      </> : panel === 'copy' ? <textarea readOnly rows={5} autoFocus onFocus={e => e.target.select()} value={transcript()} />
        : panel === 'info' || panel === 'details' ? <>
          <p className="text-secondary">{t('cloud.cowork.direct.storage')}</p>
          {panel === 'details' && <>
            <span>{t('cloud.cowork.direct.turns', { total: thread?.turns.length ?? 0 })}</span>
            {model && <span>{model}</span>}
          </>}
        </> : <>
          <p className="text-secondary">{t('cloud.cowork.direct.tools')}</p>
          {failed && <p role="alert" className="text-destructive">{t('cloud.cowork.direct.unavailable')}</p>}
          <button type="button" disabled={busy || opening} className="rounded-lg bg-accent-solid px-3 py-2 text-on-accent disabled:opacity-50"
            onClick={async () => {
              setOpening(true)
              try { await onOpenWorkspace() } catch { setFailed(true) } finally { setOpening(false) }
            }}>{t(opening ? 'cloud.cowork.direct.preparing' : 'cloud.cowork.direct.openWorkspace')}</button>
        </>}
    </section>}
  </div>
}
