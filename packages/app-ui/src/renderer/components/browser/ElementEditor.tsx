/**
 * ElementEditor: the small panel beside the page after **Select element** (SHW-5): the words of the element, its colour and background, size, weight,
 * the spaces, width, corner and its place among its neighbours. A change shows at once on the page, and only there.
 *
 * Every field takes a value of its own; the names of the project's design system come first in its list. Arrow keys go up and down by one, with Shift by
 * ten; Escape takes the newest change of this element back, and closes the panel when there is none.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, ChevronDown, CornerLeftUp, FileCode2, MessageSquareText, X } from 'lucide-react'
import {
  PAGE_EDIT_WEIGHTS,
  PAGE_EDIT_WORDS_CHARS,
  shownValue,
  steppedText,
  typedValue,
  type PageEditStyle,
  type PageEditToken,
} from '@nexgile/shared/protocol'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { tokensFor, type PageEditing, type PageEditingState } from './page-editing'

export interface ElementEditorProps {
  editing: PageEditing
  onClose: () => void
  /** Opens the file that the page names; none where it cannot be opened. */
  onOpenPlace?: (file: string, line?: number) => void
  /** Puts the element into the message box instead, to write about it. */
  onToChat?: () => void
  /** The list of the changes, where the chat with its card is not beside the page. */
  children?: React.ReactNode
}

export function usePageEditing(editing: PageEditing): PageEditingState {
  // What got no answer while the line was gone goes out when it is there again
  React.useEffect(() => window.electronAPI?.onReconnected?.(() => { void editing.tryAgain() }), [editing])
  return React.useSyncExternalStore(editing.subscribe, editing.now, editing.now)
}

/** What did not work, in words; what got no answer can be tried again at once. */
export function PageEditProblem({ editing, problem, className }: { editing: PageEditing; problem: NonNullable<PageEditingState['problem']>; className: string }) {
  const { t } = useTranslation()
  if (problem.kind !== 'away') return <p role="alert" data-edit-problem={problem.kind} className={className}>{problem.kind === 'late' ? t('browser.edits.late') : t('browser.edits.failed', { error: problem.text })}</p>
  return (
    <div role="alert" data-edit-problem="away" className={cn('flex flex-wrap items-center gap-x-2 gap-y-1', className)}>
      <span className="min-w-0 flex-1 basis-40">{t('browser.edits.noAnswer')}</span>
      <Button variant="outline" size="sm" className="max-md:min-h-11" onClick={() => { void editing.tryAgain() }}>{t('browser.edits.tryAgain')}</Button>
    </div>
  )
}

