/**
 * What a site says in its robots.txt (RFC 9309, https://www.rfc-editor.org/rfc/rfc9309): which addresses a program may read, and how long it waits
 * between two of them. `Crawl-delay` is no part of the standard, and many sites write it all the same. Neither is `Content-Signal`
 * (https://blog.cloudflare.com/content-signals-policy), with which a site says what may become of its pages: `search=yes, ai-input=no, ai-train=no`. Pure.
 */
import { comparable, withStars } from './addresses.ts'

/** The name by which a site knows the Runtime, in the header `user-agent` and in robots.txt. Only letters, "-" and "_" are allowed here. */
export const PRODUCT = 'nexgile-agent-runtime'

/** The standard asks for at least 500 KiB. What comes behind that is not read. */
export const MOST_OF_ROBOTS = 512 * 1024
/** Of a `Content-Signal`: no input for models (that is also what a search gives an agent), or "look at it, and keep nothing". What a site does not say, it does not forbid. */
const NOT_FOR_MODELS = /(?:^|[\s,])(?:ai-input\s*=\s*no|use\s*=\s*immediate)(?=$|[\s,])/i
/** Whoever writes more than a day means that nobody shall read. */
const LONGEST_PAUSE_S = 86_400

interface Rule {
  allows: boolean
  /** As it is compared: `*` and `$` still mean what they mean in the file. */
  path: string
}

export interface Robots {
  mayRead(address: URL): boolean
  /** Milliseconds between two pages, or null when the site asks for none. */
  pauseMs: number | null
  /** The site does not want its pages in the input of a model, or kept: a knowledge base does both. */
  isNotForModels: boolean
}

/** A site without the file. */
export const EVERYTHING: Robots = { mayRead: () => true, pauseMs: null, isNotForModels: false }

export function robotsOf(text: string, product: string = PRODUCT): Robots {
  const groups = new Map<string, { rules: Rule[]; pause: number | null; isNotForModels: boolean }>()
  let open: string[] = []
  // several names one after the other have the rules behind them together
  let isNaming = false
  for (const line of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    const [, name = '', written = ''] = /^\s*([A-Za-z-]+)\s*:\s*([^#]*)/.exec(line) ?? []
    const value = written.trim()
    const key = name.toLowerCase()
    if (key === 'user-agent') {
      if (!isNaming) open = []
      isNaming = true
      // "Name/2.1" and "Name (reads for ...)" mean "Name"
      const agent = value === '*' ? '*' : (/^[A-Za-z_-]+/.exec(value)?.[0].toLowerCase() ?? '')
      if (!groups.has(agent)) groups.set(agent, { rules: [], pause: null, isNotForModels: false })
      open.push(agent)
    } else if (key === 'allow' || key === 'disallow') {
      isNaming = false
      // "Disallow:" without a path forbids nothing
      if (value !== '') for (const agent of open) groups.get(agent)!.rules.push({ allows: key === 'allow', path: comparable(value) })
    } else if (key === 'crawl-delay') {
      isNaming = false
      const seconds = Number(value)
      if (value !== '' && Number.isFinite(seconds) && seconds >= 0) for (const agent of open) groups.get(agent)!.pause = Math.min(seconds, LONGEST_PAUSE_S)
    } else if (key === 'content-signal') {
      isNaming = false
      if (NOT_FOR_MODELS.test(value)) for (const agent of open) groups.get(agent)!.isNotForModels = true
    }
  }
  const own = groups.get(product.toLowerCase()) ?? groups.get('*')
  if (!own) return EVERYTHING
  // the longest one that fits holds, and of two that are as long the one that allows
  const rules = own.rules.toSorted((a, b) => b.path.length - a.path.length || Number(b.allows) - Number(a.allows)).map(({ allows, path }) => ({ allows, fits: withStars(path.replace(/\$$/, '').replaceAll('$', '%24'), path.endsWith('$')) }))
  // "%2A" and "%24" of a rule are these two signs themselves
  const plain = ({ pathname, search }: URL) => comparable(pathname + search).replaceAll('*', '%2A').replaceAll('$', '%24')
  return {
    mayRead: (address) => address.pathname === '/robots.txt' || (rules.find(({ fits }) => fits(plain(address)))?.allows ?? true),
    pauseMs: own.pause === null ? null : own.pause * 1000,
    isNotForModels: own.isNotForModels,
  }
}
