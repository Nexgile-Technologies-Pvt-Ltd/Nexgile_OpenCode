/**
 * Voice input for the composer: record from the microphone in this window, then have one of the
 * user's connections transcribe it (`input:transcribeVoice`) and hand the words to `onText`.
 *
 * One turn is idle → starting (asking for the microphone) → recording → transcribing → idle.
 * Cancel drops the recording at any point; a reply for a cancelled turn is ignored.
 */

import * as React from 'react'

export type VoiceState = 'idle' | 'starting' | 'recording' | 'transcribing'

export interface VoiceSettings {
  /** `MediaDeviceInfo.deviceId`, or '' for the system default. */
  deviceId: string
  /** ISO-639-1 code, or 'auto'. */
  language: string
  /** The connection that transcribes, or '' for the first that can. */
  engine: string
}

/** The longest dictation: it stops by itself and transcribes what it has. */
export const MAX_DICTATION_MS = 5 * 60 * 1000

/** Why the microphone could not record, as a message key. */
export function microphoneErrorKey(error: unknown): string {
  const name = error instanceof DOMException || error instanceof Error ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'voice.errorDenied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'voice.errorNoDevice'
  if (name === 'NotReadableError' || name === 'AbortError') return 'voice.errorBusy'
  return 'voice.errorUnavailable'
}

/** The recording format: Opus in WebM where the recorder has it (every provider reads it). */
function recorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined
  for (const type of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']) {
    if (MediaRecorder.isTypeSupported(type)) return type
  }
  return undefined
}

/** WAV's 44-byte header for 16-bit mono PCM. */
function wavHeader(sampleCount: number, rate: number): ArrayBuffer {
  const header = new ArrayBuffer(44)
  const view = new DataView(header)
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)) }
  text(0, 'RIFF')
  view.setUint32(4, 36 + sampleCount * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, sampleCount * 2, true)
  return header
}

/** The rate speech-to-text models work at: smaller uploads, nothing lost for speech. */
const SPEECH_RATE = 16000

/**
 * The recording as 16 kHz mono WAV. Every engine reads WAV (Gemini does not read WebM), and at
 * 16 kHz five minutes stay under 10 MB. Null when the recording cannot be decoded.
 */
