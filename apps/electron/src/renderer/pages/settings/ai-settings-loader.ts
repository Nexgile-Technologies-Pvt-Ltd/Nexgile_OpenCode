import type { ElectronAPI } from '../../../shared/types'

type AiSettingsApi = Pick<ElectronAPI,
  'getWorkspaces' | 'getDefaultThinkingLevel' | 'getExtendedPromptCache' |
  'getEnable1MContext' | 'getAutoCompactWindow' | 'getSubagentModel' | 'getNewSessionModelChoice' | 'getHookModel' | 'getIntentDetection' | 'getRtkEnabled' | 'getRtkStatus' | 'getCredentialHealth'>

/** Load the initial page as one snapshot, including the connection list and health banner.
 * Sequential RPCs used to insert whole sections above already-visible controls. */
export async function loadAiSettings(api: AiSettingsApi, refreshConnections: () => Promise<void>) {
  const [workspaces, thinking, extendedCache, enable1M, autoCompactWindow, subagentModel, hookModel, intentDetection, rtkEnabled, rtkStatus, health, newSessionModelChoice] = await Promise.all([
    api.getWorkspaces(),
    api.getDefaultThinkingLevel(),
    api.getExtendedPromptCache(),
    api.getEnable1MContext(),
    api.getAutoCompactWindow(),
    api.getSubagentModel(),
    api.getHookModel(),
    api.getIntentDetection(),
    api.getRtkEnabled(),
    api.getRtkStatus(),
    api.getCredentialHealth(),
    api.getNewSessionModelChoice(),
    refreshConnections(),
  ])
  return { workspaces, thinking, extendedCache, enable1M, autoCompactWindow, subagentModel, hookModel, intentDetection, rtkEnabled, rtkStatus, health, newSessionModelChoice }
}
