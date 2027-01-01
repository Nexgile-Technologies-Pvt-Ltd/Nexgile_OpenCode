/** Opens everything connected to a page or a requirement. The sheet itself comes with its own code (`ConnectionsHost.tsx`). */
import { openSheet } from '../components/sheet-address'
import { connectionsSheet } from './connections-address'

/** The mark of the press, for the measurement of how long the map takes (`ConnectionsSheet.tsx`). */
export const PRESS_MARK = 'specs.connections.press'

/** Opens everything connected to `of`. Pressed twice, it is open once. */
export function openConnections(of: string): void {
  const sheet = connectionsSheet({ of })
  if (!sheet) return
  performance.mark(PRESS_MARK)
  openSheet(sheet)
}
