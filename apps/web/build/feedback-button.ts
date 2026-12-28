/**
 * The feedback button for customers' own applications (BTN-2, `packages/feedback-button`), served from our address:
 * `/button/feedback-<version>.js` and the files it loads. Every version that was ever released is in every build
 * (`packages/feedback-button/released/`), because a customer's page names a version with its integrity hash and goes on
 * asking for exactly that one. The build fails when a file is missing or is not the one that was released.
 *
 * Their headers let any page load them (`FEEDBACK_BUTTON_HEADERS`); on the development server they are set here.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'
import { FEEDBACK_BUTTON_HEADERS, FEEDBACK_BUTTON_PATH } from './security-headers'

/** Node (the Vite config) and Bun (tests) both have `import.meta.url`; only Bun has `import.meta.dir`. */
export const RELEASED_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../packages/feedback-button/released')

interface Release {
  version: string
  files: Record<string, string>
}

/** Every file of every released version, by its name. */
export function feedbackButtonFiles(folder: string = RELEASED_DIR): Map<string, Buffer> {
  const files = new Map<string, Buffer>()
  for (const { version, files: released } of JSON.parse(readFileSync(join(folder, 'versions.json'), 'utf8')) as Release[]) {
    for (const [name, integrity] of Object.entries(released)) {
      const file = readFileSync(join(folder, version, name))
      if (`sha384-${createHash('sha384').update(file).digest('base64')}` !== integrity) {
        throw new Error(`packages/feedback-button/released/${version}/${name} is not the file that was released: customers' pages would refuse it`)
      }
      files.set(name, file)
    }
  }
  return files
}

export function webFeedbackButton(): Plugin {
  return {
    name: 'nexgile:web-feedback-button',
    generateBundle() {
      for (const [name, source] of feedbackButtonFiles()) this.emitFile({ type: 'asset', fileName: `${FEEDBACK_BUTTON_PATH.slice(1)}${name}`, source })
    },
    configureServer(server) {
      server.middlewares.use(FEEDBACK_BUTTON_PATH, (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next()
        const file = feedbackButtonFiles().get((req.url ?? '').split('?')[0]!.slice(1))
        if (!file) return next()
        for (const [name, value] of Object.entries(FEEDBACK_BUTTON_HEADERS)) res.setHeader(name, value)
        // a version that is still being made changes
        res.setHeader('Cache-Control', 'no-cache')
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
        res.end(req.method === 'HEAD' ? undefined : file)
      })
    },
  }
}
