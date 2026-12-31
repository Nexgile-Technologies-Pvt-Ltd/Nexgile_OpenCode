/**
 * The service worker (EVR-1, `src/push/service-worker.ts`), built as one classic script at a fixed address, `/service-worker.js`: a
 * browser knows a worker by its address, asks for the script anew by itself, and takes the new one when a byte differs. A file with a hash
 * in its name would leave a browser with a worker that nothing names any more. It gets the headers of the pages (`Cache-Control: no-cache`
 * and the policy), as every file without a hash.
 *
 * It has no other file to load, so it is built by itself and not with the app. The few words that it needs without a message come from the
 * locale files (`WORDS`).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type Plugin, type Rolldown } from 'vite'
import type { TranslatedLanguage } from '@nexgile/shared/i18n/app-languages'
import { problemsOf } from '@nexgile/shared/i18n/translation-check'
import type { WorkerWords } from '../src/push/worker'

/** Node (the Vite config) and Bun (tests) both have `import.meta.url`; only Bun has `import.meta.dir`. */
const HERE = dirname(fileURLToPath(import.meta.url))
const SOURCES = resolve(HERE, '../src/push')
const LOCALES = resolve(HERE, '../../../packages/shared/src/i18n/locales')

export const SERVICE_WORKER_FILE = 'service-worker.js'

const WORDS: Record<Exclude<keyof WorkerWords, 'lang'>, string> = {
  news: 'web.push.news',
  open: 'web.push.open',
  offlineTitle: 'web.push.offline.title',
  offlineText: 'web.push.offline.text',
  offlineAgain: 'web.push.offline.again',
}

/** The worker's words in every language that has all of them and has them right, English first: the one for everybody else. */
export function workerWords(folder = LOCALES): WorkerWords[] {
  const files = new Map<string, Record<string, string>>()
  const read = (lang: string) => {
    const there = files.get(lang) ?? (JSON.parse(readFileSync(join(folder, `${lang}.json`), 'utf8')) as Record<string, string>)
    files.set(lang, there)
    return there
  }
  return readdirSync(folder)
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -'.json'.length))
    .toSorted((a, b) => Number(b === 'en') - Number(a === 'en') || (a < b ? -1 : 1))
    .flatMap((lang) => {
      const all = read(lang)
      const words = Object.entries(WORDS).map(([name, key]) => {
        const text = lang === 'en' || problemsOf({ key, english: read('en')[key] ?? '', text: all[key], language: lang as TranslatedLanguage }).length === 0 ? all[key] : undefined
        if (!text && lang === 'en') throw new Error(`${lang}.json has no ${key}, which the service worker says (build/service-worker.ts)`)
        return [name, text]
      })
      return words.every(([, text]) => text) ? [{ lang, ...Object.fromEntries(words) } as WorkerWords] : []
    })
}

/** The script. */
export async function buildServiceWorker(o: { minify: boolean }): Promise<string> {
  const built = (await build({
    configFile: false,
    logLevel: 'warn',
    // no `.env` and no public folder: nothing but this script
    envDir: false,
    publicDir: false,
    define: { __PUSH_WORKER_WORDS__: JSON.stringify(workerWords()) },
    build: {
      write: false,
      minify: o.minify,
      target: 'es2022',
      rollupOptions: { input: join(SOURCES, 'service-worker.ts'), output: { format: 'iife', entryFileNames: SERVICE_WORKER_FILE } },
    },
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[]
  const files = [built].flat().flatMap((one) => one.output)
  const script = files.find((file) => file.type === 'chunk' && file.fileName === SERVICE_WORKER_FILE)
  if (files.length !== 1 || script?.type !== 'chunk') throw new Error(`the service worker is one script; the build made ${files.map((file) => file.fileName).join(', ')}`)
  return script.code
}

/** When something that the script is made of changed last. */
function changedAt(): number {
  const files = [...readdirSync(SOURCES).filter((name) => name.endsWith('.ts')).map((name) => join(SOURCES, name)), ...readdirSync(LOCALES).map((name) => join(LOCALES, name))]
  return Math.max(...files.map((file) => statSync(file).mtimeMs))
}

export function webServiceWorker(): Plugin {
  let kept: { at: number; script: Promise<string> } | null = null
  return {
    name: 'nexgile:web-service-worker',
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: SERVICE_WORKER_FILE, source: await buildServiceWorker({ minify: true }) })
    },
    configureServer(server) {
      server.middlewares.use(`/${SERVICE_WORKER_FILE}`, (req, res, next) => {
        if ((req.method !== 'GET' && req.method !== 'HEAD') || (req.url ?? '/').split('?')[0] !== '/') return next()
        const at = changedAt()
        if (kept?.at !== at) kept = { at, script: buildServiceWorker({ minify: false }) }
        kept.script.then(
          (script) => {
            res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
            res.setHeader('Cache-Control', 'no-cache')
            res.end(req.method === 'HEAD' ? undefined : script)
          },
          (error: unknown) => {
            kept = null
            next(error)
          },
        )
      })
    },
  }
}
