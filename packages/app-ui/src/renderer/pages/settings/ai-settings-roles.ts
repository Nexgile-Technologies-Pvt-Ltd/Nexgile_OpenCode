/**
 * Who may change AI connections in Settings > AI (WEB-06, D11): only the workspace's owner adds, edits, renames,
 * duplicates or removes a connection (`useWorkspaceAccess() === 'owner'`); each control also follows RUN-10's lowest
 * role for the channel it calls (`useRoleAllows`), so an editor keeps Validate (`LLM_Connection:test`, which tests the
 * stored connection at its stored address) and a viewer sees the list read only. On the desktop every control shows.
 *
 * WEB-17 extends the notice with the organisation's shared connections (`allowWorkspaceConnections: false`), and a
 * connection the organisation shares (`org-*`, listed in the runner's `orgConnectionSlugs`) is read only in the
 * workspace: the runner's guard refuses to save, set up, duplicate or delete it, so its menu keeps only Set as default
 * and Validate.
 */
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { WorkspaceAccess } from '@/host'

/** The channels Settings > AI's controls call. */
export const AI_SETTINGS_CHANNELS = {
  save: RPC_CHANNELS.llmConnections.SAVE,
  duplicate: RPC_CHANNELS.llmConnections.DUPLICATE,
  setDefault: RPC_CHANNELS.llmConnections.SET_DEFAULT,
  test: RPC_CHANNELS.llmConnections.TEST,
  delete: RPC_CHANNELS.llmConnections.DELETE,
  setup: RPC_CHANNELS.settings.SETUP_LLM_CONNECTION,
  testSetup: RPC_CHANNELS.settings.TEST_LLM_CONNECTION_SETUP,
  getApiKey: RPC_CHANNELS.llmConnections.GET_API_KEY,
  listProviderModels: RPC_CHANNELS.llmConnections.LIST_PROVIDER_MODELS,
} as const

/** What one connection's ··· menu offers. */
export interface ConnectionRowActions {
  rename: boolean
  /** Add Profile: a copy of the connection (`LLM_Connection:duplicate`) */
  addProfile: boolean
  setDefault: boolean
  /** Edit, or Re-authenticate for a sign-in: the setup form, with the masked key */
  edit: boolean
  /** Validate Connection (`LLM_Connection:test`) */
  validate: boolean
  /** Mid-stream behaviour, reasoning effort and Model Settings: saved on the connection */
  settings: boolean
  delete: boolean
}

/** What Settings > AI shows for a role. */
export interface AiSettingsControls {
  /** Add, Edit and Remove (D11) */
  manage: boolean
  /** Add connection is offered (the owner, unless the organisation's policy keeps connections to its own, WEB-17) */
  add: boolean
  /** The note above the list: `cloud.ai.ownerManages` for others, `cloud.ai.rightMissing` for an owner whose own roles leave the settings out (CTL-3), `cloud.ai.orgConnectionsOnly` without Add */
  noticeKey: 'cloud.ai.ownerManages' | 'cloud.ai.rightMissing' | 'cloud.ai.orgConnectionsOnly' | null
  /** The Default section's connection and model (`LLM_Connection:setDefault`, `LLM_Connection:save`) */
  changeDefaults: boolean
}

export function aiSettingsControls(access: WorkspaceAccess, allows: (channel: string) => boolean, allowWorkspaceConnections: boolean): AiSettingsControls {
  const manage = access === 'owner' && allows(AI_SETTINGS_CHANNELS.save)
  const add = manage && allows(AI_SETTINGS_CHANNELS.setup) && allowWorkspaceConnections
  return {
    manage,
    add,
    noticeKey: access !== 'owner' ? 'cloud.ai.ownerManages' : !manage ? 'cloud.ai.rightMissing' : !allowWorkspaceConnections ? 'cloud.ai.orgConnectionsOnly' : null,
    changeDefaults: manage && allows(AI_SETTINGS_CHANNELS.setDefault),
  }
}

/**
 * A connection's menu for a role. `unavailable`: the connection cannot work from a hosted runner (its reason shows on
 * the row), so it cannot be made the default. `managed`: the organisation shares it (WEB-17), so nothing that saves,
 * copies or removes it is offered.
 */
export function connectionRowActions(access: WorkspaceAccess, allows: (channel: string) => boolean, unavailable = false, managed = false): ConnectionRowActions {
  const owner = access === 'owner'
  const save = owner && allows(AI_SETTINGS_CHANNELS.save) && !managed
  return {
    rename: save,
    addProfile: owner && allows(AI_SETTINGS_CHANNELS.duplicate) && !managed,
    setDefault: owner && allows(AI_SETTINGS_CHANNELS.setDefault) && !unavailable,
    edit: save && allows(AI_SETTINGS_CHANNELS.setup) && allows(AI_SETTINGS_CHANNELS.getApiKey),
    validate: allows(AI_SETTINGS_CHANNELS.test),
    settings: save,
    delete: owner && allows(AI_SETTINGS_CHANNELS.delete) && !managed,
  }
}

/** Whether a menu has anything to offer: a viewer's rows show no ··· button. */
export function hasAnyAction(actions: ConnectionRowActions): boolean {
  return Object.values(actions).some(Boolean)
}
