/**
 * InputSettingsPage
 *
 * Input behavior settings that control how the chat input works.
 *
 * Settings:
 * - Auto Capitalisation (on/off)
 * - Spell Check (on/off)
 * - Send Message Key (Enter or ⌘+Enter)
 * - Suggest next message (the grey guess in the empty message box after a reply)
 * - Hints for a first message (EVR-6), where its switch is on
 */

import { useState, useEffect, useCallback } from 'react'
import { toast } from 'sonner'
import { useFeatureOn } from '@/host'
import { useInputSettings } from '@/hooks/useInputSettings'
import { useSetAtom } from 'jotai'
import { useTranslation } from 'react-i18next'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { routes } from '@/lib/navigate'
import { isMac } from '@/lib/platform'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import { promptSuggestionsAtom } from '@/atoms/prompt-suggestions'

import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsToggle,
  SettingsMenuSelectRow,
} from '@/components/settings'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'input',
}

// ============================================
// Main Component
// ============================================

export default function InputSettingsPage() {
  const { t } = useTranslation()

  const { autoCapitalisation, spellCheck, sendMessageKey, promptHints } = useInputSettings()
  const hasPromptHints = useFeatureOn('cloud.prompt_hints')

  // Suggest next message (default on)
  const [promptSuggestions, setPromptSuggestions] = useState(true)
  // Agent reacts to your messages with an emoji (default on)
  const [agentReactions, setAgentReactions] = useState(true)
  const setPromptSuggestionState = useSetAtom(promptSuggestionsAtom)

  // Load settings on mount
  useEffect(() => {
    const loadSettings = async () => {
      if (!window.electronAPI) return
      try {
        const suggestionsEnabled = await window.electronAPI.getPromptSuggestions()
        setPromptSuggestions(suggestionsEnabled)
        setAgentReactions(await window.electronAPI.getAgentReactions())
      } catch (error) {
        console.error('Failed to load input settings:', error)
      }
    }
    loadSettings()
  }, [])

  const handleAutoCapitalisationChange = useCallback(async (enabled: boolean) => {
    try { await window.electronAPI.setAutoCapitalisation(enabled) }
    catch (error) { toast.error(error instanceof Error ? error.message : String(error)) }
  }, [])

  const handleSpellCheckChange = useCallback(async (enabled: boolean) => {
    try { await window.electronAPI.setSpellCheck(enabled) }
    catch (error) { toast.error(error instanceof Error ? error.message : String(error)) }
  }, [])

  const handlePromptHintsChange = useCallback(async (enabled: boolean) => {
    try { await window.electronAPI.setPromptHints(enabled) }
    catch (error) { toast.error(error instanceof Error ? error.message : String(error)) }
  }, [])

  const handlePromptSuggestionsChange = useCallback(async (enabled: boolean) => {
    setPromptSuggestions(enabled)
    // Turned off: the guesses already showing go too
    if (!enabled) setPromptSuggestionState({})
    try { await window.electronAPI.setPromptSuggestions(enabled) }
    catch (error) {
      setPromptSuggestions(!enabled)
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }, [setPromptSuggestionState])

  const handleAgentReactionsChange = useCallback(async (enabled: boolean) => {
    setAgentReactions(enabled)
    try { await window.electronAPI.setAgentReactions(enabled) }
    catch (error) {
      setAgentReactions(!enabled)
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }, [])

  const handleSendMessageKeyChange = useCallback(async (value: string) => {
    const key = value as 'enter' | 'cmd-enter'
    try { await window.electronAPI.setSendMessageKey(key) }
    catch (error) { toast.error(error instanceof Error ? error.message : String(error)) }
  }, [])

  return (
    <SettingsPage
      title={t("settings.input.title")}
      description={t("settings.input.description")}
      actions={<HeaderMenu route={routes.view.settings('input')} />}
    >
      {/* Typing Behavior */}
      <SettingsSection title={t("settings.input.typing")} description={t("settings.input.typingDesc")}>
        <SettingsCard>
          <SettingsToggle
            label={t("settings.input.autoCapitalisation")}
            description={t("settings.input.autoCapitalisationDesc")}
            checked={autoCapitalisation}
            onCheckedChange={handleAutoCapitalisationChange}
          />
          <SettingsToggle
            label={t("settings.input.spellCheck")}
            description={t("settings.input.spellCheckDesc")}
            checked={spellCheck}
            onCheckedChange={handleSpellCheckChange}
          />
          {hasPromptHints && <SettingsToggle
            label={t("settings.input.promptHints")}
            description={t("settings.input.promptHintsDesc")}
            checked={promptHints}
            onCheckedChange={handlePromptHintsChange}
          />}
        </SettingsCard>
      </SettingsSection>

      {/* Send Behavior */}
      <SettingsSection title={t("settings.input.sending")} description={t("settings.input.sendingDesc")}>
        <SettingsCard>
          <SettingsMenuSelectRow
            label={t("settings.input.sendMessageWith")}
            description={t("settings.input.sendMessageWithDesc")}
            value={sendMessageKey}
            onValueChange={handleSendMessageKeyChange}
            options={[
              { value: 'enter', label: t("settings.input.enterKey"), description: t("settings.input.enterKeyDesc") },
              { value: 'cmd-enter', label: isMac ? t("settings.input.cmdEnterKey") : t("settings.input.ctrlEnterKey"), description: t("settings.input.cmdEnterKeyDesc") },
            ]}
          />
          <SettingsToggle
            label={t("settings.input.promptSuggestions")}
            description={t("settings.input.promptSuggestionsDesc")}
            checked={promptSuggestions}
            onCheckedChange={handlePromptSuggestionsChange}
            changes="input:setPromptSuggestions"
          />
          <SettingsToggle
            label={t("settings.input.agentReactions")}
            description={t("settings.input.agentReactionsDesc")}
            checked={agentReactions}
            onCheckedChange={handleAgentReactionsChange}
            changes="input:setAgentReactions"
          />
        </SettingsCard>
      </SettingsSection>
    </SettingsPage>
  )
}
