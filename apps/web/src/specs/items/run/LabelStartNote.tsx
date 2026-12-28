/**
 * What came of a label that asks for the agent on this item (CWK-6): it waits for its turn, starts in a moment, or started nothing and
 * says why. Once there is a run, the run's own box takes its place.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, Clock } from 'lucide-react'
import type { LabelStart } from '@nexgile/platform-client'
import { relativeTime } from '../../../cloud/agents/relative-time'
import { nameProps } from '../../../shell/display'
import { ShellLink } from '../../components/parts'
import { automationPath } from '../../paths'
import { useSectionHeading } from '../ItemFold'
import { goesOnBySomebody, missingWords, refusalWords, waitWords } from './label-start-model'
import { RUN_LINK } from './RunNotes'
import './run.css'

const TITLES = {
  waiting: 'specs.cloudRun.label.waiting',
  running: 'specs.cloudRun.label.starting',
  refused: 'specs.cloudRun.label.refusedTitle',
} as const

export function LabelStartNote({ orgSlug, projectKey, start, now }: { orgSlug: string; projectKey: string; start: LabelStart; now: number }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const Heading = useSectionHeading()
  const state = start.state === 'refused' ? 'refused' : start.state === 'waiting' ? 'waiting' : 'running'
  const Icon = state === 'refused' ? CircleAlert : Clock
  const missing = missingWords(start, t)
  return (
    <section aria-labelledby={`${id}-h`} className="run-box" data-stage={state === 'refused' ? 'asks' : 'waits'} data-label-start={state} data-label-reason={start.refusal ?? start.waitsFor ?? undefined}>
      <header>
        <Heading id={`${id}-h`} className="flex min-w-0 items-center gap-2 text-label font-semibold">
          <Icon aria-hidden="true" className="run-box-icon size-4 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{t(TITLES[state], { label: start.label })}</span>
        </Heading>
      </header>
      {/* read aloud when it changes: the item was opened for it, or waits for hours */}
      <div aria-live="polite" className="flex min-w-0 flex-col gap-1 text-label-sm [overflow-wrap:anywhere]">
        {state === 'waiting' && <p>{waitWords(start, t, locale).join(' ')}</p>}
        {state === 'refused' && <p>{refusalWords(start, t)}</p>}
        {state === 'refused' && missing.length > 0 && (
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {missing.map((m) => <li key={m.what} data-label-missing={m.what}>{m.words}</li>)}
          </ul>
        )}
        {state === 'refused' && start.refusal !== 'not_allowed' && start.refusal !== 'not_a_person' && <p>{t(start.askedIn ? 'specs.cloudRun.label.againThere' : 'specs.cloudRun.label.again')}</p>}
        {state === 'waiting' && <p className="text-foreground/70">{t(goesOnBySomebody(start) ? 'specs.cloudRun.label.takeOffOnly' : 'specs.cloudRun.label.takeOff')}</p>}
      </div>
      <div className="run-box-foot">
        <p className="text-foreground/70">
          {start.askedBy ? t('specs.cloudRun.label.addedBy', { name: start.askedBy.name ?? t('specs.cloudRun.panel.deletedUser') }) : t('specs.cloudRun.label.added')}{' '}
          <time dateTime={start.askedAt}>{relativeTime(start.askedAt, now, locale) ?? ''}</time>
        </p>
        <ShellLink href={automationPath(orgSlug, projectKey, start.automationId)} className={RUN_LINK} data-label-automation="">
          <span {...nameProps(t('specs.cloudRun.label.automation', { name: start.automationName }), 60)} />
        </ShellLink>
      </div>
    </section>
  )
}
