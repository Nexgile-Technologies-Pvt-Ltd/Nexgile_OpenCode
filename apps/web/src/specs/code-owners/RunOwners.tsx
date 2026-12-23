/** RPO-12: whose code a long recovery run plans: the owners of its areas, and who they are here, with a field to choose people. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../format'
import { SPECS_PANEL } from '../components/SpecsScreen'
import type { InRun } from './model'
import { ownerKey } from './model'
import { OwnerList } from './OwnerList'
import type { CodeOwnersState } from './useCodeOwners'

export function RunOwners({ state, run }: { state: CodeOwnersState; run: ReadonlyMap<string, InRun> }) {
  const { t } = useTranslation()
  const id = useId()
  const owners = (state.view?.owners ?? []).filter((o) => run.has(ownerKey(o.name)))
  if (!state.view?.enabled || owners.length === 0) return null
  const nobody = owners.filter((o) => o.match === null).length
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} min-w-0`} data-recovery-owners={owners.length}>
      <details open={nobody > 0} className="min-w-0">
        <summary className="cursor-pointer px-4 py-3">
          <h2 id={id} className="inline text-xl font-semibold tracking-tight">{t('specs.codeOwners.title')}</h2>
          <span className="block text-label-sm text-foreground/80" data-recovery-owners-nobody={nobody}>
            {[t('specs.codeOwners.run.owners', { count: owners.length, owners: formatNumber(owners.length) }), ...(nobody > 0 ? [t('specs.codeOwners.run.nobody', { count: nobody, owners: formatNumber(nobody) })] : [])].join(' ')}
          </span>
        </summary>
        <p className="max-w-3xl px-4 pb-3 text-label-sm text-foreground/70">{t('specs.codeOwners.run.text')}</p>
        <div className="border-t border-border"><OwnerList state={state} run={run} /></div>
      </details>
    </section>
  )
}