export function ElementEditor({ editing, onClose, onOpenPlace, onToChat, children }: ElementEditorProps) {
  const { t } = useTranslation()
  const { look, problem } = usePageEditing(editing)
  const panel = React.useRef<HTMLElement>(null)
  const id = React.useId()
  const key = look ? `${look.url} ${look.target.path.map(step => step.selector).join(' ')}` : ''
  // The person has just pressed on the page: the keys go to the panel from here on
  React.useEffect(() => {
    if (key) panel.current?.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled])')?.focus({ preventScroll: true })
  }, [key])
  if (!look) return null
  const { target, order } = look
  const role = t(`browser.edits.role.${target.role ?? 'other'}`)
  // All that a list says is no name for it
  const name = target.role === 'list' ? '' : target.name.length > 40 ? `${target.name.slice(0, 39)}…` : target.name
  const field = { editing, look }
  const has = (what: PageEditStyle) => look.values[what] !== undefined
  const place = Number(editing.valueOf('order') ?? 0)
  const move = (by: number) => editing.setValue('order', String(Math.min(order!.count, Math.max(1, place + by))))
  const hasNames = look.tokens.some(token => token.kind === 'colour' && !token.isScale)

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    event.stopPropagation()
    const last = editing.lastOfThis()
    if (last) editing.takeBack(last.id)
    else onClose()
  }

  return (
    <aside
      ref={panel}
      data-element-editor=""
      aria-label={t('browser.edits.panel')}
      onKeyDown={onKeyDown}
      className="flex w-[15.5rem] shrink-0 flex-col border-l border-subtle bg-background text-label @max-[559px]/browserdock:h-1/2 @max-[559px]/browserdock:w-full @max-[559px]/browserdock:border-l-0 @max-[559px]/browserdock:border-t"
    >
      <div className="flex shrink-0 items-start gap-2 px-3 pb-1 pt-2.5">
        <div className="min-w-0 flex-1">
          <h2 className="break-words font-semibold text-foreground" dir="auto">{name ? t('browser.edits.named', { role, name }) : role}</h2>
          {target.place && (
            onOpenPlace ? (
              <button type="button" onClick={() => onOpenPlace(target.place!.file, target.place!.line)} title={target.place.file} className="flex max-w-full items-center gap-1 rounded text-meta text-secondary max-md:min-h-11 hover:text-foreground hover:underline">
                <FileCode2 className="size-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{placeText(target.place)}</span>
              </button>
            ) : <p className="truncate text-meta text-secondary" title={target.place.file}>{placeText(target.place)}</p>
          )}
          {target.sameKind && <p className="text-meta text-secondary">{t('browser.edits.oneOf', target.sameKind)}</p>}
        </div>
        {look.around && (
          <button type="button" aria-label={t('browser.edits.around')} title={t('browser.edits.around')} onClick={() => { void editing.openAround() }} className="flex size-7 max-md:size-11 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground max-md:size-11">
            <CornerLeftUp className="size-4" aria-hidden="true" />
          </button>
        )}
        <button type="button" aria-label={t('browser.edits.close')} title={t('browser.edits.close')} onClick={onClose} className="-mr-1 flex size-7 max-md:size-11 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground max-md:size-11">
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {look.isForeignFrame && <p className="py-1 text-secondary">{t('browser.edits.foreignFrame')}</p>}
        {problem && <PageEditProblem editing={editing} problem={problem} className="my-1 rounded-md bg-fill-hover px-2 py-1.5 text-foreground" />}
        <div className="grid grid-cols-2 gap-x-2.5 gap-y-2">
          {look.words ? <WordsField {...field} id={`${id}-words`} className="col-span-2" /> : <p className="col-span-2 text-meta text-secondary">{t('browser.edits.noWords')}</p>}
          {has('color') && <ValueField {...field} what="color" label={t(hasNames ? 'browser.edits.colourSystem' : 'browser.edits.colour')} className="col-span-2" />}
          {has('background-color') && <ValueField {...field} what="background-color" label={t('browser.edits.background')} className="col-span-2" />}
          <ValueField {...field} what="font-size" label={t('browser.edits.size')} />
          <ValueField {...field} what="font-weight" label={t('browser.edits.weight')} />
          <ValueField {...field} what="padding" label={t('browser.edits.inside')} />
          <ValueField {...field} what="margin" label={t('browser.edits.outside')} />
          {has('gap') && <ValueField {...field} what="gap" label={t('browser.edits.between')} />}
          {has('width') && <ValueField {...field} what="width" label={t('browser.edits.width')} />}
          <ValueField {...field} what="border-radius" label={t('browser.edits.corner')} />
        </div>
        {order && (
          <div role="group" aria-label={t('browser.edits.order')} className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="flex-1 text-foreground">{t('browser.edits.order')} <span className="text-secondary" aria-live="polite">{t('browser.edits.placeOf', { place, count: order.count })}</span></span>
            <Button variant="outline" size="sm" className="max-md:min-h-11" disabled={place <= 1} onClick={() => move(-1)}>
              {order.across ? <ArrowLeft className="size-3.5" aria-hidden="true" /> : <ArrowUp className="size-3.5" aria-hidden="true" />}
              {t(order.across ? 'browser.edits.left' : 'browser.edits.up')}
            </Button>
            <Button variant="outline" size="sm" className="max-md:min-h-11" disabled={place >= order.count} onClick={() => move(1)}>
              {order.across ? <ArrowRight className="size-3.5" aria-hidden="true" /> : <ArrowDown className="size-3.5" aria-hidden="true" />}
              {t(order.across ? 'browser.edits.right' : 'browser.edits.down')}
            </Button>
          </div>
        )}
        {onToChat && (
          <Button variant="ghost" size="sm" className="-ml-2 mt-2 max-md:min-h-11" onClick={onToChat}>
            <MessageSquareText className="size-3.5" aria-hidden="true" />
            {t('browser.edits.toChat')}
          </Button>
        )}
        <p className="mt-2 text-meta text-secondary">{t('browser.edits.keys')}</p>
        {children}
      </div>
    </aside>
  )
}

