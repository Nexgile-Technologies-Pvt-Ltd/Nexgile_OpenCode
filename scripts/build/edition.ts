/**
 * Which edition a build makes (PRV-07): `standard`, or `taa` without the providers and
 * models of Chinese-domiciled companies (packages/shared/src/config/taa.ts).
 *
 * The edition is baked into every bundle as the literal `__NEXGILE_EDITION__`. A build is
 * TAA only when asked for explicitly: `--taa` on the build script, or the TAA build
 * scripts (`bun run electron:build:taa`, `bun run build --taa`), which set
 * NEXGILE_EDITION=taa together with NEXGILE_EDITION_SOURCE. An NEXGILE_EDITION left in a
 * shell or a .env on its own is ignored with a warning, so it cannot flip a build.
 */

export type BuildEdition = 'standard' | 'taa'

/** The value the TAA build scripts put in NEXGILE_EDITION_SOURCE. */
export const TRUSTED_EDITION_SOURCE = 'nexgile-build'

export const EDITION_MARKER_FILE = '.nexgile-edition'

export function resolveBuildEdition(
  argv: readonly string[] = process.argv,
  env: Record<string, string | undefined> = process.env,
  warn: (message: string) => void = message => console.warn(message),
): BuildEdition {
  if (argv.includes('--taa')) return 'taa'
  const trusted = env.NEXGILE_EDITION_SOURCE === TRUSTED_EDITION_SOURCE
  if (env.NEXGILE_EDITION === 'taa') {
    if (trusted) return 'taa'
    warn('WARNING: ignoring NEXGILE_EDITION=taa from the environment. Build the TAA edition with `bun run electron:build:taa` (or --taa).')
  }
  return 'standard'
}

/** The esbuild / `bun build` flag that bakes the edition in. */
export function editionDefineFlag(edition: BuildEdition): string {
  return `--define:__NEXGILE_EDITION__="${edition}"`
}

/** The same define for Vite's `define` option. */
export function editionViteDefine(edition: BuildEdition): Record<string, string> {
  return { __NEXGILE_EDITION__: JSON.stringify(edition) }
}

/** The contents of the `.nexgile-edition` marker written next to the bundles. */
export function editionMarker(edition: BuildEdition): string {
  return `nexgile-edition:${edition}\n`
}

/** Environment for a child build that must make the same edition. */
export function editionChildEnv(edition: BuildEdition): Record<string, string> {
  return edition === 'taa'
    ? { NEXGILE_EDITION: 'taa', NEXGILE_EDITION_SOURCE: TRUSTED_EDITION_SOURCE }
    : { NEXGILE_EDITION: 'standard', NEXGILE_EDITION_SOURCE: TRUSTED_EDITION_SOURCE }
}

/** The same define for `bun build` (pi-agent-server). */
export function editionBunDefineArgs(edition: BuildEdition): string[] {
  return ['--define', `__NEXGILE_EDITION__="${edition}"`]
}

/**
 * electron-builder arguments for the edition (PRV-07): a TAA build's app-update.yml names
 * the TAA tree of the update feed. The app sets the same URL at run time from the edition
 * baked into it (`getNexgileUpdateFeedUrl`), so a TAA install never reads the standard feed.
 */
export function editionBuilderArgs(edition: BuildEdition, siteUrl = 'https://code.nexgile.com'): string[] {
  return edition === 'taa' ? [`-c.publish.url=${siteUrl.replace(/\/+$/, '')}/releases/taa/latest`] : []
}
