import * as React from 'react'

/** A labelled block (a radio group, a picker, a text field) inside a group of a workstream's settings. */
export function ProjectSettingsBlock({ label, hint, children, labelId, testId }: {
  label: string
  hint?: React.ReactNode
  children: React.ReactNode
  labelId?: string
  testId?: string
}) {
  return (
    <div className="space-y-2 px-3.5 py-3" data-testid={testId}>
      <div id={labelId} className="text-label font-medium text-foreground">{label}</div>
      {children}
      {hint && <div className="text-label-sm text-tertiary">{hint}</div>}
    </div>
  )
}
