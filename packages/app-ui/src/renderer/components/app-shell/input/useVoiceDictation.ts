/**
 * Voice input for the composer: record from the microphone in this window, then have the user's
 * connection transcribe it (`input:transcribeVoice`), or Whisper on this computer when no
 * connection can (`local-whisper.ts`), and hand the words to `onText`. Dictation is in English.
 *
 * A host without the local model (`localSpeechModel`, the web: its model comes from huggingface.co)
 * asks which connections can transcribe before it opens the microphone, and says so when none can
 * (`web.voice.noTranscriber`) instead of recording.
 *
 * A custom endpoint is offered on trust and may have no speech service; the next connection, or this
 * computer, then transcribes the same recording.
 *
 * One turn is idle → starting (asking for the microphone) → recording → transcribing → idle.
 * Cancel drops the recording at any point; a reply for a cancelled turn is ignored. A chat that is left while it is
 * recorded lets go of the microphone and drops the recording; one that is left while its words are transcribed gets them.
 */

import * as React from 'react'
import type { VoiceEngine, VoiceTranscriptionResult } from '@nexgile/server-core/services'
import type { BudgetEndNotice } from '@nexgile/shared/budgets'
import { awaitDictation } from '@/lib/empty-chat'
import { LocalWhisperError, transcribeLocally } from './local-whisper'
import { SPEECH_SAMPLE_RATE, bytesToBase64, decodeToPcm, encodeWav, joinTranscripts, splitAtQuietPoints } from './voice-audio'

export type VoiceState = 'idle' | 'starting' | 'recording' | 'transcribing'

export interface VoiceSettings {
  /** `MediaDeviceInfo.deviceId`, or '' for the system default. */
  deviceId: string
}

/** The spoken language every dictation is transcribed in (ISO-639-1). */
export const DICTATION_LANGUAGE = 'en'

/**
 * The engine a dictation uses: the first connection that can transcribe (the default connection
 * first), else (`null`) Whisper on this computer, which every setup has. One that costs while a budget in money is at its end would refuse.
 */
export function pickVoiceEngine(engines: VoiceEngine[]): VoiceEngine | null {
  return engines.find(({ budgetEnd }) => !budgetEnd) ?? null
}

/** The budget that keeps every engine from transcribing. */
const budgetEndIn = (engines: VoiceEngine[]): BudgetEndNotice | undefined => engines.find(({ budgetEnd }) => budgetEnd)?.budgetEnd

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

async function blobToBase64(blob: Blob): Promise<string> {
  return bytesToBase64(new Uint8Array(await blob.arrayBuffer()))
}

export interface VoiceDictation {
  state: VoiceState
  /** Seconds recorded so far. */
  elapsed: number
  /** Input level, 0 to 1, while recording. */
  level: number
  /** While transcribing on this computer the first time: how much of the model is downloaded (0 to 1). */
  progress: number | null
  /** The last failure, as text to show by the mic; cleared by the next start. */
  error: string | null
  start: () => void
  /** Stop and transcribe. */
  stop: () => void
  /** Stop and drop the recording. */
  cancel: () => void
  /**
   * The end of a press-and-hold: transcribe what was recorded, or drop a recording that is still
   * starting (the microphone heard nothing yet).
   */
  letGo: () => void
  clearError: () => void
}

/** From here on a recording holds words that somebody would have to say again. */
export const KEPT_FROM_SECONDS = 3

/** What a dictation says when no connection can transcribe and the host has no local model. */
export const NO_TRANSCRIBER_KEY = 'web.voice.noTranscriber'

/** Why nothing could transcribe: what the last connection said, then what the person can do about it. */
export function noTranscriberText(advice: string, refusal?: string): string {
  return refusal ? `${refusal} ${advice}` : advice
}

