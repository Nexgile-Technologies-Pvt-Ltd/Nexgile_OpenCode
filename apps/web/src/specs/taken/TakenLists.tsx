/**
 * DPH-8: what the agent took from pictures and notes, in the chat, before it writes anything. One list for each picture and file: a picture's
 * lines are counted ("4 fields, 3 buttons, 2 messages, each one a criterion"), the first ones of notes are shown, and whatever is not explained,
 * said in two ways or written already stands out. All lines are one press away; while the card is open a person leaves lines out, takes
 * them back and adds what is missing. A line of a picture opens the picture with its part marked.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeftRight, BoxSelect, ChevronDown, ChevronRight, CircleHelp, Columns3, FileCheck2, Hash, MessageSquareWarning, Minus, Plus, ScanSearch, SquareMousePointer, TextCursorInput, ToggleLeft, Undo2 } from 'lucide-react'
import { TAKEN_LIMITS, type AgentChatTakenAnswer, type TakenLine, type TakenLineKind, type TakenList } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { MarkedPicture } from './MarkedPicture'
import { addFault, countWords, foldedLines, linesLeft, listTitle, partName, pictureOfList, standsOut, toggled, withAdded, type TakenDraft } from './model'

const ICONS: Readonly<Record<TakenLineKind, typeof Plus>> = { field: TextCursorInput, button: SquareMousePointer, column: Columns3, state: ToggleLeft, message: MessageSquareWarning, number: Hash, fact: BoxSelect }
const ROW = 'flex min-w-0 items-start gap-2 border-t border-border py-1.5'
/** The words of a line with its note at the right. Where both do not fit beside each other, the note stands below. */
const WORDS_AND_NOTE = 'flex min-w-0 flex-1 flex-wrap justify-between gap-x-2'
const WORDS = 'min-w-0 grow basis-36'
const LINK = 'inline-flex min-h-6 items-center gap-1 rounded-sm text-start underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60'
const ICON_BUTTON = 'inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-border text-foreground/80 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60'

export interface TakenListsProps {
  lists: readonly TakenList[]
  orgId: string | null
  chatId: string
  busy?: boolean
  /** What the person makes of them; null in a card that takes nothing any more. */
  draft: TakenDraft | null
  onDraft?(change: (draft: TakenDraft) => TakenDraft): void
  /** What the person sent. */
  answer?: AgentChatTakenAnswer | null
}

/** The line in words: `button Approve: grey`, or what notes say. */
function lineWords(line: TakenLine, t: ReturnType<typeof useTranslation>['t']): { name: string; says: string } {
  return line.kind === 'fact' && !line.name ? { name: line.says, says: '' } : { name: partName(line, t), says: line.name ? line.says : '' }
}

export function TakenLists(props: TakenListsProps) {
  const { t } = useTranslation()
  const { lists, draft } = props
  const pictures = lists.filter((l) => l.isPicture).length
  const struck: ReadonlySet<string> = draft?.struck ?? new Set(props.answer?.struck)
  const added = draft?.added ?? props.answer?.added ?? []
  const nameOf = (id: string) => {
    const line = lists.flatMap((l) => l.lines).find((l) => l.id === id)
    return line && partName(line, t)
  }
  return (
    <div className="flex min-w-0 flex-col gap-2" data-taken-lists={lists.length}>
      {lists.map((list) => (
        <OneList key={list.id} {...props} list={list} title={listTitle(list, pictures === 1, t)} struck={struck} added={added.flatMap((a, at) => (a.list === list.id ? [{ text: a.text, at }] : []))} nameOf={nameOf} />
      ))}
      {draft && linesLeft(lists, draft) === 0 && (
        <p className="text-label-sm text-foreground/70" role="status" data-taken-nothing="">
          {t('specs.taken.nothingLeft')}
        </p>
      )}
    </div>
  )
}

interface OneListProps extends TakenListsProps {
  list: TakenList
  title: string
  struck: ReadonlySet<string>
  added: ReadonlyArray<{ text: string; at: number }>
  nameOf(id: string): string | undefined
}

