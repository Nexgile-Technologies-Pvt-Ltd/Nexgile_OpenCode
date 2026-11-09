/**
 * ShortcutsPage
 *
 * Keyboard shortcuts from the centralized action registry, editable (KR-17): click a shortcut,
 * press the new keys, save. Changes go to keybindings.json in the config dir, which can also be
 * edited by hand (the app picks up edits live).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { SettingsPage, SettingsSection, SettingsCard, SettingsRow } from '@/components/settings'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { Button, IconButton } from '@/components/ui/button'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import { isMac } from '@/lib/platform'
import {
  actions,
  actionsByCategory,
  formatHotkeyKeys,
  hotkeyFromKeyboardEvent,
  useActionRegistry,
  type ActionId,
} from '@/actions'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'shortcuts',
}

interface ShortcutItem {
  keys: string[]
  description: string
}

interface ShortcutSection {
  title: string
  shortcuts: ShortcutItem[]
}

// Component-specific shortcuts that aren't in the centralized registry
function useComponentSpecificSections(): ShortcutSection[] {
  const { t } = useTranslation()
  return [
    {
      title: t('shortcuts.listNavigation'),
      shortcuts: [
        { keys: ['↑', '↓'], description: t('shortcuts.navigateItems') },
        { keys: ['Home'], description: t('shortcuts.goToFirst') },
        { keys: ['End'], description: t('shortcuts.goToLast') },
      ],
    },
    {
      title: t('shortcuts.sessionList'),
      shortcuts: [
        { keys: ['Enter'], description: t('shortcuts.focusChatInput') },
        { keys: ['Right-click'], description: t('shortcuts.openContextMenu') },
        { keys: [isMac ? '⌥' : 'Alt', 'Click'], description: t('shortcuts.addFilterExcluded') },
      ],
    },
    {
      title: t('shortcuts.chatInput'),
      shortcuts: [
        { keys: ['Enter'], description: t('shortcuts.sendMessage') },
        { keys: ['Shift', 'Enter'], description: t('shortcuts.newLine') },
        { keys: ['Esc'], description: t('shortcuts.closeDialogBlur') },
      ],
    },
  ]
}

/** Single-line key rows are denser than setting rows (44px instead of 56px). */
const SHORTCUT_ROW_CLASS = 'min-h-11 py-2'

// Map action IDs to i18n keys for translated labels
const ACTION_LABEL_KEYS: Record<ActionId, string> = {
  'app.newChat': 'shortcuts.action.newChat',
  'app.newChatInPanel': 'shortcuts.action.newChatInPanel',
  'app.settings': 'shortcuts.action.settings',
  'app.toggleTheme': 'shortcuts.action.toggleTheme',
  'app.search': 'shortcuts.action.search',
  'app.keyboardShortcuts': 'shortcuts.action.keyboardShortcuts',
  'app.output': 'shortcuts.action.output',
  'app.newWindow': 'shortcuts.action.newWindow',
  'app.quit': 'shortcuts.action.quit',
  'nav.focusSidebar': 'shortcuts.action.focusSidebar',
  'nav.focusNavigator': 'shortcuts.action.focusNavigator',
  'nav.focusChat': 'shortcuts.action.focusChat',
  'nav.nextZone': 'shortcuts.action.focusNextZone',
  'nav.goBack': 'shortcuts.action.goBack',
  'nav.goForward': 'shortcuts.action.goForward',
  'nav.goBackAlt': 'shortcuts.action.goBackAlt',
  'nav.goForwardAlt': 'shortcuts.action.goForwardAlt',
  'view.toggleSidebar': 'shortcuts.action.toggleSidebar',
  'view.toggleSidebarPosition': 'menu.toggleSidebarPosition',
  'view.toggleEditorPosition': 'menu.toggleEditorPosition',
  'view.toggleWorkbench': 'shortcuts.action.toggleWorkbench',
  'view.showExplorer': 'shortcuts.action.showExplorer',
  'view.toggleFocusMode': 'shortcuts.action.toggleFocusMode',
  'editor.addSelectionToChat': 'shortcuts.action.addSelectionToChat',
  'editor.newChatWithSelection': 'shortcuts.action.newChatWithSelection',
  'editor.splitRight': 'shortcuts.action.splitRight',
  'view.toggleSourceControl': 'shortcuts.action.toggleSourceControl',
  'view.toggleTerminal': 'shortcuts.action.toggleTerminal',
  'view.toggleStatusBar': 'shortcuts.action.toggleStatusBar',
  'navigator.selectAll': 'shortcuts.action.selectAll',
  'navigator.clearSelection': 'shortcuts.action.clearSelection',
  'panel.focusNext': 'shortcuts.action.focusNextPanel',
  'panel.focusPrev': 'shortcuts.action.focusPrevPanel',
  'panel.moveLeft': 'shortcuts.action.movePanelLeft',
  'panel.moveRight': 'shortcuts.action.movePanelRight',
  'chat.stopProcessing': 'shortcuts.action.stopProcessing',
  'chat.cyclePermissionMode': 'shortcuts.action.cyclePermissionMode',
  'chat.nextSearchMatch': 'shortcuts.action.nextSearchMatch',
  'chat.prevSearchMatch': 'shortcuts.action.prevSearchMatch',
}

