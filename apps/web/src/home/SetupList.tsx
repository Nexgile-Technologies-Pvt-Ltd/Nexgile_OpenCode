/** What an owner or administrator can still set up: how far it is, and each step with its page. In any order. */
import { ArrowRight, Check, GitBranch, KeyRound, SlidersHorizontal, Sparkles, UsersRound, type LucideIcon } from 'lucide-react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { settingsPath } from '../settings/registry'
import { ShellLink } from '../shell/ShellLink'
import type { SetupStep, SetupStepId } from './setup-steps'

export const SETUP_ICONS: Readonly<Record<SetupStepId, LucideIcon>> = { ai: Sparkles, people: UsersRound, signIn: KeyRound, git: GitBranch, limits: SlidersHorizontal }

/** The circle's length for a radius of 54. */
const AROUND = 2 * Math.PI * 54

export function SetupList({ steps, orgSlug, personal, onHide }: { steps: readonly SetupStep[]; orgSlug: string; personal: boolean; onHide(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const done = steps.filter(step => step.done).length
  return (
    <section aria-labelledby={id} className="home-panel home-setup" data-home-setup={done}>
      <div className="home-setup-side">
        <div className="home-ring" aria-hidden="true">
          <svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="54" /><circle cx="60" cy="60" r="54" data-done="" strokeDasharray={`${AROUND * done / steps.length} ${AROUND}`} /></svg>
          <span>{t('web.home.setup.ring', { done, total: steps.length })}</span>
        </div>
        <div className="min-w-0">
          <h2 id={id}>{personal ? t('web.home.setup.titlePersonal') : t('web.home.setup.title')}</h2>
          <p>{personal ? t('web.home.setup.linePersonal') : t('web.home.setup.line')}</p>
          <p className="sr-only">{t('web.home.setup.progress', { done, total: steps.length })}</p>
          <p className="home-setup-ways">
            <ShellLink href={settingsPath(orgSlug, 'setup')} className="home-act">{t(personal ? 'web.home.setup.all' : 'web.home.setup.allOrHandOver')}<ArrowRight aria-hidden="true" className="size-4 rtl:rotate-180" /></ShellLink>
            <button type="button" onClick={onHide} className="home-quiet" data-home-setup-hide="">{t('web.home.setup.hide')}</button>
          </p>
        </div>
      </div>
      <ul>
        {steps.map((step) => {
          const Icon = step.done ? Check : SETUP_ICONS[step.id]
          return (
            <li key={step.id} data-home-step={step.id} data-done={step.done || undefined}>
              <span className="home-step-mark" aria-hidden="true"><Icon className="size-4" strokeWidth={step.done ? 3 : 1.75} /></span>
              <span className="min-w-0 flex-1">
                <b>{t(step.name)}{step.done && <span className="sr-only"> {t('web.home.setup.done')}</span>}</b>
                <small>{t(step.state.key, step.state.values)}</small>
              </span>
              <ShellLink href={settingsPath(orgSlug, step.page, step.part)} className="home-act" aria-label={t('web.home.setup.openOf', { action: t(step.action), name: t(step.name) })}>{t(step.action)}</ShellLink>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
