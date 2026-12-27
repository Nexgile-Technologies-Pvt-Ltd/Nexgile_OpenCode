/** The ways to see a project's work items: its table, board and roadmap (`ViewsWorkspace`) and its epics (`plan/EpicsPage`). */
import { useTranslation } from 'react-i18next'
import { ShellLink } from '../components/parts'
import { epicsPath, workItemsPath } from '../paths'
import type { ViewKind } from './model/query-url'

export type ItemsPlace = ViewKind | 'epics'

const TABS: Readonly<Record<ItemsPlace, string>> = { table: 'specs.views.kinds.table', board: 'specs.views.kinds.board', roadmap: 'specs.views.kinds.roadmap', epics: 'specs.views.kinds.epics' }

/** `search`: the filters that go along to the table, the board and the roadmap. */
export function KindsNav({ orgSlug, projectKey, current, search = '' }: { orgSlug: string; projectKey: string; current: ItemsPlace; search?: string }) {
  const { t } = useTranslation()
  return (
    <nav aria-label={t('specs.views.kinds.label')}>
      <ul data-specs-segments="compact" className="flex flex-wrap gap-0.5 border border-border bg-sunken">
        {(['table', 'board', 'roadmap', 'epics'] as const).map((kind) => (
          <li key={kind}>
            <ShellLink
              href={kind === 'epics' ? epicsPath(orgSlug, projectKey) : `${workItemsPath(orgSlug, projectKey, kind)}${search}`}
              aria-current={kind === current ? 'page' : undefined}
              className={`inline-flex min-h-8 items-center px-2.5 text-label-sm font-medium no-underline ${kind === current ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
              data-view-kind={kind}
            >
              {t(TABS[kind])}
            </ShellLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}