function actionLabel(t: TFunction, actionId: ActionId): string {
  return t(ACTION_LABEL_KEYS[actionId])
}

function Keycaps({ keys }: { keys: string[] }) {
  return (
    <KbdGroup>
      {keys.map((key, keyIndex) => (
        <Kbd key={keyIndex}>{key}</Kbd>
      ))}
    </KbdGroup>
  )
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Listens for the new shortcut. Enter (alone) saves and Esc (alone) cancels, as in VS Code, so the
 * recorder never traps keyboard users; Tab and every modifier combination are recorded. Global
 * shortcuts are suspended while it has focus, so pressing e.g. Cmd+N records it instead of
 * opening a chat.
 */
function ShortcutRecorder({ actionId, onDone }: { actionId: ActionId; onDone: () => void }) {
  const { t } = useTranslation()
  const { setKeybinding, findConflicts, suspendHotkeys } = useActionRegistry()
  const [captured, setCaptured] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  const boxRef = React.useRef<HTMLDivElement>(null)
  const resumeRef = React.useRef<(() => void) | null>(null)
  const label = actionLabel(t, actionId)

  React.useEffect(() => {
    boxRef.current?.focus()
    return () => resumeRef.current?.()
  }, [])

  const apply = React.useCallback(async (hotkey: string | null) => {
    setSaving(true)
    try {
      await setKeybinding(actionId, hotkey)
      onDone()
    } catch (error) {
      toast.error(t('settings.shortcuts.saveFailed'), { description: errorMessage(error) })
      setSaving(false)
    }
  }, [actionId, onDone, setKeybinding, t])

  // Keys are taken in the window's capture phase, ahead of everything else that listens for them:
  // the Settings dialog closes on Esc from a document capture listener, and the registry, menus and
  // the sidebar have their own. Handled keys are marked default-prevented so none of them act.
  const capturedRef = React.useRef(captured)
  capturedRef.current = captured
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!boxRef.current || document.activeElement !== boxRef.current) return
      e.preventDefault()
      e.stopPropagation()
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
      if (plain && e.key === 'Escape') {
        onDone()
        return
      }
      if (plain && e.key === 'Enter') {
        if (capturedRef.current) void apply(capturedRef.current)
        return
      }
      const hotkey = hotkeyFromKeyboardEvent(e)
      if (hotkey) setCaptured(hotkey)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [apply, onDone])

  const conflicts = captured ? findConflicts(actionId, captured) : []

  return (
    <SettingsRow
      label={label}
      description={conflicts.length > 0 ? (
        <span className="text-info" role="status">
          {t('settings.shortcuts.conflict', { actions: conflicts.map(id => actionLabel(t, id)).join(', ') })}
        </span>
      ) : t('settings.shortcuts.recorderHint')}
      className={SHORTCUT_ROW_CLASS}
    >
      <div
        ref={boxRef}
        tabIndex={0}
        role="textbox"
        aria-label={t('settings.shortcuts.pressShortcut', { action: label })}
        aria-readonly
        onFocus={() => { resumeRef.current?.(); resumeRef.current = suspendHotkeys() }}
        onBlur={() => { resumeRef.current?.(); resumeRef.current = null }}
        // Styled like a text field (field-surface draws the border and focus ring)
        className="field-surface flex h-control min-w-28 items-center justify-center rounded-md px-2 text-label text-tertiary"
      >
        {captured ? <Keycaps keys={formatHotkeyKeys(captured)} /> : t('settings.shortcuts.pressKeys')}
      </div>
      <Button size="md" variant="primary" disabled={!captured || saving} onClick={() => captured && void apply(captured)}>
        {t('common.save')}
      </Button>
      <Button size="md" variant="ghost" disabled={saving} onClick={() => void apply(null)}>
        {t('settings.shortcuts.removeShortcut')}
      </Button>
      <Button size="md" variant="ghost" disabled={saving} onClick={onDone}>
        {t('common.cancel')}
      </Button>
    </SettingsRow>
  )
}

