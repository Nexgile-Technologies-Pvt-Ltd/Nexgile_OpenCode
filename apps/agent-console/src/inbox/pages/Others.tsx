import type { ReactNode } from 'react'
import { needsOwner } from '../../documents/owner.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'

const LINK = 'font-medium underline underline-offset-2'
/** Whoever works on the pages for employees and owns something has the page about it in the Console, where the other links of an employee do not lead. */
function To({ path, children }: { path: string; children: ReactNode }) {
  const { address } = useConsole()
  return address.leadsTo(path) === null ? <a href={address.base + path} className={LINK}>{children}</a> : <Link to={path} className={LINK}>{children}</Link>
}

/** What waits for a person beside approvals and questions: results that nobody knows, and tools, sources and documents that their owner has to look at again. */
export function Others({ area, unknown }: { area: string; unknown: number }) {
  const { t } = useTexts()
  const changes = useAnswer('tools.list_changes', { params: { area } }).data?.changes.filter(({ mayConfirm }) => mayConfirm) ?? []
  const sources = useAnswer('sources.list_changes', { params: { area } }).data?.changes.filter(({ mayConfirm }) => mayConfirm) ?? []
  const answers = useAnswer('sources.list_not_right', { params: { area } }).data?.entries.filter(({ mayEnd }) => mayEnd).length ?? 0
  const documents = useAnswer('pages.list', { params: { area } }).data?.pages.filter(needsOwner).length ?? 0
  // an entry with two changed sources stands there twice, and is one page for its owner
  const entries = new Set(sources.map(({ package: name, entry }) => `${name}/${entry.kind}/${entry.id}`)).size
  if (unknown + changes.length + entries + answers + documents === 0) return null
  return (
    <ul className="mb-4 space-y-2">
      {unknown > 0 && (
        <li>
          <Notice kind="bad">
            <To path={areaPath(area, 'inbox', 'unknown')}>
              {unknown >= 100 ? t('inbox.list.unknownMany', { number: 100 }) : t('inbox.list.unknown', { count: unknown })}
            </To>
          </Notice>
        </li>
      )}
      {changes.length > 0 && (
        <li>
          <Notice>
            <To path={areaPath(area, 'tools')}>
              {t('inbox.list.tools', { count: changes.length })}
            </To>
          </Notice>
        </li>
      )}
      {entries > 0 && (
        <li>
          <Notice>
            <To path={areaPath(area, 'sources')}>
              {t('inbox.list.sources', { count: entries })}
            </To>
          </Notice>
        </li>
      )}
      {answers > 0 && (
        <li>
          <Notice>
            <To path={areaPath(area, 'sources')}>
              {t('inbox.list.notRight', { count: answers })}
            </To>
          </Notice>
        </li>
      )}
      {documents > 0 && (
        <li>
          <Notice>
            <To path={areaPath(area, 'pages')}>
              {t('inbox.list.documents', { count: documents })}
            </To>
          </Notice>
        </li>
      )}
    </ul>
  )
}
