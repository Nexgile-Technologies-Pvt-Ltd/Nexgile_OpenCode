/**
 * EditorSettingsPage (#26)
 *
 * Settings for the code editor and the integrated terminal, kept in editor-settings.json with
 * VS Code's setting names, and the import of settings and keybindings from a local VS Code install
 * (KR-07). Imported keybindings go to keybindings.json: app shortcuts show on Settings > Shortcuts
 * (KR-17), VS Code editor keybindings apply in the code editor.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { Button } from '@/components/ui/button'
import { routes } from '@/lib/navigate'
import { useTheme } from '@/context/ThemeContext'
import { setEditorSettingsSnapshot, useEditorSettings } from '@/lib/editor-settings'
import { actions } from '@/actions/definitions'
import { EDITOR_SETTING_DEFAULTS, LANGUAGE_SERVERS_EXAMPLE, getEditorSetting } from '@nexgile/shared/editor-settings'
import type { VsCodeImportPreview, VsCodeSourceStatus } from '@nexgile/shared/vscode-import/types'
import type { DetailsPageMeta } from '@/lib/navigation-registry'

import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsCardContent,
  SettingsCardFooter,
  SettingsRow,
  SettingsToggle,
  SettingsInput,
  SettingsMenuSelectRow,
} from '@/components/settings'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'editor',
}

const APP_ACTION_IDS = Object.keys(actions)
const FONT_SIZES = [10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24]
const TAB_SIZES = [2, 3, 4, 8]

type Defaults = typeof EDITOR_SETTING_DEFAULTS

function sourceLabel(source: VsCodeSourceStatus): string {
  return source.profileName ? `${source.productName} (${source.profileName})` : source.productName
}

export default function EditorSettingsPage() {
  const { t } = useTranslation()
  const { setMode } = useTheme()
  const settings = useEditorSettings()
  const editable = settings.editable

  const value = useCallback(<K extends keyof Defaults>(key: K): Defaults[K] => getEditorSetting(settings.values, key, EDITOR_SETTING_DEFAULTS[key]), [settings.values])

  const update = useCallback(async (key: string, next: unknown) => {
    try {
      // Choosing the default again removes the setting, so the file only lists real changes
      const isDefault = (EDITOR_SETTING_DEFAULTS as Record<string, unknown>)[key] === next
      setEditorSettingsSnapshot(await window.electronAPI.updateEditorSetting(key, isDefault ? null : next))
    } catch (error) {
      toast.error(t('settings.editor.saveFailed', { error: error instanceof Error ? error.message : String(error) }))
    }
  }, [t])

  // Font family fields save on blur / Enter
  const [fontFamily, setFontFamily] = useState('')
  const [terminalFontFamily, setTerminalFontFamily] = useState('')
  useEffect(() => { setFontFamily(value('editor.fontFamily')) }, [value])
  useEffect(() => { setTerminalFontFamily(value('terminal.integrated.fontFamily')) }, [value])

  // ── VS Code import
  const [sources, setSources] = useState<VsCodeSourceStatus[] | null>(null)
  const [selected, setSelected] = useState<VsCodeSourceStatus | null>(null)
  const [preview, setPreview] = useState<VsCodeImportPreview | null>(null)
  const [importSettings, setImportSettings] = useState(true)
  const [importKeybindings, setImportKeybindings] = useState(true)
  const [importing, setImporting] = useState(false)
  const [showSkipped, setShowSkipped] = useState(false)

  useEffect(() => {
    if (!window.electronAPI?.detectVsCode) return
    let cancelled = false
    window.electronAPI.detectVsCode()
      .then((found) => {
        if (cancelled) return
        setSources(found)
        setSelected(current => current ?? found[0] ?? null)
      })
      .catch(() => { if (!cancelled) setSources([]) })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!selected) {
      setPreview(null)
      return
    }
    let cancelled = false
    window.electronAPI.previewVsCodeImport(selected.userDir, APP_ACTION_IDS)
      .then((next) => { if (!cancelled) setPreview(next) })
      .catch((error) => {
        if (!cancelled) toast.error(t('settings.editor.import.readFailed', { error: error instanceof Error ? error.message : String(error) }))
      })
    return () => { cancelled = true }
  }, [selected, t])

  const chooseFolder = useCallback(async () => {
    const chosen = await window.electronAPI.chooseVsCodeFolder()
    if (!chosen) return
    setSources(current => [...(current ?? []).filter(source => source.id !== 'custom'), chosen])
    setSelected(chosen)
  }, [])

  const runImport = useCallback(async () => {
    if (!selected) return
    setImporting(true)
    try {
      const result = await window.electronAPI.runVsCodeImport(selected.userDir, APP_ACTION_IDS, { settings: importSettings, keybindings: importKeybindings })
      if (result.editorSettings) setEditorSettingsSnapshot(result.editorSettings)
      if (result.themeMode) setMode(result.themeMode)
      toast.success(t('settings.editor.import.done', {
        settings: result.settingsImported,
        shortcuts: result.actionShortcutsImported,
        editorKeybindings: result.editorKeybindingsImported,
      }))
    } catch (error) {
      toast.error(t('settings.editor.import.failed', { error: error instanceof Error ? error.message : String(error) }))
    } finally {
      setImporting(false)
    }
  }, [selected, importSettings, importKeybindings, setMode, t])

  const skipped = useMemo(() => {
    if (!preview) return []
    return [
      ...(importSettings ? preview.settings.skipped.map(item => ({ name: item.key, reason: item.reason })) : []),
      ...(importKeybindings ? preview.keybindings.skipped.map(item => ({ name: item.key ? `${item.command} (${item.key})` : item.command, reason: item.reason })) : []),
    ]
  }, [preview, importSettings, importKeybindings])

  const nothingToImport = !preview
    || ((!importSettings || (preview.settings.count === 0 && !preview.settings.themeMode && preview.settings.zoomPercent === undefined))
      && (!importKeybindings || (preview.keybindings.actions.length === 0 && preview.keybindings.editor.length === 0)))

  const sourceOptions = (sources ?? []).map(source => ({ value: source.id, label: sourceLabel(source), description: source.userDir }))

  return (
    <SettingsPage
      title={t('settings.editor.title')}
      description={t('settings.editor.description')}
      actions={<HeaderMenu route={routes.view.settings('editor')} />}
    >
      <SettingsSection title={t('settings.editor.import.title')} description={t('settings.editor.import.description')}>
        <SettingsCard>
          {sources !== null && sources.length === 0 && !selected && (
            <SettingsCardContent>
              <p className="text-sm text-muted-foreground">{t('settings.editor.import.notFound')}</p>
            </SettingsCardContent>
          )}
          {sourceOptions.length > 0 && (
            <SettingsMenuSelectRow
              label={t('settings.editor.import.source')}
              description={selected?.userDir}
              value={selected?.id ?? ''}
              onValueChange={(id) => setSelected((sources ?? []).find(source => source.id === id) ?? null)}
              options={sourceOptions}
              menuWidth={360}
            />
          )}
          {preview && (
            <>
              <SettingsToggle
                label={t('settings.editor.import.settings')}
                description={t('settings.editor.import.settingsSummary', {
                  imported: preview.settings.count,
                  skipped: preview.settings.skipped.length,
                })}
                checked={importSettings}
                onCheckedChange={setImportSettings}
                disabled={!editable}
              />
              <SettingsToggle
                label={t('settings.editor.import.keybindings')}
                description={t('settings.editor.import.keybindingsSummary', {
                  shortcuts: preview.keybindings.actions.length,
                  editor: preview.keybindings.editor.length,
                  skipped: preview.keybindings.skipped.length,
                })}
                checked={importKeybindings}
                onCheckedChange={setImportKeybindings}
                disabled={!editable}
              />
              {(preview.issues.length > 0 || skipped.length > 0) && (
                <SettingsCardContent>
                  {preview.issues.length > 0 && (
                    <ul className="text-sm text-destructive list-disc pl-5 mb-2" aria-label={t('settings.editor.import.problems')}>
                      {preview.issues.map((issue, index) => <li key={index}>{issue}</li>)}
                    </ul>
                  )}
                  {skipped.length > 0 && (
                    <>
                      <button type="button" className="text-sm underline text-muted-foreground" onClick={() => setShowSkipped(shown => !shown)} aria-expanded={showSkipped}>
                        {showSkipped ? t('settings.editor.import.hideSkipped') : t('settings.editor.import.showSkipped', { number: skipped.length })}
                      </button>
                      {showSkipped && (
                        <ul className="mt-2 text-xs text-muted-foreground space-y-0.5 max-h-48 overflow-auto" aria-label={t('settings.editor.import.skippedList')}>
                          {skipped.map((item, index) => (
                            <li key={index}><code>{item.name}</code>: {item.reason}</li>
                          ))}
                        </ul>
                      )}
                    </>
                  )}
                </SettingsCardContent>
              )}
            </>
          )}
          <SettingsCardFooter>
            <Button variant="outline" size="sm" onClick={() => { void chooseFolder() }} disabled={!editable}>
              {t('settings.editor.import.chooseFolder')}
            </Button>
            <Button size="sm" onClick={() => { void runImport() }} disabled={!editable || importing || nothingToImport}>
              {importing ? t('settings.editor.import.importing') : t('settings.editor.import.run')}
            </Button>
          </SettingsCardFooter>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t('settings.editor.text')}>
        <SettingsCard>
          <SettingsMenuSelectRow
            label={t('settings.editor.fontSize')}
            value={String(value('editor.fontSize'))}
            onValueChange={(next) => { void update('editor.fontSize', Number(next)) }}
            options={[...new Set([...FONT_SIZES, value('editor.fontSize')])].sort((a, b) => a - b).map(size => ({ value: String(size), label: String(size) }))}
            disabled={!editable}
          />
          <SettingsInput
            label={t('settings.editor.fontFamily')}
            description={t('settings.editor.fontFamilyDesc')}
            value={fontFamily}
            onChange={setFontFamily}
            onBlur={() => { if (fontFamily !== value('editor.fontFamily')) void update('editor.fontFamily', fontFamily.trim()) }}
            onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }}
            placeholder={t('settings.editor.defaultFont')}
            disabled={!editable}
            inCard
          />
          <SettingsMenuSelectRow
            label={t('settings.editor.tabSize')}
            value={String(value('editor.tabSize'))}
            onValueChange={(next) => { void update('editor.tabSize', Number(next)) }}
            options={[...new Set([...TAB_SIZES, value('editor.tabSize')])].sort((a, b) => a - b).map(size => ({ value: String(size), label: String(size) }))}
            disabled={!editable}
          />
          <SettingsToggle
            label={t('settings.editor.insertSpaces')}
            description={t('settings.editor.insertSpacesDesc')}
            checked={value('editor.insertSpaces')}
            onCheckedChange={(checked) => { void update('editor.insertSpaces', checked) }}
            disabled={!editable}
          />
          <SettingsToggle
            label={t('settings.editor.detectIndentation')}
            description={t('settings.editor.detectIndentationDesc')}
            checked={value('editor.detectIndentation')}
            onCheckedChange={(checked) => { void update('editor.detectIndentation', checked) }}
            disabled={!editable}
          />
          <SettingsToggle
            label={t('settings.editor.wordWrap')}
            checked={value('editor.wordWrap') !== 'off'}
            onCheckedChange={(checked) => { void update('editor.wordWrap', checked ? 'on' : 'off') }}
            disabled={!editable}
          />
          <SettingsMenuSelectRow
            label={t('settings.editor.lineNumbers')}
            value={value('editor.lineNumbers')}
            onValueChange={(next) => { void update('editor.lineNumbers', next) }}
            options={[
              { value: 'on', label: t('settings.editor.lineNumbersOn') },
              { value: 'relative', label: t('settings.editor.lineNumbersRelative') },
              { value: 'off', label: t('settings.editor.lineNumbersOff') },
            ]}
            disabled={!editable}
          />
          <SettingsToggle
            label={t('settings.editor.minimap')}
            checked={value('editor.minimap.enabled')}
            onCheckedChange={(checked) => { void update('editor.minimap.enabled', checked) }}
            disabled={!editable}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t('settings.editor.saving')}>
        <SettingsCard>
          <SettingsMenuSelectRow
            label={t('settings.editor.autoSave')}
            value={value('files.autoSave')}
            onValueChange={(next) => { void update('files.autoSave', next) }}
            options={[
              { value: 'off', label: t('settings.editor.autoSaveOff') },
              { value: 'afterDelay', label: t('settings.editor.autoSaveAfterDelay') },
              { value: 'onFocusChange', label: t('settings.editor.autoSaveOnFocusChange') },
              { value: 'onWindowChange', label: t('settings.editor.autoSaveOnWindowChange') },
            ]}
            disabled={!editable}
          />
          <SettingsToggle
            label={t('settings.editor.formatOnSave')}
            description={t('settings.editor.formatOnSaveDesc')}
            checked={value('editor.formatOnSave')}
            onCheckedChange={(checked) => { void update('editor.formatOnSave', checked) }}
            disabled={!editable}
          />
          <SettingsToggle
            label={t('settings.editor.trimTrailingWhitespace')}
            checked={value('files.trimTrailingWhitespace')}
            onCheckedChange={(checked) => { void update('files.trimTrailingWhitespace', checked) }}
            disabled={!editable}
          />
          <SettingsToggle
            label={t('settings.editor.insertFinalNewline')}
            checked={value('files.insertFinalNewline')}
            onCheckedChange={(checked) => { void update('files.insertFinalNewline', checked) }}
            disabled={!editable}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t('settings.editor.terminal')}>
        <SettingsCard>
          <SettingsMenuSelectRow
            label={t('settings.editor.terminalFontSize')}
            value={String(value('terminal.integrated.fontSize'))}
            onValueChange={(next) => { void update('terminal.integrated.fontSize', Number(next)) }}
            options={[...new Set([...FONT_SIZES, value('terminal.integrated.fontSize')])].sort((a, b) => a - b).map(size => ({ value: String(size), label: String(size) }))}
            disabled={!editable}
          />
          <SettingsInput
            label={t('settings.editor.terminalFontFamily')}
            value={terminalFontFamily}
            onChange={setTerminalFontFamily}
            onBlur={() => { if (terminalFontFamily !== value('terminal.integrated.fontFamily')) void update('terminal.integrated.fontFamily', terminalFontFamily.trim()) }}
            onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }}
            placeholder={t('settings.editor.defaultFont')}
            disabled={!editable}
            inCard
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t('settings.editor.file')} description={t('settings.editor.fileDesc')}>
        <SettingsCard>
          <SettingsRow label="editor-settings.json" description={settings.path || undefined}>
            <Button variant="outline" size="sm" onClick={() => {
              void window.electronAPI.openEditorSettingsFile().catch((error) => {
                toast.error(t('settings.editor.openFile'), { description: error instanceof Error ? error.message : String(error) })
              })
            }} disabled={!editable}>
              {t('settings.editor.openFile')}
            </Button>
          </SettingsRow>
          <SettingsCardContent>
            <div className="space-y-1.5" data-testid="settings-language-servers">
              <p className="text-sm font-medium">{t('settings.editor.languageServers')}</p>
              <p className="text-sm text-muted-foreground">{t('settings.editor.languageServersDesc')}</p>
              <pre className="overflow-x-auto rounded bg-fill-hover px-2 py-1 font-mono text-label-sm select-text" tabIndex={0} aria-label={t('settings.editor.languageServers')}>{LANGUAGE_SERVERS_EXAMPLE}</pre>
            </div>
          </SettingsCardContent>
          {settings.issues.length > 0 && (
            <SettingsCardContent>
              <p className="text-sm font-medium text-destructive">{t('settings.editor.fileProblems')}</p>
              <ul className="text-sm text-destructive list-disc pl-5" aria-label={t('settings.editor.fileProblems')}>
                {settings.issues.map((issue, index) => <li key={index}>{issue}</li>)}
              </ul>
            </SettingsCardContent>
          )}
        </SettingsCard>
      </SettingsSection>
    </SettingsPage>
  )
}
