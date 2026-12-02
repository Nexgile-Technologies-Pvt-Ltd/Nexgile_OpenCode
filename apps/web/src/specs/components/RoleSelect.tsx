/**
 * The project role choice of the Members tab (SPC-16 step 5) and the help that says what each role may do, in plain
 * words: the matrix of `docs/specs/roles.md` (SPC-01), and how the organisation role shapes it.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SPECS_ROLES, type SpecsRole } from '@nexgile/platform-client'
import { ROLE_KEYS } from './parts'

export function RoleSelect({ value, options, onChange, label, disabled = false, id }: { value: SpecsRole; options: readonly SpecsRole[]; onChange(role: SpecsRole): void; label: string; disabled?: boolean; id?: string }) {
  const { t } = useTranslation()
  return (
    <select
      id={id}
      value={value}
      aria-label={label}
      disabled={disabled}
      data-member-role={value}
      onChange={event => onChange(event.target.value as SpecsRole)}
      className="h-8 rounded-md border border-border bg-background px-2 text-label-sm"
    >
      {options.map(role => <option key={role} value={role}>{t(ROLE_KEYS[role])}</option>)}
    </select>
  )
}

export const ROLE_HELP_KEYS: Record<SpecsRole, string> = {
  owner: 'specs.members.help.owner',
  admin: 'specs.members.help.admin',
  editor: 'specs.members.help.editor',
  commenter: 'specs.members.help.commenter',
  viewer: 'specs.members.help.viewer',
}

/** "About roles": a button that shows and hides the roles in plain words (Escape hides them and returns the focus). */
export function RoleHelp() {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])
  return (
    <div className="flex flex-col gap-2" data-role-help="">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        onClick={() => setOpen(value => !value)}
        className="w-fit rounded-sm text-label-sm font-medium text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        {t('specs.members.help.button')}
      </button>
      <div id={`${id}-panel`} hidden={!open} className="rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm">
        <dl className="flex flex-col gap-2">
          {SPECS_ROLES.map(role => (
            <div key={role} className="flex flex-col gap-0.5">
              <dt className="font-medium">{t(ROLE_KEYS[role])}</dt>
              <dd className="text-foreground/80">{t(ROLE_HELP_KEYS[role])}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-foreground/80">{t('specs.members.help.organisation')}</p>
        <p className="mt-1 text-foreground/80">{t('specs.members.help.lastOwner')}</p>
      </div>
    </div>
  )
}
