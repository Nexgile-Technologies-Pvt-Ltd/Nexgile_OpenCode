/**
 * Loads a part of the program that comes later: its files are fetched first, and run only when every one of them is there.
 *
 * With `import()` alone, or with the `<link rel="modulepreload">` that Vite writes, one file that gets lost on the way (a laptop changes the network, a VPN
 * connects) is lost until the page is loaded again: Chrome (153 does, 159 does not) and Safari keep for as long as the page is open that it did not come, and
 * answer every later `import()` with that, also of any other part that needs the same file. Here a browser never runs a file that is not there, so it has
 * nothing to keep, and whoever asks again gets it. A file that is lost is asked for once more before anybody hears of it.
 *
 * `late-files.ts` puts it in the place of Vite's own function.
 */

/** How long after a loss a file is asked for again. */
export const AGAIN_AFTER_MS = 400

/** What the browsers say themselves, so that `isLoadFailure` of `lazy-part.tsx` knows it. */
const lost = (file: string) => new Error(`Failed to fetch dynamically imported module: ${file}`)
const isStyle = (file: string) => new URL(file).pathname.endsWith('.css')

/** The files that one begins with, as the bundler writes them: all at its beginning. */
export function importsOf(code: string): string[] {
  const one = /\s*(?:import|export)\s*(?:[\w$*\s{},]+?from\s*)?["'`](\.{1,2}\/[^"'`]+)["'`]\s*;?/y
  // the list that Vite writes in front of them
  one.lastIndex = /^const __vite__mapDeps=.*\n/.exec(code)?.[0].length ?? 0
  const files: string[] = []
  for (let found = one.exec(code); found; found = one.exec(code)) files.push(found[1]!)
  return files
}

/** What the page has asked for, with the files that each of them needs. A loss is not kept. */
const asked = new Map<string, Promise<string[]>>()
/** Style sheets that did not come, in whose place the next try goes. */
const lostStyles = new Map<string, HTMLLinkElement>()
/** Files of the program that did not come. */
const lostFiles = new Set<string>()

const isFirefox = () => /\bFirefox\//.test(navigator.userAgent)
/**
 * "preload" and not "modulepreload", whose loss is the one of an `import()`. Firefox keeps none, and reads a file that came with "preload" a second time.
 */
function wayAhead(): 'preload' | 'modulepreload' | null {
  const { relList } = document.createElement('link')
  const can = (way: string) => relList?.supports?.(way) === true
  return isFirefox() && can('modulepreload') ? 'modulepreload' : can('preload') ? 'preload' : null
}

/** Chrome keeps the loss of a "preload" too, until something takes it: whatever asks next for the file gets it as the answer. A script takes it, without a request, and runs nothing. */
const takeLoss = (file: string) => new Promise<void>((done) => {
  const script = document.createElement('script')
  script.crossOrigin = ''
  script.src = file
  script.onload = script.onerror = () => {
    script.remove()
    done()
  }
  document.head.append(script)
})

async function codeOf(file: string): Promise<string> {
  const answer = await fetch(file).catch(() => null)
  // a gateway may answer with its page for signing in, and no browser runs that
  const code = answer?.ok && /javascript/.test(answer.headers.get('content-type') ?? '') ? await answer.text().catch(() => null) : null
  if (code === null) throw lost(file)
  return code
}

const cameBy = (link: HTMLLinkElement, file: string, put: () => void) => new Promise<boolean>((done) => {
  link.crossOrigin = ''
  link.href = file
  link.onload = () => done(true)
  link.onerror = () => done(false)
  put()
})

async function styleByLink(file: string): Promise<string[]> {
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  const before = lostStyles.get(file)
  lostStyles.delete(file)
  if (await cameBy(link, file, () => { if (before?.isConnected) before.replaceWith(link); else document.head.append(link) })) return []
  lostStyles.set(file, link)
  throw new Error(`Unable to preload CSS for ${file}`)
}

/** For a build whose lists name every file that a part needs. */
export async function byLink(file: string): Promise<string[]> {
  if (isStyle(file)) return styleByLink(file)
  const rel = wayAhead()
  // a browser that fetches nothing ahead would never say that it is there
  if (rel === null) return []
  if (lostFiles.has(file)) {
    // Safari forgets the loss of a file when another kind of question brings it, and then it is in the store of every browser
    await codeOf(file)
    // Firefox would answer a second "modulepreload" with the first loss, and an `import()` not
    if (isFirefox()) {
      lostFiles.delete(file)
      return []
    }
  }
  const link = document.createElement('link')
  link.rel = rel
  link.as = 'script'
  if (await cameBy(link, file, () => document.head.append(link))) {
    lostFiles.delete(file)
    return []
  }
  link.remove()
  lostFiles.add(file)
  if (!isFirefox()) await takeLoss(file)
  throw lost(file)
}

/** For a build without such lists: reads the file, for what it needs itself. The browser has it in its store then. */
export async function byReading(file: string): Promise<string[]> {
  if (isStyle(file)) return styleByLink(file)
  return importsOf(await codeOf(file)).map((needed) => new URL(needed, file).href)
}

type Get = (file: string) => Promise<string[]>

function arrive(file: string, get: Get): Promise<string[]> {
  const coming = get(file).catch(async (error: unknown) => {
    if (navigator.onLine === false) throw error
    await new Promise((resolve) => { setTimeout(resolve, AGAIN_AFTER_MS) })
    return get(file)
  })
  asked.set(file, coming)
  coming.catch(() => asked.delete(file))
  return coming
}

/** What the document has asked for itself, or a link of ours that still stands there. */
const inDocument = () => new Set([...document.querySelectorAll<HTMLLinkElement & HTMLScriptElement>('link[href], script[src]')].map((one) => one.href || one.src))

/** Two files may need each other, so nobody waits for one that is on this way already. */
async function arriveWithAll(files: readonly string[], get: Get, onTheWay: Set<string>): Promise<void> {
  const next = files.filter((file) => !onTheWay.has(file))
  if (next.length === 0) return
  const there = next.every((file) => asked.has(file)) ? null : inDocument()
  await Promise.all(next.map(async (file) => {
    onTheWay.add(file)
    const coming = asked.get(file) ?? (there?.has(file) && !lostStyles.has(file) ? undefined : arrive(file, get))
    if (coming) await arriveWithAll(await coming, get, onTheWay)
  }))
}

/**
 * `base` is that of the Vite config: what a name of a list is added to, or a beginning such as "./" when it is relative to the file that names it. `here`: the
 * address of a file that stands beside the ones of the program. The function has the form of Vite's own.
 */
export function fetchedFirst(get: Get, base: string, here: string): <T>(load: () => Promise<T>, files?: readonly string[], from?: string) => Promise<T> {
  const isRelative = base.startsWith('./')
  return async (load, files = [], from = here) => {
    const wanted = files.map((file) => new URL(isRelative ? file : base + file, from).href)
    // A part that needs nothing else has no list
    const own = /\bimport\(\s*["'`](\.{1,2}\/[^"'`]+)/.exec(String(load))?.[1]
    if (own !== undefined) wanted.push(new URL(own, from).href)
    await arriveWithAll(wanted, get, new Set())
    return load()
  }
}
