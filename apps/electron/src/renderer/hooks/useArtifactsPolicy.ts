/**
 * The artifacts policy in force (ART-37) in the renderer: the person's switches in Settings →
 * Artifacts with the organisation's managed values over them. Read once and shared, read again
 * when the managed settings change or the person changes a switch.
 *
 * The workspace server refuses what the policy does not allow whatever the renderer shows; the
 * renderer uses it to hide Save as artifact, keep the gallery read-only, filter the Export menu
 * and lock the settings the organisation set.
 */

import { useSyncExternalStore } from 'react'
import {
  DEFAULT_ARTIFACTS_POLICY,
  type ArtifactsPolicyView,
  type ArtifactsUserSettings,
} from '@nexgile/shared/artifacts/policy'

const DEFAULT_VIEW: ArtifactsPolicyView = {
  policy: DEFAULT_ARTIFACTS_POLICY,
  settings: { enabled: true, autoCreate: true, capabilities: true },
  managedEntries: [],
}

let current: ArtifactsPolicyView = DEFAULT_VIEW
let loading: Promise<void> | null = null
let subscribed = false
const listeners = new Set<() => void>()

function publish(view: ArtifactsPolicyView): void {
  current = view
  for (const listener of [...listeners]) listener()
}

function load(): Promise<void> {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined
  if (!api?.getArtifactsPolicy) return Promise.resolve()
  loading = api.getArtifactsPolicy()
    .then(view => publish(view))
    .catch(() => { loading = null })
  return loading
}

function ensureLoaded(): void {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined
  if (!subscribed && api?.onManagedSettingsChanged) {
    subscribed = true
    api.onManagedSettingsChanged(() => { void load() })
  }
  if (!loading) void load()
}

/** Changes the person's switches; refused (thrown) for a key the organisation set. */
export async function setArtifactsSettings(patch: Partial<ArtifactsUserSettings>): Promise<ArtifactsPolicyView> {
  const view = await window.electronAPI.setArtifactsSettings(patch)
  publish(view)
  return view
}

function subscribe(listener: () => void): () => void {
  const onChange = () => listener()
  listeners.add(onChange)
  ensureLoaded()
  return () => { listeners.delete(onChange) }
}

const snapshot = () => current

/** The policy view; the defaults (everything on) until it is read. Cheap enough for every gallery item. */
export function useArtifactsPolicyView(): ArtifactsPolicyView {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

/** The policy as last read, outside React (a renderer's host callback); starts the read when none ran. */
export function currentArtifactsPolicy() {
  ensureLoaded()
  return current.policy
}

/** The policy in force. */
export function useArtifactsPolicy() {
  return useArtifactsPolicyView().policy
}
