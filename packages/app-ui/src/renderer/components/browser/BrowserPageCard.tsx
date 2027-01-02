/**
 * BrowserPageCard — the page's dialog, file chooser or field picker, as a card above the page in
 * the Browser panel (BRW-11).
 *
 * The browser's own dialogs and pickers are windows nobody sees here (and the agent cannot see
 * them at all), so the page preload hands them to the main process and the panel asks instead:
 *
 * - Dialog (alert, confirm, prompt, "Leave this page?"): the page waits for it. Whoever drives the
 *   session answers: the user in their own browsing, after Take over, or once the agent let go;
 *   otherwise the card says the agent answers it and offers Take over.
 * - Print: nothing prints; Save as PDF saves the page as it would print.
 * - File chooser: From workspace… (the project's files, searchable), Browse… (the system's file
 *   dialog, starting in the project folder; in the web app a file of the person's computer, see
 *   `page-file-browse.ts`) and Cancel.
 * - Field picker: a searchable list for a select, a calendar for a date, week or month, time
 *   columns, a calendar and time for date and time, swatches and a hex code for a colour.
 *
 * As a browser's own dialog or list does, a card takes the keyboard when it opens and gives it back to the page when it
 * closes (`page-card-keys.ts`); a date or time stays with its field, where it can be typed. The page's words are drawn as text, never as markup.
 */

import { matchesSearchQuery } from '@nexgile/shared/search'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, File as FileIcon, FolderUp, Printer, Upload } from 'lucide-react'
import { hostShowsSavedFiles } from '@/host'
import { cn } from '@/lib/utils'
import { cardMayTakeFocus, nextDay, nextMonth, nextOption, optionByLetter } from './page-card-keys'
import { browseForPage } from './page-file-browse'
import {
  BROWSER_FILE_CHOOSER_MAX_FILES,
  BROWSER_PAGE_PROMPT_CHARS,
  addMonths,
  browserPageCardSite,
  dateAllowed,
  dateTimeAllowed,
  dateTimeDayAllowed,
  fileMatchesAccept,
  formatDate,
  formatDateTime,
  formatMonth,
  formatTime,
  formatWeek,
  isoWeekOf,
  monthAllowed,
  monthGrid,
  mondayOfWeek,
  normalizeColor,
  nowTime,
  parseDate,
  parseDateTime,
  parseMonth,
  parseTime,
  parseWeek,
  sameDate,
  timeAllowed,
  timeColumns,
  today,
  weekAllowed,
  type BrowserFieldPickerCard,
  type BrowserFileChooserCard,
  type BrowserPageCard as PageCard,
  type BrowserPageCardAnswer,
  type BrowserPageDialogCard,
  type BrowserPagePrintCard,
  type CivilDate,
  type CivilTime,
  type YearMonth,
} from '@nexgile/shared/protocol'

/** File names listed on the card, at most; the rest are counted. */
export const FILE_CARD_NAMES = 3

export interface BrowserPageCardProps {
  card: PageCard
  /** The user may answer a dialog: their own browsing, after Take over, or the agent let go. */
  canAnswer: boolean
  /** The chat's project folder: From workspace lists it, Browse… starts there. */
  projectFolder?: string
  onAnswer: (answer: BrowserPageCardAnswer) => Promise<{ ok: boolean } | void> | void
  /** Take over, offered while the agent answers a dialog. */
  onTakeOver?: () => void
}

const BUTTON = 'flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground disabled:pointer-events-none disabled:text-disabled'
const PRIMARY = 'state-overlay flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-accent-solid px-3 font-medium text-on-accent disabled:opacity-50'

/** The part of a card that has the keyboard when the card opens. */
const FIRST = '[data-card-first]'

