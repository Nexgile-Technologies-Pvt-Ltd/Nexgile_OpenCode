/**
 * The spec header's **Features** (DOC-1 step 6, DOC-1.3): the features the spec changes (`specs.features.ofSpec`), each
 * linked to its page, and **Edit** for people allowed `document.edit` (the server checks it: Editors and above), which
 * opens `SpecFeaturesDialog`. Read again when the page's project events change `refreshKey`. A failed read says so in
 * place with Retry; the rest of the header stays.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Layers3 } from 'lucide-react'
import type { SpecFeature, SpecProjectDetail } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { featurePath } from '../paths'
import { mayChangeFeatures } from '../permissions'
import { specsProblem } from '../specs-errors'
import { SpecFeaturesDialog } from './FeatureDialogs'

type State = { status: 'loading' } | { status: 'ready'; items: SpecFeature[] } | { status: 'error'; error: unknown }

/** The field's value, apart from the request (unit tests render it with `react-dom/server`). */
export function SpecFeaturesValue({ state, orgSlug, projectKey, mayEdit, onEdit, onRetry }: { state: State; orgSlug: string; projectKey: string; mayEdit: boolean; onEdit(): void; onRetry(): void }) {
  const { t } = useTranslation()
  const button = 'rounded-sm text-label-sm text-accent underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent'
  if (state.status === 'loading') return <span className="text-foreground/70" aria-busy="true">{t('specs.features.spec.loading')}</span>
  if (state.status === 'error') {
    return (
      <span className="flex flex-wrap gap-2" role="alert">
        <span>{t(specsProblem(state.error).key)}</span>
        <button type="button" className={button} onClick={onRetry}>{t('specs.features.changes.retry')}</button>
      </span>
    )
  }
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5" data-spec-features={state.items.length}>
      {state.items.length === 0 ? (
        <span className="text-foreground/70">{t('specs.features.spec.none')}</span>
      ) : (
        state.items.map((f, i) => (
          <span key={f.id} className="min-w-0 break-words">
            <ShellLink href={featurePath(orgSlug, projectKey, f.name)} className="underline-offset-2 hover:underline" data-spec-feature={f.name}>
              <span {...nameProps(f.title, 80)} />
            </ShellLink>
            {i < state.items.length - 1 && ','}
          </span>
        ))
      )}
      {mayEdit && (
        <button type="button" className={button} onClick={onEdit} data-spec-features-edit="">
          {t('specs.features.spec.edit')}
        </button>
      )}
    </span>
  )
}

export function SpecFeaturesField({ client, orgId, orgSlug, project, specId, refreshKey }: { client: SpecsClient; orgId: string; orgSlug: string; project: SpecProjectDetail; specId: string; refreshKey: number }) {
  const { t } = useTranslation()
  const [state, setState] = useState<State>({ status: 'loading' })
  const [editing, setEditing] = useState(false)
  const round = useRef(0)
  const mounted = useRef(true)

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setState({ status: 'loading' })
      try {
        const out = await client.call('specs.features.ofSpec', { params: { orgId, specId } })
        if (mine === round.current && mounted.current) setState({ status: 'ready', items: out.items })
      } catch (error) {
        if (mine !== round.current || !mounted.current) return
        setState((prev) => (quiet && prev.status === 'ready' ? prev : { status: 'error', error }))
      }
    },
    [client, orgId, specId],
  )

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    void load(false)
  }, [load])
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    void load(true)
  }, [refreshKey, load])

  return (
    <div className="flex min-w-0 gap-1.5" data-spec-features-field="">
      <dt><Layers3 aria-hidden />{t('specs.features.spec.label')}</dt>
      <dd className="min-w-0">
        <SpecFeaturesValue state={state} orgSlug={orgSlug} projectKey={project.key} mayEdit={mayChangeFeatures(project)} onEdit={() => setEditing(true)} onRetry={() => void load(false)} />
      </dd>
      {editing && state.status === 'ready' && (
        <SpecFeaturesDialog
          orgId={orgId}
          projectId={project.id}
          specId={specId}
          client={client}
          current={state.items}
          onClose={() => setEditing(false)}
          onSaved={(items) => {
            setEditing(false)
            setState({ status: 'ready', items })
          }}
        />
      )}
    </div>
  )
}
