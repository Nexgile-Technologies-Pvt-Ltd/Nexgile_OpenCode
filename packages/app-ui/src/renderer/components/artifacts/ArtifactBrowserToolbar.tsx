/**
 * The toolbar of a creation's browser view (Open in browser), laid out as the Nexgile Coding
 * Agent's artifact viewer in a browser tab, in its look (a 56px bar; 32px controls, 8px corners):
 * on the left the type in its tinted tile, the name and the version picker (a pill); on the right
 * Comment (with its open count, and its ⌄ options), Edit, Export (the one solid button), and ⋯,
 * whose panel holds View (the
 * creation's theme), Preview width, Versions (Compare with…, Restore) and Reload, then the
 * app's own extras (History, Checks, Permissions, Copy, Download, Open in chat, Favorite, Full
 * screen).
 */

import * as React from 'react'
import {
  ChevronDown,
  Copy,
  Download,
  FilePen,
  History,
  ListChecks,
  Maximize2,
  MessageSquare,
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
import { CommentSplit, type CommentSplitTestIds } from './ArtifactComments'

/** The browser view's own test ids for Comment and its ⌄ */
const BROWSER_COMMENT_SPLIT_IDS: CommentSplitTestIds = {
  toggle: 'artifact-browser-comment',
  count: 'artifact-browser-comment-count',
  options: 'artifact-browser-comment-options',
  showAll: 'artifact-browser-show-all-comments',
}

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
  }
  /** Edit in place (edit mode on and off), and Edit by hand (the editor) in ⋯ when the creation has one */
  edit: { available: boolean; active: boolean; onToggle: () => void; byHand?: () => void }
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
    /** Not for a viewer of a shared workspace */
    onTogglePin?: () => void
    onFullscreen: () => void
  }
  onReload: () => void
}

const selectClass =
  'titlebar-no-drag h-8 min-w-0 rounded-lg border border-[color:var(--border-control)] bg-background px-2 text-[0.8125rem] font-medium text-foreground outline-none transition-colors hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'

const barButton =
  'titlebar-no-drag inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[0.8125rem] font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0'

/** A plain bar button: the text's colour, a hover fill */
const plainButton = 'text-foreground hover:bg-fill-hover active:bg-fill-pressed'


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
      // At a phone's width the actions wrap under the name and version instead of covering them (WEB-09)
      className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-foreground/[0.1] bg-background py-2 pl-4 pr-3 [&_[data-testid=artifact-name]]:text-[0.9375rem] [&_[data-testid=artifact-name]]:font-semibold [&_[data-testid=artifact-name]]:tracking-[-0.01em]"
      data-testid="artifact-browser-toolbar"
    >
      <div className="flex min-w-[min(100%,15rem)] flex-1 items-center gap-2.5">
        {title}
        {versions.choices.length > 0 && (
          <select
            aria-label={t('artifacts.browser.versionShown')}
            title={t('artifacts.browser.versionShown')}
            className={cn(selectClass, 'h-7 max-w-[min(20rem,40vw)] truncate rounded-full px-3 text-[0.75rem] text-secondary')}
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

      <div className="flex shrink-0 items-center gap-1">
        {comments.available && (
          <CommentSplit
            active={comments.active}
            count={comments.count}
            listOpen={comments.listOpen}
            disabled={comments.disabled}
            onToggle={comments.onToggle}
            onToggleList={comments.onToggleList}
            ids={BROWSER_COMMENT_SPLIT_IDS}
          />
        )}

        {edit.available && (
          <button
            type="button"
            aria-pressed={edit.active}
            onClick={edit.onToggle}
            title={t('artifacts.browser.editTitle')}
            className={cn(barButton, edit.active ? 'bg-accent-tint text-accent hover:bg-accent-tint' : plainButton)}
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
                className={cn(barButton, 'pl-3.5 pr-2.5 bg-foreground text-background hover:opacity-90 data-[state=open]:opacity-90')}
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
              className={cn(barButton, 'w-8 justify-center px-0 data-[state=open]:bg-fill-pressed', plainButton)}
              data-testid="artifact-browser-more"
            >
              <MoreHorizontal aria-hidden className="!size-[18px]" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 rounded-[14px] p-1.5" data-testid="artifact-browser-more-panel" aria-label={t('artifacts.browser.more')}>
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
              {edit.byHand && (
                <button type="button" onClick={choose(edit.byHand)} className={menuRow} data-testid="artifact-edit-by-hand">
                  <FilePen aria-hidden />
                  {t('artifacts.edit.byHand')}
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
              {tools.onTogglePin && (
                <button type="button" aria-pressed={tools.pinned} onClick={choose(tools.onTogglePin)} className={menuRow}>
                  {tools.pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
                  {tools.pinned ? t('artifacts.viewer.unpin') : t('artifacts.viewer.pin')}
                </button>
              )}
              <button type="button" onClick={choose(tools.onFullscreen)} className={menuRow}>
                <Maximize2 aria-hidden />
                {t('artifacts.viewer.fullscreen')}
              </button>
            </Section>

            <div className="border-t border-foreground/[0.1] p-2">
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
    <div className="p-2 [&+&]:border-t [&+&]:border-foreground/[0.1]" role={heading ? 'group' : undefined} aria-label={heading}>
      {heading && <p className="mb-2 text-[0.6875rem] font-semibold uppercase tracking-[0.04em] text-tertiary">{heading}</p>}
      <div className="flex flex-col gap-1">{children}</div>
    </div>
  )
}
