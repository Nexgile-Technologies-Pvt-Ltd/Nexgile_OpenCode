/**
 * Which features of the open format our own image has already (infra/Dockerfile.runner), so that nothing is installed for
 * them (MCH-3). Every other feature installs programs with the rights of an administrator (MCH-5). Pure.
 */
import type { EnvironmentFeature } from './types.ts'

/** `ghcr.io/devcontainers/features/node:1` → `node`; null for a feature of somebody else. */
export function officialFeature(id: string): string | null {
  return /^(?:ghcr\.io\/)?devcontainers\/features\/([a-z0-9-]+)(?::[^/]+)?(?:@sha256:[0-9a-f]+)?$/.exec(id)?.[1] ?? null
}

/** The versions that the image has; '' stands for "whatever is there". */
const VERSIONS: Readonly<Record<string, RegExp>> = Object.freeze({
  'common-utils': /.*/,
  git: /.*/,
  'github-cli': /.*/,
  node: /^(?:|none|lts|latest|24|24\.x|lts\/\*|lts\/krypton)$/i,
  python: /^(?:|none|latest|os-provided|3|3\.12)$/i,
})

/** Whether the image has what this feature would install. */
export function featureInImage(feature: EnvironmentFeature): boolean {
  const name = officialFeature(feature.id)
  if (name === null || !Object.hasOwn(VERSIONS, name)) return false
  const version = feature.options.version
  return VERSIONS[name]!.test(typeof version === 'string' ? version.trim() : '')
}
