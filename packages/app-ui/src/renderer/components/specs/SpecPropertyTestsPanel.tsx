/**
 * SpecPropertyTestsPanel — optional property-based tests from a spec's requirements (E5-9, KR-77).
 *
 * "Generate property tests" turns every acceptance criterion of requirements.md (or bugfix.md)
 * into a correctness property in the spec's properties.md, then an agent writes one
 * property-based test per property with the project's library and runs them. The panel lists
 * the properties with the test and result the agent recorded in properties.md.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Circle, FlaskConical, MinusCircle, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Info_Section } from '@/components/info'
import type { PropertyTestEntry, PropertyTestStatus } from '@nexgile/shared/specs/types'
import { useRoleAllows } from '@/host'

export interface SpecPropertyTestsPanelProps {
  /** The properties in properties.md (undefined when it does not exist yet) */
  properties?: PropertyTestEntry[]
  busy?: boolean
  onGenerate: () => void
}

const STATUS_KEYS: Record<PropertyTestStatus, string> = {
  passed: 'specs.properties.status.passed',
  failed: 'specs.properties.status.failed',
  not_testable: 'specs.properties.status.notTestable',
  not_run: 'specs.properties.status.notRun',
}

function StatusIcon({ status }: { status: PropertyTestStatus }) {
  switch (status) {
    case 'passed':
      return <Check className="size-4 shrink-0 text-success" aria-hidden />
    case 'failed':
      return <X className="size-4 shrink-0 text-destructive" aria-hidden />
    case 'not_testable':
      return <MinusCircle className="size-4 shrink-0 text-secondary" aria-hidden />
    default:
      return <Circle className="size-4 shrink-0 text-tertiary" aria-hidden />
  }
}

export function SpecPropertyTestsPanel({ properties, busy, onGenerate }: SpecPropertyTestsPanelProps) {
  const { t } = useTranslation()
  const mayPrepare = useRoleAllows('specs:preparePropertyTests')
  const counts = React.useMemo(() => {
    const c: Record<PropertyTestStatus, number> = { passed: 0, failed: 0, not_testable: 0, not_run: 0 }
    for (const p of properties ?? []) c[p.status]++
    return c
  }, [properties])
  const has = !!properties && properties.length > 0

  return (
    <div data-testid="spec-property-tests">
      <Info_Section
        title={t('specs.properties.title')}
        description={has
          ? t('specs.properties.summary', { passed: counts.passed, failed: counts.failed, notTestable: counts.not_testable, notRun: counts.not_run })
          : t('specs.properties.description')}
        actions={mayPrepare && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy}
            title={t('specs.properties.tooltip')}
            onClick={onGenerate}
          >
            <FlaskConical className="size-3.5" aria-hidden />
            {has ? t('specs.properties.regenerate') : t('specs.properties.generate')}
          </Button>
        )}
      >
        {has && (
          <ul className="divide-y divide-separator">
            {properties!.map(property => (
              <li key={property.id} className="flex items-start gap-2 px-4 py-2.5 text-sm" data-property-id={property.id} data-status={property.status}>
                <span className="mt-0.5"><StatusIcon status={property.status} /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="font-medium tabular-nums">{property.id}</span>
                    <span className="text-xs text-secondary">{t(STATUS_KEYS[property.status])}</span>
                  </div>
                  <p className="mt-0.5 text-secondary">{property.statement || property.criterion}</p>
                  {property.test && (
                    <p className="mt-0.5 truncate font-mono text-xs text-tertiary" title={property.test}>{property.test}</p>
                  )}
                  {property.detail && (
                    <p className="mt-0.5 text-xs text-secondary" data-property-detail>{property.detail}</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Info_Section>
    </div>
  )
}
