import type { InputSettings } from '@nexgile/shared/protocol'
import type { ElectronAPI } from '../../shared/types'

type InputSettingsAPI = Pick<ElectronAPI,
  'getAutoCapitalisation' | 'getSpellCheck' | 'getSendMessageKey' | 'onInputSettingsChanged'>

/** Subscribe before loading; a slow initial read must never undo a newer change. */
export function subscribeInputSettings(api: InputSettingsAPI, update: (settings: InputSettings) => void): () => void {
  let active = true
  let changed = false
  const off = api.onInputSettingsChanged(settings => {
    changed = true
    if (active) update(settings)
  })
  void Promise.all([api.getAutoCapitalisation(), api.getSpellCheck(), api.getSendMessageKey()])
    .then(([autoCapitalisation, spellCheck, sendMessageKey]) => {
      if (active && !changed) update({ autoCapitalisation, spellCheck, sendMessageKey })
    })
    .catch(error => console.error('Failed to load input settings:', error))
  return () => { active = false; off() }
}