const placeText = ({ file, line }: { file: string; line?: number }) => `${file.split('/').pop()}${line ? `:${line}` : ''}`

type FieldProps = { editing: PageEditing; look: NonNullable<ReturnType<PageEditing['now']>['look']>; className?: string }

function WordsField({ editing, look, id, className }: FieldProps & { id: string }) {
  const { t } = useTranslation()
  const words = look.words!
  const value = editing.valueOf('words') ?? ''
  const isLong = words.text.length > 60 || value.length > 60
  const field = {
    id,
    value,
    dir: 'auto' as const,
    maxLength: PAGE_EDIT_WORDS_CHARS,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => editing.setValue('words', event.target.value.replace(/[\r\n]+/g, ' ')),
  }
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-0.5 block text-secondary">{t(words.from === 'placeholder' ? 'browser.edits.placeholder' : 'browser.edits.words')}</label>
      {isLong ? <Textarea {...field} rows={3} className="min-h-0 text-base md:text-label" /> : <Input {...field} type="text" className="max-md:h-11" />}
      {words.pieces && <p className="mt-0.5 text-meta text-secondary">{t('browser.edits.pieces', { count: words.pieces.length })}</p>}
    </div>
  )
}

const isColour = (what: PageEditStyle) => what === 'color' || what === 'background-color'

