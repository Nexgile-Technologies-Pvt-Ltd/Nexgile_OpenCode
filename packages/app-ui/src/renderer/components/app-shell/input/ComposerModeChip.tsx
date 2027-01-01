import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { atom, useAtomValue } from 'jotai'
import { Eye } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { Switch } from '@/components/ui/switch'
import { sessionAtomFamily } from '@/atoms/sessions'
import {
  PermissionModeIcon,
  SLASH_ICON_TILE,
  SlashCommandMenu,
  permissionModeCommandsFor,
  type SlashCommandId,
} from '@/components/ui/slash-command-menu'
import { isPermissionMode, type PermissionMode } from '@nexgile/shared/agent/modes'
import { useAvailablePermissionModes } from '@/hooks/useAvailablePermissionModes'
import { cn } from '@/lib/utils'
import { useActionHotkeyKeys } from './action-hotkey'
import { MODE_CHIP_TONE, knownMode } from './composer-styles'

const NO_SESSION_ATOM = atom<{ supervised?: boolean } | null>(null)

interface ComposerModeChipProps {
  permissionMode: PermissionMode
  onPermissionModeChange?: (mode: PermissionMode) => void
  sessionId?: string
}

/**
 * Permission-mode chip in the composer toolbar (desktop; compact uses the drawer selector): a
 * tinted 28px pill in its level's tone. Its menu lists the levels as the `/` menu draws rows (icon
 * tile, name, description), under a header with the Shift+Tab hint, and the Supervised switch.
 */
export function ComposerModeChip({ permissionMode, onPermissionModeChange, sessionId }: ComposerModeChipProps) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  // Optimistic local state - updates immediately, syncs with prop
  const [optimisticMode, setOptimisticMode] = React.useState(permissionMode)

  // Sync optimistic state when prop changes (confirmation from backend)
  React.useEffect(() => {
    setOptimisticMode(permissionMode)
  }, [permissionMode])

  const activeCommands = React.useMemo((): SlashCommandId[] => {
    return [optimisticMode as SlashCommandId]
  }, [optimisticMode])

  // Guarded is listed only while its decision-model feature is on (or it is the current mode)
  const modes = useAvailablePermissionModes(optimisticMode)
  const commandGroups = React.useMemo(() => [{ id: 'modes', commands: permissionModeCommandsFor(modes) }], [modes])

  // Handle command selection from dropdown
  const handleSelect = React.useCallback((commandId: SlashCommandId) => {
    if (isPermissionMode(commandId)) {
      setOptimisticMode(commandId)
      onPermissionModeChange?.(commandId)
    }
    setOpen(false)
  }, [onPermissionModeChange])

  // Supervised mode (#35): pause after each step that edits files. Optimistic, like the mode.
  const session = useAtomValue(React.useMemo(() => (sessionId ? sessionAtomFamily(sessionId) : NO_SESSION_ATOM), [sessionId]))
  const [supervised, setSupervised] = React.useState(session?.supervised === true)
  React.useEffect(() => { setSupervised(session?.supervised === true) }, [session?.supervised])
  const handleSupervisedChange = React.useCallback((enabled: boolean) => {
    if (!sessionId) return
    setSupervised(enabled)
    window.electronAPI.sessionCommand(sessionId, { type: 'setSupervised', enabled }).catch(() => {
      setSupervised(!enabled)
    })
  }, [sessionId])

  // A mode this build does not know (newer server) renders as Ask instead of crashing the input
  const shownMode = knownMode(optimisticMode)
  const cycleKeys = useActionHotkeyKeys('chat.cyclePermissionMode')

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-tutorial="permission-mode-dropdown"
          data-mode={shownMode}
          aria-label={`${t('mode.permissionMode')}: ${t(`mode.${optimisticMode}`)}`}
          className={cn(
            // Narrow boxes (under 26rem, as the folder chip): icon only (the mode stays in the aria-label and the tint)
            // The same shape and type as the other toolbar chips (COMPOSER_CHIP), in its tone
            'input-toolbar-btn motion-press state-overlay inline-flex h-control shrink-0 items-center gap-1.5 rounded-md px-2 @min-[26rem]/panel:pr-2.5',
            'text-label-sm font-medium select-none',
            MODE_CHIP_TONE[shownMode],
          )}
        >
          <PermissionModeIcon mode={shownMode} className="size-3.5 shrink-0" />
          <span className="@max-[26rem]/panel:hidden">{t(`mode.${optimisticMode}`)}</span>
          {supervised && (
            <span className="inline-flex items-center gap-0.5" title={t('supervised.chipTitle')} data-testid="supervised-indicator">
              <Eye className="size-3 shrink-0" aria-hidden />
              <span className="sr-only">{t('supervised.label')}</span>
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        // No taller than the room above the message box (a low window, or the terminal open below it): then it scrolls
        className="max-h-(--radix-popover-content-available-height) w-[360px] max-w-[calc(100vw-24px)] overflow-y-auto overscroll-contain p-0"
        side="top"
        align="end"
        sideOffset={6}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          // Don't auto-focus the text input on touch devices — it pulls up the virtual keyboard
          const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0
          if (!isTouchDevice) {
            window.dispatchEvent(new CustomEvent('craft:focus-input', {
              detail: { sessionId }
            }))
          }
        }}
      >
        {/* Header: what the menu sets, and the key that cycles it (as Claude Code's "shift+tab to cycle") */}
        <div className="flex items-center justify-between gap-3 px-3.5 pt-3 pb-0.5 select-none">
          <span className="text-label-sm font-semibold text-tertiary">{t('mode.permissionMode')}</span>
          {cycleKeys.length > 0 && (
            <span className="flex items-center gap-1.5 text-label-sm text-tertiary" title={t('shortcuts.action.cyclePermissionMode')}>
              <KbdGroup>
                {cycleKeys.map((key) => <Kbd key={key}>{key}</Kbd>)}
              </KbdGroup>
              <span>{t('mode.cycleHint')}</span>
            </span>
          )}
        </div>
        <SlashCommandMenu
          bare
          showDescriptions
          commandGroups={commandGroups}
          activeCommands={activeCommands}
          onSelect={handleSelect}
        />
        {sessionId && (
          // Lined up with the levels above: the same icon tile and text sizes
          <label className="flex cursor-pointer select-none items-center gap-2.5 border-t border-subtle px-3.5 py-3">
            <span className={SLASH_ICON_TILE}><Eye className="size-4" aria-hidden /></span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-label font-medium text-foreground">{t('supervised.label')}</span>
              <span className="mt-px text-[0.75rem] leading-4 text-tertiary">{t('supervised.description')}</span>
            </span>
            <Switch
              checked={supervised}
              onCheckedChange={handleSupervisedChange}
              aria-label={t('supervised.label')}
              className="shrink-0"
            />
          </label>
        )}
      </PopoverContent>
    </Popover>
  )
}
