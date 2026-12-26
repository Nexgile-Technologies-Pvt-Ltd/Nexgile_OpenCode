import { describe, expect, it, spyOn } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json'
import { sendRequestAnswer } from '../request-answer'

const refused = (code: string) => Object.assign(new Error(code), { code })

/** What the person sees of one answer: whether the card is gone, and the texts said. */
async function answer(send: () => Promise<unknown>) {
  const seen = { gone: false, said: [] as string[] }
  const quiet = spyOn(console, 'error').mockImplementation(() => {})
  const sent = await sendRequestAnswer(send, () => { seen.gone = true }, key => seen.said.push((en as Record<string, string>)[key] ?? key))
  quiet.mockRestore()
  return { ...seen, sent }
}

describe('an answer to a request that waits in the composer (#1247)', () => {
  it('keeps the request until the workspace has the answer', async () => {
    let gone = false
    let arrive: (value: boolean) => void = () => {}
    const sending = sendRequestAnswer(() => new Promise<boolean>(resolve => { arrive = resolve }), () => { gone = true }, () => {})
    await Promise.resolve()
    expect(gone).toBe(false)
    arrive(true)
    expect(await sending).toBe(true)
    expect(gone).toBe(true)
  })

  it('leaves the request and says so when the connection is gone', async () => {
    expect(await answer(async () => { throw new Error('Not connected') })).toEqual({
      sent: false,
      gone: false,
      said: ['Your answer was not sent. The request is still here: send your answer again.'],
    })
  })

  it("leaves the request for a viewer, whose refusal is already announced, and names a feature that is switched off", async () => {
    expect(await answer(async () => { throw refused('FORBIDDEN_ROLE') })).toEqual({ sent: false, gone: false, said: [] })
    expect((await answer(async () => { throw refused('FEATURE_DISABLED') })).said).toEqual([(en as Record<string, string>)['web.flags.disabled']!])
  })

  it('takes away a request that somebody else answered first, and says that this answer did not count', async () => {
    expect(await answer(async () => false)).toEqual({ sent: true, gone: true, said: ['Your answer came too late: the request was answered already, or nothing waits for it any more.'] })
    expect(await answer(async () => true)).toEqual({ sent: true, gone: true, said: [] })
  })
})