export function useVoiceDictation({ settings, onText, onError, onDropped, describeError, localModel = true, sessionId, describeBudgetEnd }: {
  settings: VoiceSettings
  /** The words. Also called after the mic is gone, when its chat was left while they were being transcribed. */
  onText: (text: string) => void
  /** A failure, once each time, as the text `error` holds; also after the mic is gone. `again` tries the same recording once more. */
  onError?: (text: string, again?: () => void) => void
  /** Somebody cancelled a recording they had spoken into: `giveBack` transcribes it after all. */
  onDropped?: (giveBack: () => void) => void
  /** Whisper on this device when no connection can transcribe (false on the web, `localSpeechModel`). */
  localModel?: boolean
  /** The chat the words are for: it counts as written in while they are transcribed, so leaving it keeps it. */
  sessionId?: string | null
  /** Message key (and values) → the text shown. */
  describeError: (key: string, values?: Record<string, string>) => string
  /** What the person reads when a budget in money is at its end (CTL-1). */
  describeBudgetEnd: (end: BudgetEndNotice) => string
}): VoiceDictation {
  const [state, setState] = React.useState<VoiceState>('idle')
  const [elapsed, setElapsed] = React.useState(0)
  const [level, setLevel] = React.useState(0)
  const [progress, setProgress] = React.useState<number | null>(null)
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
  /** Cancel dropped the recording, not a chat that was left: it can be given back */
  const cancelledRef = React.useRef(false)
  const startedAtRef = React.useRef(0)

  const settingsRef = React.useRef(settings)
  settingsRef.current = settings
  const onTextRef = React.useRef(onText)
  onTextRef.current = onText
  const onErrorRef = React.useRef(onError)
  onErrorRef.current = onError
  const onDroppedRef = React.useRef(onDropped)
  onDroppedRef.current = onDropped
  const fail = React.useCallback((text: string, again?: () => void) => {
    setError(text)
    onErrorRef.current?.(text, again)
  }, [])
  const describeRef = React.useRef(describeError)
  describeRef.current = describeError
  const describeBudgetEndRef = React.useRef(describeBudgetEnd)
  describeBudgetEndRef.current = describeBudgetEnd
  const localModelRef = React.useRef(localModel)
  localModelRef.current = localModel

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

  const transcribe = React.useCallback(async (turn: number, blob: Blob, seconds: number) => {
    if (blob.size === 0) {
      fail(describeRef.current('voice.errorNothingRecorded'))
      setTurnState('idle')
      return
    }
    setError(null)
    setTurnState('transcribing')
    setProgress(null)
    // Nobody says minutes of words twice because a connection was down: the recording is kept until it is heard or refused
    const again = () => { if (stateRef.current === 'idle') void transcribeRef.current?.(++turnRef.current, blob, seconds) }
    const arrived = sessionId ? awaitDictation(sessionId) : undefined
    const live = () => turn === turnRef.current
    /** Decodes the recording to 16 kHz mono, saying so when it can't. */
    const decode = async (): Promise<Float32Array | null> => {
      try {
        return await decodeToPcm(blob)
      } catch (err) {
        if (live()) fail(describeRef.current('voice.errorDecode', { reason: err instanceof Error ? err.message : String(err) }))
        return null
      }
    }

    /** The words of the recording from one connection; null once the turn is over. */
    const transcribeWith = async (engine: VoiceEngine): Promise<{ text: string } | { refused: Extract<VoiceTranscriptionResult, { ok: false }> } | null> => {
      if (engine.format === 'webm' && (!engine.maxSeconds || seconds <= engine.maxSeconds)) {
        // The recording as it is
        const result = await window.electronAPI.transcribeVoice({
          audioBase64: await blobToBase64(blob),
          mimeType: blob.type || 'audio/webm',
          language: DICTATION_LANGUAGE,
          connectionSlug: engine.connectionSlug,
        })
        return result.ok ? { text: result.text } : { refused: result }
      }
      // WAV, in pieces the service takes (DeepSeek 120 s, z.ai 30 s), cut at pauses
      const samples = await decode()
      if (!samples || !live()) return null
      const texts: string[] = []
      for (const piece of splitAtQuietPoints(samples, SPEECH_SAMPLE_RATE, engine.maxSeconds)) {
        const result = await window.electronAPI.transcribeVoice({
          audioBase64: bytesToBase64(encodeWav(piece, SPEECH_SAMPLE_RATE)),
          mimeType: 'audio/wav',
          language: DICTATION_LANGUAGE,
          connectionSlug: engine.connectionSlug,
        })
        if (!live()) return null
        if (!result.ok) return { refused: result }
        texts.push(result.text)
      }
      return { text: joinTranscripts(texts) }
    }

    try {
      const engines: VoiceEngine[] = await window.electronAPI.getVoiceEngines?.().catch(() => []) ?? []
      if (!live()) return
      let text: string | undefined
      let refusal: string | undefined
      let budgetEnd = budgetEndIn(engines)

      for (let engine = pickVoiceEngine(engines); engine && text === undefined; engine = pickVoiceEngine(engines)) {
        const result = await transcribeWith(engine)
        if (!result || !live()) return
        if ('text' in result) {
          text = result.text
        } else if (result.refused.code === 'endpoint_missing' || result.refused.budgetEnd) {
          if (result.refused.budgetEnd) budgetEnd = result.refused.budgetEnd
          else refusal ??= result.refused.message
          engines.splice(engines.indexOf(engine), 1)
        } else {
          fail(result.refused.message, again)
          return
        }
      }
      if (text === undefined) {
        if (!localModelRef.current) {
          fail(budgetEnd ? describeBudgetEndRef.current(budgetEnd) : noTranscriberText(describeRef.current(NO_TRANSCRIBER_KEY), refusal), again)
          return
        }
        // Whisper on this computer (downloads its model the first time)
        const samples = await decode()
        if (!samples || !live()) return
        text = await transcribeLocally(samples, DICTATION_LANGUAGE, fraction => { if (live()) setProgress(fraction) })
      }

      if (!live()) return
      if (!text) fail(describeRef.current('voice.errorNoSpeech'))
      else onTextRef.current(text)
    } catch (err) {
      if (!live()) return
      const reason = err instanceof Error ? err.message : String(err)
      if (err instanceof LocalWhisperError) {
        fail(describeRef.current(err.stage === 'load' ? 'voice.errorModelDownload' : 'voice.errorLocal', { reason }), again)
      } else {
        fail(describeRef.current('voice.errorTranscribe', { reason }), again)
      }
    } finally {
      arrived?.()
      if (live()) {
        setProgress(null)
        setTurnState('idle')
      }
    }
  }, [fail, sessionId, setTurnState])
  const transcribeRef = React.useRef<typeof transcribe | null>(null)
  transcribeRef.current = transcribe

  const stop = React.useCallback(() => {
    if (stateRef.current === 'recording' && recorderRef.current?.state === 'recording') {
      discardRef.current = false
      recorderRef.current.stop()
    }
  }, [])

  const cancel = React.useCallback(() => {
    turnRef.current += 1
    discardRef.current = true
    cancelledRef.current = true
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    recorderRef.current = null
    release()
    setTurnState('idle')
  }, [release, setTurnState])

  const letGo = React.useCallback(() => {
    if (stateRef.current === 'recording') stop()
    else if (stateRef.current === 'starting') cancel()
  }, [stop, cancel])

  const start = React.useCallback(() => {
    if (stateRef.current !== 'idle') return
    const turn = ++turnRef.current
    setError(null)
    setElapsed(0)
    setTurnState('starting')
    void (async () => {
      if (!localModelRef.current) {
        // No model on this device: only a connection can transcribe, so ask before the microphone
        const engines = await window.electronAPI.getVoiceEngines?.().catch(() => []) ?? []
        if (turn !== turnRef.current) return
        if (!pickVoiceEngine(engines)) {
          const budgetEnd = budgetEndIn(engines)
          fail(budgetEnd ? describeBudgetEndRef.current(budgetEnd) : describeRef.current(NO_TRANSCRIBER_KEY))
          setTurnState('idle')
          return
        }
      }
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
        fail(describeRef.current(microphoneErrorKey(err)))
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
        fail(describeRef.current('voice.errorUnavailable'))
        setTurnState('idle')
        console.warn('[voice] MediaRecorder failed:', err)
        return
      }
      recorderRef.current = recorder
      chunksRef.current = []
      let startedAt = Date.now()
      discardRef.current = false
      cancelledRef.current = false
      recorder.ondataavailable = event => { if (event.data.size > 0) chunksRef.current.push(event.data) }
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || mimeType || 'audio/webm' })
        chunksRef.current = []
        release()
        const seconds = (Date.now() - startedAt) / 1000
        if (discardRef.current || turn !== turnRef.current) {
          if (cancelledRef.current && seconds >= KEPT_FROM_SECONDS && blob.size > 0) {
            onDroppedRef.current?.(() => { if (stateRef.current === 'idle') void transcribe(++turnRef.current, blob, seconds) })
          }
          return
        }
        void transcribe(turn, blob, seconds)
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

      startedAt = Date.now()
      startedAtRef.current = startedAt
      timerRef.current = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 250)
      capRef.current = setTimeout(() => { if (recorder.state === 'recording') recorder.stop() }, MAX_DICTATION_MS)
      recorder.start(250)
      setTurnState('recording')
    })()
  }, [fail, release, setTurnState, transcribe])

  // Leaving the chat lets go of the microphone. What was said until then still goes to `onText`, as words that are
  // already being transcribed do: they were said for that chat, and up to five minutes of them would be lost.
  React.useEffect(() => () => {
    if (stateRef.current === 'transcribing') return
    if (recorderRef.current?.state === 'recording' && (Date.now() - startedAtRef.current) / 1000 >= KEPT_FROM_SECONDS) {
      discardRef.current = false
      recorderRef.current.stop()
      return
    }
    turnRef.current += 1
    discardRef.current = true
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    release()
  }, [release])

  return { state, elapsed, level, progress, error, start, stop, cancel, letGo, clearError: () => setError(null) }
}
