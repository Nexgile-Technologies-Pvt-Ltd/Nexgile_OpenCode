/** Where a repository is opened: on its host, or an import (DBR-1.2, RPO-17) in the web app, by the names of now. */
import type { OrgTx } from '@nexgile/db'

/** The address of the repository `r` (`repositories`), for a list that joins it; null as the row is null. */
export const repositoryUrlSql = (tx: OrgTx) => tx.fragment`
  case when r.provider = 'import'
    then (select regexp_replace(r.html_url, '/api/v1/git/.*$', '') || '/o/' || o.slug || '/specs/' || p.key || case i.kind when 'archive' then '/upload/' else '/database/' end || i.id
          from code_imports i join spec_projects p on p.org_id = i.org_id and p.id = i.project_id join organizations o on o.id = i.org_id
          where i.org_id = r.org_id and i.repository_id = r.id)
    else r.html_url end`

/**
 * A file of an import in the web app, `base` as `repositoryUrlSql` gives it. The path is in the query: what
 * serves the web app answers an address that ends like a file with a file of the build, so opening `…/orders.sql` would be
 * a 404 (`infra/cloudflare/worker/site.ts`). Without a commit the newest version opens.
 */
export function importedFileUrl(base: string, file: { path: string; commit: string | null; lines: string }): string {
  const query = new URLSearchParams({ file: file.path, ...(file.commit ? { commit: file.commit } : {}) })
  return `${base.replace(/\/+$/, '')}?${query}${file.lines}`
}
