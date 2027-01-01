/** Parts of the box in which a chat program is set up: its fields, its switches, and whether the chat program reaches the Runtime. */
import { type ReactNode, useId, useState } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Field } from '../../ui/PageField.tsx'
import { Switch } from '../../ui/Switch.tsx'
import type { Draft, Held, TextField } from '../form.ts'

/** Why the chat program may not reach the Runtime, and what to do then. */
export function Reach({ held: { reach, title }, hasLine, isTold }: { held: Held; /** The Runtime can open a line to it instead. */ hasLine: boolean; /** The bot has told it the address. */ isTold: boolean }) {
  const { t } = useTexts()
  if (reach === 'seen') return null
  if (reach === 'open') return isTold ? null : <p className="text-label text-secondary">{t('channels.reach.open', { channel: title })}</p>
  return (
    <Notice kind="bad" title={t(`channels.reach.${reach}`, { channel: title })}>
      <ul className="mt-1 list-disc space-y-1 ps-5">
        {hasLine && <li>{t('channels.reach.line', { channel: title })}</li>}
        <li>{t('channels.reach.door', { channel: title })}</li>
        <li>{t('channels.reach.mail')}</li>
      </ul>
    </Notice>
  )
}

interface TextFieldsProps {
  fields: readonly TextField[]
  draft: Draft
  isLocked: boolean
  wrong: ReadonlyMap<string, ReactNode>
  set(name: string, text: string): void
}

export function TextFields({ fields, draft, isLocked, wrong, set }: TextFieldsProps) {
  const { t } = useTexts()
  return (
    <div className="space-y-4">
      {fields.map(({ name, label, hint, longest, isRequired, isColour }) => {
        const text = draft.texts[name]!
        return (
          <Field key={name} field={name} label={t(label)} hint={hint && t(hint)} error={wrong.get(name) ?? null}>
            {(shared) => (
              <span className="flex items-center gap-2">
                <input {...shared} value={text} maxLength={longest} readOnly={isLocked} required={isRequired} spellCheck={false} autoComplete="off" autoCapitalize="none" onChange={(event) => set(name, event.target.value)} />
                {isColour && /^#[0-9a-f]{6}$/i.test(text.trim()) && <span aria-hidden className="size-6 shrink-0 rounded-md border forced-color-adjust-none" style={{ background: text.trim() }} />}
              </span>
            )}
          </Field>
        )
      })}
    </div>
  )
}

const SUMMARY = 'flex min-h-9 items-center gap-1 text-label font-medium underline underline-offset-2 pointer-coarse:min-h-11'

/** What the app may do in the chat program, each with its reason. Whoever allows the app there asks for it. */
export function Rights({ channel, rights, why }: { channel: string; rights: readonly string[]; why: Readonly<Record<string, TextKey>> }) {
  const { t } = useTexts()
  return (
    <details>
      <summary className={SUMMARY}>{t('channels.rights', { channel })}</summary>
      <dl className="space-y-2 pt-2 text-label sm:space-y-1">
        {rights.map((right) => (
          <div key={right} className="gap-x-3 sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,5fr)]">
            <dt>
              <code className="break-all">{right}</code>
            </dt>
            <dd className="text-secondary">{why[right] && t(why[right])}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

export function More({ label, isOpen, children }: { label: string; isOpen: boolean; children: ReactNode }) {
  const [wasOpened, setOpened] = useState(isOpen)
  return (
    <details open={wasOpened || isOpen} onToggle={(event) => setOpened(event.currentTarget.open)}>
      <summary className={SUMMARY}>{label}</summary>
      <div className="pt-3">{children}</div>
    </details>
  )
}

/** On or off, with its words behind it. */
export function Yes({ name, label, hint, isOn, isLocked, error, set }: { name: string; label: string; hint: string | undefined; isOn: boolean; isLocked: boolean; error: ReactNode; set(isOn: boolean): void }) {
  const id = useId()
  return (
    <div data-field={name}>
      <label className="flex min-h-8 items-center gap-3 pointer-coarse:min-h-11">
        <Switch isOn={isOn} onTurn={set} disabled={isLocked} aria-invalid={error !== null} aria-describedby={[hint && `${id}-hint`, error !== null && `${id}-error`].filter(Boolean).join(' ') || undefined} />
        <span className="min-w-0 break-words">{label}</span>
      </label>
      {hint && (
        <p id={`${id}-hint`} className="ps-12 text-label text-secondary">
          {hint}
        </p>
      )}
      {error !== null && (
        <p id={`${id}-error`} className="mt-1 text-label font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