function ActionShortcutRow({
  actionId,
  recording,
  onRecord,
  onDone,
}: {
  actionId: ActionId
  recording: boolean
  onRecord: () => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const { getHotkey, isOverridden, setKeybinding, keybindings } = useActionRegistry()
  const label = actionLabel(t, actionId)

  if (recording) return <ShortcutRecorder actionId={actionId} onDone={onDone} />

  const hotkey = getHotkey(actionId)
  const overridden = isOverridden(actionId)
  const defaultHotkey = actions[actionId].defaultHotkey
  const keys = hotkey ? <Keycaps keys={formatHotkeyKeys(hotkey)} /> : (
    <span className="text-label text-tertiary">{t('settings.shortcuts.notSet')}</span>
  )

  const reset = async () => {
    try {
      await setKeybinding(actionId, undefined)
    } catch (error) {
      toast.error(t('settings.shortcuts.saveFailed'), { description: errorMessage(error) })
    }
  }

  return (
    <SettingsRow
      label={label}
      description={overridden ? t('settings.shortcuts.defaultIs', {
        keys: defaultHotkey ? formatHotkeyKeys(defaultHotkey).join(isMac ? '' : '+') : t('settings.shortcuts.notSet'),
      }) : undefined}
      className={SHORTCUT_ROW_CLASS}
    >
      <div data-testid={`shortcut-${actionId}`} className="flex items-center gap-1">
        {keybindings.editable ? (
          <button
            type="button"
            onClick={onRecord}
            aria-label={t('settings.shortcuts.changeShortcut', { action: label })}
            className="-my-1 rounded-md px-1.5 py-1 transition-colors duration-micro ease-out-subtle hover:bg-fill-hover active:bg-fill-pressed"
          >
            {keys}
          </button>
        ) : keys}
        {keybindings.editable && overridden && (
          <IconButton
            size="sm"
            icon={<RotateCcw className="size-3.5" />}
            aria-label={t('settings.shortcuts.resetToDefaultFor', { action: label })}
            tooltip={t('settings.shortcuts.resetToDefault')}
            onClick={() => void reset()}
          />
        )}
      </div>
    </SettingsRow>
  )
}

export default function ShortcutsPage() {
  const { t } = useTranslation()
  const componentSpecificSections = useComponentSpecificSections()
  const { keybindings, userOverrides, resetAllKeybindings, openKeybindingsFile } = useActionRegistry()
  const [recordingId, setRecordingId] = React.useState<ActionId | null>(null)
  const stopRecording = React.useCallback(() => setRecordingId(null), [])
  const hasOverrides = Object.keys(userOverrides).length > 0

  const run = (task: () => Promise<void>, failureKey: string) => async () => {
    try {
      await task()
    } catch (error) {
      toast.error(t(failureKey), { description: errorMessage(error) })
    }
  }

  return (
    <SettingsPage title={t("settings.shortcuts.title")} description={t("settings.shortcuts.description")}>
      <SettingsSection
        title={t('settings.shortcuts.customizeTitle')}
        description={keybindings.editable ? t('settings.shortcuts.customizeDesc') : t('settings.shortcuts.readOnly')}
      >
        {keybindings.editable && (
          <SettingsCard>
            <SettingsRow label="keybindings.json" description={keybindings.path} className={SHORTCUT_ROW_CLASS}>
              <Button size="md" variant="secondary" onClick={run(openKeybindingsFile, 'settings.shortcuts.openFailed')}>
                {t('settings.shortcuts.openFile')}
              </Button>
              <Button
                size="md"
                variant="secondary"
                disabled={!hasOverrides}
                onClick={run(async () => { setRecordingId(null); await resetAllKeybindings() }, 'settings.shortcuts.saveFailed')}
              >
                {t('settings.shortcuts.resetAll')}
              </Button>
            </SettingsRow>
          </SettingsCard>
        )}
        {keybindings.issues.length > 0 && (
          <div role="alert" className="mt-2 rounded-md bg-info-tint p-3 text-label">
            <div className="font-medium">{t('settings.shortcuts.fileIssues')}</div>
            <ul className="mt-1 list-disc pl-5 text-secondary">
              {keybindings.issues.map((issue, index) => <li key={index}>{issue}</li>)}
            </ul>
          </div>
        )}
      </SettingsSection>

      {/* Registry-driven sections */}
      {Object.entries(actionsByCategory).map(([category, categoryActions]) => (
        <SettingsSection key={category} title={t(`shortcuts.category.${category.toLowerCase()}`)}>
          <SettingsCard>
            {categoryActions.map(action => (
              <ActionShortcutRow
                key={action.id}
                actionId={action.id as ActionId}
                recording={recordingId === action.id}
                onRecord={() => setRecordingId(action.id as ActionId)}
                onDone={stopRecording}
              />
            ))}
          </SettingsCard>
        </SettingsSection>
      ))}

      {/* Component-specific sections */}
      {componentSpecificSections.map((section) => (
        <SettingsSection key={section.title} title={section.title}>
          <SettingsCard>
            {section.shortcuts.map((shortcut, index) => (
              <SettingsRow key={index} label={shortcut.description} className={SHORTCUT_ROW_CLASS}>
                <Keycaps keys={shortcut.keys} />
              </SettingsRow>
            ))}
          </SettingsCard>
        </SettingsSection>
      ))}
    </SettingsPage>
  )
}
