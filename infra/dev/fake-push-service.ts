/**
 * The push service of a made-up browser in the local stack (EVR-1), as a part of `fake-documents.ts`: platform-api sends its messages for
 * phones and computers to `http://127.0.0.1:4140/push/<id>` (`PLATFORM_PUSH_TEST_ORIGIN`). It is `apps/platform-api/test/fakes/fake-push.ts`,
 * which is as strict as the real ones and opens every message as the browser would. The browser of an end-to-end test subscribes with the
 * command `pushbrowser`, reads with `pushmessages` what arrived, and hands it to its own service worker.
 */
import { createFakePush, type FakeBrowser } from '../../apps/platform-api/test/fakes/fake-push.ts'
import type { SourceAnswer, SourceRequest } from '../../apps/platform-api/test/fakes/source-server.ts'

type Input = Record<string, any>
type Need = <T>(value: T | undefined | null, name: string) => T

export function fakePushService(origin: () => string) {
  let kept: ReturnType<typeof createFakePush> | null = null
  const browsers = new Map<string, FakeBrowser>()
  // the port is known only when the server listens
  const push = () => (kept ??= createFakePush({ origin: origin(), under: 'push/' }))
  return {
    /** null: none of its addresses. */
    async answer(request: SourceRequest): Promise<SourceAnswer | null> {
      const { method, headers, url } = request
      const answer = push().answer(new Request(url.href, { method, headers, ...(method === 'POST' && { body: Buffer.from(request.body) }) }))
      if (!answer) return null
      const { status, headers: sent } = await answer
      return { status, headers: Object.fromEntries(sent) }
    },
    commands: (need: Need) => ({
      pushbrowser: {
        takes: '{ key }: a browser that subscribes with the key of the platform; answers what `PushManager.subscribe` gives a page, and its id',
        run(i: Input) {
          const browser = push().browser(need(i.key, 'key') as string)
          browsers.set(browser.id, browser)
          return { id: browser.id, subscription: browser.subscription }
        },
      },
      pushmessages: {
        takes: '{ id }: what arrived at the browser, opened, the oldest first, and why messages of anybody were refused',
        run(i: Input) {
          return { messages: found(i, need).messages, problems: push().problems }
        },
      },
      pushdevice: {
        takes: '{ id, online?, refuses?: { status, retryAfter?, times? } | null }: the device is off or on again; the push service refuses its messages',
        run(i: Input) {
          const browser = found(i, need)
          if (i.refuses !== undefined) browser.refuses = i.refuses
          if (i.online === false) browser.online = false
          if (i.online === true) browser.comesOnline()
        },
      },
    }),
  }
  function found(i: Input, need: Need): FakeBrowser {
    const browser = browsers.get(need(i.id, 'id') as string)
    if (!browser) throw new Error(`no browser ${i.id}: pushbrowser makes one`)
    return browser
  }
}

export type FakePushService = ReturnType<typeof fakePushService>
