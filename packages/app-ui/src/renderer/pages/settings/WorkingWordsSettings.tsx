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
  pickSpinnerVerb,
  spinnerVerbList,
  withEllipsis,
  type SpinnerVerbsSetting,
} from '@nexgile/shared/sessions/spinner-verbs'
import { SettingsCard, SettingsCardDivider, SettingsMenuSelectRow, SettingsSection, SettingsTextarea } from '@/components/settings'
import { applySpinnerVerbsSetting } from '@/lib/spinner-verbs'

type Mode = SpinnerVerbsSetting['mode']

/** The textarea's lines as words (the server cleans them the same way) */
function wordsOf(text: string): string[] {
  return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
}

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
    const verbs = wordsOf(next.text)
    try {
      const result = await window.electronAPI.setSpinnerVerbs(verbs.length > 0 || next.mode === 'replace' ? { mode: next.mode, verbs } : null)
      applySpinnerVerbsSetting(result)
      setSaved(next.text)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  // The words are saved a moment after typing stops
  useEffect(() => {
    if (!loaded || text === saved) return
    const timer = setTimeout(() => void save({ mode, text }), 800)
    return () => clearTimeout(timer)
  }, [text, saved, loaded, mode])

  const inUse = useMemo(() => spinnerVerbList({ mode, verbs: wordsOf(text) }), [mode, text])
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
          disabled={!loaded}
        />
        <SettingsCardDivider />
        <SettingsTextarea
          inCard
          label={t('settings.appearance.workingWords.words')}
          description={t('settings.appearance.workingWords.wordsDesc', { count: inUse.length, max: SPINNER_VERBS_MAX, sample })}
          value={text}
          onChange={setText}
          placeholder={t('settings.appearance.workingWords.placeholder')}
          rows={4}
          disabled={!loaded}
        />
      </SettingsCard>
    </SettingsSection>
  )
}
