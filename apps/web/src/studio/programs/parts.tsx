/** What the cards of the page "Studio for programs" share: tabs over examples, and a button that copies one. */
import { useRef, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'

export const LINK = 'inline-flex min-h-6 items-center gap-1.5 text-label-sm font-medium text-accent underline-offset-4 hover:underline'
export const CODE = 'min-w-0 overflow-auto whitespace-pre rounded-lg border border-border bg-sunken p-3 text-start font-mono text-label-sm [font-variant-ligatures:none] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export type Copied = { what: string; done: boolean } | null

export function CopyButton({ text, name, label, copied, onCopied }: { text: string; name: string; label: string; copied: Copied; onCopied(copied: Copied): void }) {
  const { t } = useTranslation()
  const copy = () => {
    // No clipboard: an insecure page, or the browser says no. The text can still be selected
    const write = async () => navigator.clipboard.writeText(text)
    void write().then(() => onCopied({ what: name, done: true }), () => onCopied({ what: name, done: false }))
  }
  const isDone = copied?.what === name && copied.done
  // whoever says to the computer what stands on a button has to be understood after the press too
  return <SecondaryButton onClick={copy} aria-label={isDone ? `${t('studio.programs.build.copied')}. ${label}` : label} className="min-h-9 shrink-0 gap-1.5" data-programs-copy={name}><Copy aria-hidden="true" className="size-4 shrink-0" />{t(isDone ? 'studio.programs.build.copied' : 'studio.programs.build.copy')}</SecondaryButton>
}

/** What became of the copy, for the eye and for a screen reader. */
export function CopiedLine({ copied }: { copied: Copied }) {
  const { t } = useTranslation()
  return <p role="status" data-press-result="" className="text-label-sm empty:sr-only" data-programs-copied={copied ? (copied.done ? 'yes' : 'no') : ''}>{copied && t(copied.done ? 'studio.programs.build.wasCopied' : 'studio.programs.build.copyFailed')}</p>
}

/** `id`: the tabs are `<id>-tab-<name>`, and what they open is `<id>-panel`. The arrow keys, Home and End go from one to the next. */
export function ExampleTabs<Name extends string>({ id, names, open, onOpen, nameOf }: { id: string; names: readonly Name[]; open: Name; onOpen(name: Name): void; nameOf(name: Name): string }) {
  const tabs = useRef<Partial<Record<Name, HTMLButtonElement | null>>>({})
  const onKey = (event: KeyboardEvent<HTMLElement>, at: number) => {
    const isRtl = getComputedStyle(event.currentTarget).direction === 'rtl'
    const next = ({ ArrowRight: at + (isRtl ? -1 : 1), ArrowLeft: at + (isRtl ? 1 : -1), Home: 0, End: names.length - 1 } as Partial<Record<string, number>>)[event.key]
    if (next === undefined) return
    event.preventDefault()
    const name = names[(next + names.length) % names.length]!
    onOpen(name)
    tabs.current[name]?.focus()
  }
  return (
    <div role="tablist" aria-labelledby={`${id}-title`} className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg bg-sunken p-1 max-sm:w-full">
      {names.map((name, at) => (
        <button
          key={name} ref={(element) => { tabs.current[name] = element }} type="button" role="tab" id={`${id}-tab-${name}`} aria-selected={open === name} aria-controls={`${id}-panel`} tabIndex={open === name ? 0 : -1}
          onClick={() => onOpen(name)} onKeyDown={(event) => onKey(event, at)} data-programs-tab={name}
          className={`rounded-md px-3 py-1.5 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${open === name ? 'bg-raised text-foreground shadow-lift-1' : 'text-secondary hover:text-foreground'}`}
        >
          {nameOf(name)}
        </button>
      ))}
    </div>
  )
}
