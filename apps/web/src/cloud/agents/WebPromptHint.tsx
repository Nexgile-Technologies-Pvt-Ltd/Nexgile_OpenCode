/**
 * EVR-6's hint for the message boxes of the web app that stand outside a workspace's app: the first page and the first
 * message to the own workspace. The switch is the organisation's, the person's choice is the one of Settings > Input.
 */
import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { PromptHintLine, type PromptHintLineProps } from '@/components/app-shell/input/PromptHintLine'
import { toast } from '@/lib/host-toast'
import { inputSettingsOf } from '../../host/methods/input-settings'
import { browserPage } from '../../host/page'
import { useSetFlag } from '../../shell/flags'

let settings: ReturnType<typeof inputSettingsOf> | undefined
const browserSettings = () => settings ??= inputSettingsOf(browserPage())

function useHintsWanted(): boolean {
  const [isWanted, setWanted] = useState(false)
  useEffect(() => {
    const now = browserSettings()
    void now.getPromptHints().then(setWanted)
    return now.onInputSettingsChanged(next => setWanted(next.promptHints))
  }, [])
  return isWanted
}

export function WebPromptHint({ orgId, isWanted, ...line }: Omit<PromptHintLineProps, 'on' | 'onTurnOff'> & {
  orgId: string
  /** The box takes a first message for Cowork now. */
  isWanted: boolean
}) {
  const { t } = useTranslation()
  const isOn = useSetFlag('cloud.prompt_hints', orgId)
  const isChosen = useHintsWanted()
  const turnOff = () => {
    void browserSettings().setPromptHints(false)
    toast(t('chatInput.hint.turnedOff'), { action: { label: t('toast.undo'), onClick: () => { void browserSettings().setPromptHints(true) } } })
  }
  return <PromptHintLine {...line} on={isWanted && isOn && isChosen} onTurnOff={turnOff} />
}

/** Changes the text of a box and puts the caret into it at once: a key that is typed next goes there. */
export function putText(area: HTMLTextAreaElement | null, caret: number, change: () => void): void {
  flushSync(change)
  area?.focus()
  area?.setSelectionRange(caret, caret)
}
