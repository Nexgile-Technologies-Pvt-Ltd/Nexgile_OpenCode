/**
 * The check an artifact's own export buttons run first (ART-36, #269): a deck's Export menu, a
 * chart's PNG/SVG/CSV, a sheet's CSV and Excel buttons, a board's PNG/SVG/PDF. The app wraps an
 * artifact's renderer in a provider whose `check` runs the secret check (ART-23) on the version
 * shown and throws the refusal, naming where; outside an artifact (a chat's inline chart) there
 * is none and nothing is checked.
 */

import * as React from 'react'

export type ArtifactExportCheck = () => Promise<void>

const ArtifactExportGateContext = React.createContext<ArtifactExportCheck | null>(null)

export function ArtifactExportGateProvider({ check, children }: { check: ArtifactExportCheck; children?: React.ReactNode }) {
  return <ArtifactExportGateContext.Provider value={check}>{children}</ArtifactExportGateContext.Provider>
}

const PASS: ArtifactExportCheck = async () => {}

/** The check to await before saving a file; passes when no artifact is around. */
export function useArtifactExportGate(): ArtifactExportCheck {
  return React.useContext(ArtifactExportGateContext) ?? PASS
}
