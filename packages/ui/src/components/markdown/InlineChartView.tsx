/**
 * A `chart` fence's chart (ART-48): drawn by the shared chart renderer (ART-34) once it is on
 * main; until then its values as a small table, so the block always says what it holds.
 */

import * as React from 'react'
import type { InlineChartSpec } from '@nexgile/shared/artifact-types/inline-visual'

export function InlineChartView({ spec, label }: { spec: InlineChartSpec; label: string }) {
  return (
    <div role="img" aria-label={label} data-testid="inline-chart" data-chart-kind={spec.kind} className="max-w-full overflow-x-auto">
      <table className="text-[13px]">
        <thead>
          <tr>
            <th />
            {spec.series.map((s) => (
              <th key={s.name} className="px-2 text-left font-medium text-secondary">{s.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {spec.labels.map((l, i) => (
            <tr key={i}>
              <th scope="row" className="pr-2 text-left font-normal text-secondary">{l}</th>
              {spec.series.map((s) => (
                <td key={s.name} className="px-2 text-right tabular-nums">{s.values[i] ?? ''}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
