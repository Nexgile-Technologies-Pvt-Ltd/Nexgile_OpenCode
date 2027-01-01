/**
 * Dictation in the web app (EVR-3), behind `cloud.dictation_languages`: on the pages of an organisation, and in a workspace, which asks its own
 * connections. The model on this computer is one for both.
 */
import i18n from 'i18next'
import { hostRoleAllows } from '@/host'
import type { WorkspaceAccess } from '@/host/types'
import type { BrowserSpeech } from '@/dictation/browser-speech'
import type { HostDictation } from '@/dictation/source'
import { workspaceSource } from '@/dictation/workspace-source'
import { channelMinRole } from '../host/shared-app-host'
import { useSetFlag } from '../shell/flags'
import { platform } from '../shell/platform'
import { browserSpeech } from './engine'
import { modelAddresses, orgSource, withoutOf } from './org-source'

const speeches = new Map<string, BrowserSpeech>()
/** One model in memory, whatever page it was loaded from. */
function speechOf(orgId: string): BrowserSpeech {
  const speech = speeches.get(orgId) ?? browserSpeech((choice) => modelAddresses(platform, orgId, choice, () => i18n.t('dictation.model.notFetched')))
  speeches.set(orgId, speech)
  return speech
}

export function orgDictation(orgId: string): HostDictation {
  const source = orgSource(platform, orgId)
  return {
    useOn: () => useSetFlag('cloud.dictation_languages', orgId),
    sourceFor: () => source,
    speech: speechOf(orgId),
  }
}

export function workspaceDictation(orgId: string, workspaceAccess: WorkspaceAccess | undefined): HostDictation {
  return {
    ...orgDictation(orgId),
    sourceFor: (folder) => workspaceSource(folder, {
      maySend: () => hostRoleAllows({ workspaceAccess, minRoleOf: channelMinRole }, 'input:transcribeVoice'),
      without: async () => withoutOf(await platform.call('ai.dictation.get', { params: { orgId } })),
    }),
  }
}

let ofWorkspace: { orgId: string; dictation: HostDictation } | null = null

/** The workspace that is open: the fields beside its chats ask its connections too. */
export function keepWorkspaceDictation(orgId: string, dictation: HostDictation): () => void {
  const own = { orgId, dictation }
  ofWorkspace = own
  return () => { if (ofWorkspace === own) ofWorkspace = null }
}

const ofPages = new Map<string, HostDictation>()
/** Who listens to a field of this page. */
export function dictationHere(orgId: string, inWorkspace: boolean): HostDictation {
  if (inWorkspace && ofWorkspace?.orgId === orgId) return ofWorkspace.dictation
  const dictation = ofPages.get(orgId) ?? orgDictation(orgId)
  ofPages.set(orgId, dictation)
  return dictation
}
