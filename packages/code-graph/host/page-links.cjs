/**
 * The addresses that a page asks for: `<a href="orders.html">`, `<form action="${ctx}/orders/cancel">`. The engine links those of
 * plain HTML that begin with a slash, and reads no JSP, Razor page or Blade template at all, so for the others a page looked as if
 * nothing led to it.
 *
 * And those that code names in a string, and a probe in the settings.
 *
 * An address is compared with a route from its end, part by part: what a server puts before it (`/shop`, `${ctx}`) is not known.
 */
'use strict'

/** Files that are pages, or that make one. */
const PAGES = new Set(['html', 'htm', 'xhtml', 'shtml', 'jsp', 'jspf', 'jspx', 'tag', 'gsp', 'asp', 'aspx', 'ascx', 'master', 'cshtml', 'vbhtml', 'razor', 'php', 'phtml', 'tpl', 'twig', 'ftl', 'ftlh', 'vm', 'erb', 'ejs', 'hbs', 'handlebars', 'mustache', 'njk', 'jinja', 'jinja2', 'j2', 'cfm', 'vue', 'svelte'])
/** What a page asks for: an address in one of these, or in a tag that makes one (`<c:url value="/orders"/>`). */
const ASKS = /(?:[\s"'](?:th:|:|v-bind:|xlink:)?(href|src|action|formaction|hx-(?:get|post|put|patch|delete)|data-(?:url|href|action))|<(?:c|s|spring):url\s[^<>]{0,200}?\bvalue)\s*=\s*(?:"([^"\n]{1,500})"|'([^'\n]{1,500})')/gi
const COMMENT = /<!--[\s\S]*?-->|<%--[\s\S]*?--%>|\{\{?--[\s\S]*?--\}\}?|\{#[\s\S]*?#\}|@\*[\s\S]*?\*@/g
/** What a template puts in while it runs: `<%= id %>`, `${ctx}`, `{{ url }}`, `@Model.Id`. */
const PUT_IN = /<%[\s\S]*?%>|<\?[\s\S]*?\?>|[$#]\{[^{}]*\}|\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|@[A-Za-z][\w.]*(?:\([^()]*\))?/g
/** `href="<c:url value='/orders'/>"`. */
const MADE_BY_A_TAG = /^<(?:c|s|spring):url\s[^>]*?\bvalue\s*=\s*["']([^"']+)/
/** An address that stands in code as one: `"/Error"`, `$"product-images/{id}?size=2"`. */
const QUOTED = /(["'`])((?:\\.|(?!\1)[^\\\n]){1,500})\1/g
/** What takes a string as the start of the routes below it, as a route that it makes, or as one that it guards: no use of the route. */
const TAKES = /(?:\b(?:Http(?:Get|Post|Put|Patch|Delete|Head|Options)|use|mount|include|register\w*|path|scope|group|prefix|nest|controller|blueprint|namespace|resources?|get|post|put|patch|delete|head|options|all|any|handle\w*)|\w*(?:Map\w*|route\w*|prefix|matchers?|mapping))["']?\s*[([]?\s*(?:(?:value|path|pattern)\s*)?[=:]?\s*[{[]?\s*(?:(?:["'`][^"'`]*["'`]|[\w.]+)\s*,\s*)*[$@frbu]{0,2}$/i
/** What a format puts in: `%s`, `%d`. */
const FORMATTED = /%\d*[a-z]/gi
/** What asks whether a program is well: `httpGet:` with its `path:` in Kubernetes, `healthCheckPath: /health`, `curl -f http://localhost/health`. */
const PROBES = /\bhttpGet["']?\s{0,9}:(?:[^\n]{0,200}\n){0,4}?[^\n]{0,200}?\bpath["']?\s{0,9}:\s{0,9}["']?(\/[\w\-./]{0,300})|\bhealth[\w-]{0,40}["']?\s{0,9}[:=]\s{0,9}["']?(\/[\w\-./]{0,300})|\b(?:curl|wget)\b[^\n]{0,200}?\bhttps?:\/\/[^\s"'\/]{1,200}(\/[\w\-./]{0,300})/gi
/** What a server or its gateway may put before the address of a route: one folder. */
const BEFORE = 1
/** Any value: a part of a route that is one, or a part of an address that is only known when the page is made. */
const ANY = '*'
const PARAMETER = /^(?::.+|\{.*\}|<.*>|\(.*\)|\[.*\]|\*+.*|\$\{?\w+\}?)$/

const partsOf = path => path.split('/').map(part => part.trim().toLowerCase()).filter(part => part !== '' && part !== '.' && part !== '..').map(part => (PARAMETER.test(part) || part.includes(ANY) ? ANY : part))

/** `text` as the parts of an address, and whether it begins at the root; null for what is no address of this system. */
function addressOf(text) {
  const said = text.trim()
  const own = (MADE_BY_A_TAG.exec(said)?.[1]
    // Thymeleaf's `@{/orders/{id}(id=${order.id})}` and ASP.NET's `~/orders`
    ?? /^@\{(.*)\}$/s.exec(said)?.[1].replace(/\([^()]*\)$/, '')
    ?? said.replace(/^@Url\.Content\((["'])(.*)\1\)$/, '$2')).replace(/^~(?=\/)/, '').replace(PUT_IN, ANY)
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#|\?)/i.test(own)) return null
  const path = own.replace(/[?#].*$/s, '').replace(/;[^/]*/g, '')
  // `${ctx}/orders`: what stands before the first slash is the server's
  const parts = partsOf(path.replace(/^\*+\//, '/'))
  return parts.some(part => part !== ANY) ? { parts, isWhole: /^(?:\*+)?\//.test(path) } : null
}

/** The addresses that `text`, a page, asks for, each with its line. */
function* linksIn(text) {
  const plain = text.replace(COMMENT, comment => comment.replace(/[^\n]/g, ' '))
  let line = 1
  let at = 0
  for (const found of plain.matchAll(ASKS)) {
    const address = addressOf(found[2] ?? found[3])
    if (address === null) continue
    for (; at < found.index; at++) if (plain[at] === '\n') line++
    const by = (found[1] ?? 'href').toLowerCase()
    yield { ...address, method: by.startsWith('hx-') ? by.slice(3).toUpperCase() : /^(?:href|src|data-url|data-href)$/.test(by) ? 'GET' : null, line: line + (/^\s/.test(found[0]) && found[0][0] === '\n' ? 1 : 0) }
  }
}

/**
 * The addresses that a line of code names, other than in a request, which the graph has: what a server goes on with
 * (`UseExceptionHandler("/Error")`), what it hands out (`$"product-images/{id}"`), a menu. One without a slash before it needs
 * two parts: a single word can be anything.
 */
function* linksInCode(line) {
  if (!line.includes('/')) return
  for (const found of line.matchAll(QUOTED)) {
    const said = found[2]
    if (!said.includes('/') || /[\s<>\\]/.test(said.replace(/[?#].*$/s, '')) || TAKES.test(line.slice(Math.max(0, found.index - 80), found.index))) continue
    const address = addressOf(said.replace(FORMATTED, ANY))
    if (address !== null && (address.isWhole || address.parts.length > 1)) yield { ...address, isWhole: true, isExact: !address.isWhole, method: null }
  }
}

/** The addresses with which something outside asks whether a program is well, in settings, scripts and images. */
function* probesIn(text) {
  for (const found of text.matchAll(PROBES)) {
    const address = addressOf(found[1] ?? found[2] ?? found[3])
    if (address !== null) yield { ...address, method: 'GET' }
  }
}

/** Finds the routes that an address can be of. `routes` have a `name` such as `GET /orders/:id`. */
function routeFinder(routes) {
  const byLast = new Map()
  for (const route of routes) {
    const [, method, path] = /^(?:([A-Z]+)\s+)?(\/.*)$/s.exec(route.name) ?? []
    // What a proxy takes for all that is behind it is no page's own address
    if (path === undefined || path.endsWith('*')) continue
    const parts = partsOf(path)
    if (!parts.some(part => part !== ANY)) continue
    byLast.set(parts.at(-1), [...(byLast.get(parts.at(-1)) ?? []), { route, parts, method: !method || /^(?:ANY|ALL|USE)$/.test(method) ? null : method }])
  }
  return link => {
    const last = link.parts.at(-1)
    const near = last === ANY ? [...byLast.values()].flat() : [...(byLast.get(last) ?? []), ...(byLast.get(ANY) ?? [])]
    const found = near.flatMap(({ route, parts, method }) => {
      if (method !== null && link.method !== null && method !== link.method) return []
      const longer = link.parts.length - parts.length
      if (link.isWhole && (longer < 0 || longer > (link.isExact ? 0 : BEFORE))) return []
      let words = 0
      for (let i = 1; i <= Math.min(parts.length, link.parts.length); i++) {
        const [theirs, ours] = [parts[parts.length - i], link.parts[link.parts.length - i]]
        if (theirs === ANY || ours === ANY) continue
        if (theirs !== ours) return []
        words++
      }
      return words > 0 ? [{ route, words, longer }] : []
    })
    if (!link.isWhole) return found.map(({ route }) => route)
    // The same address beats one that a server puts something before, and `/orders/new` is not `/orders/:id` where it has a route
    const nearest = found.filter(({ longer }) => longer === Math.min(...found.map(one => one.longer)))
    const most = Math.max(...nearest.map(({ words }) => words))
    return nearest.filter(({ words }) => words === most).map(({ route }) => route)
  }
}

module.exports = { PAGES, linksIn, linksInCode, probesIn, routeFinder }
