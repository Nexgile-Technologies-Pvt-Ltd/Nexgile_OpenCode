/**
 * The toolbar of a creation's browser view (Open in browser), laid out as the Nexgile Coding
 * Agent's artifact viewer in a browser tab: on the left the type, the name and the version picker;
 * on the right Comment (with its ⌄ options), Edit, Export, and ⋯, whose panel holds View (the
 * creation's theme), Preview width, Versions (Compare with…, Restore) and Reload, then the
 * app's own extras (History, Checks, Permissions, Copy, Download, Open in chat, Favorite, Full
 * screen).
 */

import * as React from 'react'
import {
  ChevronDown,
  Copy,
  Download,
  History,
  ListChecks,
  Maximize2,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  PenLine,
  Pin,
  PinOff,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Upload,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
} from '@/components/ui/styled-dropdown'
import { cn } from '@/lib/utils'
import { PREVIEW_WIDTHS, type PreviewWidth } from './artifact-browser-model'

export type BrowserThemeChoice = 'follow' | 'light' | 'dark'
export type BrowserTab = 'preview' | 'history' | 'checks' | 'permissions'

export interface ArtifactBrowserToolbarProps {
  /** The type icon, the name (or its rename field) and the Preview / Code switch */
  title: React.ReactNode
  versions: {
    choices: { n: number; label: string; unreadable: boolean }[]
    viewing: number
    onPick: (n: number) => void
    disabled?: boolean
  }
  comments: {
    /** Comments can be written (creations on, the type allowed) */
    available: boolean
    active: boolean
    count: number
    listOpen: boolean
    disabled?: boolean
    onToggle: () => void
    onToggleList: () => void
    onWhole: () => void
  }
  edit: { available: boolean; onEdit: () => void }
  /** The Export menu's items (formats, Download, Send a copy…), or null when nothing can leave */
  exportItems: React.ReactNode | null
  theme: { value: BrowserThemeChoice; onChange: (value: BrowserThemeChoice) => void }
  width: { value: PreviewWidth; onChange: (value: PreviewWidth) => void; disabled?: boolean }
  compare: { choices: { n: number; label: string }[]; onCompare: (n: number) => void }
  restore: { state: 'latest' | 'read-only' | 'ready'; busy: boolean; onRestore: () => void }
  tab: { current: BrowserTab; permissions: boolean; onChange: (tab: BrowserTab) => void; disabled?: boolean }
  tools: {
    onCopy: () => void
    copyDisabled: boolean
    onDownload?: () => void
    onOpenInChat?: () => void
    pinned: boolean
    onTogglePin: () => void
    onFullscreen: () => void
  }
  onReload: () => void
}

const selectClass =
  'titlebar-no-drag h-7 min-w-0 rounded-md border border-default bg-background px-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'

const barButton =
  'titlebar-no-drag inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-label-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0'

