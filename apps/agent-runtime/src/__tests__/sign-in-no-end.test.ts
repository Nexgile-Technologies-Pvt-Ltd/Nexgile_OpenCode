/** A sign-in service whose answer never comes to an end. What it says otherwise: sign-in.integration.ts. */
import { expect, test } from 'bun:test'
import { ServiceDown, SignInService } from '../sign-in/service.ts'

const MB = 1024 * 1024

test('an answer without an end is read up to 4 MB, and the service counts as one that is away', async () => {
  let sent = 0
  let isLetGo = false
  const fetch = async () =>
    new Response(new ReadableStream({
      pull(line) {
        sent += MB / 4
        // so that a reader without a limit fails and does not fill the machine
        if (sent > 100 * MB) return line.close()
        line.enqueue(new Uint8Array(MB / 4).fill(0x20))
      },
      cancel: () => void (isLetGo = true),
    }))
  const settings = { issuer: 'https://login.example.test', clientId: 'console' } as never
  const service = new SignInService(settings, { clock: { now: () => new Date() } as never, fetch, redirectUri: 'https://agents.example.test/back' })
  const problem = await service.begin({} as never).catch((error: unknown) => error)
  expect(problem).toBeInstanceOf(ServiceDown)
  expect([isLetGo, sent < 6 * MB]).toEqual([true, true])
})
