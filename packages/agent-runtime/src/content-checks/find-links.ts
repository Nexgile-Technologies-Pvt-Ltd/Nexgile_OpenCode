/**
 * Links (GRD-7): `https://shop.example/u/kim`, `www.shop.example`, `shop.example/u/kim`. An area hides the whole of one, or only the part that names a person: the
 * address of a shop says nothing, and `kim` in it does.
 */
import type { ContentShape } from '../contracts/index.ts'
import { eachMatch, type Rest } from '@nexgile/agent-spec/orders'

type Found = (kind: ContentShape, start: number, end: number, value: string) => void

const NOT_IN_ONE = String.raw`(?<![\p{L}\p{N}_@/.:-])`
const HOST = String.raw`(?:[\p{L}\p{N}][\p{L}\p{N}-]{0,62}\.){1,8}`
/** What may stand in an address behind its host. Where it ends, `endOf` says. */
const IN_ADDRESS = String.raw`[^\s<>"”“„»«\x60\\^{}|]`
const REST = String.raw`(?::\d{2,5}(?!\d))?(?:[/?#]${IN_ADDRESS}{0,2000})?`
const WITH_SCHEME = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:https?|ftps?|sftp|wss?|file|git|ssh|s3|gs|slack|msteams|zoommtg|tg|whatsapp|skype|facetime|sips?|ldaps?|smb):/{0,3}(?=[\p{L}\p{N}[+])${IN_ADDRESS}{3,2000}`, 'giu')
const WITH_WWW = new RegExp(String.raw`${NOT_IN_ONE}www\d?\.(?:[\p{L}\p{N}][\p{L}\p{N}-]{0,62}\.){0,8}[\p{L}\p{N}-]{2,63}${REST}`, 'giu')
/** Names of the top that people write without anything before the host. Others count only with a path: `docs.lager/a`. */
const TOPS = 'com|org|net|edu|gov|mil|int|info|biz|name|pro|io|ai|app|dev|cloud|shop|store|online|site|blog|tech|xyz|me|tv|co|eu|de|at|ch|li|fr|es|it|nl|be|lu|pl|uk|ie|pt|se|dk|no|fi|cz|sk|hu|ro|bg|hr|gr|ca|us|mx|br|ar|au|nz|jp|cn|kr|in|sg|hk|za|ru|ua|tr|il|example|test|local|berlin|wien|london|bank|health'
const WITHOUT_SCHEME = new RegExp(String.raw`${NOT_IN_ONE}${HOST}(?:(?:${TOPS})(?![\p{L}\p{N}_@-]|\.[\p{L}\p{N}])${REST}|\p{L}{2,24}(?::\d{2,5})?/${IN_ADDRESS}{1,2000})`, 'giu')
/** `Node.js`, `main.ts`, `README.md`: a file or a program. */
const IS_FILE = /^(?:asp|ado|vb|ml)\.net$|^[^/?#]*\.(?:js|jsx|ts|tsx|py|rb|rs|go|java|kt|cs|cpp|c|h|php|sh|ps1|md|txt|pdf|docx?|xlsx?|pptx?|csv|json|ya?ml|xml|html?|css|png|jpe?g|gif|svg|webp|zip|gz|tar|log|sql|exe|dll|mp[34]|wav|mov|eml|msg|ics)(?=$|[/:?#])/iu
/** `Bezahlt.es`, `morgen.Es`: a word, a full stop, and the next sentence without its space. `jia.li`: a user name. */
const IS_SENTENCE = /^\p{L}\p{Ll}+\.(?:li|berlin|wien|london|es|it|in|me|us|at|be|no|name|test|info|pro|bank|health|online|site|local|int|co|so|to)$/iu
const HAS_WORD = /^[^/?#]*\p{L}{2}[^/?#]*$/u

const many = (text: string, sign: string): number => text.split(sign).length

/** An address without the signs that belong to the sentence around it: `(https://a.example/x).` */
function endOf(written: string): number {
  let end = written.length
  for (;;) {
    const [last, part] = [written[end - 1]!, written.slice(0, end)]
    if (/[.,;:!?'’‘*_~…。，、]/u.test(last) || (last === ')' && many(part, '(') < many(part, ')')) || (last === ']' && many(part, '[') < many(part, ']'))) end--
    else return end
  }
}

export function findLinks(text: string, out: Found): Rest {
  if (!text.includes('.') && !text.includes(':')) return null
  const add = (start: number, written: string, mayBeNone: boolean): void => {
    const value = written.slice(0, endOf(written))
    if (mayBeNone && (IS_FILE.test(value) || IS_SENTENCE.test(value) || text[start + value.length] === '(' || !HAS_WORD.test(value.split(/[/:?#]/)[0]!))) return
    out('link', start, start + value.length, value)
  }
  const all = [
    eachMatch(text, WITH_SCHEME, (match) => add(match.index, match[0], false)),
    eachMatch(text, WITH_WWW, (match) => add(match.index, match[0], false)),
    eachMatch(text, WITHOUT_SCHEME, (match) => add(match.index, match[0], true)),
  ]
  return all.some((rest) => rest !== null) ? each(all) : null
}
function* each(all: readonly Rest[]): Generator<void, void> {
  for (const rest of all) if (rest) yield* rest
}

export const LINK_PATTERNS: ReadonlyArray<{ kind: ContentShape; pattern: RegExp }> = [WITH_SCHEME, WITH_WWW, WITHOUT_SCHEME].map((pattern) => ({ kind: 'link', pattern }))

// ── the part that names a person ────────────────────────────────────────────

/** Behind one of these in the path stands whose page it is: `/u/kim`, `/kunden/4711`. */
const OF_PEOPLE = /^(?:u|usr|users?|benutzer|nutzer|profiles?|profile?n?|people|persons?|personen|members?|mitglied(?:er)?|in|authors?|autor(?:en)?|accounts?|konto|konten|customers?|kunden?|clients?|patients?|patienten|patient(?:in)?|employees?|mitarbeiter|staff|contacts?|kontakte?|usuarios?|utilisateurs?|cliente?s?|membres?|candidates?|bewerber|applicants?|students?|teachers?|doctors?|aerzte)$/i
/** `/users/new`, `/account/login`: a page of the program. */
const OF_PROGRAM = /^(?:new|neu|login|log-?in|logout|sign-?(?:in|up|out)|register|registrieren|settings|einstellungen|search|suche|list|liste|all|alle|edit|create|add|import|export|me|self|help|hilfe|about|index(?:\.\w+)?|home|password|reset|overview|api|v\d+|\d{1,2}|[a-z]{2}(?:-[a-z]{2})?)$/i
/** Here the first part of the path is a person, but for some pages of the house. */
const ALL_PEOPLE = /(?:^|\.)(?:facebook|fb|instagram|twitter|x|tiktok|github|gitlab|bitbucket|twitch|medium|soundcloud|pinterest|threads|bsky|vk|flickr|deviantart|patreon|behance|dribbble|venmo|paypal)\.(?:com|net|tv|app|org|me)$|^(?:t|wa|telegram|m|ask|about)\.me$|^(?:ko-fi|cash)\.\w+$/i
const OF_HOUSE = /^(?:explore|help|about|login|signup|join|search|home|watch|share|sharer(?:\.php)?|intent|groups?|events?|pages?|company|jobs?|orgs?|topics?|marketplace|features|pricing|settings|hashtag|tag|tags|i|p|reels?|stories|status|legal|privacy|terms|developers?|docs|blog|news|features|security|enterprise|sponsors|collections|trending|notifications|messages|apps|gist|raw|dialog|plugins|v\d.*)$/i
/** `kim.blogspot.com`: the page of one person under the address of a house. */
const HOUSES = /^([\p{L}\p{N}-]+)\.(?:blogspot|tumblr|wordpress|github|gitlab|weebly|wixsite|livejournal|substack|medium|carrd|jimdofree|bandcamp|itch)\.\w{2,4}$/iu
/** What stands behind these names in an address says who somebody is, or lets in whoever has it. */
const PARAMETER = /^(?:.*[_.-])?(?:u|uid|user|username|user_?name|user_?id|benutzer|nutzer|name|vorname|nachname|first_?name|last_?name|given_?name|family_?name|full_?name|e|email|e-?mail|mail|phone|tel|telefon|mobile|handy|customer|customer_?(?:id|no|number)|kunde|kunden?_?(?:nr|nummer|id)|kdnr|client_?name|patient|patient_?id|member|member_?id|mitglied|account|account_?id|konto|login|contact|person|person_?id|recipient|empf[aä]nger|to|author|owner|employee|employee_?id|mitarbeiter|session|session_?id|sid|token|access_?token|id_?token|invite|invitation|signature|sig|auth|key|code|password|pass|secret|birth\w*|dob|address|street|adresse|strasse)$/i

/** Where the parts of a link stand that name a person, or let somebody in as one. None: it leads to a shop, a guide or a picture. */
export function personIn(link: string): Array<{ start: number; end: number }> {
  const places: Array<{ start: number; end: number }> = []
  const add = (start: number, part: string): void => {
    if (part !== '') places.push({ start, end: start + part.length })
  }
  const scheme = /^[\w+.-]+:\/{0,3}/.exec(link)?.[0].length ?? 0
  const behindHost = link.slice(scheme).search(/[/?#]/)
  const pathAt = behindHost === -1 ? link.length : scheme + behindHost
  const authority = link.slice(scheme, pathAt)
  const at = authority.lastIndexOf('@')
  if (at > 0 && !/^git$/i.test(authority.slice(0, at))) add(scheme, authority.slice(0, at))
  const host = authority.slice(at + 1).replace(/:\d+$/, '')
  const own = HOUSES.exec(host)
  if (own && !/^www$/i.test(own[1]!)) add(scheme + at + 1, own[1]!)

  const queryAt = link.slice(pathAt).search(/[?#]/)
  const path = queryAt === -1 ? link.slice(pathAt) : link.slice(pathAt, pathAt + queryAt)
  let before = ''
  for (const [index, match] of [...path.matchAll(/[^/]+/g)].entries()) {
    const part = match[0]
    if (/^[@~][\p{L}\p{N}]/u.test(part)) add(pathAt + match.index + 1, part.slice(1))
    else if (OF_PEOPLE.test(before) ? !OF_PROGRAM.test(part) || /^\d+$/.test(part) : index === 0 && ALL_PEOPLE.test(host) && !OF_HOUSE.test(part)) add(pathAt + match.index, part)
    before = part
  }
  if (queryAt !== -1)
    for (const match of link.slice(pathAt + queryAt).matchAll(/[?&;#]([^=&;#?/]{1,60})=([^&#;]*)/g)) {
      const [name, value] = [match[1]!, match[2]!]
      if (PARAMETER.test(name)) add(pathAt + queryAt + match.index + 2 + name.length, value)
    }
  return places
}