export function BrowserPageCard(props: BrowserPageCardProps) {
  const { card } = props
  const { t } = useTranslation()
  const ref = React.useRef<HTMLDivElement>(null)
  // A dialog that is the agent's to answer takes nothing from the person, and a date or time is typed in its field
  const takesFocus = card.type === 'dialog' ? props.canAnswer : card.type !== 'field' || card.kind === 'select' || card.kind === 'color'
  React.useLayoutEffect(() => {
    const element = ref.current
    const before = document.activeElement
    if (!element) return
    if (takesFocus && cardMayTakeFocus(before, element.closest('[data-browser-panel]'))) {
      const first = element.querySelector<HTMLElement>(FIRST)
      first?.focus()
      if (first instanceof HTMLInputElement) first.select()
    }
    // A calendar takes nothing when it opens, but was perhaps used with the keyboard meanwhile
    return () => {
      if (element.contains(document.activeElement) && before instanceof HTMLElement && before.isConnected) before.focus()
    }
  }, [card.id, takesFocus])
  const label = card.type === 'dialog' ? t('browser.pageCard.dialogRegion')
    : card.type === 'print' ? t('browser.pageCard.printRegion')
      : card.type === 'file' ? t('browser.pageCard.fileRegion')
        : t('browser.pageCard.fieldRegion')
  return (
    <div
      ref={ref}
      role="region"
      aria-label={label}
      data-browser-page-card={card.type}
      className="flex max-h-[60%] shrink-0 flex-col gap-2 overflow-y-auto border-b border-subtle bg-background-elevated px-3 py-2.5 text-[0.8125rem] shadow-elev-1"
    >
      {card.type === 'dialog' && <DialogCard key={card.id} {...props} card={card} />}
      {card.type === 'print' && <PrintCard key={card.id} {...props} card={card} />}
      {card.type === 'file' && <FileChooserCard key={card.id} {...props} card={card} />}
      {card.type === 'field' && <FieldPickerCard key={card.id} {...props} card={card} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

function DialogCard({ card, canAnswer, onAnswer, onTakeOver }: BrowserPageCardProps & { card: BrowserPageDialogCard }) {
  const { t } = useTranslation()
  const [text, setText] = React.useState(card.defaultValue ?? '')
  const [sent, setSent] = React.useState(false)
  const site = browserPageCardSite(card.origin)
  const leave = card.kind === 'beforeunload'

  // An answer that went nowhere (the agent answered first) frees the buttons again
  React.useEffect(() => {
    if (!sent) return
    const timer = setTimeout(() => setSent(false), 5_000)
    return () => clearTimeout(timer)
  }, [sent])

  const answer = (accept: boolean) => {
    if (!canAnswer || sent) return
    setSent(true)
    void onAnswer({ type: 'dialog', id: card.id, accept, ...(card.kind === 'prompt' && accept ? { promptText: text } : {}) })
  }
  const disabled = !canAnswer || sent

  return (
    <form
      role="alertdialog"
      aria-labelledby={`${card.id}-title`}
      aria-describedby={`${card.id}-message`}
      data-kind={card.kind}
      className="flex flex-col gap-2"
      onSubmit={(e) => { e.preventDefault(); answer(true) }}
      onKeyDown={(e) => {
        // The browser's Escape: an alert's only answer, otherwise Cancel
        if (e.key === 'Escape') { e.preventDefault(); answer(card.kind === 'alert') }
      }}
    >
      <div id={`${card.id}-title`} className="font-medium text-foreground">
        {leave ? t('browser.pageCard.leaveTitle') : site ? t('browser.pageCard.says', { site }) : t('browser.pageCard.pageSays')}
      </div>
      <div id={`${card.id}-message`} className="whitespace-pre-wrap break-words text-foreground" data-page-dialog-message="">
        {leave ? t('browser.pageCard.leaveMessage') : card.message}
      </div>
      {card.kind === 'prompt' && (
        <input
          data-card-first=""
          type="text"
          value={text}
          maxLength={BROWSER_PAGE_PROMPT_CHARS}
          disabled={disabled}
          aria-label={t('browser.pageCard.answerLabel')}
          onChange={(e) => setText(e.target.value)}
          className="h-8 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-foreground outline-none focus-visible:ring-1 focus-visible:ring-accent"
        />
      )}
      {!canAnswer && (
        <div className="flex items-center gap-2 text-secondary">
          <span className="min-w-0 flex-1">{t('browser.pageCard.agentAnswers')}</span>
          {onTakeOver && (
            <button type="button" className={BUTTON} onClick={onTakeOver}>{t('browser.pageCard.takeOver')}</button>
          )}
        </div>
      )}
      <div className="flex items-center justify-end gap-2">
        {card.kind !== 'alert' && (
          <button type="button" className={BUTTON} disabled={disabled} onClick={() => answer(false)}>
            {leave ? t('browser.pageCard.stay') : t('common.cancel')}
          </button>
        )}
        <button data-card-first={card.kind === 'prompt' ? undefined : ''} type="submit" className={PRIMARY} disabled={disabled}>
          {leave ? t('browser.pageCard.leave') : t('browser.pageCard.ok')}
        </button>
      </div>
    </form>
  )
}

function PrintCard({ card, onAnswer }: BrowserPageCardProps & { card: BrowserPagePrintCard }) {
  const { t } = useTranslation()
  const site = browserPageCardSite(card.origin)
  const [saving, setSaving] = React.useState(false)
  return (
    <div
      role="dialog"
      aria-labelledby={`${card.id}-title`}
      className="flex items-start gap-2.5"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); void onAnswer({ type: 'print', id: card.id, action: 'close' }) } }}
    >
      <Printer className="mt-0.5 size-4 shrink-0 text-secondary" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div id={`${card.id}-title`} className="font-medium text-foreground">
          {site ? t('browser.pageCard.printTitle', { site }) : t('browser.pageCard.printTitlePage')}
        </div>
        <div className="text-secondary">{t('browser.pageCard.printHint')}</div>
      </div>
      <button type="button" className={BUTTON} onClick={() => { void onAnswer({ type: 'print', id: card.id, action: 'close' }) }}>
        {t('common.close')}
      </button>
      <button
        type="button"
        data-card-first=""
        className={PRIMARY}
        disabled={saving}
        onClick={() => {
          setSaving(true)
          void Promise.resolve(onAnswer({ type: 'print', id: card.id, action: 'save-pdf' })).finally(() => setSaving(false))
        }}
      >
        {t('browser.pageCard.savePdf')}
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// File chooser
// ---------------------------------------------------------------------------

interface WorkspaceFile { name: string; path: string; relativePath: string }

function FileChooserCard({ card, projectFolder, onAnswer }: BrowserPageCardProps & { card: BrowserFileChooserCard }) {
  const { t } = useTranslation()
  const site = browserPageCardSite(card.origin)
  const kind = card.directory ? 'folder' : card.multiple ? 'files' : 'file'
  const [picking, setPicking] = React.useState<'dialog' | null>(null)
  const [listOpen, setListOpen] = React.useState(false)
  // The browser of a cloud workspace gives a page files, never a folder
  const ownComputer = hostShowsSavedFiles()
  const mayBrowse = ownComputer || !card.directory

  const shown = card.current.slice(0, FILE_CARD_NAMES)
  const more = card.current.length - shown.length

  const browse = async () => {
    setPicking('dialog')
    try {
      await browseForPage(card, { ownComputer, projectFolder, onAnswer, pickFiles: options => window.electronAPI.openFileDialog(options) })
    } finally {
      setPicking(null)
    }
  }

  return (
    <div
      role="dialog"
      aria-labelledby={`${card.id}-title`}
      data-kind={kind}
      className="flex flex-col gap-1.5"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); void onAnswer({ type: 'file', id: card.id, action: 'cancel' }) } }}
    >
      <div className="flex items-center gap-2">
        {card.directory ? <FolderUp className="size-4 shrink-0 text-secondary" aria-hidden="true" /> : <Upload className="size-4 shrink-0 text-secondary" aria-hidden="true" />}
        <div id={`${card.id}-title`} className="font-medium text-foreground">
          {site ? t(`browser.pageCard.asks_${kind}`, { site }) : t(`browser.pageCard.pageAsks_${kind}`)}
        </div>
      </div>
      {card.label && <div className="text-foreground">{t('browser.pageCard.forField', { field: card.label })}</div>}
      {card.accept.length > 0 && <div className="text-secondary">{t('browser.pageCard.accepts', { kinds: card.accept.join(', ') })}</div>}
      {card.directory && <div className="text-secondary">{t('browser.pageCard.folderHint')}</div>}
      {card.multiple && !card.directory && <div className="text-secondary">{t('browser.pageCard.multipleHint')}</div>}
      {shown.length > 0 && (
        <div className="text-secondary" data-file-chooser-current="">
          {more > 0
            ? t('browser.pageCard.currentMore', { files: shown.join(', '), rest: more })
            : t('browser.pageCard.current', { files: shown.join(', ') })}
        </div>
      )}
      {picking && <div role="status" className="text-secondary">{t('browser.pageCard.pickingDialog')}</div>}
      {listOpen && (
        <WorkspaceFileList
          card={card}
          projectFolder={projectFolder}
          onChoose={(paths) => { void onAnswer({ type: 'file', id: card.id, action: 'files', paths }) }}
        />
      )}
      <div className="flex items-center justify-end gap-2 pt-0.5">
        <button data-card-first={mayBrowse ? undefined : ''} type="button" className={BUTTON} onClick={() => { void onAnswer({ type: 'file', id: card.id, action: 'cancel' }) }}>
          {t('common.cancel')}
        </button>
        {!card.directory && (
          <button
            type="button"
            className={cn(BUTTON, listOpen && 'bg-fill-selected text-foreground')}
            disabled={picking !== null}
            title={t('browser.pageCard.fromWorkspaceTitle')}
            aria-expanded={listOpen}
            onClick={() => setListOpen(open => !open)}
          >
            {t('browser.pageCard.fromWorkspace')}
          </button>
        )}
        {mayBrowse && (
          <button data-card-first="" type="button" className={PRIMARY} disabled={picking !== null} title={t('browser.pageCard.browseTitle')} onClick={() => { void browse() }}>
            {t('browser.pageCard.browse')}
          </button>
        )}
      </div>
    </div>
  )
}

