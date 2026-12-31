/** The browser's push subscription as the platform wants it (EVR-1). Pure; the page and the service worker use it. */
import type { PushDeviceInput } from '@nexgile/platform-client'

export interface SubscriptionLike {
  endpoint: string
  options?: { applicationServerKey?: ArrayBuffer | null }
  toJSON(): { endpoint?: string; keys?: Record<string, string> }
  unsubscribe(): Promise<boolean>
}

export interface PushManagerLike {
  getSubscription(): Promise<SubscriptionLike | null>
  subscribe(options: { userVisibleOnly: true; applicationServerKey: Uint8Array<ArrayBuffer> }): Promise<SubscriptionLike>
}

export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const text = atob(base64url.replace(/-/g, '+').replace(/_/g, '/'))
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  return bytes
}

/** Whether the browser subscribed with this key; null when the browser does not say with which. */
export function isWithKey(subscription: SubscriptionLike, publicKey: string): boolean | null {
  const used = subscription.options?.applicationServerKey
  if (!used) return null
  const have = new Uint8Array(used)
  const want = keyBytes(publicKey)
  return have.length === want.length && have.every((byte, i) => byte === want[i])
}

const plain = (key: string) => key.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** The address and the two keys, or null when the browser gave a subscription without keys (messages with words need them). */
export function subscriptionOf(subscription: SubscriptionLike): PushDeviceInput['subscription'] | null {
  const { endpoint, keys } = subscription.toJSON()
  if (!endpoint || !keys?.p256dh || !keys.auth) return null
  return { endpoint, keys: { p256dh: plain(keys.p256dh), auth: plain(keys.auth) } }
}
