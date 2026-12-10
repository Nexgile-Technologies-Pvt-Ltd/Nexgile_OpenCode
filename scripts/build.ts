/**
 * Build a desktop installer for one platform (issue #5).
 *
 *   bun run build [--platform darwin|win32|linux] [--arch x64|arm64] [--release] [--install] [--taa]
 *
 * Defaults to the host platform and architecture. Output goes to
 * apps/electron/release/ (installers, .blockmap files and the electron-updater
 * feed file latest-mac.yml / latest.yml / latest-linux.yml), which
 * scripts/release/publish.ts publishes to the Nexgile update feed.
 *
 * Code signing comes from environment variables (scripts/release/signing.ts,
 * docs/release.md). Without them the build is unsigned, which is fine locally.
 * --release refuses to build unless signing (and macOS notarization) is fully
 * configured, and makes electron-builder fail instead of producing an unsigned
 * macOS or Windows build.
 *
 * Steps: bundle Bun and uv, build the app (bun run electron:build), upload its source
 * maps to Sentry when SENTRY_AUTH_TOKEN is set (scripts/build/sentry-sourcemaps.ts, DSK-08),
 * stage the Agent SDK, ripgrep, node-pty, the network interceptor and the Pi agent server,
 * list the licences of everything staged (scripts/licenses/collect.ts, DSK-14), then
 * package (and sign) with electron-builder.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import {
  type Arch,
  type BuildConfig,
  type Platform,
  buildElectronApp,
  cleanBuildArtifacts,
  copyInterceptor,
  copyInterceptorBundle,
  copyLanguageServers,
  copyNodePty,
  copyPiAgentServer,
  copyRipgrep,
  copySDK,
  downloadBun,
  downloadUv,
  installDependencies,
  loadEnvFile,
  verifySDKCopy,
  verifySubprocessServersExist,
} from './build/common'
import { currentWindowsHost, describePlan, planSigning, releaseSigningArgs, windowsSignToolEnv, type Env } from './release/signing'
import { editionBuilderArgs, editionChildEnv } from './build/edition'
import { collectDesktopLicences, reportCollect } from './licenses/collect'
import { appVersion, planSourceMapUpload, removeSourceMaps, uploadSourceMaps } from './build/sentry-sourcemaps'

export interface BuildArgs {
  platform: Platform
  arch: Arch
  release: boolean
  install: boolean
  /** PRV-07: build the TAA edition (scripts/build/edition.ts) */
  taa: boolean
}

export function parseBuildArgs(argv: string[], host: { platform: string; arch: string } = process): BuildArgs {
  const args: BuildArgs = {
    platform: host.platform as Platform,
    arch: host.arch as Arch,
    release: false,
    install: false,
    taa: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i]!
    const [flag, inline] = raw.includes('=') ? [raw.slice(0, raw.indexOf('=')), raw.slice(raw.indexOf('=') + 1)] : [raw, undefined]
    const value = () => inline ?? argv[++i] ?? ''
    switch (flag) {
      case '--platform': args.platform = value() as Platform; break
      case '--arch': args.arch = value() as Arch; break
      case '--release': args.release = true; break
      case '--install': args.install = true; break
      case '--taa': args.taa = true; break
      default: throw new Error(`Unknown option ${raw}`)
    }
  }
  if (!['darwin', 'win32', 'linux'].includes(args.platform)) throw new Error(`Unsupported platform "${args.platform}"`)
  if (!['x64', 'arm64'].includes(args.arch)) throw new Error(`Unsupported architecture "${args.arch}"`)
  if (args.platform !== host.platform) {
    // Native modules, the bundled Bun/uv/ripgrep and code signing all need the target OS.
    throw new Error(`Build ${args.platform} installers on ${args.platform} (this machine is ${host.platform})`)
  }
  return args
}

/**
 * electron-builder reads APPLE_API_KEY as a file path. CI secrets hold the .p8
 * contents, so write them to a private temp file (mode 0600, in a fresh
 * `nexgile-notary-*` folder under `parent`) and point the variable at it.
 *
 * Returns the clean-up that removes that folder, or undefined when nothing was
 * written (no key, or APPLE_API_KEY is already a path). `withAppleApiKey`
 * runs it in a `finally`, so the key does not stay on the build machine after
 * a build, successful or not (DSK-01).
 */
export function materialiseAppleApiKey(env: Env, parent: string = tmpdir()): (() => void) | undefined {
  const key = env.APPLE_API_KEY?.trim()
  if (!key || !key.startsWith('-----BEGIN')) return undefined
  const dir = mkdtempSync(join(parent, 'nexgile-notary-'))
  const remove = () => rmSync(dir, { recursive: true, force: true })
  // Only the key ID's letters, digits, '-' and '_' go into the file name, never a path
  const keyId = env.APPLE_API_KEY_ID?.trim().replace(/[^A-Za-z0-9_-]/g, '') || 'notary'
  const path = join(dir, `AuthKey_${keyId}.p8`)
  try {
    writeFileSync(path, key + '\n', { mode: 0o600 })
  } catch (error) {
    remove()
    throw error
  }
  env.APPLE_API_KEY = path
  return remove
}

