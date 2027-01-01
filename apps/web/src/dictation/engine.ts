/**
 * The speech model of the browser (EVR-3). It is much quicker with several processors, which a browser gives only to a page that is isolated from other
 * sites. The app itself cannot be: sign-in windows and the frames of artifacts need the others. So a small empty page inside it is
 * (`Document-Isolation-Policy`, `build/security-headers.ts`), and the worker runs there. A browser that does not know the policy runs it with one.
 */
import { BrowserSpeech, type SpeechPort, type SpeechReply } from '@/dictation/browser-speech'
import type { ModelChoice } from '@/dictation/browser-speech'
import type { ModelAddresses } from '@/dictation/speech-model'
import workerUrl from '@/dictation/speech-model.worker.ts?worker&url'

const PAGE = '/dictation-engine.html'

async function enginePort(): Promise<SpeechPort> {
  const frame = document.createElement('iframe')
  frame.src = PAGE
  frame.hidden = true
  frame.title = 'Speech to text on this computer'
  frame.setAttribute('aria-hidden', 'true')
  await new Promise<void>((resolve, reject) => {
    frame.onload = () => resolve()
    frame.onerror = () => reject(new Error('the page of the speech model did not load'))
    document.body.append(frame)
  })
  const { port1, port2 } = new MessageChannel()
  frame.contentWindow!.postMessage(workerUrl, location.origin, [port2])
  return {
    postMessage: (message, transfer) => port1.postMessage(message, transfer),
    onReply: (listener, onBroken) => {
      port1.onmessage = ({ data }: MessageEvent<SpeechReply | { broken: string }>) => ('broken' in data ? onBroken(data.broken) : listener(data))
    },
    close: () => {
      port1.close()
      frame.remove()
    },
  }
}

export const browserSpeech = (addressesOf: (choice: ModelChoice) => Promise<ModelAddresses>): BrowserSpeech => new BrowserSpeech(enginePort, addressesOf)
