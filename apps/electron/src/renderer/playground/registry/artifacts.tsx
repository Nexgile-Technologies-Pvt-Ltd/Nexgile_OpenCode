/**
 * Artifacts (ART-12, #245): the document chrome and the four designed states, in light and dark side by
 * side. The design e2e (artifacts-design.e2e.ts) opens this sheet for its visual baselines and axe.
 */
import * as React from 'react'
import {
  ARTIFACT_STATE_KINDS,
  ArtifactChrome,
  ArtifactState,
  ensureArtifactFonts,
} from '@nexgile/ui/artifacts'
import { ARTIFACT_THEMES } from '@nexgile/shared/artifacts/design-tokens'
import type { ComponentEntry } from './types'

const SAMPLE_DATE = '2026-11-19T09:30:00Z'
const INVALID_SOURCE = `flowchart LR
  Dough --> Proof -->
  Bake --> Shelf`

function ArtifactDesignSheet() {
  React.useEffect(() => ensureArtifactFonts(), [])
  return (
    <div className="flex w-full flex-col gap-6 p-6" data-testid="artifact-design-sheet">
      {ARTIFACT_THEMES.map(theme => (
        <section key={theme} className="flex flex-col gap-4" aria-label={`Artifacts, ${theme}`}>
          <div data-testid={`artifact-chrome-${theme}`}>
            <ArtifactChrome
              type="doc"
              title="Bakery opening plan"
              author={{ kind: 'agent' }}
              date={SAMPLE_DATE}
              summary="Bake schedule, shifts and the shopping list for the Harbour Street shop."
              theme={theme}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            {ARTIFACT_STATE_KINDS.map(kind => (
              <div key={kind} className="h-64 overflow-hidden rounded-lg" data-testid={`artifact-state-${kind}-${theme}`}>
                <ArtifactState
                  kind={kind}
                  theme={theme}
                  error={kind === 'invalid' ? 'Parse error on line 2: expecting a node after "-->"' : undefined}
                  source={kind === 'invalid' ? INVALID_SOURCE : undefined}
                  size={kind === 'too-large' ? 7_340_032 : undefined}
                  limit={kind === 'too-large' ? 5_242_880 : undefined}
                />
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

export const artifactComponents: ComponentEntry[] = [
  {
    id: 'artifact-design',
    name: 'Artifact chrome and states',
    category: 'Artifacts',
    description: 'ArtifactChrome and the four ArtifactState kinds, in light and dark, drawn with the --art-* tokens.',
    component: ArtifactDesignSheet,
    props: [],
    layout: 'top',
  },
]