/** Run `build` with the .p8 written for electron-builder, and remove it afterwards, also when `build` throws. */
export async function withAppleApiKey<T>(env: Env, build: () => Promise<T>, parent?: string): Promise<T> {
  const removeAppleApiKey = materialiseAppleApiKey(env, parent)
  try {
    return await build()
  } finally {
    removeAppleApiKey?.()
  }
}

async function main(): Promise<void> {
  const args = parseBuildArgs(process.argv.slice(2))
  const rootDir = resolve(import.meta.dir, '..')
  const config: BuildConfig = {
    platform: args.platform,
    arch: args.arch,
    rootDir,
    electronDir: join(rootDir, 'apps', 'electron'),
  }

  await loadEnvFile(config)
  await withAppleApiKey(process.env, () => buildAndPackage(args, config))
}

async function buildAndPackage(args: BuildArgs, config: BuildConfig): Promise<void> {
  // DSK-02: the self-signed certificate of windows-signing.yml signs test builds only, never a release
  if (args.release && process.env.NEXGILE_TEST_SIGNING === '1') {
    throw new Error('NEXGILE_TEST_SIGNING=1 is set: a build signed with the test certificate cannot be a release build (drop --release)')
  }
  const plan = planSigning(args.platform, process.env)
  const releaseArgs = args.release ? releaseSigningArgs(plan) : []
  config.builderArgs = [...plan.builderArgs, ...releaseArgs, ...editionBuilderArgs(args.taa ? 'taa' : 'standard')]
  Object.assign(process.env, plan.env, windowsSignToolEnv(plan, currentWindowsHost()))
  if (process.env.SIGNTOOL_PATH && args.platform === 'win32') console.log(`signtool: ${process.env.SIGNTOOL_PATH}`)

  console.log(`=== Building Nexgile Code for ${args.platform}-${args.arch}${args.release ? ' (release)' : ''} ===`)
  console.log(`Code signing: ${describePlan(plan)}`)
  if (!args.release && plan.missing.length) {
    console.log('  (not a release build: signing settings that are missing are skipped)')
  }
  // DSK-08: decided before building, so a release that cannot upload its source maps fails early
  const sourceMaps = planSourceMapUpload(process.env, { release: args.release, version: appVersion(config.electronDir) })
  if (sourceMaps.action === 'fail' && args.release) throw new Error(sourceMaps.reason)

  cleanBuildArtifacts(config)
  if (args.install) await installDependencies(config)
  await downloadBun(config)
  await downloadUv(config)

  // PRV-07: the edition is fixed here; the child builds trust NEXGILE_EDITION only with this source
  Object.assign(process.env, editionChildEnv(args.taa ? 'taa' : 'standard'))
  console.log(`Edition: ${args.taa ? 'taa' : 'standard'}`)
  await buildElectronApp(config)
  await uploadSourceMaps({ distDir: join(config.electronDir, 'dist'), plan: sourceMaps, release: args.release })

  copyPiAgentServer(config)
  verifySubprocessServersExist(config)
  copySDK(config)
  verifySDKCopy(config)
  copyRipgrep(config)
  copyNodePty(config)
  copyLanguageServers(config)
  copyInterceptor(config)
  copyInterceptorBundle(config)
  // DSK-08: no source map ships; the staged packages' own maps (the language server, ripgrep's helpers) go too
  const stagedMaps = removeSourceMaps(join(config.electronDir, 'node_modules'))
  if (stagedMaps.length) console.log(`Removed ${stagedMaps.length} source map(s) from the staged packages`)

  // DSK-14: list the licences again now that the extraResources packages are staged, and apply the
  // licence policy (a release also needs the owner's approval on every exception)
  console.log('Listing licences and notices...')
  const licences = collectDesktopLicences({
    root: config.rootDir,
    entryDir: config.electronDir,
    outDir: join(config.electronDir, 'dist', 'licenses'),
    check: true,
    requireApproved: args.release,
    staged: true,
    target: `${args.platform}-${args.arch}`,
  })
  if (reportCollect(licences) !== 0) {
    throw new Error('the licences and notices are incomplete, or a licence fails scripts/licenses/policy.json (see above; docs/release.md, "Licences and notices")')
  }
  // TEST BRANCH ONLY (DSK-14 criterion 3): NOTICE is deleted from dist/licenses before packaging, so
  // "Check licences and notices" must fail in every build job of release.yml. Never merge this commit.
  rmSync(join(config.electronDir, 'dist', 'licenses', 'NOTICE'), { force: true })
  console.log('DSK-14 test branch: deleted dist/licenses/NOTICE before packaging')

  let artifact: string
  switch (args.platform) {
    case 'darwin': {
      const { packageDarwin } = await import('./build/darwin')
      artifact = await packageDarwin(config)
      break
    }
    case 'win32': {
      const { packageWindows } = await import('./build/win32')
      artifact = await packageWindows(config)
      break
    }
    case 'linux': {
      const { packageLinux } = await import('./build/linux')
      artifact = await packageLinux(config)
      break
    }
  }
  console.log(`\nInstaller: ${artifact}`)
  console.log('Next: bun run scripts/release/verify-signature.ts, then bun run release:publish (docs/release.md)')
}

if (import.meta.main) {
  main().catch(error => {
    console.error(`\nBuild failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
