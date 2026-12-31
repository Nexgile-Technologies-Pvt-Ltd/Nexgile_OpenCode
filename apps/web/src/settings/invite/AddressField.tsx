/**
 * One field for many addresses: each becomes a chip on Enter, a comma, a semicolon or a space, and a pasted list becomes chips at
 * once. What is no address stays as text, with the reason under the field. Enter never sends anything. Leaving the field
 * changes nothing: a new chip would move the button away from under the press that sends.
 */
import { forwardRef, useEffect, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { readAddresses, type InviteAddress } from './addresses'
import type { KeptAddress } from './invite-all'

export interface AddressFieldProps {
  id: string
  addresses: readonly KeptAddress[]
  text: string
  error: string | null
  disabled: boolean
  onText(text: string): void
  /** The addresses found in the text, and what stays in the field. */
  onAdd(found: readonly InviteAddress[], rest: string): void
  onRemove(email: string): void
  /** Enter with something in it that is no address. */
  onWrong(): void
}

export const AddressField = forwardRef<HTMLInputElement, AddressFieldProps>(function AddressField({ id, addresses, text, error, disabled, onText, onAdd, onRemove, onWrong }, ref) {
  const { t } = useTranslation()
  const [said, setSaid] = useState('')
  const refused = addresses.filter(one => one.problem)

  // a long list scrolls inside the field: the end of it, where one goes on writing, stays in sight
  useEffect(() => {
    if (document.activeElement?.id === id) document.activeElement.scrollIntoView({ block: 'nearest' })
  }, [addresses.length, id])

  function add(value: string): boolean {
    const { found, rest } = readAddresses(value)
    if (found.length === 0) return false
    onAdd(found, rest)
    setSaid(found.length > 5 ? t('web.settings.invite.addedMany', { count: found.length }) : t('web.settings.invite.added', { email: found.map(one => one.email).join(', ') }))
    return true
  }
  function remove(email: string) {
    onRemove(email)
    setSaid(t('web.settings.invite.removed', { email }))
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (text.trim() && !add(text)) onWrong()
    } else if (event.key === 'Backspace' && text === '' && addresses.length > 0) {
      event.preventDefault()
      remove(addresses.at(-1)!.email)
    }
  }
  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData('text/plain')
    if (readAddresses(pasted).found.length === 0) return
    event.preventDefault()
    add([text, pasted].filter(part => part.trim()).join('\n'))
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-label font-semibold">{t('web.settings.invite.addresses')}</label>
        {addresses.length > 5 && <span className="text-label-sm text-secondary" data-invite-count={addresses.length}>{t('web.settings.invite.count', { count: addresses.length })}</span>}
      </div>
      <div className={`flex max-h-80 flex-wrap items-center gap-2 overflow-y-auto rounded-md border bg-raised px-2 py-1 focus-within:ring-2 focus-within:ring-accent ${error ? 'border-destructive' : 'border-control'}`}>
        {addresses.length > 0 && (
          <ul className="contents" aria-label={t('web.settings.invite.chosen')} data-invite-addresses={addresses.length}>
            {addresses.map(({ email, problem }) => (
              <li key={email} className={`flex min-w-0 max-w-full items-center rounded-md ps-3 text-label-sm font-medium ${problem ? 'bg-destructive-tint text-destructive' : 'bg-accent-tint text-accent'}`} data-invite-address={email}>
                <span className="min-w-0 [overflow-wrap:anywhere]">{email}</span>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={t('web.settings.invite.remove', { email })}
                  onClick={() => {
                    remove(email)
                    document.getElementById(id)?.focus()
                  }}
                  className="grid size-9 shrink-0 place-items-center rounded-md hover:bg-fill-hover focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <input
          ref={ref}
          id={id}
          type="text"
          inputMode="email"
          name="invite-addresses"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={text}
          readOnly={disabled}
          placeholder={addresses.length > 0 ? t('web.settings.invite.addAnother') : t('web.settings.invite.example')}
          aria-invalid={error || refused.length > 0 ? true : undefined}
          aria-describedby={[`${id}-hint`, error ? `${id}-error` : null, refused.length > 0 ? `${id}-refused` : null].filter(Boolean).join(' ')}
          onChange={(event) => {
            const { value } = event.target
            if (!/[,;]|\S\s$/.test(value) || !add(value)) onText(value)
          }}
          enterKeyHint="done"
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className="h-8 min-w-0 flex-1 basis-56 bg-transparent px-1 text-label-sm text-foreground outline-none placeholder:text-secondary"
        />
      </div>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('web.settings.invite.addressesHint')}</p>
      {error && <p id={`${id}-error`} className="text-label-sm text-destructive">{error}</p>}
      {refused.length > 0 && (
        <ul id={`${id}-refused`} className="flex flex-col gap-1 text-label-sm text-destructive" data-invite-refused={refused.length}>
          {refused.map(({ email, problem }) => <li key={email} className="[overflow-wrap:anywhere]">{t('web.settings.invite.refused', { email, reason: t(problem!.key, problem!.values) })}</li>)}
        </ul>
      )}
      <p className="sr-only" role="status">{said}</p>
    </div>
  )
})
