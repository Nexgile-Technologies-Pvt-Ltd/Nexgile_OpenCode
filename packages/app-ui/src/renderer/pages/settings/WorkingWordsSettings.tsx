/**
 * Settings → Appearance → Working words: the words the chat's live line shows while the agent works
 * ("✻ Cogitating… 12s"), as Claude Code's `spinnerVerbs` setting: the person's words are added to
 * Claude Code's list or used in its place. One word is picked at random when a request starts; the
 * work in progress (the step running, the to-do in progress) shows instead whenever there is one.
 * Saved in config.json `spinnerVerbs`, app-wide; the next request picks from the new list.
 */

import * as React from 'react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  DEFAULT_SPINNER_VERBS,
  SPINNER_VERBS_MAX,
  SPINNER_VERB_MAX_CHARS,
  pickSpinnerVerb,
  withEllipsis,
  type SpinnerVerbsSetting,
} from '@nexgile/shared/sessions/spinner-verbs'
import { useSaveAfterTyping } from '@/hooks/useSaveAfterTyping'
import { SettingsCard, SettingsCardDivider, SettingsMenuSelectRow, SettingsSection, SettingsTextarea } from '@/components/settings'
import { applySpinnerVerbsSetting, spinnerVerbsInUse, spinnerVerbsOfText } from '@/lib/spinner-verbs'

type Mode = SpinnerVerbsSetting['mode']

export function WorkingWordsSettings() {
  const { t } = useTranslation()
  const [loaded, setLoaded] = useState(false)
  const [mode, setMode] = useState<Mode>('append')
  const [text, setText] = useState('')
  const [saved, setSaved] = useState('')

  useEffect(() => {
    let cancelled = false
    void window.electronAPI.getSpinnerVerbs().then(value => {
      if (cancelled) return
      setMode(value?.mode ?? 'append')
      const lines = (value?.verbs ?? []).join('\n')
      setText(lines)
      setSaved(lines)
      setLoaded(true)
    }).catch(() => setLoaded(true))
    return () => { cancelled = true }
  }, [])

  const save = async (next: { mode: Mode; text: string }) => {
    const verbs = spinnerVerbsOfText(next.text)
    try {
      const result = await window.electronAPI.setSpinnerVerbs(verbs.length > 0 || next.mode === 'replace' ? { mode: next.mode, verbs } : null)
      applySpinnerVerbsSetting(result)
      setSaved(next.text)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  useSaveAfterTyping(text, loaded ? saved : undefined, words => void save({ mode, text: words }))

  const inUse = useMemo(() => spinnerVerbsInUse(mode, text), [mode, text])
  // A few of the words in use, as the live line would show them
  const sample = useMemo(() => {
    const picked = new Set<string>()
    for (let i = 0; i < 12 && picked.size < 3; i++) picked.add(withEllipsis(pickSpinnerVerb(inUse)))
    return [...picked].join('  ')
  }, [inUse])

  return (
    <SettingsSection title={t('settings.appearance.workingWords.title')} description={t('settings.appearance.workingWords.description')}>
      <SettingsCard>
        <SettingsMenuSelectRow
          label={t('settings.appearance.workingWords.mode')}
          description={t('settings.appearance.workingWords.modeDesc', { count: DEFAULT_SPINNER_VERBS.length })}
          value={mode}
          onValueChange={value => {
            const next = value === 'replace' ? 'replace' : 'append'
            setMode(next)
            void save({ mode: next, text })
          }}
          options={[
            { value: 'append', label: t('settings.appearance.workingWords.append') },
            { value: 'replace', label: t('settings.appearance.workingWords.replace') },
          ]}
          menuWidth={260}
          changes="settings:setSpinnerVerbs"
          disabled={!loaded}
        />
        <SettingsCardDivider />
        <SettingsTextarea
          inCard
          label={t('settings.appearance.workingWords.words')}
          description={t('settings.appearance.workingWords.wordsDesc', { count: inUse.length, max: SPINNER_VERBS_MAX, chars: SPINNER_VERB_MAX_CHARS, sample })}
          value={text}
          onChange={setText}
          placeholder={t('settings.appearance.workingWords.placeholder')}
          rows={4}
          changes="settings:setSpinnerVerbs"
          disabled={!loaded}
        />
      </SettingsCard>
    </SettingsSection>
  )
}
