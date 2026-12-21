import type { ReactNode } from 'react'

export const PROJECT_SETTINGS_SECTION = 'min-w-0 rounded-xl border border-border bg-sunken p-4 sm:p-5'

export function ProjectSettingsHeading({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
  return (
    <header className="flex min-w-0 flex-col gap-1.5 border-b border-border pb-4">
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      <p className="text-label-sm text-muted-foreground">{description}</p>
      {children}
    </header>
  )
}
