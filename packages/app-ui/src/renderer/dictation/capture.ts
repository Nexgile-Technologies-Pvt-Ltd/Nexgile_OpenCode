/** The microphone of a dictation (EVR-3): its sound as 16,000 values a second while it lasts, and nothing of it afterwards. */
import workletUrl from './capture-worklet.js?url&no-inline'
import type { Capture, CaptureEvents } from './microphone'
import { Resampler } from './resample'

async function openMicrophone(deviceId: string): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('No media devices', 'NotSupportedError')
  // No filter for noise: it is made for people's ears and takes away what a speech model needs
  const wanted: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: false, autoGainControl: true }
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { ...wanted, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) } })
  } catch (error) {
    // The chosen one was pulled out: the usual one of the computer
    if (deviceId && error instanceof DOMException && error.name === 'OverconstrainedError') return navigator.mediaDevices.getUserMedia({ audio: wanted })
    throw error
  }
}

/** Opens the microphone (`''`: the usual one). It throws what the browser throws: `microphoneProblem` says why. */
export async function startCapture(deviceId: string, { onSamples, onGone, onMuted }: CaptureEvents, signal: AbortSignal): Promise<Capture> {
  const stream = await openMicrophone(deviceId)
  const context = new AudioContext({ latencyHint: 'interactive' })
  let isStopped = false
  const stop = (): void => {
    if (isStopped) return
    isStopped = true
    for (const track of stream.getTracks()) track.stop()
    void context.close().catch(() => {})
  }
  try {
    if (signal.aborted) throw new DOMException('Stopped', 'AbortError')
    await context.audioWorklet.addModule(workletUrl)
    // A page that opened without a click may have its sound asleep
    if (context.state === 'suspended') await context.resume()
    if (signal.aborted) throw new DOMException('Stopped', 'AbortError')
    const node = new AudioWorkletNode(context, 'nexgile-capture', { numberOfInputs: 1, numberOfOutputs: 0 })
    const resampler = new Resampler(context.sampleRate)
    node.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (!isStopped) onSamples(resampler.push(event.data))
    }
    context.createMediaStreamSource(stream).connect(node)
    const track = stream.getAudioTracks()[0]
    track?.addEventListener('ended', () => {
      if (isStopped) return
      stop()
      onGone()
    })
    if (onMuted) {
      let isMuted = false
      const look = (): void => {
        // Some browsers mute the microphone, others halt the sound of the page
        const isNow = track?.muted === true || (context.state as string) === 'interrupted'
        if (isStopped || isNow === isMuted) return
        isMuted = isNow
        onMuted(isMuted)
      }
      track?.addEventListener('mute', look)
      track?.addEventListener('unmute', look)
      context.addEventListener('statechange', look)
    }
  } catch (error) {
    stop()
    throw error
  }
  return { stop }
}
