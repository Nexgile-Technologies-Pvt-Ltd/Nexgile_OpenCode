/**
 * Browser fixture of ../recording-place.browser.test.ts: the player of a recording of two minutes, in a browser that forgets where the recording
 * shall stand as long as it has not read the beginning of the file. So does Safari.
 */
import { createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { MeetingPlayer, type PlayerHandle } from '../../knowledge/meeting/MeetingPlayer'

setupI18n([initReactI18next])

const place = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')!
Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
  ...place,
  set(this: HTMLMediaElement, second: number) {
    if (this.readyState !== HTMLMediaElement.HAVE_NOTHING) place.set!.call(this, second)
  },
})

const SECONDS = 120
const PER_SECOND = 8_000

/** Silence as a WAV: one channel, a byte for each value. */
function silence(): Blob {
  const head = new DataView(new ArrayBuffer(44))
  const bytes = SECONDS * PER_SECOND
  const word = (at: number, letters: string) => [...letters].forEach((letter, index) => head.setUint8(at + index, letter.charCodeAt(0)))
  word(0, 'RIFF')
  head.setUint32(4, 36 + bytes, true)
  word(8, 'WAVEfmt ')
  head.setUint32(16, 16, true)
  head.setUint16(20, 1, true)
  head.setUint16(22, 1, true)
  head.setUint32(24, PER_SECOND, true)
  head.setUint32(28, PER_SECOND, true)
  head.setUint16(32, 1, true)
  head.setUint16(34, 8, true)
  word(36, 'data')
  head.setUint32(40, bytes, true)
  return new Blob([head, new Uint8Array(bytes).fill(128)], { type: 'audio/wav' })
}

export interface RecordingPlacePage {
  player: PlayerHandle
}
const player = createRef<PlayerHandle>()
Object.defineProperty(window, 'player', { get: () => player.current })
createRoot(document.getElementById('root')!).render(<MeetingPlayer ref={player} src={URL.createObjectURL(silence())} name="Weekly" seconds={SECONDS} />)
