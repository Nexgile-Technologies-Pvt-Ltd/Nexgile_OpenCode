/**
 * `/o/<slug>/settings/languages` (EVR-5, docs/translations.md): the language that the app starts in for people of the organisation, how far each language is and who
 * has read it, the words that stay, and what the program checked. How far they are is written into the app when it is built (`apps/web/build/languages.ts`).
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CheckCircle2, Languages, ListChecks, Quote, TriangleAlert, UsersRound } from 'lucide-react'
import { memberAllows, type AppLanguageCode } from '@nexgile/platform-client'
import { APP_LANGUAGES, isAppLanguage, TRANSLATED_LANGUAGES } from '@nexgile/shared/i18n/app-languages'
import state from 'virtual:nexgile-locales-state'
import { activeLanguage } from '../../format'
import { LanguageOptions, nativeName } from '../../languages/LanguageOptions'
import { shareTranslated } from '../../languages/share-translated'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { codeOf } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { sessionStore } from '../../shell/session'
import { copyText } from '../../specs/components/copy-text'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsGuide } from '../components/SettingsGuide'
import { SettingsLoading } from '../components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { useLoaded } from '../components/use-loaded'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

export const TRANSLATE_COMMAND = 'bun run i18n:translate all'

export default function LanguagesPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.languages.page.title')}>{t('web.languages.page.description')} <SettingsGuide guide="phone-voice-languages" section="the-language-of-the-app" /></SettingsPageHeading>
      {/* Whoever is alone in their space chooses under Account */}
      {!org.personal && <Standard key={org.orgId} orgId={org.orgId} name={org.name} canEdit={memberAllows(org, 'org.update')} />}
      <HowFar />
      <SettingsCard id="languages-stay" icon={Quote} title={t('web.languages.stay.title')} subtitle={t('web.languages.stay.description')}>
        <ul className="flex flex-wrap gap-2" data-languages-stay="">
          {state.stay.map((word) => <li key={word} lang="en" className="rounded-full bg-sunken px-2.5 py-1 text-label-sm font-medium">{word}</li>)}
        </ul>
      </SettingsCard>
      <Checked />
    </SettingsColumn>
  )
}

