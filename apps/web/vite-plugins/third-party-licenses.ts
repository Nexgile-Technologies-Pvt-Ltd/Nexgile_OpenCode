/**
 * The web app's notices (OPS-14, #475): `vite build` writes, at the root of its output,
 *   LICENSE.txt                  the repository's LICENSE
 *   NOTICE.txt                   the repository's NOTICE (Nexgile Code is based on Craft Agents)
 *   TRADEMARK.txt                the repository's TRADEMARK.md
 *   THIRD_PARTY_LICENSES.txt     every package whose code or files are in the bundle, workers included, with its
 *                                licence texts
 * and the bundle's metafile, `apps/web/dist/meta/web-bundle.json` (every module file of the build, relative to the
 * repository root), which the list is made from. The legal page `/legal/notices` shows the four files.
 *
 * The development server answers the same four addresses: the repository's files, and a list of the web app's production
 * dependencies (more than a bundle holds: there is no bundle), made at the first request.
 *
 * The module list comes from the build itself (DSK-14's apps/electron/vite-plugins/bundled-modules.ts, which reads
 * each chunk's module ids and each asset's source files in `generateBundle`); the licences and the list's format are
 * scripts/licenses/collect.ts's, so the desktop app, the images and the web app write one format. The build fails
 * when a bundled package's licence fails scripts/licenses/policy.json (an exception waiting for approval does not).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Connect, Plugin } from 'vite'
import { bundledModules } from '../../electron/vite-plugins/bundled-modules'
import { CLOUD_ENTRIES, cloudIntro, collectCloudLicences, describeFinding, renderThirdPartyList, REPO_ROOT } from '../../../scripts/licenses/collect'

/** What the build writes at the root of its output, from which repository file (null: the generated list). */
export const WEB_NOTICE_FILES = { 'LICENSE.txt': 'LICENSE', 'NOTICE.txt': 'NOTICE', 'TRADEMARK.txt': 'TRADEMARK.md', 'THIRD_PARTY_LICENSES.txt': null } as const

export interface WebNoticesOptions {
  /** The repository root (tests pass a fixture) */
  root?: string
}

export interface WebNotices {
  /** For `plugins` */
  plugin: () => Plugin
  /** For `worker.plugins`: each worker is its own Rollup build, and its modules are in the bundle too */
  workerPlugin: () => Plugin
  /** For `plugins`: the development server's answers for the four files (`devNoticesMiddleware`) */
  devPlugin: () => Plugin
}

/** Writes the three files into `outDir` from the metafile the build wrote; throws on a policy failure. */
export function writeWebNotices(outDir: string, root: string = REPO_ROOT): { packages: number } {
  const result = collectCloudLicences({ root, entry: 'apps/web', fromBundle: true, check: true })
  const problems = [...result.errors, ...(result.policy?.failures ?? []).map(describeFinding)]
  if (problems.length) throw new Error(`The web app's third-party list cannot be written:\n  ${problems.join('\n  ')}`)
  mkdirSync(outDir, { recursive: true })
  for (const [file, source] of Object.entries(WEB_NOTICE_FILES)) {
    const content = source ? readFileSync(join(root, source)) : renderThirdPartyList(result.entries, { intro: cloudIntro(result.label) })
    writeFileSync(join(outDir, file), content)
  }
  return { packages: result.entries.length }
}

/**
 * The development server's answer for the four files: the repository's, and the production dependencies' list (made
 * once, at the first request). Other requests go on.
 */
export function devNoticesMiddleware(root: string = REPO_ROOT): Connect.NextHandleFunction {
  let list: string | null = null
  return (req, res, next) => {
    const path = (req.url ?? '').split('?')[0]!.replace(/^\//, '')
    if (!(path in WEB_NOTICE_FILES) || (req.method !== 'GET' && req.method !== 'HEAD')) return next()
    const source = WEB_NOTICE_FILES[path as keyof typeof WEB_NOTICE_FILES]
    let body: string | Buffer
    try {
      if (source) body = readFileSync(join(root, source))
      else {
        if (list === null) {
          const result = collectCloudLicences({ root, entry: 'apps/web', fromBundle: false })
          list = renderThirdPartyList(result.entries, { intro: [...cloudIntro(result.label), 'Development server: the production dependencies of apps/web, not only the packages of a bundle.'] })
        }
        body = list
      }
    } catch (error) {
      return next(error)
    }
    res.statusCode = 200
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.setHeader('Cache-Control', 'no-cache')
    res.end(req.method === 'HEAD' ? undefined : body)
  }
}

export function webThirdPartyLicenses(options: WebNoticesOptions = {}): WebNotices {
  const root = options.root ?? REPO_ROOT
  const modules = bundledModules({ root, outFile: join(root, CLOUD_ENTRIES['apps/web']!.bundleMeta!) })
  return {
    workerPlugin: modules.workerPlugin,
    devPlugin: () => ({
      name: 'nexgile:web-notices-dev',
      apply: 'serve',
      configureServer(server) {
        server.middlewares.use(devNoticesMiddleware(root))
      },
    }),
    plugin: () => {
      const collect = modules.plugin()
      let outDir = ''
      return {
        ...collect,
        name: 'nexgile:web-third-party-licenses',
        configResolved(config) {
          ;(collect.configResolved as (c: typeof config) => void)(config)
          outDir = resolve(config.root, config.build.outDir)
        },
        closeBundle() {
          ;(collect.closeBundle as () => void)()
          const { packages } = writeWebNotices(outDir, root)
          this.info?.(`THIRD_PARTY_LICENSES.txt: ${packages} packages`)
        },
      }
    },
  }
}
