/** A switch of a dialog, with what it does under its name. */
import { SettingsSwitch } from '../settings/components/SettingsSwitch'

export function SwitchLine({ label, hint, checked, disabled = false, onChange, name }: { label: string; hint: string; checked: boolean; disabled?: boolean; onChange(checked: boolean): void; name: string }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 text-label">
      <span className="min-w-0">{label}<span className="block text-label-sm text-secondary">{hint}</span></span>
      <SettingsSwitch checked={checked} disabled={disabled} onChange={({ target }) => onChange(target.checked)} data-switch={name} />
    </label>
  )
}
