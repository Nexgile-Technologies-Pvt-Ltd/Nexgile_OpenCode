/**
 * The web app's `/installation-versions.json` (CTL-10, docs/cloud/single-customer.md#versions): the versions of installations for one customer, which an
 * installation reads once a day when its administrators let it. A file, the same for everybody: whoever asks says nothing about themselves.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

export const INSTALLATION_VERSIONS_FILE = 'installation-versions.json'

const SOURCE = join(dirname(fileURLToPath(import.meta.url)), '../../platform-api/src/modules/installation/versions.json')

export const installationVersions = (): string => `${JSON.stringify(JSON.parse(readFileSync(SOURCE, 'utf8')))}\n`

export function webInstallationVersions(): Plugin {
  return {
    name: 'nexgile:web-installation-versions',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: INSTALLATION_VERSIONS_FILE, source: installationVersions() })
    },
    configureServer(server) {
      server.middlewares.use(`/${INSTALLATION_VERSIONS_FILE}`, (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next()
        res.setHeader('Content-Type', 'application/json')
        res.setHeader('Cache-Control', 'no-cache')
        res.end(req.method === 'HEAD' ? undefined : installationVersions())
      })
    },
  }
}