export async function toSpeechWav(recording: Blob): Promise<Blob | null> {
  try {
    const decoder = new AudioContext()
    let decoded: AudioBuffer
    try {
      decoded = await decoder.decodeAudioData(await recording.arrayBuffer())
    } finally {
      void decoder.close().catch(() => {})
    }
    const length = Math.max(1, Math.ceil(decoded.duration * SPEECH_RATE))
    const offline = new OfflineAudioContext(1, length, SPEECH_RATE)
    const source = offline.createBufferSource()
    source.buffer = decoded
    source.connect(offline.destination)
    source.start()
    const samples = (await offline.startRendering()).getChannelData(0)
    const pcm = new Int16Array(samples.length)
    for (let i = 0; i < samples.length; i++) {
      const sample = Math.max(-1, Math.min(1, samples[i]!))
      pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
    }
    return new Blob([wavHeader(pcm.length, SPEECH_RATE), pcm.buffer], { type: 'audio/wav' })
  } catch (error) {
    console.warn('[voice] could not convert the recording to WAV, sending it as recorded:', error)
    return null
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export interface VoiceDictation {
  state: VoiceState
  /** Seconds recorded so far. */
  elapsed: number
  /** Input level, 0 to 1, while recording. */
  level: number
  /** The last failure, as text to show by the mic; cleared by the next start. */
  error: string | null
  start: () => void
  /** Stop and transcribe. */
  stop: () => void
  /** Stop and drop the recording. */
  cancel: () => void
  clearError: () => void
}

export function useVoiceDictation({ settings, onText, describeError }: {
  settings: VoiceSettings
  onText: (text: string) => void
  /** Message key (and values) → the text shown. */
  describeError: (key: string, values?: Record<string, string>) => string
}): VoiceDictation {
  const [state, setState] = React.useState<VoiceState>('idle')
  const [elapsed, setElapsed] = React.useState(0)
  const [level, setLevel] = React.useState(0)
  const [error, setError] = React.useState<string | null>(null)

  const stateRef = React.useRef<VoiceState>('idle')
  const setTurnState = React.useCallback((next: VoiceState) => {
    stateRef.current = next
    setState(next)
  }, [])

  // The live turn: its id (a reply for an older one is dropped) and what it holds open
  const turnRef = React.useRef(0)
  const streamRef = React.useRef<MediaStream | null>(null)
  const recorderRef = React.useRef<MediaRecorder | null>(null)
  const chunksRef = React.useRef<Blob[]>([])
  const audioContextRef = React.useRef<AudioContext | null>(null)
  const frameRef = React.useRef<number | null>(null)
  const timerRef = React.useRef<ReturnType<typeof setInterval> | null>(null)
  const capRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const discardRef = React.useRef(false)

  const settingsRef = React.useRef(settings)
  settingsRef.current = settings
  const onTextRef = React.useRef(onText)
  onTextRef.current = onText
  const describeRef = React.useRef(describeError)
  describeRef.current = describeError

  /** Let go of the microphone, the meter and the timers. */
  const release = React.useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    frameRef.current = null
    if (timerRef.current) clearInterval(timerRef.current)
    timerRef.current = null
    if (capRef.current) clearTimeout(capRef.current)
    capRef.current = null
    streamRef.current?.getTracks().forEach(track => track.stop())
    streamRef.current = null
    void audioContextRef.current?.close().catch(() => {})
    audioContextRef.current = null
    setLevel(0)
  }, [])

  const transcribe = React.useCallback(async (turn: number, blob: Blob) => {
    if (blob.size === 0) {
      setError(describeRef.current('voice.errorNothingRecorded'))
      setTurnState('idle')
      return
    }
    setTurnState('transcribing')
    try {
      const { language, engine } = settingsRef.current
      const upload = await toSpeechWav(blob) ?? blob
      if (turn !== turnRef.current) return
      const result = await window.electronAPI.transcribeVoice({
        audioBase64: await blobToBase64(upload),
        mimeType: upload.type || 'audio/webm',
        language: language || 'auto',
        ...(engine ? { connectionSlug: engine } : {}),
      })
      if (turn !== turnRef.current) return
      if (!result.ok) {
        setError(result.message)
      } else if (!result.text) {
        setError(describeRef.current('voice.errorNoSpeech'))
      } else {
        onTextRef.current(result.text)
      }
    } catch (err) {
      if (turn !== turnRef.current) return
      setError(describeRef.current('voice.errorTranscribe', { reason: err instanceof Error ? err.message : String(err) }))
    }
    if (turn === turnRef.current) setTurnState('idle')
  }, [setTurnState])

  const stop = React.useCallback(() => {
    if (stateRef.current === 'recording' && recorderRef.current?.state === 'recording') {
      discardRef.current = false
      recorderRef.current.stop()
    }
  }, [])

  const cancel = React.useCallback(() => {
    turnRef.current += 1
    discardRef.current = true
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    recorderRef.current = null
    release()
    setTurnState('idle')
  }, [release, setTurnState])

  const start = React.useCallback(() => {
    if (stateRef.current !== 'idle') return
    const turn = ++turnRef.current
    setError(null)
    setElapsed(0)
    setTurnState('starting')
    void (async () => {
      let stream: MediaStream
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('No media devices', 'NotSupportedError')
        const { deviceId } = settingsRef.current
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        }).catch(async (err: unknown) => {
          // The chosen microphone was unplugged: record from the default one instead
          if (deviceId && err instanceof DOMException && err.name === 'OverconstrainedError') {
            return navigator.mediaDevices.getUserMedia({ audio: true })
          }
          throw err
        })
      } catch (err) {
        if (turn !== turnRef.current) return
        setError(describeRef.current(microphoneErrorKey(err)))
        setTurnState('idle')
        return
      }
      if (turn !== turnRef.current) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      streamRef.current = stream

      const mimeType = recorderMimeType()
      let recorder: MediaRecorder
      try {
        recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      } catch (err) {
        release()
        setError(describeRef.current('voice.errorUnavailable'))
        setTurnState('idle')
        console.warn('[voice] MediaRecorder failed:', err)
        return
      }
      recorderRef.current = recorder
      chunksRef.current = []
      discardRef.current = false
      recorder.ondataavailable = event => { if (event.data.size > 0) chunksRef.current.push(event.data) }
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || mimeType || 'audio/webm' })
        chunksRef.current = []
        release()
        if (discardRef.current || turn !== turnRef.current) return
        void transcribe(turn, blob)
      }
      // A microphone that goes away mid-dictation ends it with what was said so far
      stream.getAudioTracks()[0]?.addEventListener('ended', () => { if (recorder.state === 'recording') recorder.stop() })

      // The level meter: how loud the input is, so the user sees it hears them
      try {
        const context = new AudioContext()
        audioContextRef.current = context
        const analyser = context.createAnalyser()
        analyser.fftSize = 512
        context.createMediaStreamSource(stream).connect(analyser)
        const samples = new Float32Array(analyser.fftSize)
        let last = 0
        const tick = (now: number) => {
          analyser.getFloatTimeDomainData(samples)
          let sum = 0
          for (const sample of samples) sum += sample * sample
          const rms = Math.sqrt(sum / samples.length)
          if (now - last > 50) {
            last = now
            // Square root: speech sits around 0.05–0.15 RMS, which should read as a lively meter
            setLevel(Math.min(1, Math.sqrt(rms) * 2.2))
          }
          frameRef.current = requestAnimationFrame(tick)
        }
        frameRef.current = requestAnimationFrame(tick)
      } catch {
        // No meter: recording still works
      }

      const startedAt = Date.now()
      timerRef.current = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 250)
      capRef.current = setTimeout(() => { if (recorder.state === 'recording') recorder.stop() }, MAX_DICTATION_MS)
      recorder.start(250)
      setTurnState('recording')
    })()
  }, [release, setTurnState, transcribe])

  // Leaving the chat lets go of the microphone
  React.useEffect(() => () => {
    turnRef.current += 1
    discardRef.current = true
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    release()
  }, [release])

  return { state, elapsed, level, error, start, stop, cancel, clearError: () => setError(null) }
}
