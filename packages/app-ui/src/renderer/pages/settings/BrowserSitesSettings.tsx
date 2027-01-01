/**
 * Settings > Browser > Sites: the built-in browser's site allow-list and block-list (issue #16, CW-54),
 * and below them the project's .nexgile/browser.json (BRW-01, passed in as children).
 *
 * The main process enforces the lists on every page and frame the built-in browser loads, for the
 * user and for the agent. Pattern format: packages/shared/src/config/browser-site-policy.ts.
 */

import type * as React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Spinner } from '@nexgile/ui'
import {
  parseSitePatternList,
  splitSiteListText,
} from '@nexgile/shared/config/browser-site-policy'
import type { BrowserSitePolicy } from '../../../shared/types'
import {
  SettingsSection,
  SettingsCard,
  SettingsCardFooter,
  SettingsTextarea,
} from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'

interface FormState {
  allow: string
  block: string
}

const toForm = (policy: BrowserSitePolicy | undefined): FormState => ({
  allow: (policy?.allowList ?? []).join('\n'),
  block: (policy?.blockList ?? []).join('\n'),
})

export function BrowserSitesSettings({ children }: { children?: React.ReactNode } = {}) {
  const { t } = useTranslation()
  const [form, setForm] = useState<FormState>({ allow: '', block: '' })
  const [saved, setSaved] = useState<FormState>({ allow: '', block: '' })
  const [saveError, setSaveError] = useState<string | undefined>()
  const [isSaving, setIsSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  // Lists the person has typed in: the saved lists can arrive after they start, and must not wipe them
  const edited = useRef({ allow: false, block: false })

  useEffect(() => {
    let cancelled = false
    window.electronAPI.getBrowserSitePolicy()
      .then((policy) => {
        if (cancelled) return
        const loaded = toForm(policy)
        setForm((prev) => ({
          allow: edited.current.allow ? prev.allow : loaded.allow,
          block: edited.current.block ? prev.block : loaded.block,
        }))
        setSaved(loaded)
      })
      .catch((error) => console.error('Failed to load browser site policy:', error))
    return () => { cancelled = true }
  }, [])

  const allowErrors = useMemo(() => parseSitePatternList(splitSiteListText(form.allow)).errors, [form.allow])
  const blockErrors = useMemo(() => parseSitePatternList(splitSiteListText(form.block)).errors, [form.block])
  const formatErrors = (errors: Array<{ raw: string; error: string }>) =>
    errors.length === 0 ? undefined : errors.map((e) => t('settings.browserSites.invalidEntry', { entry: e.raw, error: e.error })).join('\n')

  const isDirty = form.allow !== saved.allow || form.block !== saved.block
  const hasErrors = allowErrors.length > 0 || blockErrors.length > 0

  const handleSave = useCallback(async () => {
    setSaveError(undefined)
    setIsSaving(true)
    try {
      const persisted = await window.electronAPI.setBrowserSitePolicy({
        allowList: splitSiteListText(form.allow),
        blockList: splitSiteListText(form.block),
      })
      const next = toForm(persisted)
      setForm(next)
      setSaved(next)
      setJustSaved(true)
      setTimeout(() => setJustSaved(false), 2500)
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error))
    } finally {
      setIsSaving(false)
    }
  }, [form])

  const handleReset = useCallback(() => {
    setForm(saved)
    setSaveError(undefined)
  }, [saved])

  return (
    <SettingsSection
      title={t('settings.browser.sites.label')}
      description={t('settings.browser.sites.description')}
    >
      <SettingsCard>
        <SettingsTextarea
          label={t('settings.browserSites.allowList')}
          description={t('settings.browserSites.allowListDesc')}
          value={form.allow}
          onChange={(allow) => { edited.current.allow = true; setForm((prev) => ({ ...prev, allow })) }}
          placeholder={'example.com\n*.example.org\nhttps://docs.example.net/guide'}
          rows={4}
          changes="settings:setBrowserSitePolicy"
          error={formatErrors(allowErrors)}
          inCard
        />
        <SettingsTextarea
          label={t('settings.browserSites.blockList')}
          description={t('settings.browserSites.blockListDesc')}
          value={form.block}
          onChange={(block) => { edited.current.block = true; setForm((prev) => ({ ...prev, block })) }}
          placeholder={'example.com\n*.ads.example'}
          rows={4}
          changes="settings:setBrowserSitePolicy"
          error={formatErrors(blockErrors)}
          inCard
        />
        <p className={`${settingsUI.cardPadding} ${settingsUI.descriptionSmall} whitespace-pre-line`}>
          {t('settings.browserSites.formatHelp')}
        </p>
        {(isDirty || saveError || justSaved) && (
          <SettingsCardFooter>
            {saveError && <span className="mr-auto text-label-sm text-destructive">{saveError}</span>}
            {!saveError && justSaved && !isDirty && (
              <span className="mr-auto text-label-sm text-secondary" role="status">{t('settings.browserSites.saved')}</span>
            )}
            <Button variant="ghost" size="md" onClick={handleReset} disabled={!isDirty || isSaving}>
              {t('common.reset')}
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={handleSave}
              disabled={!isDirty || isSaving || hasErrors}
              aria-label={t('settings.browserSites.save')}
            >
              {isSaving ? (
                <>
                  <Spinner />
                  {t('common.saving')}
                </>
              ) : (
                t('common.save')
              )}
            </Button>
          </SettingsCardFooter>
        )}
      </SettingsCard>
      {children}
    </SettingsSection>
  )
}
