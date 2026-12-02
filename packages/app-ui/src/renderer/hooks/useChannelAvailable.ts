/**
 * Whether the server this window talks to offers an RPC channel (`window.electronAPI.isChannelAvailable`), read
 * again after each reconnect, when the server may be another one with other channels (a workspace's runner that
 * restarted, WEB-05). The desktop's own server offers its channels from the start; the web app's runner offers
 * the terminal (RUN-07) and the Browser panel (RUN-06, RUN-14) only where they are wired (WEB-08).
 */
import * as React from 'react'

function offered(channel: string): boolean {
  if (typeof window === 'undefined') return false
  const api = window.electronAPI
  return typeof api?.isChannelAvailable === 'function' ? api.isChannelAvailable(channel) : !!api
}

export function useChannelAvailable(channel: string): boolean {
  const [available, setAvailable] = React.useState(() => offered(channel))
  React.useEffect(() => {
    setAvailable(offered(channel))
    return window.electronAPI?.onReconnected?.(() => setAvailable(offered(channel)))
  }, [channel])
  return available
}