function OneList({ list, title, struck, added, draft, onDraft, busy = false, orgId, chatId, nameOf }: OneListProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [picture, setPicture] = useState<{ marked: string | null } | null>(null)
  const { shown, hidden } = foldedLines(list)
  const lines = open ? list.lines : shown
  // what stands out is not counted twice
  const counted = list.lines.filter((l) => !standsOut(l) && !struck.has(l.id))
  const src = orgId === null ? null : pictureOfList(orgId, chatId, list)
  const opens = list.isPicture && src !== null
  const toggle = (label: ReactNode, right: ReactNode) => (
    <div className={ROW}>
      <span className={WORDS_AND_NOTE}>
        <button type="button" className={`${LINK} ${WORDS} no-underline`} aria-expanded={open} aria-controls={`${id}-lines`} onClick={() => setOpen(!open)} data-taken-toggle="">
          {open ? <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" /> : <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />}
          <span className="min-w-0 wrap-anywhere">{label}</span>
        </button>
        {right}
      </span>
    </div>
  )
  return (
    <section className="flex min-w-0 flex-col rounded-md border border-border bg-background px-2.5 py-2 text-label-sm" aria-labelledby={`${id}-title`} data-taken-list={list.id} data-taken-from={list.from} data-taken-open={open ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 pb-1.5">
        <h4 id={`${id}-title`} className="min-w-0 font-semibold wrap-anywhere" dir="auto">{title}</h4>
        {opens && (
          <button type="button" className={LINK} onClick={() => setPicture({ marked: null })} aria-label={t('specs.taken.showPictureOf', { name: list.name })} data-taken-picture="">
            <ScanSearch aria-hidden="true" className="size-3.5 shrink-0" />
            {t('specs.taken.showPicture')}
          </button>
        )}
      </div>
      {hidden > 0 && list.isPicture && toggle(counted.length > 0 ? countWords(counted, t) : t('specs.taken.allLeftOut'), counted.length > 0 && <span className="shrink-0 pt-1 text-foreground/70">{t('specs.taken.eachCriterion', { count: counted.length })}</span>)}
      <ul id={`${id}-lines`} className="flex min-w-0 flex-col" data-taken-lines={lines.length}>
        {lines.map((line) => (
          <Line
            key={line.id}
            line={line}
            isStruck={struck.has(line.id)}
            busy={busy}
            others={line.differs.flatMap((other) => nameOf(other) ?? [])}
            onShow={opens && line.box ? () => setPicture({ marked: line.id }) : null}
            onStrike={draft && onDraft ? () => onDraft((d) => toggled(d, line.id)) : null}
          />
        ))}
        {added.map(({ text, at }) => (
          <li key={`added-${at}`} className={ROW} data-taken-added="">
            <Plus aria-hidden="true" className="mt-1 size-3.5 shrink-0" />
            <span className={WORDS_AND_NOTE}>
              <span className={`${WORDS} pt-0.5 wrap-anywhere`} dir="auto">{text}</span>
              <span className="shrink-0 pt-0.5 text-foreground/70">{t('specs.taken.addedByYou')}</span>
            </span>
            {draft && onDraft && (
              <button type="button" className={ICON_BUTTON} disabled={busy} aria-label={t('specs.taken.removeOf', { text })} title={t('specs.taken.remove')} onClick={() => onDraft((d) => ({ ...d, added: d.added.filter((_, n) => n !== at) }))} data-taken-remove="">
                <Minus aria-hidden="true" className="size-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {hidden > 0 && !list.isPicture && toggle(open ? t('specs.taken.fewer') : t('specs.taken.more', { count: hidden }), null)}
      {list.leftOut > 0 && <p className="border-t border-border pt-1.5 text-foreground/70" data-taken-before="">{t('specs.taken.leftOutBefore', { count: list.leftOut })}</p>}
      {draft && onDraft && <AddLine list={list} draft={draft} busy={busy} onDraft={onDraft} locale={i18n.language || 'en'} />}
      {picture && src && (
        <MarkedPicture src={src} name={list.name} parts={list.lines.filter((l) => l.box && !struck.has(l.id))} marked={picture.marked} width={list.width} height={list.height} onClose={() => setPicture(null)} />
      )}
    </section>
  )
}

function Line({ line, isStruck, busy, others, onShow, onStrike }: { line: TakenLine; isStruck: boolean; busy: boolean; others: readonly string[]; onShow: (() => void) | null; onStrike: (() => void) | null }) {
  const { t } = useTranslation()
  const { name, says } = lineWords(line, t)
  const asks = line.unclear || line.differs.length > 0
  const Icon = line.unclear ? CircleHelp : line.differs.length > 0 ? ArrowLeftRight : line.at ? FileCheck2 : ICONS[line.kind]
  const words = (
    <>
      <span className={`inline-block first-letter:uppercase ${isStruck ? 'line-through' : ''}`}>{line.unclear ? t('specs.taken.unclear', { part: name }) : name}{says && !line.unclear ? `: ${says}` : ''}</span>
      {line.unclear && says && <span className="block text-foreground/70">{says}</span>}
      {others.length > 0 && <span className="block text-foreground/70">{t('specs.taken.differs', { parts: others.join(', ') })}</span>}
    </>
  )
  const place = line.at && t('specs.taken.inAlready', { place: line.at.anchor, title: line.at.title })
  return (
    <li className={ROW} data-taken-line={line.id} data-taken-struck={isStruck ? '' : undefined}>
      <Icon aria-hidden="true" className="mt-1 size-3.5 shrink-0" />
      <span className={WORDS_AND_NOTE}>
        <span className={WORDS}>
          {onShow ? (
            <button type="button" className={`${LINK} max-w-full`} onClick={onShow} data-taken-show="">
              <span className="sr-only">{t('specs.taken.showLine')}</span>
              <span className="min-w-0 wrap-anywhere" dir="auto">{words}</span>
            </button>
          ) : (
            <span className="block min-w-0 pt-0.5 wrap-anywhere" dir="auto">{words}</span>
          )}
          {place && !isStruck && <span className="block text-foreground/70 wrap-anywhere" data-taken-at="">{place}</span>}
        </span>
        {(isStruck || asks) && <span className="shrink-0 pt-0.5 text-foreground/70">{t(isStruck ? 'specs.taken.leftOut' : 'specs.taken.asked')}</span>}
      </span>
      {onStrike && (
        <button
          type="button"
          className={ICON_BUTTON}
          disabled={busy}
          aria-pressed={isStruck}
          aria-label={t('specs.taken.leaveOutOf', { part: name })}
          title={t(isStruck ? 'specs.taken.takeBack' : 'specs.taken.leaveOut')}
          onClick={onStrike}
          data-taken-strike=""
        >
          {isStruck ? <Undo2 aria-hidden="true" className="size-3.5" /> : <Minus aria-hidden="true" className="size-3.5" />}
        </button>
      )}
    </li>
  )
}

function AddLine({ list, draft, busy, onDraft, locale }: { list: TakenList; draft: TakenDraft; busy: boolean; onDraft: NonNullable<TakenListsProps['onDraft']>; locale: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setIsOpen] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const typed = draft.typing[list.id] ?? ''
  useEffect(() => {
    if (isOpen) field.current?.focus()
  }, [isOpen])
  const fault = addFault(draft, list.id)
  const add = () => {
    if (fault) return
    onDraft((d) => withAdded(d, list.id))
    field.current?.focus()
  }
  if (!isOpen && typed === '')
    return (
      <div className="border-t border-border pt-1.5">
        <button type="button" className={LINK} disabled={busy} onClick={() => setIsOpen(true)} aria-label={t('specs.taken.addTo', { list: listTitleName(list, t) })} data-taken-add="">
          <Plus aria-hidden="true" className="size-3.5 shrink-0" />
          {t('specs.taken.add')}
        </button>
      </div>
    )
  return (
    <div className="flex min-w-0 flex-col gap-1 border-t border-border pt-1.5" data-taken-adding="">
      <label htmlFor={id} className="font-medium">{t('specs.taken.missing')}</label>
      <div className="flex min-w-0 items-center gap-1.5">
        <input
          ref={field}
          id={id}
          type="text"
          enterKeyHint="done"
          value={typed}
          disabled={busy}
          onChange={(e) => onDraft((d) => ({ ...d, typing: { ...d.typing, [list.id]: e.target.value } }))}
          enterKeyHint="done"
          // Enter adds the line, and does not send the card
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
            e.preventDefault()
            add()
          }}
          aria-invalid={fault === 'tooLong' || undefined}
          aria-describedby={fault === 'tooLong' || fault === 'tooMany' ? `${id}-fault` : undefined}
          className={`h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${fault === 'tooLong' ? 'border-destructive' : 'border-border'}`}
          data-taken-typing=""
        />
        <SecondaryButton className="h-7 shrink-0 px-2 text-label-sm" disabled={busy || fault !== null} onClick={add} data-taken-add-it="">
          {t('specs.taken.addIt')}
        </SecondaryButton>
      </div>
      {(fault === 'tooLong' || (fault === 'tooMany' && typed.trim() !== '')) && (
        <p id={`${id}-fault`} className="text-destructive" role="status">
          {fault === 'tooLong' ? t('specs.agent.chat.questions.tooLong', { max: formatNumber(TAKEN_LIMITS.addedChars, { locale }) }) : t('specs.taken.tooMany', { count: TAKEN_LIMITS.added })}
        </p>
      )}
    </div>
  )
}

/** What a list is of, for the name of a button. */
const listTitleName = (list: TakenList, t: ReturnType<typeof useTranslation>['t']): string => list.name || t('specs.taken.yourQuestion')