function Standard({ orgId, name, canEdit }: { orgId: string; name: string; canEdit: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const { state: loaded, reload, set } = useLoaded(`language:${orgId}`, () => platform.call('orgs.language.get', { params: { orgId } }))
  const [chosen, setChosen] = useState<AppLanguageCode | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  /** What somebody else chose while this person did. */
  const [other, setOther] = useState<AppLanguageCode | null | undefined>(undefined)
  const there = loaded.status === 'ready' ? loaded.data.language : undefined
  const value = chosen !== undefined ? chosen : there
  const isChanged = value !== there

  const save = async () => {
    if (busy || value === undefined || there === undefined || !isChanged) return
    setBusy(true)
    setProblem(null)
    setOther(undefined)
    try {
      set(await platform.call('orgs.language.set', { params: { orgId }, body: { language: value, was: there } }))
      setChosen(undefined)
      setDone(true)
      // the page of whoever has chosen nothing changes at once
      await sessionStore.refreshEverywhere().catch(() => {})
    } catch (error) {
      // somebody else was faster: theirs is shown, and the choice of this person waits for another press
      const now = codeOf(error) === 'conflict' ? await platform.call('orgs.language.get', { params: { orgId } }).catch(() => null) : null
      if (now) {
        set(now)
        setOther(now.language)
      } else setProblem(settingsProblem(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsCard id="languages-standard" icon={UsersRound} title={t('web.languages.standard.title')}>
      {loaded.status === 'error' && <LoadFailed error={loaded.error} onRetry={reload} />}
      {loaded.status === 'loading' && <SettingsLoading />}
      {there !== undefined && !canEdit && (
        <p className="text-label-sm" data-languages-standard={there ?? ''}>{there ? t('web.languages.standard.readOnly', { language: nativeName(there) }) : t('web.languages.standard.readOnlyNone')}</p>
      )}
      {value !== undefined && canEdit && (
        <form
          className="flex flex-col gap-3"
          data-languages-standard={there ?? ''}
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex min-w-0 flex-col gap-1.5 sm:flex-1">
              <label htmlFor={`${id}-language`} className="text-label-sm font-medium">{t('web.languages.standard.label')}</label>
              <select
                id={`${id}-language`}
                value={value ?? ''}
                disabled={busy}
                aria-describedby={`${id}-help`}
                onChange={(event) => {
                  setChosen(isAppLanguage(event.target.value) ? event.target.value : null)
                  setDone(false)
                  setProblem(null)
                  setOther(undefined)
                }}
                className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <option value="">{t('web.languages.standard.none')}</option>
                <LanguageOptions />
              </select>
            </div>
            <PrimaryButton type="submit" className="min-h-9" disabled={busy || !isChanged} aria-disabled={busy || !isChanged}>{t(busy ? 'web.languages.standard.saving' : 'web.languages.standard.save')}</PrimaryButton>
          </div>
          <p role="status" data-press-result="" className="flex items-center gap-2 text-label-sm text-secondary empty:hidden">
            {done && !isChanged && <><CheckCircle2 aria-hidden="true" className="size-4 text-success" />{t('web.languages.saved')}</>}
          </p>
          {problem && <ProblemNotice problem={problem} />}
          {other !== undefined && isChanged && (
            <Notice tone="info">{other ? t('web.languages.standard.changedMeanwhile', { language: nativeName(other) }) : t('web.languages.standard.changedMeanwhileNone')}</Notice>
          )}
          <p id={`${id}-help`} className="text-label-sm text-tertiary">{t('web.languages.standard.help', { organisation: name })}</p>
        </form>
      )}
    </SettingsCard>
  )
}

function Tag({ tone, children }: { tone: 'good' | 'open' | 'plain'; children: string }) {
  const colours = { good: 'bg-success-tint text-success', open: 'bg-info-tint text-info', plain: 'bg-sunken text-secondary' }
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-caption font-medium ${colours[tone]}`}>{children}</span>
}

function HowFar() {
  const { t } = useTranslation()
  const locale = activeLanguage()
  const cell = 'border-t border-border py-2.5 pe-3 align-top text-label-sm'
  return (
    <SettingsCard id="languages-table" icon={Languages} title={t('web.languages.table.title')}>
      {/* With letters of twice the size three columns are wider than a phone */}
      <div className="relative overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" role="region" aria-labelledby="languages-caption" tabIndex={0}>
      <table className="w-full border-collapse text-start" data-languages-table="">
        <caption id="languages-caption" className="sr-only">{t('web.languages.table.caption')}</caption>
        <thead>
          <tr>{[t('web.languages.table.language'), t('web.languages.table.translated'), t('web.languages.table.read')].map((name) => <th key={name} scope="col" className="pb-2 pe-3 text-start text-label-sm font-medium text-secondary">{name}</th>)}</tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row" lang="en" className={`${cell} text-start font-medium`}>{nativeName('en')}</th>
            <td className={`${cell} tabular-nums`}>{shareTranslated({ texts: 1, translated: 1 }, locale)}</td>
            <td className={cell}><Tag tone="plain">{t('web.languages.table.source')}</Tag></td>
          </tr>
          {TRANSLATED_LANGUAGES.map((code) => {
            const far = state.languages[code] ?? { texts: 0, translated: 0, changed: 0, refused: 0 }
            const { read } = APP_LANGUAGES[code]
            const missing = far.texts - far.translated
            return (
              <tr key={code} data-language={code}>
                <th scope="row" lang={code} className={`${cell} text-start ${code === locale ? 'font-semibold' : 'font-medium'}`}>{nativeName(code)}</th>
                <td className={`${cell} tabular-nums`}>
                  {shareTranslated(far, locale)}
                  {missing > 0 && <span className="block text-caption text-tertiary">{t('web.languages.table.missing', { count: missing })}</span>}
                </td>
                <td className={cell}>
                  <Tag tone={read === 'person' ? 'good' : 'open'}>{t(read === 'person' ? 'web.languages.table.yes' : 'web.languages.table.notYet')}</Tag>
                  {read !== 'person' && <span className="mt-1 block text-caption text-tertiary">{t(read === 'agent' ? 'web.languages.table.byAgent' : 'web.languages.table.byMachine')}</span>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      </div>
    </SettingsCard>
  )
}

function Checked() {
  const { t } = useTranslation()
  const [isCopied, setCopied] = useState(false)
  useEffect(() => {
    if (!isCopied) return
    const timer = setTimeout(() => setCopied(false), 3000)
    return () => clearTimeout(timer)
  }, [isCopied])
  const all = Object.values(state.languages)
  const most = (count: (one: (typeof all)[number]) => number) => Math.max(0, ...all.map(count))
  const changed = most((one) => one.changed)
  const refused = all.reduce((sum, one) => sum + one.refused, 0)
  const good = <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
  const open = <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
  const line = 'flex min-w-0 items-start gap-2 text-label-sm'
  return (
    <SettingsCard id="languages-checked" icon={ListChecks} title={t('web.languages.check.title')}>
      <ul className="flex flex-col gap-2.5" data-languages-checked="">
        <li className={line}>{good}{t('web.languages.check.variables')}</li>
        <li className={line}>{good}{t('web.languages.check.width')}</li>
        {refused > 0 && <li className={line}>{open}{t('web.languages.check.refused', { count: refused })}</li>}
        <li className={line}>{changed > 0 ? open : good}{changed > 0 ? t('web.languages.check.changed', { count: changed }) : t('web.languages.check.unchanged')}</li>
      </ul>
      <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-4">
        <p className="text-label-sm text-secondary">{t('web.languages.check.anew')}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <code className="min-w-0 break-words rounded-md bg-sunken px-2 py-1 text-label-sm">{TRANSLATE_COMMAND}</code>
          <SecondaryButton onClick={() => void copyText(TRANSLATE_COMMAND).then(() => setCopied(true), () => setCopied(false))}>{t(isCopied ? 'web.languages.check.copied' : 'web.languages.check.copy')}</SecondaryButton>
        </div>
      </div>
    </SettingsCard>
  )
}
