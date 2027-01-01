/** What is true of an entry in the package of a Studio project only: who uses it there, and the file that it stands in (ONT-6). */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, ListChecks, ShieldCheck, Workflow } from 'lucide-react'
import { usesOf, type Use } from '@nexgile/agent-spec/changes'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { partOfId } from '@nexgile/agent-spec/tables'
import type { StudioMapEntry } from '@nexgile/platform-client'
import { PART } from './entry-changes'

/** Who uses it in the package: with what stands between, such as the agent through which a workflow uses a rule. */
export function Uses({ model, entry }: { model: PackageModel; entry: Pick<StudioMapEntry, 'kind' | 'id' | 'inPackage'> }) {
  const { t } = useTranslation()
  const uses = useMemo(() => (entry.inPackage ? usesOf(model, { part: PART[entry.kind], id: partOfId(entry.id)?.rule ?? entry.id }) : []), [model, entry])
  const name = ({ part, id, title }: Pick<Use, 'part' | 'id' | 'title'>) => t(`studio.changes.part.${part}`, { name: title ?? id })
  if (uses.length === 0) return <p className="text-secondary" data-entry-uses="0">{t('studio.map.uses.none')}</p>
  return (
    <ul role="list" className="grid min-w-0 gap-2 text-label-sm @[54rem]:grid-cols-2" data-entry-uses={uses.length}>
      {uses.map((use) => {
        const Icon = use.part === 'workflows' ? Workflow : use.part === 'policies' ? ShieldCheck : use.part === 'tests' ? ListChecks : FileText
        return (
          <li key={`${use.part}/${use.id}`} className="flex min-w-0 items-start gap-2 rounded-lg border border-border bg-sunken px-3 py-2.5">
            <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
            <span dir="auto" className="min-w-0 wrap-anywhere">{use.through.length === 0 ? name(use) : t('studio.map.uses.through', { user: name(use), through: use.through.map(name).join(', ') })}</span>
          </li>
        )
      })}
    </ul>
  )
}

export function InFile({ entry }: { entry: Pick<StudioMapEntry, 'inPackage' | 'file'> }) {
  const { t } = useTranslation()
  return <p className="text-label-sm text-secondary wrap-anywhere">{t(entry.inPackage ? 'studio.map.inFile' : 'studio.map.willBeInFile')} <span dir="ltr" className="rounded-md bg-sunken px-1.5 py-0.5 font-mono">{entry.file}</span></p>
}
