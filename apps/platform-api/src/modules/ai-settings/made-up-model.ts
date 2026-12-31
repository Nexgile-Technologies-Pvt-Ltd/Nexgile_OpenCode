/** What stands in for a provider where a made-up model answers the questions of this program: in the local stack and in tests (`directModelFakeUrl`). */
import type { ChatModel } from './cowork-models.ts'

/** `https://<nowhere>` is asked there, and `toFake` leads it to the made-up model. */
export const FAKE_PROVIDER = 'https://made-up-model.invalid/v1'
/** `direct/scripted-<8 hex>`: a test put a model of its own behind the made-up one (`POST /_dev/upstreams`, infra/dev/fake-llm-front.ts), and that one answers. */
const OWN_MODEL = /^direct\/(scripted-[0-9a-f]{8})$/
export const scriptedName = (name: string | null): string | undefined => OWN_MODEL.exec(name ?? '')?.[1]
export const toFake = (fakeUrl: string): typeof fetch =>
  Object.assign((input: string | URL | Request, init?: RequestInit) => fetch(String(input instanceof Request ? input.url : input).replace(FAKE_PROVIDER, fakeUrl.replace(/\/+$/, '')), init), { preconnect: fetch.preconnect })

/** The model that a test put there for the chat; null: the provider of the connection answers, as everywhere outside of the local stack. */
export function scriptedModel(fakeUrl: string | null, asked: ChatModel): { asked: ChatModel; fetch: typeof fetch } | null {
  const id = fakeUrl === null ? undefined : scriptedName(asked.id)
  return id === undefined ? null : { asked: { ...asked, id, baseUrl: FAKE_PROVIDER }, fetch: toFake(fakeUrl!) }
}
