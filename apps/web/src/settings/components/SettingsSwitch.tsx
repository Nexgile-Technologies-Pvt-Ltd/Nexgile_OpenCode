import type { ComponentPropsWithoutRef } from 'react'

/** Keep a native checkbox for keyboard interaction and high-contrast mode. A finger has 44 px of it, with what lies around the drawn switch. */
export function SettingsSwitch(props: Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'role'>) {
  return (
    <input
      {...props}
      type="checkbox"
      role="switch"
      className="relative h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-foreground/55 before:absolute before:left-0.5 before:top-0.5 before:size-4 before:rounded-full before:bg-raised before:shadow-lift-1 checked:bg-accent-solid checked:before:translate-x-4 checked:before:bg-on-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 motion-safe:before:transition-transform pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-3 forced-colors:appearance-auto forced-colors:before:hidden"
    />
  )
}
