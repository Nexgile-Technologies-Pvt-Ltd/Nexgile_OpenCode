/**
 * A cURL command, as a guide of a service or the tools of a browser give it (CNX-12). It is read and never run. Every secret goes first: what
 * comes out has none, neither the cleaned command nor the example that the draft is made of.
 *
 * The options are those of https://curl.se/docs/manpage.html, read on 28 December 2026 (curl 8.21).
 */
import type { Value } from './file.ts'
import { HIDDEN } from './keep-out.ts'
import { addressOf, headerOf, isJsonType, pairsIn, partsIn, pathOf, valueOrVariable, withoutSecrets, type ExampleBody, type ExampleRequest, type Pair, type TakenOut } from './requests.ts'
import { commandsIn, quoted } from './shell.ts'

/** The most characters of a text with commands. A real one has some thousands. */
export const MOST_CHARACTERS_OF_CURL = 1_000_000
export const MOST_COMMANDS = 200

/** Long options with a value. All others stand alone. */
const WITH_VALUE = new Set(
  'abstract-unix-socket alt-svc aws-sigv4 cacert capath cert cert-type ciphers config connect-timeout connect-to continue-at cookie cookie-jar create-file-mode crlfile curves data data-ascii data-binary data-raw data-urlencode delegation dns-interface dns-ipv4-addr dns-ipv6-addr dns-servers doh-url dump-header ech egd-file engine etag-compare etag-save expect100-timeout form form-string ftp-account ftp-alternative-to-user ftp-method ftp-port ftp-ssl-ccc-mode happy-eyeballs-timeout-ms haproxy-clientip header help hostpubmd5 hostpubsha256 hsts httpsig-algo httpsig-headers httpsig-key httpsig-keyid interface ip-tos ipfs-gateway json keepalive-cnt keepalive-time key key-type knownhosts krb libcurl limit-rate local-port login-options mail-auth mail-from mail-rcpt max-filesize max-redirs max-time netrc-file noproxy oauth2-bearer output output-dir parallel-max parallel-max-host pass pinnedpubkey preproxy proto proto-default proto-redir proxy proxy-cacert proxy-capath proxy-cert proxy-cert-type proxy-ciphers proxy-crlfile proxy-header proxy-key proxy-key-type proxy-pass proxy-pinnedpubkey proxy-service-name proxy-tls13-ciphers proxy-tlsauthtype proxy-tlspassword proxy-tlsuser proxy-user proxy1.0 pubkey quote random-file range rate referer request request-target resolve retry retry-delay retry-max-time sasl-authzid service-name sigalgs socks4 socks4a socks5 socks5-gssapi-service socks5-hostname speed-limit speed-time ssl-sessions stderr telnet-option tftp-blksize time-cond tls-max tls13-ciphers tlsauthtype tlspassword tlsuser trace trace-ascii trace-config unix-socket upload-file upload-flags url url-query user user-agent variable vlan-priority write-out'.split(' '),
)
const SHORT: Readonly<Record<string, string>> = { E: 'cert', K: 'config', C: 'continue-at', b: 'cookie', c: 'cookie-jar', d: 'data', D: 'dump-header', F: 'form', P: 'ftp-port', H: 'header', h: 'help', m: 'max-time', o: 'output', x: 'proxy', U: 'proxy-user', Q: 'quote', r: 'range', e: 'referer', X: 'request', Y: 'speed-limit', y: 'speed-time', t: 'telnet-option', z: 'time-cond', T: 'upload-file', u: 'user', A: 'user-agent', w: 'write-out', G: 'get', I: 'head', ':': 'next' }
/** They name who calls, or hold a key. The connection has that, and the draft only hears that it was there. */
const ACCOUNT = new Set(['aws-sigv4', 'cert', 'httpsig-key', 'httpsig-keyid', 'key', 'login-options', 'netrc', 'netrc-file', 'negotiate', 'ntlm', 'pass', 'proxy-pass', 'proxy-user', 'sasl-authzid', 'tlspassword', 'tlsuser', 'user'])

export type CurlRefusal = 'no_curl' | 'no_address' | 'other_address' | 'too_large' | 'too_many'
export interface CurlCommands {
  ok: true
  /** The commands without a secret, one way to write them. The same text again gives the same. */
  clean: string
  taken: TakenOut[]
  requests: ExampleRequest[]
}

