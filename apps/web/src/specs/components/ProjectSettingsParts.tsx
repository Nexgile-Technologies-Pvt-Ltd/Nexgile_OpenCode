import type { ReactNode } from 'react'
import { useNewScreens } from '../hooks/useNewScreens'

export const PROJECT_SETTINGS_SECTION = 'min-w-0 rounded-xl border border-border bg-sunken p-4 sm:p-5'

export function ProjectSettingsHeading({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
  // the page begins with what can be set: its bar has said already whose settings these are
  const newScreens = useNewScreens()
  return (
    <header className={`flex min-w-0 flex-col border-b border-border ${newScreens ? '-mb-2 gap-0.5 pb-3' : 'gap-1.5 pb-4'}`}>
      <h2 className={newScreens ? 'text-title' : 'text-xl font-semibold tracking-tight'}>{title}</h2>
      <p className="text-label-sm text-muted-foreground">{description}</p>
      {children}
    </header>
  )
}
