/**
 * The files that a step or its agent wrote in a try: a page, a letter, data for a program. They stay with the Runtime, and its Console shows each one as it is to
 * whoever has a role there. Where the settings of the Runtime let Studio know the address of the Console, each name leads to its file.
 */
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import type { TryStep } from '@nexgile/agent-spec/studio-link'
import type { StudioTry } from '@nexgile/platform-client'
import { consolePath } from '../all-runtimes/words'
import { LINK } from '../changes/parts'

type Written = NonNullable<TryStep['written']>

/** Where the runs of the area of a try are in the Console. Null: Studio does not know it. */
export const runsAtOf = ({ runtime, area }: Pick<StudioTry, 'runtime' | 'area'>): string | null => runtime.console && consolePath(runtime.console, area, 'runs')
export const addressOf = (runsAt: string, { run, file }: Pick<Written[number], 'run' | 'file'>): string => `${runsAt}/${encodeURIComponent(run)}/files/${encodeURIComponent(file)}`

export function WrittenFiles({ files, runsAt }: { files: Written | undefined; runsAt: string | null }) {
  const { t } = useTranslation()
  if (!files || files.length === 0) return null
  const label = t('studio.try.step.written')
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-step-written={files.length}>
      <p className="text-label-sm font-medium text-secondary">{label}</p>
      <ul role="list" aria-label={label} className="flex min-w-0 flex-col gap-0.5">
        {files.map((one) => (
          <li key={one.file} className="min-w-0 wrap-anywhere">
            {runsAt === null ? <bdi>{one.name}</bdi> : (
              <a href={addressOf(runsAt, one)} target="_blank" rel="noopener noreferrer" className={LINK} data-written-file={one.file}>
                <bdi>{one.name}</bdi><ExternalLink aria-hidden="true" className="ms-1 inline size-3.5 align-[-0.125em]" /><span className="sr-only">{t('studio.allRuntimes.inConsole')}</span>
              </a>
            )}
          </li>
        ))}
      </ul>
      <p className="text-label-sm text-secondary">{t(runsAt === null ? 'studio.try.step.written.where' : 'studio.try.step.written.open')}</p>
    </div>
  )
}