/** Whether a text is meant as a command and as no file. */
export const looksLikeCurl = (text: string): boolean => /^(?:\s|#[^\n]*\n|(?:\$|>|PS[^>\n]{0,200}>|[A-Za-z]:\\[^>\n]{0,200}>)\s|\w+=\S*\s)*(?:[\w./\\:-]*[/\\])?curl(?:\.exe)?[\s^`\\]/i.test(text.slice(0, 5_000))

interface Call {
  address: string | null
  method: string | null
  headers: Pair[]
  data: { way: string; text: string }[]
  form: Pair[]
  /** The names of the parts that are files. */
  files: string[]
  query: string[]
  flags: Set<string>
  taken: TakenOut[]
}
const emptyCall = (): Call => ({ address: null, method: null, headers: [], data: [], form: [], files: [], query: [], flags: new Set(), taken: [] })

/** Only the name: the folders in front of it say who works here. */
const fileName = (path: string): string => path.split(/[/\\]/).at(-1)!.replace(/;.*$/, '') || 'file'

/** One option with its value. What nobody needs, such as `--retry`, says nothing about the call. */
function take(call: Call, name: string, value: string): void {
  if (ACCOUNT.has(name)) { call.taken.push({ where: 'account', name: name === 'user' ? 'user' : `--${name}` }); return }
  switch (name) {
    case 'url': call.address ??= value; return
    case 'request': call.method = value.toUpperCase(); return
    case 'header': {
      // `-H @file`, and `X-Name;` for a header without a value
      if (value.startsWith('@')) return
      const at = value.indexOf(':')
      if (at > 0) call.headers.push([value.slice(0, at).trim(), value.slice(at + 1).trim()])
      return
    }
    case 'oauth2-bearer': call.headers.push(['Authorization', HIDDEN]); return
    case 'cookie': call.taken.push({ where: 'cookie', name: 'Cookie' }); return
    case 'form':
    case 'form-string': {
      const at = value.indexOf('=')
      if (at > 0) call.form.push([value.slice(0, at), name === 'form' && /^[@<]/.test(value.slice(at + 1)) ? null : value.slice(at + 1)])
      // "<" gives the text of a file as a value, and "@" the file
      if (at > 0 && name === 'form' && value[at + 1] === '@') call.files.push(value.slice(0, at))
      return
    }
    case 'data': case 'data-ascii': case 'data-binary': case 'data-raw': case 'data-urlencode': case 'json': call.data.push({ way: name, text: value }); return
    case 'url-query': call.query.push(value.startsWith('+') ? value.slice(1) : value); return
    case 'upload-file': call.data.push({ way: 'upload', text: `@${value}` }); return
    case 'get': case 'head': call.flags.add(name)
  }
}

function callsOf(words: readonly string[]): Call[] {
  const calls = [emptyCall()]
  for (let at = 0; at < words.length; at++) {
    const word = words[at]!
    const call = calls.at(-1)!
    if (word === '--next' || word === '-:') { calls.push(emptyCall()); continue }
    if (/^--[a-z]/i.test(word)) {
      const [, name = '', , given] = /^--([\w.-]+)(=(.*))?$/s.exec(word) ?? []
      if (given !== undefined) { take(call, name, given); continue }
      if (WITH_VALUE.has(name)) { take(call, name, words[++at] ?? ''); continue }
      take(call, name, '')
      // a newer option may have a value: what follows is one unless it is an address
      const next = words[at + 1]
      if (!KNOWN_ALONE.test(name) && next !== undefined && !next.startsWith('-') && !/^(?:https?:|\{\{|localhost\b|[\w-]+(?:\.[\w-]+)+(?:[:/?]|$))/i.test(next)) at++
      continue
    }
    if (/^-[^-]/.test(word)) {
      for (let place = 1; place < word.length; place++) {
        const name = SHORT[word[place]!]
        if (name === undefined || !WITH_VALUE.has(name)) { if (name !== undefined) take(call, name, ''); if (word[place] === 'n') take(call, 'netrc', ''); continue }
        take(call, name, place + 1 < word.length ? word.slice(place + 1) : (words[++at] ?? ''))
        break
      }
      continue
    }
    if (word !== '-' && word !== '--') call.address ??= word
  }
  return calls
}
const KNOWN_ALONE = /^(?:anyauth|append|basic|ca-native|cert-status|compressed.*|create-dirs|crlf|digest|disable.*|disallow-.*|doh-.*|fail.*|false-start|follow|form-escape|ftp-.*|get|globoff|haproxy-protocol|head|http.*|ignore-content-length|include|insecure|ipv[46]|junk-session-cookies|list-only|location.*|mail-rcpt-allowfails|manual|metalink|mptcp|negotiate|netrc.*|next|no-.*|ntlm.*|out-null|parallel.*|path-as-is|post30[123]|progress-bar|proxy-.*|proxytunnel|raw|remote-.*|remove-on-error|retry-.*|sasl-ir|show-.*|silent|skip-existing|socks5-.*|ssl.*|styled-output|suppress-connect-headers|tcp-.*|tftp-no-options|tls.*|tr-encoding|trace-.*|use-ascii|verbose|version|xattr)$/

const json = (text: string): Value | undefined => {
  for (const one of [text, text.replace(/(?<=[:[,]\s*)\{\{(\w+)\}\}(?=\s*[,\]}])/g, '"{{$1}}"')]) {
    try {
      return JSON.parse(one) as Value
    } catch {
      // said by the caller
    }
  }
  return undefined
}

function bodyOf(call: Call): ExampleBody | null {
  const type = headerOf(call.headers, 'content-type') ?? null
  if (call.form.length > 0) return { kind: 'parts', fields: call.form, ...(call.files.length > 0 ? { files: call.files } : {}) }
  if (call.data.length === 0) return null
  const isJson = call.data.some(({ way }) => way === 'json')
  const jsonType = type !== null && isJsonType(type) ? type.split(';')[0]!.trim().toLowerCase() : 'application/json'
  const file = call.data.find(({ way, text }) => way !== 'data-raw' && (way === 'data-urlencode' ? /^[^=]*@/ : /^@/).test(text))
  if (file) return isJson || (type !== null ? isJsonType(type) : /\.json$/i.test(fileName(file.text))) ? { kind: 'other', type: jsonType } : { kind: 'other', type: type?.split(';')[0]!.trim().toLowerCase() || 'application/octet-stream', isFile: true }
  const text = isJson ? call.data.map((one) => one.text).join('') : call.data.map(({ way, text: one }) => (way === 'data-urlencode' ? encoded(one) : one)).join('&')
  if (text.trim() === '') return null
  if (type === null || isJsonType(type) || type.includes('x-www-form-urlencoded')) {
    const value = json(text)
    if (value !== undefined && (isJson || (type !== null && isJsonType(type)) || (typeof value === 'object' && value !== null))) return { kind: 'json', type: jsonType, value }
    if (isJson || (type !== null && isJsonType(type))) return { kind: 'other', type: jsonType }
    if (/^[^=\s{[<]+=/.test(text)) return { kind: 'form', fields: pairsIn(text) }
  }
  return { kind: 'other', type: type?.split(';')[0]!.trim().toLowerCase() || 'text/plain' }
}
const encoded = (text: string): string => { const at = text.indexOf('='); return at === -1 ? encodeURIComponent(text) : `${at === 0 ? '' : `${text.slice(0, at)}=`}${encodeURIComponent(text.slice(at + 1))}` }

function requestOf(call: Call): { request: ExampleRequest; taken: TakenOut[] } | CurlRefusal {
  if (call.address === null || call.address === '') return 'no_address'
  const address = addressOf(call.address)
  if (typeof address === 'string') return address
  const { server, path, query, hadUser } = address
  const taken: TakenOut[] = [...call.taken, ...(hadUser ? [{ where: 'address', name: 'user' } as const] : []), ...(server.includes(HIDDEN) ? [{ where: 'address', name: 'host' } as const] : [])]
  const isGet = call.flags.has('get')
  const more = isGet ? call.data.map(({ way, text }) => (way === 'data-urlencode' ? encoded(text) : text)) : []
  const body = isGet ? null : bodyOf(call)
  const isUpload = call.data.some(({ way }) => way === 'upload')
  const cleaned = withoutSecrets({
    method: call.method ?? (call.flags.has('head') ? 'HEAD' : isUpload ? 'PUT' : body !== null || call.form.length > 0 || (!isGet && call.data.length > 0) ? 'POST' : 'GET'),
    server,
    ...pathOf(partsIn(path)),
    query: [query, ...call.query, ...more].flatMap(pairsIn),
    headers: call.headers.map(([name, value]) => [name, value === null ? null : valueOrVariable(value)]),
    body,
    answers: [],
  })
  // a variable in the place of a key is one all the same: `-H "X-Api-Key: $KEY"`
  return { request: cleaned.request, taken: [...taken, ...cleaned.taken] }
}

const encodePart = (text: string): string => text.replace(/[^\w.~!$&'()*+,;=:@{}•-]/gu, (letter) => encodeURIComponent(letter.toWellFormed()))
const shown = (name: string, value: string | null): string => value ?? `{{${name}}}`

/** The command as it can be shown and kept: one way to write it, without a secret, and without what says nothing about the call. */
function sayCurl({ method, server, path, inPath, query, headers, body }: ExampleRequest, taken: readonly TakenOut[]): string {
  const filled = path.replace(/\{([^{}]*)\}/g, (_, name: string) => encodePart(shown(name, inPath[name] ?? null)))
  const ask = query.map(([name, value]) => `${encodePart(name).replace(/[&=+]/g, encodeURIComponent)}=${encodePart(shown(name, value)).replace(/[&=+]/g, encodeURIComponent)}`).join('&')
  const parts = [
    ...taken.flatMap(({ where, name }) => (where === 'cookie' && !headers.some(([one]) => one.toLowerCase() === 'cookie') ? [`-b ${HIDDEN}`] : where !== 'account' ? [] : name === 'user' ? [`-u ${HIDDEN}`] : [WITH_VALUE.has(name.slice(2)) ? `${name} ${HIDDEN}` : name])),
    ...headers.map(([name, value]) => `-H ${quotedText(`${name}: ${shown(name, value)}`)}`),
    ...(body === null ? []
      : body.kind === 'json' ? [`-d ${quotedText(JSON.stringify(body.value))}`]
      : body.kind === 'other' ? ['--data-binary @file']
      : body.kind === 'form' ? body.fields.map(([name, value]) => `--data-urlencode ${quotedText(`${name}=${shown(name, value)}`)}`)
      : body.fields.map(([name, value]) => (value === null ? `-F ${quotedText(`${name}=@file`)}` : `--form-string ${quotedText(`${name}=${value}`)}`))),
  ]
  const isSaid = headers.some(([name]) => name.toLowerCase() === 'content-type')
  if (body !== null && !isSaid && (body.kind === 'other' || (body.kind === 'json' && body.type !== 'application/json'))) parts.unshift(`-H ${quotedText(`Content-Type: ${body.type}`)}`)
  return [`curl${method === 'GET' ? '' : method === 'HEAD' ? ' -I' : ` -X ${method}`} ${quoted(`${taken.some(({ where, name }) => where === 'address' && name === 'user') ? (server ?? '').replace('://', `://${HIDDEN}@`) : (server ?? '')}${filled}${ask === '' ? '' : `?${ask}`}`)}`, ...parts].join(' \\\n  ')
}
const quotedText = (text: string): string => (text.includes("'") || !text.includes('"') ? (/["$`\\!]/.test(text) ? quoted(text) : `"${text}"`) : `'${text}'`)

const REFUSALS: Record<CurlRefusal, string> = {
  no_curl: 'This is no cURL command. It begins with the word "curl".',
  no_address: 'This cURL command has no address.',
  other_address: 'This cURL command calls no web address. It has to begin with https:// or http://.',
  too_large: `This text is too long for cURL commands. At most ${MOST_CHARACTERS_OF_CURL} characters can be read.`,
  too_many: `These are more than ${MOST_COMMANDS} commands. Take fewer.`,
}

/** Reads one or several cURL commands. It never throws, and nothing that it gives has a secret. */
export function readCurl(text: string): CurlCommands | { ok: false; code: CurlRefusal; message: string } {
  const refuse = (code: CurlRefusal) => ({ ok: false as const, code, message: REFUSALS[code] })
  if (text.length > MOST_CHARACTERS_OF_CURL) return refuse('too_large')
  const calls = commandsIn(text).flatMap((words) => {
    const start = words.findIndex((word) => /^(?:.*[/\\])?curl(?:\.exe)?$/i.test(word))
    // `sudo curl`, `TOKEN=… curl`, but not `echo curl`
    return start === -1 || !words.slice(0, start).every((word) => /^(?:sudo|time|command|exec|&|\w+=.*)$/s.test(word)) ? [] : callsOf(words.slice(start + 1))
  })
  if (calls.length === 0) return refuse('no_curl')
  if (calls.length > MOST_COMMANDS) return refuse('too_many')
  const taken: TakenOut[] = []
  const requests: ExampleRequest[] = []
  const said: string[] = []
  for (const call of calls) {
    const found = requestOf(call)
    if (typeof found === 'string') return refuse(found)
    requests.push(found.request)
    said.push(sayCurl(found.request, found.taken))
    for (const one of found.taken) if (!taken.some(({ where, name }) => where === one.where && name === one.name)) taken.push(one)
  }
  return { ok: true, clean: said.join('\n\n'), taken, requests }
}
