/**
 * The service worker subscribes again after the browser took its address away (EVR-1), with no page open. When nobody is signed in,
 * or the switch is off, nothing is done: the app does it when it is opened the next time (`store.ts`).
 */
import type { DeviceIs } from './device'
import { keyBytes, subscriptionOf, type PushManagerLike } from './subscription'

export interface RenewBrowser {
  /** The platform, with the cookies of the person. */
  ask(path: string, init?: RequestInit): Promise<Response>
  pushManager: PushManagerLike
  device: DeviceIs
  timeZone: string
}

export async function renewSubscription(b: RenewBrowser): Promise<void> {
  const [state, me] = await Promise.all(['/api/v1/me/push', '/api/v1/me'].map(async (path) => {
    const answer = await b.ask(path)
    if (!answer.ok) throw new Error(`${path} answered ${answer.status}`)
    return (await answer.json()) as { isOn?: boolean; publicKey?: string | null; csrfToken?: string }
  }))
  if (!state?.isOn || !state.publicKey || !me?.csrfToken) return
  const subscription = subscriptionOf(await b.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(state.publicKey) }))
  if (!subscription) return
  await b.ask('/api/v1/me/push/devices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken },
    body: JSON.stringify({ publicKey: state.publicKey, subscription, ...b.device, timeZone: b.timeZone }),
  })
}
