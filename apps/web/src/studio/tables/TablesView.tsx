/** The decision tables of a project (STU-9): a list of the rules that decide with one, and the table that the address names. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import { platform } from '../../shell/platform'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, SCROLLS } from '../changes/parts'
import type { DraftKeeper } from '../code/kept-drafts'
import type { StudioClient } from '../home-store'
import { studioProjectPath } from '../paths'
import type { ProjectViewProps } from '../project/views'
import { pathOfRule, ruleIn, tablesOf } from './rule-file'
import { TableEditor } from './TableEditor'

export default function TablesView({ project, version, files, read, findings, mayEdit, onReload, client = platform, keeper }: ProjectViewProps & { client?: StudioClient; keeper?: DraftKeeper }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const query = new URLSearchParams(useShellSearch())
  const { rules } = read.package.model
  const tables = useMemo(() => tablesOf(rules), [rules])
  const open = query.get('rule')
  const file = useMemo(() => (open === null ? null : ruleIn(files, open, rules)), [files, open, rules])
  const hrefOf = (rule: string | null) => studioProjectPath(org.slug, project.id, 'tables', { rule })
  const back = <p><ShellLink href={hrefOf(null)} className={LINK} data-tables-back="">{t('studio.tables.back')}</ShellLink></p>
  if (file) return <TableEditor key={file.rule.id} project={project} version={version} file={file} openRow={query.get('row')} mayEdit={mayEdit} client={client} keeper={keeper} back={back} onReload={onReload} />
  /** Rules that nobody can read are not in the package, and one of them may have the table that is looked for. */
  const broken = [...read.package.broken].filter((path) => path.startsWith(pathOfRule('').replace(/\.yaml$/, '')))
  return (
    <div className={SCROLLS} data-tables={tables.length} data-ready="">
      <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-4 text-label">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="font-semibold">{t('studio.tables.title')}</h2>
          <p className="text-secondary">{t('studio.tables.about')}</p>
        </div>
        {open !== null && <p role="alert" className="wrap-anywhere" data-table-missing="">{t('studio.tables.missing', { rule: open })}</p>}
        {tables.length === 0 && <p data-no-tables="">{t(mayEdit ? 'studio.tables.none' : 'studio.tables.noneToRead')}</p>}
        <ul role="list" className="flex min-w-0 flex-col gap-2">
          {tables.map(({ id, title, description, table, state }) => {
            const wrong = findings.filter((one) => one.file === pathOfRule(id)).length
            return (
              <li key={id} className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-background p-3 sm:p-4" data-table={id}>
                <h3 className="font-semibold"><ShellLink href={hrefOf(id)} className="text-accent underline-offset-2 hover:underline"><span dir="auto" className="wrap-anywhere">{title}</span></ShellLink></h3>
                {description && <p dir="auto" className="line-clamp-2 text-secondary wrap-anywhere">{description}</p>}
                <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-label-sm text-secondary">
                  <span>{t('studio.tables.rows', { count: table.rows.length })}</span>
                  <span>{t(`studio.map.state.${state}`)}</span>
                  {wrong > 0 && <span className="inline-flex items-center gap-1 font-medium text-foreground" data-table-findings-count={wrong}><TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-info" />{t('studio.tables.wrong', { count: wrong })}</span>}
                </p>
              </li>
            )
          })}
        </ul>
        {broken.length > 0 && (
          <div className="flex min-w-0 flex-col gap-1" data-broken-rules={broken.length}>
            <p>{t('studio.tables.broken', { count: broken.length })}</p>
            <ul role="list">{broken.map((path) => <li key={path}><ShellLink href={studioProjectPath(org.slug, project.id, 'code', { file: path })} className={`${LINK} font-mono wrap-anywhere`}>{path}</ShellLink></li>)}</ul>
          </div>
        )}
      </div>
    </div>
  )
}
