/**
 * Production Content Security Policy for the renderer HTML (issue #9).
 *
 * The HTML files keep a development CSP that allows `'unsafe-eval'` (Vite HMR,
 * React Refresh) and the React DevTools server on localhost:8097. A production
 * build (`vite build`) removes both, and drops the markup between
 * `<!-- dev-only:start -->` and `<!-- dev-only:end -->` (the DevTools loader).
 * `'wasm-unsafe-eval'` stays: syntax highlighting compiles WebAssembly.
 */
import type { Plugin } from 'vite'

const DEV_ONLY_SOURCES = ["'unsafe-eval'", 'http://localhost:8097', 'ws://localhost:8097']
const DEV_ONLY_BLOCK = /[ \t]*<!-- dev-only:start -->[\s\S]*?<!-- dev-only:end -->[ \t]*\n?/g
const CSP_META = /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")([^"]*)(")/i

/** Remove development-only sources from one CSP string. */
export function toProductionCspPolicy(policy: string): string {
  return policy
    .split(';')
    .map(directive => directive.trim().split(/\s+/).filter(token => token && !DEV_ONLY_SOURCES.includes(token)).join(' '))
    .filter(Boolean)
    .join('; ') + ';'
}

/** Rewrite a renderer HTML page for production. */
export function toProductionHtml(html: string): string {
  const withoutDevBlocks = html.replace(DEV_ONLY_BLOCK, '')
  return withoutDevBlocks.replace(CSP_META, (_m, start: string, policy: string, end: string) => `${start}${toProductionCspPolicy(policy)}${end}`)
}

export function productionCsp(): Plugin {
  return {
    name: 'nexgile-production-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (html) => toProductionHtml(html),
    },
  }
}
