/**
 * How often this window came back to its server after the connection was lost (a computer that slept, another network, a
 * cloud workspace's runner that restarted).
 *
 * The server forgets what a window watches when its connection ends: open files, the explorer's folders, a debug session,
 * the documents of the language servers. An effect that asks the server to watch something takes this number as a
 * dependency, so it asks again. What changed in between was not told: read it again too.
 */
import * as React from 'react'

export function useReconnectCount(): number {
  const [count, setCount] = React.useState(0)
  React.useEffect(() => window.electronAPI?.onReconnected?.(() => setCount(n => n + 1)), [])
  return count
}
