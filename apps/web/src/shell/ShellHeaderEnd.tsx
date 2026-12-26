/** The shell header's right end: notifications, help and the organisation switcher. */
import { ShellNotificationBell } from '../notifications/shell-parts'
import { HelpMenu } from './HelpMenu'
import { OrgSwitcher } from './OrgSwitcher'

export function ShellHeaderEnd() {
  return (
    <>
      <ShellNotificationBell />
      <HelpMenu />
      <OrgSwitcher />
    </>
  )
}
