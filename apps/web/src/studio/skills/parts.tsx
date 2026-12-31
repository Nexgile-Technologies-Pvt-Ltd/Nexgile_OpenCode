/** Small pieces that the pages and dialogs of the library of skills have in common (LIB-2). */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioSkillVersion } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { FOCUS } from '../changes/parts'
import { skillProblem, type SkillMistake } from './skill-words'

const BADGE = 'inline-flex w-fit max-w-full shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-label-sm font-medium wrap-anywhere'
const LOOKS = {
  good: 'border-success/40 bg-success/10 text-[color:var(--success-text)]', wait: 'border-[color:var(--info-solid)] bg-raised text-foreground', old: 'border-[color:var(--info-solid)] bg-raised text-foreground', plain: 'border-border bg-sunken text-foreground', bad: 'border-destructive/40 bg-raised text-destructive',
} as const
export type BadgeLook = keyof typeof LOOKS
export const Badge = ({ look, children, ...props }: { look: BadgeLook; children: ReactNode } & Record<`data-${string}`, unknown>) => <span className={`${BADGE} ${LOOKS[look]}`} {...props}>{children}</span>

/**
 * A list with a name, a version and who uses it, on a phone: the name has the whole width, and the two others stand below it.
 * Three columns would leave the name room for two letters in a line. The roles keep it a table for a screen reader.
 */
export const PHONE_TABLE = 'max-sm:block'
export const PHONE_HEAD = 'max-sm:sr-only'
export const PHONE_BODY = 'max-sm:block'
export const PHONE_ROW = 'max-sm:grid max-sm:first:border-t-0 max-sm:grid-cols-[auto_minmax(0,1fr)] max-sm:pb-3'
export const PHONE_NAME = 'max-sm:col-span-2 max-sm:pb-1'
export const PHONE_CELL = 'max-sm:py-0 max-sm:text-label-sm'
/** "Version" before its number, where the heading of the column is not seen. */
export function VersionWord() {
  const { t } = useTranslation()
  return <span aria-hidden="true" className="sm:hidden">{t('studio.skills.column.version')} </span>
}

/** "Version 7", and how far it is. `newest`: the newest approved one. */
export function VersionBadge({ of: { version, state }, newest }: { of: Pick<StudioSkillVersion, 'version' | 'state'>; newest: number | null }) {
  const { t } = useTranslation()
  const [look, words] = state === 'waits' ? ['wait', 'studio.skills.version.waits'] as const : state === 'refused' ? ['bad', 'studio.skills.version.refused'] as const
    : version === newest ? ['good', 'studio.skills.version.newest'] as const : ['plain', 'studio.skills.version.older'] as const
  return <Badge look={look} data-skill-version={version} data-version-state={state}>{t(words, { version: formatNumber(version) })}</Badge>
}

const MOST_MISTAKES = 100

/** What is wrong with files that shall come in, as the check says it. */
export function Mistakes({ of, more = 0 }: { of: readonly SkillMistake[]; more?: number }) {
  const { t } = useTranslation()
  const hidden = Math.max(0, of.length - MOST_MISTAKES) + more
  return (
    <ul role="list" tabIndex={0} aria-label={t('studio.skills.mistakes')} className={`flex max-h-60 min-w-0 flex-col gap-1.5 overflow-auto rounded-sm text-label-sm ${FOCUS}`} data-skill-mistakes={of.length + more}>
      {of.slice(0, MOST_MISTAKES).map(({ file, message, line }, index) => (
        <li key={index} className="min-w-0 wrap-anywhere">
          <span dir="auto" className="block">{written(message)}</span>
          {file !== '' && <span dir="ltr" className="block font-mono text-secondary">{line === undefined ? written(file) : t('studio.canvas.place', { file: written(file), line: formatNumber(line) })}</span>}
        </li>
      ))}
      {hidden > 0 && <li>{t('studio.asFile.more', { count: hidden, number: formatNumber(hidden) })}</li>}
    </ul>
  )
}

/** Why something did not work: a sentence in the page, and a lost connection as everywhere else. */
export function Refused({ error, problemOf = skillProblem }: { error: unknown; /** Where the same reason has other words, such as in a project. */ problemOf?: typeof skillProblem }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = problemOf(t, error)
  if (!problem.isRefusal) return problem.silent ? null : <RequestError problem={problem} />
  return (
    <Notice>
      <p data-skill-refused={problem.key}>{t(problem.key, problem.values)}</p>
      {problem.mistakes && problem.mistakes.length > 0 && <div className="mt-2"><Mistakes of={problem.mistakes} more={problem.more} /></div>}
    </Notice>
  )
}
