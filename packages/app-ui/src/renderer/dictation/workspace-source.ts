/** A workspace turns speech into text at its own AI connections (EVR-3): with the key that it has, and with the names of the project in the open folder. */
import type { VoiceEngine } from '@nexgile/server-core/services/voice-transcription'
import { bytesToBase64, encodeWav } from '@/components/app-shell/input/voice-audio'
import { SPEECH_RATE } from './resample'
import type { Heard } from './session'
import type { DictationSource, WithoutConnection } from './source'

export interface WorkspaceSourceDeps {
  /** Whether the person may have speech sent to a connection here. */
  maySend: () => boolean
  /** What the organisation chose, where the host knows it (the web app). */
  without?: () => Promise<WithoutConnection | undefined>
}

export function workspaceSource(folder: () => string | null | undefined, { maySend, without }: WorkspaceSourceDeps): DictationSource {
  const api = () => window.electronAPI
  return {
    async ways() {
      if (!maySend()) return { connections: [], without: 'reads' }
      // The workspace hears of a new choice a little later than the page
      const [engines, why] = await Promise.all([api().getVoiceEngines?.() as Promise<VoiceEngine[]> | undefined, without?.().catch(() => undefined)])
      if (why) return { connections: [], without: why }
      const connections = (engines ?? []).map(({ connectionSlug, connectionName, budgetEnd }) => ({ slug: connectionSlug, name: connectionName, ...(budgetEnd ? { end: budgetEnd } : {}) }))
      return connections.length > 0 ? { connections } : { connections, without: 'none' }
    },
    async hear(connection, { samples, language, names }): Promise<Heard> {
      const answer = await api().transcribeVoice({
        audioBase64: bytesToBase64(encodeWav(samples, SPEECH_RATE)),
        mimeType: 'audio/wav',
        connectionSlug: connection,
        names: [...names],
        ...(language === 'auto' ? {} : { language }),
      })
      if (answer.ok) return { ok: true, text: answer.text, language: answer.language ?? null }
      return { ok: false, code: answer.budgetEnd ? 'budget' : answer.code, message: answer.message, ...(answer.budgetEnd ? { end: answer.budgetEnd } : {}) }
    },
    async names() {
      const workingDirectory = folder()
      return workingDirectory ? api().chatContextNames({ workingDirectory }) : []
    },
  }
}
