/**
 * Artifacts (ART-12, #245): the document chrome and the four designed states, in light and dark side by
 * side. The design e2e (artifacts-design.e2e.ts) opens this sheet for its visual baselines and axe.
 */
import * as React from 'react'
import {
  ARTIFACT_STATE_KINDS,
  ArtifactChrome,
  ArtifactGalleryCard,
  type ArtifactGalleryThumbnail,
  ArtifactState,
  ensureArtifactFonts,
} from '@nexgile/ui/artifacts'
import { ARTIFACT_THEMES } from '@nexgile/shared/artifacts/design-tokens'
import type { ArtifactConfig, ArtifactType } from '@nexgile/core/types'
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

/** The moment the gallery sheet's dates are relative to, so baselines stay put. */
const GALLERY_NOW = new Date('2026-11-19T10:00:00Z')

const sample = (id: string, type: ArtifactType, name: string, updatedAt: string, extra: Partial<ArtifactConfig> = {}): ArtifactConfig => ({
  id,
  type,
  name,
  description: `${name}.`,
  icon: 'file',
  createdAt: updatedAt,
  updatedAt,
  currentVersion: 1,
  provenance: { sessionId: 's1', turnId: 't1', place: 'chat', createdBy: 'agent' },
  owner: { kind: 'session', sessionId: 's1' },
  origin: 'local',
  ...extra,
})

const GALLERY_DOC = `# Bakery opening plan
*Bake schedule, shifts and the shopping list for the Harbour Street shop.*

## Week one
Open at **7:00** with bread, then pastries from 8:00.

- Two bakers on the early shift
- Order flour on Monday`

const GALLERY_CODE = `export function proofTime(tempC: number): number {
  // Dough proofs faster in a warm kitchen
  if (tempC >= 26) return 45
  if (tempC >= 22) return 60
  return 90
}

export const SHIFTS = ['early', 'day', 'late'] as const`

/** Gallery samples. Captured thumbnails come from `localStorage['artifact-gallery-thumbnails']` (the e2e puts real captures there). */
const GALLERY_SAMPLES: Array<{ artifact: ArtifactConfig; content?: string }> = [
  { artifact: sample('bakery-opening-plan', 'doc', 'Bakery opening plan', '2026-11-17T09:00:00Z'), content: GALLERY_DOC },
  { artifact: sample('proof-time-helper', 'code', 'Proof time helper', '2026-11-19T07:00:00Z', { language: 'typescript' }), content: GALLERY_CODE },
  { artifact: sample('harbour-street-menu', 'html', 'Harbour Street menu page', '2026-11-12T15:00:00Z', { pinned: true }) },
  { artifact: sample('signups-dashboard', 'data', 'Signups dashboard', '2025-11-12T15:00:00Z') },
  { artifact: sample('quarterly-plan-deck', 'slides', 'Quarterly plan deck', '2026-11-19T09:55:00Z', { origin: 'imported' }) },
  { artifact: sample('retro-board', 'whiteboard', 'Sprint retro board', '2026-11-18T08:00:00Z') },
]

function readGalleryThumbnails(): Partial<Record<ArtifactType, ArtifactGalleryThumbnail>> {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the playground only: the e2e hands it real captures
    return JSON.parse(localStorage.getItem('artifact-gallery-thumbnails') ?? '{}') as Partial<Record<ArtifactType, ArtifactGalleryThumbnail>>
  } catch {
    return {}
  }
}

function ArtifactGallerySheet() {
  React.useEffect(() => ensureArtifactFonts(), [])
  const thumbnails = React.useMemo(readGalleryThumbnails, [])
  return (
    <div className="flex w-full flex-col gap-6 p-6" data-testid="artifact-gallery-sheet">
      {ARTIFACT_THEMES.map(theme => (
        <section
          key={theme}
          aria-label={`Gallery cards, ${theme}`}
          data-testid={`artifact-gallery-${theme}`}
          // The cards sit on the app's background, in the app's theme (a nested `.dark` re-resolves the tokens)
          className={`${theme === 'dark' ? 'dark ' : ''}grid grid-cols-3 gap-5 rounded-xl bg-background p-5 text-foreground`}
        >
          {GALLERY_SAMPLES.map(({ artifact, content }) => (
            <ArtifactGalleryCard key={artifact.id} artifact={artifact} content={content} thumbnail={thumbnails[artifact.type]} theme={theme} now={GALLERY_NOW} />
          ))}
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
  {
    id: 'artifact-gallery-cards',
    name: 'Artifact gallery cards',
    category: 'Artifacts',
    description: 'ArtifactGalleryCard (ART-28) for a doc, code, html, data, slides and whiteboard artifact, in light and dark.',
    component: ArtifactGallerySheet,
    props: [],
    layout: 'top',
  },
]