/** One value: what is typed counts as soon as it is one, and the list gives the names of the design system. */
function ValueField({ editing, look, what, label, className }: FieldProps & { what: PageEditStyle; label: string }) {
  const { t } = useTranslation()
  const id = React.useId()
  const input = React.useRef<HTMLInputElement>(null)
  const [isListOpen, setListOpen] = React.useState(false)
  const css = editing.valueOf(what) ?? ''
  const token = editing.tokenOf(what)
  const names = tokensFor(look, what)
  const shown = isColour(what) ? token ?? (css.startsWith('var(') || css === '' ? css : shownColour(css, t)) : shownNumber(what, css, names)
  // What the person types stays as they typed it, until they leave the field
  const [draft, setDraft] = React.useState<string | null>(null)
  const text = draft ?? shown
  const typed = draft === null ? css : byName(names, draft)?.css ?? typedValue(what, draft)
  const isWrong = draft !== null && draft.trim() !== '' && typed === null

  const take = (next: string) => {
    setDraft(next)
    const named = byName(names, next)
    if (named) return editing.setValue(what, named.css, named)
    const value = typedValue(what, next)
    if (value !== null) editing.setValue(what, value)
  }
  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && event.altKey && (names.length > 0 || what === 'font-weight')) {
      event.preventDefault()
      setListOpen(true)
      return
    }
    if (event.key === 'Escape' && draft !== null && isWrong) {
      event.preventDefault()
      event.stopPropagation()
      setDraft(null)
      return
    }
    if (event.key === 'Escape') setDraft(null)
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const up = event.key === 'ArrowUp' ? 1 : -1
    event.preventDefault()
    if (what === 'font-weight') {
      const at = PAGE_EDIT_WEIGHTS.findLastIndex(weight => weight <= Number(css))
      const next = PAGE_EDIT_WEIGHTS[Math.min(PAGE_EDIT_WEIGHTS.length - 1, Math.max(0, at + up))]!
      setDraft(null)
      editing.setValue(what, String(next))
      return
    }
    if (isColour(what)) return
    const stepped = steppedText(text, event.currentTarget.selectionStart ?? 0, up * (event.shiftKey ? 10 : 1), what === 'margin' ? undefined : 0)
    if (!stepped) return
    take(stepped.text)
    requestAnimationFrame(() => input.current?.setSelectionRange(stepped.from, stepped.to))
  }
  const choose = (next: { css: string; token?: PageEditToken }) => {
    setDraft(null)
    setListOpen(false)
    editing.setValue(what, next.css, next.token)
  }
  const swatch = isColour(what) ? names.find(one => one.name === token)?.value ?? css : null
  const own = names.filter(one => !one.isScale)
  const scale = names.filter(one => one.isScale)
  const weights = what === 'font-weight' ? PAGE_EDIT_WEIGHTS.map(weight => ({ css: String(weight), name: t(`browser.edits.weights.${weight}`) })) : []

  return (
    <div className={className} data-edit-field={what}>
      <label htmlFor={id} className="mb-0.5 block truncate text-secondary" title={label}>{label}</label>
      <div className="relative">
        {swatch !== null && <span aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 rounded-sm border border-strong" style={{ background: swatch }} />}
        <Input
          ref={input}
          id={id}
          type="text"
          autoComplete="off"
          enterKeyHint="done"
          spellCheck={false}
          value={what === 'font-weight' && draft === null ? weights.find(one => one.css === css)?.name ?? css : text}
          aria-invalid={isWrong || undefined}
          aria-describedby={isWrong ? `${id}-wrong` : undefined}
          onChange={event => take(event.target.value)}
          onFocus={event => event.target.select()}
          onBlur={() => setDraft(null)}
          onKeyDown={onKeyDown}
          className={cn(swatch !== null && 'pl-8', (names.length > 0 || weights.length > 0) && 'pr-8 max-md:pr-11', 'max-md:h-11')}
        />
        {(names.length > 0 || weights.length > 0) && (
          <Popover open={isListOpen} onOpenChange={setListOpen}>
            <PopoverTrigger asChild>
              <button type="button" aria-label={t('browser.edits.names', { what: label })} className="absolute inset-y-0 right-0 flex w-8 max-md:w-11 items-center justify-center rounded-r-md text-tertiary hover:text-foreground">
                <ChevronDown className="size-4" aria-hidden="true" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-60 p-0" onCloseAutoFocus={(event) => { event.preventDefault(); input.current?.focus() }}>
              <Command>
                {names.length > 8 && <CommandInput placeholder={t('browser.edits.search')} className="text-label" />}
                <CommandList className="max-h-64">
                  <CommandEmpty>{t('browser.edits.noName')}</CommandEmpty>
                  {weights.length > 0 && (
                    <CommandGroup>
                      {weights.map(one => <Choice key={one.css} name={one.name} value={one.css} isNow={one.css === css} onSelect={() => choose(one)} />)}
                    </CommandGroup>
                  )}
                  {own.length > 0 && (
                    <CommandGroup heading={t('browser.edits.ownNames')}>
                      {own.map(one => <Choice key={one.name} name={one.name} value={shownValue(what, one.value)} colour={isColour(what) ? one.value : undefined} isNow={one.name === token} onSelect={() => choose({ css: one.css, token: one })} />)}
                    </CommandGroup>
                  )}
                  {scale.length > 0 && (
                    <CommandGroup heading={t('browser.edits.scaleNames')}>
                      {scale.map(one => <Choice key={one.name} name={one.name} value={shownValue(what, one.value)} colour={isColour(what) ? one.value : undefined} isNow={one.name === token} onSelect={() => choose({ css: one.css, token: one })} />)}
                    </CommandGroup>
                  )}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        )}
      </div>
      {isWrong && <p id={`${id}-wrong`} className="mt-0.5 text-meta text-destructive">{t('browser.edits.noValue')}</p>}
    </div>
  )
}

function Choice({ name, value, colour, isNow, onSelect }: { name: string; value: string; colour?: string; isNow: boolean; onSelect: () => void }) {
  return (
    <CommandItem value={`${name} ${value}`} onSelect={onSelect} className="gap-2">
      {colour !== undefined && <span aria-hidden="true" className="size-3.5 shrink-0 rounded-sm border border-strong" style={{ background: colour }} />}
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span className="shrink-0 text-meta text-secondary">{value}</span>
      <Check className={cn('size-3.5 shrink-0', !isNow && 'invisible')} aria-hidden="true" />
    </CommandItem>
  )
}

const byName = (names: PageEditToken[], text: string) => names.find(token => token.name.toLowerCase() === text.trim().toLowerCase())
const shownColour = (css: string, t: (key: string) => string) => (shownValue('color', css) === 'none' ? t('browser.edits.none') : css)
/** A variable is said by what it is now: `24`, not `var(--text-2xl)`. */
const shownNumber = (what: PageEditStyle, css: string, names: PageEditToken[]) => shownValue(what, names.find(token => token.css === css)?.value ?? css)
