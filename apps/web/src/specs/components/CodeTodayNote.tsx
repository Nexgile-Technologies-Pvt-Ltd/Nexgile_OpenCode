/**
 * QAL-2: beside a rule or a requirement what is known of the code of today, when its words are not what the code does
 * (docs/specs/drift-checks.md): one sentence for each reason, with the ways to the difference, the open point and the work.
 * The words are those of the made files (`codeTodayWords`).
 */
import { useTranslation } from 'react-i18next'
import { codeTodayWords, openPointKey, type CodeToday } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { differencePath, openPointPath, testBugPath, workItemPath } from '../paths'
import { ShellLink } from './parts'
import { SPECS_LINK_WRAP as LINK } from './specs-styles'

export interface CodeTodayPlace {
  orgSlug: string
  projectKey: string
}

/** A work item of the project, else a bug of its tests: `BUG-3` is both in a project whose key is BUG, and there it is the work item. */
const workPath = (at: CodeTodayPlace, key: string): string => {
  const bug = key.startsWith(`${at.projectKey}-`) ? null : /^BUG-(\d+)$/.exec(key)
  return bug ? testBugPath(at.orgSlug, at.projectKey, Number(bug[1])) : workItemPath(at.orgSlug, at.projectKey, key)
}

/** `at`: null where a way away would lose what somebody typed; then the sentences stand alone. */
export function CodeTodayNote({ today, at }: { today: readonly CodeToday[]; at: CodeTodayPlace | null }) {
  const { t } = useTranslation()
  if (today.length === 0) return null
  return (
    <ul className="flex min-w-0 flex-col gap-2 rounded-md border border-info/40 bg-info/10 px-2 py-1.5 text-label-sm" aria-label={t('specs.codeToday.known')} data-code-today={today.map((c) => c.why).join(' ')}>
      {today.map((c, i) => (
        <li key={i} className="flex min-w-0 flex-col gap-0.5">
          <span className="min-w-0 wrap-anywhere" dir="auto">{codeTodayWords(c, t, formatDate)}</span>
          {at && c.differences.length + c.work.length + (c.openPoint === null ? 0 : 1) > 0 && (
            <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5">
              {c.differences.map((number) => <ShellLink key={number} href={differencePath(at.orgSlug, at.projectKey, number)} className={LINK} data-code-today-difference={number}>{t('specs.sources.code.difference.open', { number })}</ShellLink>)}
              {c.openPoint !== null && <ShellLink href={openPointPath(at.orgSlug, at.projectKey, c.openPoint)} className={`${LINK} font-mono`} data-code-today-point={c.openPoint}>{openPointKey(c.openPoint)}</ShellLink>}
              {c.work.map((item) => <ShellLink key={item.key} href={workPath(at, item.key)} className={`${LINK} font-mono`} title={item.title} data-code-today-work={item.key}>{item.key}</ShellLink>)}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}
