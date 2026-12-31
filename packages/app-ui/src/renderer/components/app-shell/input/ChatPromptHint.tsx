/** EVR-6: `PromptHintLine` in the app's own boxes: the host's switch, and the person's Settings > Input. */
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useFeatureOn } from '@/host'
import { useInputSettings } from '@/hooks/useInputSettings'
import { PromptHintLine, type PromptHintLineProps } from './PromptHintLine'

export function ChatPromptHint({ isWanted, isOn, ...line }: Omit<PromptHintLineProps, 'on' | 'onTurnOff'> & {
  /** The box takes a first message now. */
  isWanted: boolean
  /** The switch, where the box's own host knows it better. */
  isOn?: boolean
}) {
  const { t } = useTranslation()
  const isSwitchedOn = useFeatureOn('cloud.prompt_hints')
  const { promptHints } = useInputSettings()
  const set = async (enabled: boolean) => {
    try {
      await window.electronAPI.setPromptHints(enabled)
      if (!enabled) toast(t('chatInput.hint.turnedOff'), { action: { label: t('toast.undo'), onClick: () => void set(true) } })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }
  return <PromptHintLine {...line} on={isWanted && (isOn ?? isSwitchedOn) && promptHints} onTurnOff={() => void set(false)} />
}
