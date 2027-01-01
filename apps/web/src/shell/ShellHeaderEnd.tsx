/** The shell header's right end: notifications, help and the organisation switcher. */
import { ShellNotificationBell } from '../notifications/shell-parts'
import { HelpMenu } from './HelpMenu'
import { OrgSwitcher } from './OrgSwitcher'
import { useKnownSession } from './session'

export function ShellHeaderEnd() {
  // The switcher comes with the answer who is signed in, and pushes Help to the left by its width: Help waits for it (shell-header.css)
  const waits = useKnownSession().state === 'loading'
  return (
    <>
      <ShellNotificationBell />
      <span className={waits ? 'shell-waits' : 'contents'}><HelpMenu /></span>
      <OrgSwitcher />
    </>
  )
}
