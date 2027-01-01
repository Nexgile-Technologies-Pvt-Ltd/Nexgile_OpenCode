/** The skills that were found in a file or in a repository (LIB-2), each with what the look has found: which of them come in, and as what. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_PROJECT_LIMITS, type StudioSkill } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { TextField } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { SUMMARY } from '../layout'
import { studioSkillPath } from '../paths'
import { FoundLines } from './LookedAt'
import { Mistakes, Refused } from './parts'
import { markedCodes, noteWords } from './skill-words'
import { canComeIn, choiceFault, isThere, type Candidate, type Choice } from './taking-in'

/** What became of one that was sent. */
export type Outcome = { is: 'in'; skill: StudioSkill; isNew: boolean } | { is: 'refused'; error: unknown }

export interface FoundListProps {
  candidates: readonly Candidate[]
  choices: ReadonlyMap<string, Choice>
  onChoose(key: string, choice: Choice): void
  outcomes: ReadonlyMap<string, Outcome>
  /** Somebody pressed the button, so what is missing is said. */
  isAsked: boolean
  disabled: boolean
}

const FAULTS = { title: 'studio.skills.form.titleMissing', name: 'studio.skills.takeIn.nameWrong', sameName: 'studio.skills.takeIn.nameSame' } as const

function One({ candidate, choice, onChoose, outcome, isAsked, disabled, isOnly }: { candidate: Candidate; choice: Choice; onChoose(next: Choice): void; outcome: Outcome | undefined; isAsked: boolean; disabled: boolean; isOnly: boolean }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const id = useId()
  const { name, folder, description, list, sizeBytes, notes, notices, mistakes, has } = candidate
  const can = canComeIn(candidate)
  const marked = markedCodes(notices).length
  const fault = isAsked && choice.isChosen ? choiceFault(choice, candidate) : null
  const isLocked = disabled || outcome?.is === 'in'
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-raised p-3 sm:p-4" data-found-skill={name} data-found-can={can} data-found-outcome={outcome?.is}>
      <div className="flex min-w-0 items-start gap-2.5">
        {can && outcome?.is !== 'in' && <input id={`${id}-in`} type="checkbox" checked={choice.isChosen} disabled={isLocked} onChange={({ target }) => onChoose({ ...choice, isChosen: target.checked })} className="mt-1 size-4 shrink-0 accent-[var(--accent-solid)]" data-found-choose="" />}
        {outcome?.is === 'in' && <CircleCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" />}
        <div className="min-w-0 flex-1">
          <label id={`${id}-called`} htmlFor={can ? `${id}-in` : undefined} className="block pointer-coarse:pb-1 text-label font-semibold wrap-anywhere"><bdi>{written(name)}</bdi></label>
          <p dir="auto" className="line-clamp-3 text-label-sm wrap-anywhere">{written(description)}</p>
          {folder !== '' && <p dir="ltr" className="font-mono text-label-sm text-secondary wrap-anywhere">{written(folder)}</p>}
        </div>
      </div>
      {!can && (
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-label-sm font-medium text-destructive">{t('studio.skills.takeIn.cannot', { count: mistakes.length, number: formatNumber(mistakes.length) })}</p>
          <Mistakes of={mistakes} />
        </div>
      )}
      {outcome?.is === 'in' && (
        <p className="text-label-sm" data-found-in={outcome.skill.shown.version}>
          {t(outcome.isNew ? 'studio.skills.takeIn.isIn' : 'studio.skills.takeIn.wasThere', { version: formatNumber(outcome.skill.shown.version) })} <ShellLink href={studioSkillPath(slug, outcome.skill.skill.id)} aria-describedby={`${id}-called`} className={LINK}>{t('studio.skills.takeIn.open')}</ShellLink>
        </p>
      )}
      {can && outcome?.is !== 'in' && (
        <>
          {isThere(candidate) && <p className="text-label-sm font-medium" data-found-same="">{t('studio.skills.takeIn.same')}</p>}
          {has && !isThere(candidate) && choice.isChosen && (
            <fieldset className="flex min-w-0 flex-col gap-1" disabled={disabled}>
              <legend className="mb-1 text-label-sm font-medium">{t('studio.skills.takeIn.has', { name })}</legend>
              {(['version', 'own'] as const).map((as) => (
                <label key={as} className="flex min-h-7 min-w-0 items-center gap-2 text-label-sm">
                  <input type="radio" name={`${id}-as`} checked={choice.as === as} onChange={() => onChoose({ ...choice, as })} className="size-4 shrink-0" data-found-as={as} />
                  <span dir="auto" className="min-w-0 wrap-anywhere">{as === 'version' ? t('studio.skills.takeIn.asVersion', { title: written(has.title), version: formatNumber(has.newest + 1) }) : t('studio.skills.takeIn.asOwn')}</span>
                </label>
              ))}
            </fieldset>
          )}
          {choice.isChosen && choice.as === 'own' && (isOnly || has !== null || outcome !== undefined) && (
            <div role="group" aria-labelledby={`${id}-called`} className="grid min-w-0 gap-3 sm:grid-cols-2">
              <TextField id={`${id}-title`} label={t('studio.texts.form.title')} value={choice.title} maxLength={STUDIO_PROJECT_LIMITS.title} dir="auto" autoComplete="off" disabled={disabled} error={fault === 'title' ? t(FAULTS.title) : null} onChange={({ target }) => onChoose({ ...choice, title: target.value })} data-found-title="" />
              <TextField id={`${id}-name`} label={t('studio.skills.takeIn.name')} value={choice.name} maxLength={64} dir="ltr" autoComplete="off" spellCheck={false} disabled={disabled} className="min-w-0 font-mono" error={fault === 'name' || fault === 'sameName' ? t(FAULTS[fault]) : null} onChange={({ target }) => onChoose({ ...choice, name: target.value })} data-found-name="" />
            </div>
          )}
          <FoundLines list={list} sizeBytes={sizeBytes} notices={notices} />
          {marked > 0 && <p className="text-label-sm" data-found-marked={marked}>{t('studio.skills.takeIn.marked')}</p>}
          {notes.length > 0 && (
            <details className="min-w-0 text-label-sm" open={notes.length <= 5} data-found-notes={notes.length}>
              <summary className={SUMMARY}>{t('studio.skills.takeIn.notes', { count: notes.length, number: formatNumber(notes.length) })}</summary>
              <ul role="list" className="mt-1.5 flex min-w-0 list-disc flex-col gap-1 ps-5">{notes.map((note, index) => <li key={index} className="wrap-anywhere">{noteWords(t, note)}</li>)}</ul>
            </details>
          )}
          {outcome?.is === 'refused' && <Refused error={outcome.error} />}
        </>
      )}
    </li>
  )
}

export function FoundList({ candidates, choices, onChoose, outcomes, isAsked, disabled }: FoundListProps) {
  const { t } = useTranslation()
  return (
    <ul role="list" aria-label={t('studio.skills.takeIn.list')} className="flex min-w-0 flex-col gap-3" data-found-skills={candidates.length}>
      {candidates.map((one) => <One key={one.key} candidate={one} choice={choices.get(one.key)!} onChoose={(next) => onChoose(one.key, next)} outcome={outcomes.get(one.key)} isAsked={isAsked} disabled={disabled} isOnly={candidates.length === 1} />)}
    </ul>
  )
}