/** The project's files that the field takes, searchable; one or several are chosen. */
function WorkspaceFileList({ card, projectFolder, onChoose }: { card: BrowserFileChooserCard; projectFolder?: string; onChoose: (paths: string[]) => void }) {
  const { t } = useTranslation()
  const [query, setQuery] = React.useState('')
  const [files, setFiles] = React.useState<WorkspaceFile[] | null>(null)
  const [chosen, setChosen] = React.useState<string[]>([])

  React.useEffect(() => {
    if (!projectFolder) { setFiles([]); return }
    let cancelled = false
    const timer = setTimeout(() => {
      void window.electronAPI.searchFiles(projectFolder, query).then((results) => {
        if (cancelled) return
        setFiles(results
          .filter(r => r.type === 'file' && fileMatchesAccept(r.name, card.accept))
          .slice(0, BROWSER_FILE_CHOOSER_MAX_FILES)
          .map(r => ({ name: r.name, path: r.path, relativePath: r.relativePath })))
      }, () => { if (!cancelled) setFiles([]) })
    }, 120)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [projectFolder, query, card.accept])

  if (!projectFolder) return <div className="text-secondary">{t('browser.pageCard.noChatFolder')}</div>

  const toggle = (path: string) => {
    if (!card.multiple) { onChoose([path]); return }
    setChosen(prev => prev.includes(path) ? prev.filter(p => p !== path) : [...prev, path])
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-subtle p-1.5" data-workspace-files="">
      <input
        type="search"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t('browser.pageCard.searchFiles')}
        aria-label={t('browser.pageCard.searchFiles')}
        className="h-7 rounded border border-[color:var(--border-control)] bg-background px-2 text-foreground outline-none focus-visible:ring-1 focus-visible:ring-accent"
      />
      <ul role="listbox" aria-multiselectable={card.multiple || undefined} className="max-h-48 overflow-y-auto">
        {files === null && <li className="px-2 py-1 text-secondary">{t('common.loading')}</li>}
        {files?.length === 0 && <li className="px-2 py-1 text-secondary">{t('browser.pageCard.noFiles')}</li>}
        {files?.map(file => (
          <li
            key={file.path}
            role="option"
            aria-selected={chosen.includes(file.path)}
            tabIndex={0}
            title={file.path}
            onClick={() => toggle(file.path)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(file.path) } }}
            className={cn('flex cursor-default items-center gap-1.5 rounded px-2 py-1 text-foreground hover:bg-fill-hover', chosen.includes(file.path) && 'bg-fill-selected')}
          >
            <FileIcon className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
            <span className="min-w-0 truncate">{file.relativePath || file.name}</span>
          </li>
        ))}
      </ul>
      {card.multiple && (
        <div className="flex justify-end">
          <button type="button" className={PRIMARY} disabled={chosen.length === 0} onClick={() => onChoose(chosen)}>
            {t('browser.pageCard.chooseFiles', { files: chosen.length })}
          </button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Field pickers
// ---------------------------------------------------------------------------

function FieldPickerCard({ card, onAnswer }: BrowserPageCardProps & { card: BrowserFieldPickerCard }) {
  const { t } = useTranslation()
  const set = (value: string | string[] | null) => { void onAnswer({ type: 'field', id: card.id, value }) }
  return (
    <div
      role="dialog"
      aria-labelledby={`${card.id}-title`}
      data-kind={card.kind}
      className="flex flex-col gap-2"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); set(null) } }}
    >
      <div id={`${card.id}-title`} className="font-medium text-foreground">
        {card.label ? t('browser.pageCard.choicesFor', { field: card.label }) : t('browser.pageCard.choicesForField')}
      </div>
      {card.kind === 'select' && <SelectPicker card={card} onSet={set} />}
      {(card.kind === 'date' || card.kind === 'week' || card.kind === 'datetime-local') && <CalendarPicker card={card} onSet={set} />}
      {card.kind === 'month' && <MonthPicker card={card} onSet={set} />}
      {card.kind === 'time' && <TimePicker card={card} onSet={set} />}
      {card.kind === 'color' && <ColorPicker card={card} onSet={set} />}
      <LimitsLine card={card} />
    </div>
  )
}

