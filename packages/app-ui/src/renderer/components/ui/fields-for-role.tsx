import * as React from 'react'
import { useRoleAllows } from '@/host'

/**
 * Settings that a person may read without being allowed to change them: every control inside is off for whoever the
 * server would refuse `channel`. One element in both cases, so a role that changes in the open page keeps what is typed.
 */
export function FieldsForRole({ channel, className, children }: { channel: string; className?: string; children: React.ReactNode }) {
  const mayChange = useRoleAllows(channel)
  return (
    <fieldset disabled={!mayChange} className={className} data-fields-for={channel}>
      {children}
    </fieldset>
  )
}
