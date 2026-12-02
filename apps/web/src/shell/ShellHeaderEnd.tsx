/** The shell header's right end: WEB-15's notification bell and WEB-03's organisation switcher. */
import { ShellNotificationBell } from '../notifications/shell-parts'
import { OrgSwitcher } from './OrgSwitcher'

export function ShellHeaderEnd() {
  return (
    <>
      <ShellNotificationBell />
      <OrgSwitcher />
    </>
  )
}