function LimitsLine({ card }: { card: BrowserFieldPickerCard }) {
  const { t } = useTranslation()
  if (card.kind === 'select' || card.kind === 'color') return null
  if (card.min && card.max) return <div className="text-secondary">{t('browser.pageCard.between', { min: card.min, max: card.max })}</div>
  if (card.min) return <div className="text-secondary">{t('browser.pageCard.from', { min: card.min })}</div>
  if (card.max) return <div className="text-secondary">{t('browser.pageCard.until', { max: card.max })}</div>
  return null
}

function PickerActions({ card, onSet, onConfirm, confirmDisabled, extra }: { card: BrowserFieldPickerCard; onSet: (v: string | string[] | null) => void; onConfirm?: () => void; confirmDisabled?: boolean; extra?: React.ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-2">
      {extra}
      <span className="flex-1" />
      {card.clearable && <button type="button" className={BUTTON} onClick={() => onSet('')}>{t('browser.pageCard.clear')}</button>}
      <button type="button" className={BUTTON} onClick={() => onSet(null)}>{t('common.cancel')}</button>
      {onConfirm && <button type="button" className={PRIMARY} disabled={confirmDisabled} onClick={onConfirm}>{t('browser.pageCard.set')}</button>}
    </div>
  )
}

function SelectPicker({ card, onSet }: { card: BrowserFieldPickerCard; onSet: (v: string | string[] | null) => void }) {
  const { t } = useTranslation()
  const options = card.options ?? []
  const [query, setQuery] = React.useState('')
  const [chosen, setChosen] = React.useState<string[]>(() => options.filter(o => o.selected).map(o => o.value))
  const q = query.trim().toLowerCase()
  const visible = q ? options.filter(o => matchesSearchQuery(q, o.label, o.value)) : options
  const choose = (value: string) => {
    if (!card.multiple) { onSet(value); return }
    setChosen(prev => prev.includes(value) ? prev.filter(v => v !== value) : [...prev, value])
  }
  const searchable = options.length > 8
  const listRef = React.useRef<HTMLUListElement>(null)
  const enabled = visible.map(option => !option.disabled)
  // One option takes part in Tab: the field's own, or the first that can be chosen
  const own = visible.findIndex(option => !option.disabled && (card.multiple ? chosen.includes(option.value) : option.value === card.value))
  const first = own >= 0 ? own : enabled.indexOf(true)
  const goTo = (index: number | null) => {
    if (index !== null) listRef.current?.querySelectorAll<HTMLElement>('[role="option"]')[index]?.focus()
  }
  const onListKey = (e: React.KeyboardEvent<HTMLUListElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const from = Array.from(listRef.current?.querySelectorAll('[role="option"]') ?? []).indexOf(e.target as Element)
    const to = nextOption(e.key, from, enabled) ?? optionByLetter(e.key, from, visible.map(option => option.label || option.value), enabled)
    if (to === null && !e.key.startsWith('Arrow')) return
    e.preventDefault()
    goTo(to)
  }
  let lastGroup: string | undefined
  return (
    <>
      {searchable && (
        <input
          type="search"
          data-card-first=""
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); goTo(first < 0 ? null : first) }
            // Enter takes the first match of what was typed
            else if (e.key === 'Enter' && q && enabled.includes(true)) { e.preventDefault(); choose(visible[enabled.indexOf(true)]!.value) }
          }}
          placeholder={t('browser.pageCard.searchOptions')}
          aria-label={t('browser.pageCard.searchOptions')}
          className="h-7 rounded border border-[color:var(--border-control)] bg-background px-2 text-foreground outline-none focus-visible:ring-1 focus-visible:ring-accent"
        />
      )}
      <ul ref={listRef} role="listbox" aria-multiselectable={card.multiple || undefined} onKeyDown={onListKey} className="max-h-56 overflow-y-auto rounded-md border border-subtle p-1">
        {options.length === 0 && <li className="px-2 py-1 text-secondary">{t('browser.pageCard.noOptions')}</li>}
        {options.length > 0 && visible.length === 0 && <li className="px-2 py-1 text-secondary">{t('browser.pageCard.noMatch', { query })}</li>}
        {visible.map((option, index) => {
          const header = option.group && option.group !== lastGroup ? option.group : undefined
          lastGroup = option.group
          const selected = card.multiple ? chosen.includes(option.value) : option.value === card.value
          return (
            <React.Fragment key={`${option.value}-${index}`}>
              {header && <li role="presentation" className="px-2 pt-1.5 text-[0.75rem] font-medium text-tertiary">{header}</li>}
              <li
                role="option"
                aria-selected={selected}
                aria-disabled={option.disabled || undefined}
                data-card-first={!searchable && index === first ? '' : undefined}
                tabIndex={index === first ? 0 : -1}
                onClick={() => { if (!option.disabled) choose(option.value) }}
                onKeyDown={(e) => { if (!option.disabled && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose(option.value) } }}
                className={cn('cursor-default rounded px-2 py-1 outline-none focus-visible:ring-1 focus-visible:ring-accent', option.disabled ? 'text-disabled' : 'text-foreground hover:bg-fill-hover', selected && 'bg-fill-selected', option.group && 'pl-4')}
              >
                {option.label || option.value || ' '}
              </li>
            </React.Fragment>
          )
        })}
      </ul>
      {card.optionCount && card.optionCount > options.length && <div className="text-secondary">{t('browser.pageCard.truncated', { shown: options.length })}</div>}
      <PickerActions card={card} onSet={onSet} onConfirm={card.multiple ? () => onSet(chosen) : undefined} />
    </>
  )
}

