import type { ReactNode } from 'react'

export const PROJECT_SETTINGS_SECTION = 'min-w-0 rounded-xl border border-border bg-sunken p-4 sm:p-5'

export function ProjectSettingsHeading({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
  // the page begins with what can be set: its bar has said already whose settings these are
  return (
    <header className="flex min-w-0 flex-col border-b border-border -mb-2 gap-0.5 pb-3">
      <h2 className="text-title">{title}</h2>
      <p className="text-label-sm text-muted-foreground">{description}</p>
      {children}
    </header>
  )
}
