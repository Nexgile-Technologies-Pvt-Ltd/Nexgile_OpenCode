/** EVR-1: the browser took the address away while no page was open (`renew.ts`). */
import { describe, expect, test } from 'bun:test'
import { PushDeviceInput } from '@nexgile/platform-client'
import { renewSubscription } from '../renew'

const KEY = `B${'A'.repeat(85)}Q`
const device = { kind: 'phone', system: 'android', browser: 'chrome' } as const

function world(answers: Record<string, Response>) {
  const sent: Array<{ path: string; init?: RequestInit }> = []
  const made: Uint8Array[] = []
  return {
    sent,
    made,
    go: () =>
      renewSubscription({
        ask: async (path, init) => {
          sent.push({ path, ...(init && { init }) })
          return answers[path] ?? Response.json({ device: {} })
        },
        pushManager: {
          getSubscription: async () => null,
          subscribe: async ({ applicationServerKey }) => {
            made.push(applicationServerKey)
            return { endpoint: 'https://fcm.googleapis.com/fcm/send/new', options: {}, toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/new', keys: { p256dh: KEY, auth: 'a'.repeat(22) } }), unsubscribe: async () => true }
          },
        },
        device,
        timeZone: 'Europe/Berlin',
      }),
  }
}

describe('a new address', () => {
  test('is told to the platform with the session of the person, in the words of the route', async () => {
    const w = world({ '/api/v1/me/push': Response.json({ isOn: true, publicKey: KEY }), '/api/v1/me': Response.json({ csrfToken: 'token' }) })
    await w.go()
    expect(w.made).toHaveLength(1)
    const { init } = w.sent.find((s) => s.path === '/api/v1/me/push/devices')!
    expect(init).toMatchObject({ method: 'POST', headers: { 'X-CSRF-Token': 'token' } })
    expect(PushDeviceInput.parse(JSON.parse(init!.body as string))).toMatchObject({ ...device, publicKey: KEY, timeZone: 'Europe/Berlin', subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/new' } })
  })

  test('nobody is signed in: nothing is subscribed; the app does it when it is opened', async () => {
    const w = world({ '/api/v1/me/push': new Response(null, { status: 401 }), '/api/v1/me': new Response(null, { status: 401 }) })
    await expect(w.go()).rejects.toThrow('answered 401')
    expect(w.made).toEqual([])
  })

  test('the switch is off: nothing is subscribed', async () => {
    const w = world({ '/api/v1/me/push': Response.json({ isOn: false, publicKey: null }), '/api/v1/me': Response.json({ csrfToken: 'token' }) })
    await w.go()
    expect(w.made).toEqual([])
    expect(w.sent).toHaveLength(2)
  })
})