export function ArtifactBrowserToolbar(props: ArtifactBrowserToolbarProps) {
  const { t } = useTranslation()
  const { title, versions, comments, edit, exportItems, theme, width, compare, restore, tab, tools, onReload } = props
  const [moreOpen, setMoreOpen] = React.useState(false)
  // A choice in the panel closes it, as a menu item would
  const choose = (run: () => void) => () => { run(); setMoreOpen(false) }

  return (
    <div
      data-panel-header=""
      role="toolbar"
      aria-label={t('artifacts.browser.toolbar')}
      className="flex h-12 shrink-0 items-center gap-2 px-3"
      data-testid="artifact-browser-toolbar"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {title}
        {versions.choices.length > 0 && (
          <select
            aria-label={t('artifacts.browser.versionShown')}
            title={t('artifacts.browser.versionShown')}
            className={cn(selectClass, 'max-w-[min(22rem,40vw)] truncate')}
            value={versions.viewing}
            disabled={versions.disabled}
            onChange={event => versions.onPick(Number(event.target.value))}
            data-testid="artifact-browser-version"
          >
            {versions.choices.map(choice => (
              <option key={choice.n} value={choice.n} disabled={choice.unreadable && choice.n !== versions.viewing}>
                {choice.label}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {comments.available && (
          <span className="titlebar-no-drag inline-flex items-center rounded-md border border-default" data-testid="artifact-browser-comment-split">
            <button
              type="button"
              aria-pressed={comments.active}
              disabled={comments.disabled}
              onClick={comments.onToggle}
              title={t('artifacts.browser.commentTitle')}
              className={cn(barButton, 'rounded-r-none', comments.active ? 'bg-foreground/8 text-foreground' : 'text-secondary hover:text-foreground hover:bg-foreground/5')}
              data-testid="artifact-browser-comment"
            >
              <MessageSquarePlus aria-hidden />
              {t('artifacts.browser.comment')}
              {comments.count > 0 && (
                <span className="rounded-full bg-accent px-1.5 text-[10px] font-semibold leading-4 text-background tabular-nums" data-testid="artifact-browser-comment-count">
                  {comments.count}
                </span>
              )}
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={t('artifacts.browser.commentOptions')}
                  title={t('artifacts.browser.commentOptions')}
                  disabled={comments.disabled}
                  className={cn(barButton, 'rounded-l-none border-l border-default px-1.5 text-secondary hover:bg-foreground/5 hover:text-foreground')}
                  data-testid="artifact-browser-comment-options"
                >
                  <ChevronDown aria-hidden />
                </button>
              </DropdownMenuTrigger>
              <StyledDropdownMenuContent align="end" className="min-w-56">
                <StyledDropdownMenuItem
                  role="menuitemcheckbox"
                  aria-checked={comments.active && comments.listOpen}
                  onSelect={comments.onToggleList}
                  data-testid="artifact-browser-show-all-comments"
                >
                  <MessageSquare />
                  <span className="flex-1">{t('artifacts.browser.showAllComments')}</span>
                  {comments.active && comments.listOpen && <span aria-hidden className="text-accent">✓</span>}
                </StyledDropdownMenuItem>
                <StyledDropdownMenuItem onSelect={comments.onWhole} data-testid="artifact-browser-comment-whole">
                  <MessageSquarePlus />
                  {t('artifacts.comments.whole')}
                </StyledDropdownMenuItem>
              </StyledDropdownMenuContent>
            </DropdownMenu>
          </span>
        )}

        {edit.available && (
          <button
            type="button"
            onClick={edit.onEdit}
            title={t('artifacts.browser.editTitle')}
            className={cn(barButton, 'text-secondary hover:bg-foreground/5 hover:text-foreground')}
            data-testid="artifact-edit"
          >
            <PenLine aria-hidden />
            {t('artifacts.edit.edit')}
          </button>
        )}

        {exportItems && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className={cn(barButton, 'bg-foreground text-background hover:bg-foreground/85')}
                title={t('artifacts.browser.exportTitle')}
                data-testid="artifact-export-menu"
              >
                <Upload aria-hidden />
                {t('artifacts.viewer.export')}
                <ChevronDown aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent align="end">{exportItems}</StyledDropdownMenuContent>
          </DropdownMenu>
        )}

        <Popover open={moreOpen} onOpenChange={setMoreOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={t('artifacts.browser.more')}
              title={t('artifacts.browser.moreTitle')}
              className={cn(barButton, 'px-1.5 text-secondary hover:bg-foreground/5 hover:text-foreground data-[state=open]:bg-foreground/8')}
              data-testid="artifact-browser-more"
            >
              <MoreHorizontal aria-hidden className="!size-4" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 p-2" data-testid="artifact-browser-more-panel" aria-label={t('artifacts.browser.more')}>
            <Section heading={t('artifacts.browser.view')}>
              <select
                aria-label={t('artifacts.browser.theme')}
                className={cn(selectClass, 'w-full')}
                value={theme.value}
                onChange={event => theme.onChange(event.target.value as BrowserThemeChoice)}
                data-testid="artifact-browser-theme"
              >
                <option value="follow">{t('artifacts.browser.themeFollow')}</option>
                <option value="light">{t('artifacts.browser.themeLight')}</option>
                <option value="dark">{t('artifacts.browser.themeDark')}</option>
              </select>
            </Section>

            <Section heading={t('artifacts.browser.width')}>
              {/* The section is the group named Preview width */}
              <div
                className="flex flex-wrap gap-1 rounded-md bg-foreground/5 p-1"
                data-testid="artifact-browser-widths"
              >
                {PREVIEW_WIDTHS.map(id => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={width.value === id}
                    disabled={width.disabled}
                    onClick={() => width.onChange(id)}
                    className={cn(
                      'h-7 rounded px-2.5 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
                      width.value === id ? 'bg-background font-medium text-foreground shadow-minimal' : 'text-secondary hover:text-foreground',
                    )}
                    data-width={id}
                  >
                    {t(`artifacts.browser.width_${id}`)}
                  </button>
                ))}
              </div>
            </Section>

            <Section heading={t('artifacts.browser.versions')}>
              <select
                aria-label={t('artifacts.browser.compare')}
                title={t('artifacts.browser.compare')}
                className={cn(selectClass, 'w-full')}
                value=""
                disabled={compare.choices.length === 0}
                onChange={event => {
                  const n = Number(event.target.value)
                  if (n >= 1) { compare.onCompare(n); setMoreOpen(false) }
                }}
                data-testid="artifact-browser-compare"
              >
                <option value="">{t('artifacts.browser.compareWith')}</option>
                {compare.choices.map(choice => (
                  <option key={choice.n} value={choice.n}>{choice.label}</option>
                ))}
              </select>
              <button
                type="button"
                disabled={restore.state !== 'ready' || restore.busy}
                onClick={choose(restore.onRestore)}
                title={restore.state === 'latest' ? t('artifacts.browser.restoreLatest') : restore.state === 'read-only' ? t('artifacts.browser.restoreReadOnly') : t('artifacts.browser.restoreHint')}
                className={cn(menuRow, 'mt-1')}
                data-testid="artifact-browser-restore"
              >
                <RotateCcw aria-hidden />
                {t('artifacts.browser.restore')}
              </button>
              <button
                type="button"
                aria-pressed={tab.current === 'history'}
                disabled={tab.disabled}
                onClick={choose(() => tab.onChange(tab.current === 'history' ? 'preview' : 'history'))}
                className={menuRow}
              >
                <History aria-hidden />
                {t('artifacts.history.tab')}
              </button>
            </Section>

            <Section>
              <button
                type="button"
                aria-pressed={tab.current === 'checks'}
                disabled={tab.disabled}
                onClick={choose(() => tab.onChange(tab.current === 'checks' ? 'preview' : 'checks'))}
                className={menuRow}
              >
                <ListChecks aria-hidden />
                {t('artifacts.viewer.checksTab')}
              </button>
              {tab.permissions && (
                <button
                  type="button"
                  aria-pressed={tab.current === 'permissions'}
                  disabled={tab.disabled}
                  onClick={choose(() => tab.onChange(tab.current === 'permissions' ? 'preview' : 'permissions'))}
                  className={menuRow}
                >
                  <ShieldCheck aria-hidden />
                  {t('artifacts.capabilities.tab')}
                </button>
              )}
              <button type="button" disabled={tools.copyDisabled} onClick={choose(tools.onCopy)} className={menuRow}>
                <Copy aria-hidden />
                {t('artifacts.viewer.copy')}
              </button>
              {tools.onDownload && (
                <button type="button" onClick={choose(tools.onDownload)} className={menuRow}>
                  <Download aria-hidden />
                  {t('artifacts.viewer.download')}
                </button>
              )}
              {tools.onOpenInChat && (
                <button type="button" onClick={choose(tools.onOpenInChat)} className={menuRow}>
                  <MessageSquare aria-hidden />
                  {t('artifacts.viewer.openInChat')}
                </button>
              )}
              <button type="button" aria-pressed={tools.pinned} onClick={choose(tools.onTogglePin)} className={menuRow}>
                {tools.pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
                {tools.pinned ? t('artifacts.viewer.unpin') : t('artifacts.viewer.pin')}
              </button>
              <button type="button" onClick={choose(tools.onFullscreen)} className={menuRow}>
                <Maximize2 aria-hidden />
                {t('artifacts.viewer.fullscreen')}
              </button>
            </Section>

            <div className="border-t border-subtle pt-2">
              <Button type="button" variant="ghost" className="h-8 w-full justify-center text-label-sm" onClick={choose(onReload)} data-testid="artifact-browser-reload">
                <RotateCw aria-hidden />
                {t('artifacts.browser.reload')}
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}

const menuRow =
  'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-label text-foreground outline-none hover:bg-fill-hover focus-visible:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:text-disabled aria-pressed:bg-foreground/8 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-secondary'

function Section({ heading, children }: { heading?: string; children: React.ReactNode }) {
  return (
    <div className="px-1 pb-2" role={heading ? 'group' : undefined} aria-label={heading}>
      {heading && <p className="mb-1.5 mt-1 text-[11px] font-semibold uppercase tracking-wide text-tertiary">{heading}</p>}
      <div className="flex flex-col gap-1">{children}</div>
    </div>
  )
}