function useMonthNames() {
  const { i18n } = useTranslation()
  return React.useMemo(() => {
    const format = new Intl.DateTimeFormat(i18n.resolvedLanguage || undefined, { month: 'long', timeZone: 'UTC' })
    const short = new Intl.DateTimeFormat(i18n.resolvedLanguage || undefined, { month: 'short', timeZone: 'UTC' })
    const days = new Intl.DateTimeFormat(i18n.resolvedLanguage || undefined, { weekday: 'narrow', timeZone: 'UTC' })
    return {
      long: (month: number) => format.format(new Date(Date.UTC(2020, month - 1, 1))),
      short: (month: number) => short.format(new Date(Date.UTC(2020, month - 1, 1))),
      // 2020-06-01 was a Monday
      weekday: (index: number) => days.format(new Date(Date.UTC(2020, 5, 1 + ((index + 6) % 7)))),
    }
  }, [i18n.resolvedLanguage])
}

function NavButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="flex size-7 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground">
      {children}
    </button>
  )
}

/** Weeks start on Monday, as ISO weeks do. */
const FIRST_DAY = 1

function CalendarPicker({ card, onSet }: { card: BrowserFieldPickerCard; onSet: (v: string | string[] | null) => void }) {
  const { t } = useTranslation()
  const names = useMonthNames()
  const now = today()
  const week = card.kind === 'week'
  const withTime = card.kind === 'datetime-local'
  const current: CivilDate | undefined = week
    ? (parseWeek(card.value) ? mondayOfWeek(parseWeek(card.value)!) : undefined)
    : withTime ? parseDateTime(card.value)?.date : parseDate(card.value)
  const [shown, setShown] = React.useState<YearMonth>(() => {
    const start = current ?? (week ? undefined : parseDate(card.min?.slice(0, 10))) ?? now
    return { year: start.year, month: start.month }
  })
  const [time, setTime] = React.useState<CivilTime>(() => parseDateTime(card.value)?.time ?? nowTime())
  const [day, setDay] = React.useState<CivilDate | undefined>(current)
  const grid = monthGrid(shown, FIRST_DAY)
  const limits = { min: card.min, max: card.max, step: card.step }

  const allowed = (date: CivilDate) => {
    if (week) return weekAllowed(isoWeekOf(date), limits)
    if (withTime) return dateTimeDayAllowed(date, limits)
    return dateAllowed(date, limits)
  }
  const pick = (date: CivilDate) => {
    if (!allowed(date)) return
    if (week) { onSet(formatWeek(isoWeekOf(date))); return }
    if (withTime) { setDay(date); return }
    onSet(formatDate(date))
  }
  const confirmTime = () => {
    if (!day || !dateTimeAllowed(day, time, limits)) return
    onSet(formatDateTime(day, time, false))
  }

  // The day that takes part in Tab: the one the arrow keys went to, else the field's, else today, else the first that
  // can be chosen of the month shown
  const gridRef = React.useRef<HTMLTableElement>(null)
  const [reached, setReached] = React.useState<CivilDate>()
  const inMonth = grid.filter(date => date.month === shown.month && allowed(date))
  const first = [reached, withTime ? day : current, now].find(date => date && inMonth.some(at => sameDate(at, date))) ?? inMonth[0]
  React.useEffect(() => {
    if (reached) gridRef.current?.querySelector<HTMLElement>(`[data-day="${formatDate(reached)}"]`)?.focus()
  }, [reached])
  const onGridKey = (e: React.KeyboardEvent<HTMLTableElement>) => {
    const from = parseDate((e.target as HTMLElement).dataset.day)
    if (!from || e.ctrlKey || e.metaKey || e.altKey) return
    const to = nextDay(e.key, from, allowed)
    if (!to && !e.key.startsWith('Arrow') && !e.key.startsWith('Page')) return
    e.preventDefault()
    if (!to) return
    setShown({ year: to.year, month: to.month })
    setReached(to)
  }

  return (
    <>
      <div className="flex items-center gap-1">
        <NavButton label={t('browser.pageCard.previousYear')} onClick={() => setShown(s => addMonths(s, -12))}><ChevronLeft className="size-3.5" /><ChevronLeft className="-ml-2 size-3.5" /></NavButton>
        <NavButton label={t('browser.pageCard.previousMonth')} onClick={() => setShown(s => addMonths(s, -1))}><ChevronLeft className="size-4" /></NavButton>
        <div className="flex-1 text-center font-medium text-foreground" aria-live="polite">{names.long(shown.month)} {shown.year}</div>
        <NavButton label={t('browser.pageCard.nextMonth')} onClick={() => setShown(s => addMonths(s, 1))}><ChevronRight className="size-4" /></NavButton>
        <NavButton label={t('browser.pageCard.nextYear')} onClick={() => setShown(s => addMonths(s, 12))}><ChevronRight className="size-3.5" /><ChevronRight className="-ml-2 size-3.5" /></NavButton>
      </div>
      <table ref={gridRef} role="grid" aria-label={`${names.long(shown.month)} ${shown.year}`} onKeyDown={onGridKey} className="w-full table-fixed border-collapse text-center" data-calendar="">
        <thead>
          <tr>
            {week && <th className="py-0.5 text-[0.6875rem] font-normal text-tertiary">{t('browser.pageCard.weekShort')}</th>}
            {Array.from({ length: 7 }, (_, i) => <th key={i} className="py-0.5 text-[0.6875rem] font-normal text-tertiary">{names.weekday((i + FIRST_DAY) % 7)}</th>)}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: 6 }, (_, row) => {
            const days = grid.slice(row * 7, row * 7 + 7)
            const rowWeek = isoWeekOf(days[0]!)
            const rowSelected = week && parseWeek(card.value)?.week === rowWeek.week && parseWeek(card.value)?.year === rowWeek.year
            return (
              <tr key={row} className={cn(rowSelected && 'bg-fill-selected')}>
                {week && <td role="rowheader" className="text-[0.6875rem] text-tertiary">{rowWeek.week}</td>}
                {days.map(date => {
                  const outside = date.month !== shown.month
                  const ok = allowed(date)
                  const selected = !week && sameDate(date, withTime ? day : current)
                  return (
                    <td key={formatDate(date)} role="none" className="p-0">
                      <button
                        type="button"
                        role="gridcell"
                        aria-selected={selected || undefined}
                        aria-label={week ? t('browser.pageCard.weekOf', { week: isoWeekOf(date).week, date: formatDate(date) }) : formatDate(date)}
                        disabled={!ok}
                        data-day={formatDate(date)}
                        tabIndex={sameDate(date, first) ? 0 : -1}
                        onClick={() => pick(date)}
                        className={cn(
                          'h-7 w-full rounded text-[0.75rem] outline-none focus-visible:ring-1 focus-visible:ring-accent hover:bg-fill-hover disabled:pointer-events-none disabled:text-disabled',
                          outside ? 'text-tertiary' : 'text-foreground',
                          sameDate(date, now) && 'font-semibold underline',
                          selected && 'bg-accent-solid text-on-accent hover:bg-accent-solid',
                        )}
                      >
                        {date.day}
                      </button>
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
      {withTime && <TimeColumns step={card.step} value={time} onChange={setTime} />}
      <PickerActions
        card={card}
        onSet={onSet}
        onConfirm={withTime ? confirmTime : undefined}
        confirmDisabled={withTime && (!day || !dateTimeAllowed(day, time, limits))}
        extra={!withTime ? (
          <button type="button" className={BUTTON} disabled={!allowed(now)} onClick={() => pick(now)}>
            {week ? t('browser.pageCard.thisWeek') : t('browser.pageCard.today')}
          </button>
        ) : undefined}
      />
    </>
  )
}

function MonthPicker({ card, onSet }: { card: BrowserFieldPickerCard; onSet: (v: string | string[] | null) => void }) {
  const { t } = useTranslation()
  const names = useMonthNames()
  const now = today()
  const current = parseMonth(card.value)
  const [year, setYear] = React.useState(current?.year ?? parseMonth(card.min)?.year ?? now.year)
  const limits = { min: card.min, max: card.max, step: card.step }
  const gridRef = React.useRef<HTMLDivElement>(null)
  const [reached, setReached] = React.useState<YearMonth>()
  const inYear = Array.from({ length: 12 }, (_, i) => ({ year, month: i + 1 })).filter(at => monthAllowed(at, limits))
  const first = [reached, current, now].find(at => at && at.year === year && inYear.some(m => m.month === at.month)) ?? inYear[0]
  React.useEffect(() => {
    if (reached) gridRef.current?.querySelector<HTMLElement>(`[data-month="${formatMonth(reached)}"]`)?.focus()
  }, [reached])
  const onGridKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const from = parseMonth((e.target as HTMLElement).dataset.month)
    if (!from || e.ctrlKey || e.metaKey || e.altKey) return
    const to = nextMonth(e.key, from, at => monthAllowed(at, limits))
    if (!to && !e.key.startsWith('Arrow') && !e.key.startsWith('Page')) return
    e.preventDefault()
    if (!to) return
    setYear(to.year)
    setReached(to)
  }
  return (
    <>
      <div className="flex items-center gap-1">
        <NavButton label={t('browser.pageCard.previousYear')} onClick={() => setYear(y => y - 1)}><ChevronLeft className="size-4" /></NavButton>
        <div className="flex-1 text-center font-medium text-foreground" aria-live="polite">{year}</div>
        <NavButton label={t('browser.pageCard.nextYear')} onClick={() => setYear(y => y + 1)}><ChevronRight className="size-4" /></NavButton>
      </div>
      <div ref={gridRef} role="grid" aria-label={String(year)} onKeyDown={onGridKey} className="grid grid-cols-4 gap-1">
        {[0, 4, 8].map(from => (
          <div key={from} role="row" className="contents">
            {[from, from + 1, from + 2, from + 3].map((i) => {
              const at = { year, month: i + 1 }
              const selected = current?.year === year && current.month === i + 1
              return (
                <button
                  key={i}
                  type="button"
                  role="gridcell"
                  aria-selected={selected || undefined}
                  disabled={!monthAllowed(at, limits)}
                  data-month={formatMonth(at)}
                  tabIndex={first?.month === at.month ? 0 : -1}
                  onClick={() => onSet(formatMonth(at))}
                  className={cn('h-8 rounded text-[0.75rem] text-foreground outline-none focus-visible:ring-1 focus-visible:ring-accent hover:bg-fill-hover disabled:pointer-events-none disabled:text-disabled', selected && 'bg-accent-solid text-on-accent hover:bg-accent-solid')}
                >
                  {names.short(i + 1)}
                </button>
              )
            })}
          </div>
        ))}
      </div>
      <PickerActions
        card={card}
        onSet={onSet}
        extra={<button type="button" className={BUTTON} disabled={!monthAllowed(now, limits)} onClick={() => onSet(formatMonth(now))}>{t('browser.pageCard.thisMonth')}</button>}
      />
    </>
  )
}

function TimeColumns({ step, value, onChange }: { step?: string; value: CivilTime; onChange: (time: CivilTime) => void }) {
  const { t } = useTranslation()
  const cols = timeColumns(step, value)
  const select = (label: string, current: number, count: number, every: number, apply: (n: number) => CivilTime) => (
    <select
      aria-label={label}
      value={current}
      onChange={(e) => onChange(apply(Number(e.target.value)))}
      className="h-7 rounded border border-[color:var(--border-control)] bg-background px-1 text-foreground"
    >
      {Array.from({ length: Math.ceil(count / every) }, (_, i) => i * every).map(n => <option key={n} value={n}>{String(n).padStart(2, '0')}</option>)}
    </select>
  )
  return (
    <div className="flex items-center gap-1" data-time-columns="">
      {select(t('browser.pageCard.hours'), value.hour, 24, 1, hour => ({ ...value, hour }))}
      <span className="text-secondary">:</span>
      {select(t('browser.pageCard.minutes'), value.minute - (value.minute % cols.minuteStep), 60, cols.minuteStep, minute => ({ ...value, minute }))}
      {cols.showSeconds && (
        <>
          <span className="text-secondary">:</span>
          {select(t('browser.pageCard.seconds'), value.second - (value.second % cols.secondStep), 60, cols.secondStep, second => ({ ...value, second, millisecond: 0 }))}
        </>
      )}
    </div>
  )
}

function TimePicker({ card, onSet }: { card: BrowserFieldPickerCard; onSet: (v: string | string[] | null) => void }) {
  const [time, setTime] = React.useState<CivilTime>(() => parseTime(card.value) ?? nowTime())
  const limits = { min: card.min, max: card.max }
  const ok = timeAllowed(time, limits)
  return (
    <>
      <TimeColumns step={card.step} value={time} onChange={setTime} />
      <PickerActions card={card} onSet={onSet} onConfirm={() => { if (ok) onSet(formatTime(time, timeColumns(card.step, time).showSeconds)) }} confirmDisabled={!ok} />
    </>
  )
}

const SWATCHES = [
  '#000000', '#434343', '#999999', '#cccccc', '#ffffff', '#e53935', '#fb8c00', '#fdd835',
  '#43a047', '#00acc1', '#1e88e5', '#3949ab', '#8e24aa', '#d81b60', '#6d4c41', '#1e90ff',
]
/** As `grid-cols-8` below. */
const SWATCH_COLUMNS = 8

function ColorPicker({ card, onSet }: { card: BrowserFieldPickerCard; onSet: (v: string | string[] | null) => void }) {
  const { t } = useTranslation()
  const [hex, setHex] = React.useState(normalizeColor(card.value) ?? '#000000')
  const valid = normalizeColor(hex)
  const first = Math.max(0, SWATCHES.indexOf(valid ?? ''))
  const onSwatchKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const swatches = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]'))
    const to = nextOption(e.key, swatches.indexOf(e.target as HTMLElement), swatches.map(() => true), SWATCH_COLUMNS)
    if (to === null && !e.key.startsWith('Arrow')) return
    e.preventDefault()
    if (to !== null) swatches[to]?.focus()
  }
  return (
    <>
      <div role="listbox" aria-label={t('browser.pageCard.colours')} onKeyDown={onSwatchKey} className="grid grid-cols-8 gap-1">
        {SWATCHES.map((color, index) => (
          <button
            key={color}
            type="button"
            role="option"
            aria-selected={valid === color}
            aria-label={color}
            title={color}
            data-card-first={index === first ? '' : undefined}
            tabIndex={index === first ? 0 : -1}
            onClick={() => onSet(color)}
            className={cn('h-6 rounded border border-subtle', valid === color && 'ring-2 ring-accent')}
            style={{ backgroundColor: color }}
          />
        ))}
      </div>
      <div className="flex items-center gap-2">
        <span className="size-6 shrink-0 rounded border border-subtle" style={{ backgroundColor: valid ?? 'transparent' }} aria-hidden="true" />
        <input
          spellCheck={false}
          type="text"
          value={hex}
          onChange={(e) => setHex(e.target.value)}
          enterKeyHint="done"
          onKeyDown={(e) => { if (e.key === 'Enter' && valid) { e.preventDefault(); onSet(valid) } }}
          aria-label={t('browser.pageCard.hex')}
          className="h-7 w-28 rounded border border-[color:var(--border-control)] bg-background px-2 font-mono text-foreground"
        />
      </div>
      <PickerActions card={card} onSet={onSet} onConfirm={() => { if (valid) onSet(valid) }} confirmDisabled={!valid} />
    </>
  )
}

/** The calendar's days for a date field, for tests: the card offers what `dateAllowed` allows. */
export function offeredDays(card: BrowserFieldPickerCard, at: YearMonth): string[] {
  return monthGrid(at, FIRST_DAY)
    .filter(date => date.month === at.month && dateAllowed(date, { min: card.min, max: card.max, step: card.step }))
    .map(formatDate)
}

