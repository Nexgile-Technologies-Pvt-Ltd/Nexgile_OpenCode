/** EVR-5: "Language" on the account page: the language of the app for this person, saved when one is picked. It is there only while they may choose one (`cloud.languages`). */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AppLanguageCode, MyLanguages, PlatformClient } from '@nexgile/platform-client'
import { i18n as app } from '@nexgile/shared/i18n'
import { APP_LANGUAGES, isAppLanguage, type AppLanguage } from '@nexgile/shared/i18n/app-languages'
import { showLanguage } from '../app-strings'
import { Notice } from '../pages/page-parts'
import { unexpected, type FirstRunProblem } from '../pages/first-run/first-run'
import { isHandledBySession } from '../shell/errors'
import { platform } from '../shell/platform'
import { sessionStore } from '../shell/session'
import { browserLanguage, languageFor } from './app-language'
import { LanguageOptions, nativeName } from './LanguageOptions'

export function LanguageForm({ languages, currentOrgId, client = platform }: { languages: MyLanguages; currentOrgId: string | null; client?: Pick<PlatformClient, 'call'> }) {
  const { t } = useTranslation()
  const id = useId()
  const [mine, setMine] = useState(languages.mine)
  const [known, setKnown] = useState(languages.mine)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<'saved' | 'notLoaded' | null>(null)
  const [problem, setProblem] = useState<FirstRunProblem | null>(null)
  if (languages.mine !== known) {
    setKnown(languages.mine)
    setMine(languages.mine)
  }
  const pageIn = (choice: AppLanguage | null): AppLanguage => languageFor({ person: { languages: { ...languages, mine: choice }, currentOrgId }, english: false, offered: false }, browserLanguage(), null)?.page ?? 'en'

  const save = async (next: AppLanguageCode | null) => {
    if (busy || next === mine) return
    const before = mine
    setMine(next)
    setBusy(true)
    setSaid(null)
    setProblem(null)
    try {
      await client.call('me.update', { body: { language: next } })
      const isShown = await showLanguage(app, pageIn(next))
      // Saved either way: a refresh that fails keeps the old session, and the next one has the choice
      await sessionStore.refreshEverywhere().catch(() => {})
      setSaid(isShown ? 'saved' : 'notLoaded')
    } catch (error) {
      setMine(before)
      if (!isHandledBySession(error)) setProblem(unexpected(error))
    } finally {
      setBusy(false)
    }
  }

  const reads = pageIn(mine)
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-language-form={mine ?? ''}>
      <label htmlFor={`${id}-language`} className="text-label-sm font-medium">{t('web.languages.person.label')}</label>
      <select
        id={`${id}-language`}
        value={mine ?? ''}
        aria-describedby={`${id}-help`}
        aria-busy={busy}
        onChange={(event) => void save(isAppLanguage(event.target.value) ? event.target.value : null)}
        className="h-9 w-full min-w-0 max-w-sm rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <option value="">{t('web.languages.person.automatic', { language: nativeName(pageIn(null)) })}</option>
        <LanguageOptions />
      </select>
      <p id={`${id}-help`} className="text-label-sm text-secondary">
        {t('web.languages.person.help')}
        {reads !== 'en' && APP_LANGUAGES[reads].read !== 'person' && <> {t('web.languages.person.machine')}</>}
      </p>
      <span role="status" data-press-result="" className="min-h-5 text-label-sm text-foreground/70">{said === 'saved' ? t('web.languages.saved') : said === 'notLoaded' ? t('web.languages.notLoaded') : ''}</span>
      {problem && <Notice>{t(problem.key, problem.values)}</Notice>}
    </div>
  )
}
