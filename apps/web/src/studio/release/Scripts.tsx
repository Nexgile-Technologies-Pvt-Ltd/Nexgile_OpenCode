/**
 * The scripts of a release, apart from everything else that is different (SBX-2): a script is code, so the second person reads it before they
 * say yes. A script that is gone has nothing to read, and one with another name only has nothing new to read.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { CodeXml } from 'lucide-react'
import { isScriptLanguage } from '@nexgile/agent-spec/schema'
import type { StudioComparison } from '@nexgile/platform-client'
import { ShellLink } from '../../shell/ShellLink'
import { touchedWords } from '../changes/InWords'
import { LINK } from '../changes/parts'

const STANDS: Readonly<Record<string, string>> = { added: 'studio.releases.scripts.added', changed: 'studio.releases.scripts.changed' }

/** `hrefOf`: the lines of a file, beside those before. */
export function Scripts({ comparison: { changes, touched }, hrefOf }: { comparison: Pick<StudioComparison, 'changes' | 'touched'>; hrefOf(file: string): string }) {
  const { t } = useTranslation()
  const id = useId()
  const scripts = changes.filter(({ part, kind }) => isScriptLanguage(part) && Object.hasOwn(STANDS, kind))
  if (scripts.length === 0) return null
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2 rounded-lg border border-[color:var(--info-solid)] p-3" data-scripts-to-read={scripts.length}>
      <h4 id={id} className="flex items-center gap-1.5 font-medium"><CodeXml aria-hidden="true" className="size-4 shrink-0" />{t('studio.releases.scripts.title', { count: scripts.length })}</h4>
      <p className="text-secondary">{t('studio.releases.scripts.about')}</p>
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
        {scripts.map((change) => (
          <li key={`${change.file} ${change.key}`} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2" data-script-to-read={change.file}>
            <span className="min-w-0"><span dir="ltr" className="font-mono text-label-sm wrap-anywhere">{change.file}</span> <span className="text-label-sm text-secondary">{t(STANDS[change.kind]!)}</span></span>
            <ShellLink href={hrefOf(change.file)} className={LINK} aria-label={t('studio.releases.scripts.readOf', { file: change.file })}>{t('studio.releases.scripts.read')}</ShellLink>
            {touchedWords(t, touched[change.touches], change).map((words) => <p key={words} dir="auto" className="w-full text-label-sm text-secondary wrap-anywhere">{words}</p>)}
          </li>
        ))}
      </ul>
    </section>
  )
}
