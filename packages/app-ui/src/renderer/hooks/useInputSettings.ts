import { useEffect, useState } from 'react'
import type { InputSettings } from '@nexgile/shared/protocol'
import { subscribeInputSettings } from '@/lib/input-settings'

export function useInputSettings(): InputSettings {
  const [settings, setSettings] = useState<InputSettings>({
    autoCapitalisation: false, spellCheck: false, sendMessageKey: 'enter', promptHints: false,
  })
  useEffect(() => {
    if (window.electronAPI) return subscribeInputSettings(window.electronAPI, setSettings)
  }, [])
  return settings
}
