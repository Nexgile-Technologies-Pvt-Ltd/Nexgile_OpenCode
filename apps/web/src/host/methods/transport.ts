/** The connection to the runner, as the shared app's transport banner reads it (WEB-01). */
import type { WebHostMethods } from './types'

export const transportMethods: WebHostMethods = ({ client }) => ({
  getTransportConnectionState: async () => client.getConnectionState(),
  onTransportConnectionStateChanged: callback => client.onConnectionStateChanged(callback),
  reconnectTransport: async () => {
    client.reconnectNow()
  },
  isChannelAvailable: channel => client.isChannelAvailable(channel),
})
