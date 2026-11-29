/**
 * The connection to the runner, as the shared app's transport banner reads it (WEB-01), and
 * which channels the screens may use: the web host's answer (`availability.ts`), not the runner's
 * handshake alone.
 */
import type { WebHostMethods } from './types'

export const transportMethods: WebHostMethods = ({ client, availability }) => ({
  getTransportConnectionState: async () => client.getConnectionState(),
  onTransportConnectionStateChanged: callback => client.onConnectionStateChanged(callback),
  reconnectTransport: async () => {
    client.reconnectNow()
  },
  isChannelAvailable: channel => availability.isChannelAvailable(channel),
})
