/** Small pieces of the page Connect (BTN-3): a card, code that can be copied, a field that saves when it is left, and one of the other ways in. */
import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import type { LucideIcon } from 'lucide-react'
import { outOfItsPlace } from '@nexgile/ui/from-right'
import { SecondaryButton } from '../../../pages/page-parts'
import { SPECS_FIELD, SPECS_LABEL, SPECS_PANEL } from '../../components/specs-styles'
import { selectAll } from './copy'

/** A button of a card: as high as a finger where a finger presses. */
export const SMALL_BUTTON = 'min-h-8 gap-1.5 rounded-lg !px-3 !text-label-sm pointer-coarse:min-h-11'

export function Card({ title, aside, children, ...data }: { title: string; aside?: ReactNode; children: ReactNode } & Record<`data-${string}`, string>) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} {...data}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="text-label-lg font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

const TONES = { accent: 'bg-accent-tint text-accent', good: 'bg-success-tint text-success', quiet: 'bg-foreground/[0.06] text-secondary' } as const

export function Chip({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-caption font-medium ${TONES[tone]}`}>{children}</span>
}

/** Code to copy: with the button beside it, or with the keyboard, for which all of it is selected as soon as the focus is on it. */
export function CodeBlock({ label, code, codeRef, ...data }: { label: string; code: string; codeRef?: Ref<HTMLPreElement> } & Record<`data-${string}`, string>) {
  return (
    <pre
      ref={codeRef}
      dir="ltr"
      tabIndex={0}
      role="region"
      aria-label={label}
      onFocus={(event) => event.currentTarget.matches(':focus-visible') && selectAll(event.currentTarget)}
      className="min-w-0 overflow-x-hidden rounded-lg bg-[#1f2a30] px-3 py-2.5 font-mono text-label-sm whitespace-pre-wrap text-[#d7e6e4] outline-none [font-variant-ligatures:none] wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      {...data}
    >{code}</pre>
  )
}

/** A value with a button that copies it, and what came of that. */
export function CopyButton({ words, label, copiedLabel, codeOf, isPrimary = false }: { words: string; label: string; copiedLabel: string; codeOf: () => Element | null; isPrimary?: boolean }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<boolean | null>(null)
  useEffect(() => setCopied(null), [words])
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <SecondaryButton
        className={`${SMALL_BUTTON} ${isPrimary ? 'font-semibold' : ''}`}
        onClick={() => {
          const written = navigator.clipboard?.writeText(outOfItsPlace(words)) ?? Promise.reject(new Error('no clipboard'))
          written.then(
            () => setCopied(true),
            () => {
              selectAll(codeOf())
              setCopied(false)
            },
          )
        }}
      >{label}</SecondaryButton>
      <span role="status" className="text-label-sm text-foreground/70">{copied === null ? '' : copied ? copiedLabel : t('specs.feedback.connect.copy.byHand')}</span>
    </span>
  )
}

/**
 * Words that show in the live example while they are typed, and are saved when the field is left or with Enter. Escape brings back
 * what is saved. What somebody else changes meanwhile does not take away what is typed.
 */
export function WordsField({ label, hint, value, stored = value, placeholder, maxLength, error, onType, onDone, area = false, ...data }: {
  label: string
  hint?: string
  /** As it is saved, or was typed last. */
  value: string
  /** As it is saved, where `value` may be something that was refused. */
  stored?: string
  placeholder?: string
  maxLength: number
  error?: string | null
  onType?(typed: string): void
  /** The field was left with something else in it than before; `from` is what was saved when the person began to type. */
  onDone(typed: string, from: string): void
  area?: boolean
} & Record<`data-${string}`, string>) {
  const id = useId()
  const [typed, setTyped] = useState<string | null>(null)
  const before = useRef(value)
  const from = useRef(stored)
  const done = () => {
    if (typed === null) return
    if (typed !== before.current) onDone(typed, from.current)
    setTyped(null)
  }
  const props = {
    id,
    value: typed ?? value,
    placeholder,
    maxLength,
    spellCheck: false,
    autoComplete: 'off',
    'aria-invalid': error ? (true as const) : undefined,
    'aria-describedby': [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined,
    onChange: (event: { target: { value: string } }) => {
      // news of a colleague may change it until the first key, and not any more after it
      if (typed === null) {
        before.current = value
        from.current = stored
      }
      setTyped(event.target.value)
      onType?.(event.target.value)
    },
    onBlur: done,
    enterKeyHint: 'done' as const,
    onKeyDown: (event: { key: string; preventDefault(): void; stopPropagation(): void; nativeEvent: { isComposing: boolean } }) => {
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
        event.preventDefault()
        done()
      } else if (event.key === 'Escape' && typed !== null) {
        event.stopPropagation()
        onType?.(before.current)
        setTyped(null)
      }
    },
    ...data,
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className={SPECS_LABEL}>{label}</label>
      {area ? <textarea rows={2} className={`${SPECS_FIELD} py-2 font-mono`} {...props} /> : <input type="text" className={SPECS_FIELD} {...props} />}
      {hint && <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>}
      {error && <p id={`${id}-error`} role="alert" className="text-label-sm text-destructive">{error}</p>}
    </div>
  )
}

/** One of the other ways in: what it is, how it stands, and below it what there is to set up. */
export function Way({ name, icon: Icon, title, text, state, action, panel, isKept = false }: {
  name: string
  icon: LucideIcon
  title: string
  text: ReactNode
  state?: ReactNode
  /** The button at the end; `isOpen` when it opens the panel. */
  action?: { label: string; isOpen: boolean; onPress(): void } | null
  panel?: ReactNode
  /** Once opened the panel stays, so that words typed in it and not saved are there when it is opened again. Not for one that shows a key once. */
  isKept?: boolean
}) {
  const id = useId()
  const isOpen = action?.isOpen === true
  const [wasOpen, setWasOpen] = useState(isOpen)
  if (isOpen && !wasOpen) setWasOpen(true)
  return (
    <li className="flex min-w-0 flex-col gap-3 py-3 first:pt-0 last:pb-0" data-connect-way={name}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        <div className="min-w-0 flex-1 basis-44">
          <h3 id={`${id}-title`} className="text-label font-semibold">{title}</h3>
          <p className="text-label-sm text-foreground/70 wrap-anywhere">{text}</p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {state}
          {action && (
            <SecondaryButton
              className={SMALL_BUTTON}
              aria-expanded={action.isOpen}
              aria-controls={action.isOpen ? `${id}-panel` : undefined}
              aria-describedby={`${id}-title`}
              onClick={action.onPress}
              data-connect-open={name}
            >{action.label}</SecondaryButton>
          )}
        </div>
      </div>
      {(isOpen || (isKept && wasOpen)) && panel && <div id={`${id}-panel`} hidden={!isOpen} className="@container flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-sunken p-3 sm:p-4" data-connect-panel={isOpen ? name : undefined}>{panel}</div>}
    </li>
  )
}
