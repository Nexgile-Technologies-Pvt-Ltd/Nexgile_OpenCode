/**
 * A message of Teams as people see it, in Markdown: https://learn.microsoft.com/en-us/graph/api/resources/chatmessage. Its HTML names people, cards,
 * files and quotes by a number, and what they are stands beside it.
 */
import type { Look } from '@nexgile/agent-spec/text-tree'
import type { Json } from '../../json.ts'
import { HtmlReader, isTag, type Tag, tagsIn, wordsIn } from './html.ts'
import { type Block, type Inline, markdownOf, There, treeOf } from './there.ts'

export interface TeamsAttachment { id?: string | null; contentType?: string | null; contentUrl?: string | null; content?: string | null; name?: string | null }
type Identity = { id?: string | null; displayName?: string | null } | null | undefined
export interface TeamsMention { id?: number | string; mentionText?: string | null; mentioned?: { user?: Identity; application?: Identity; device?: Identity; tag?: Identity; conversation?: (Identity & { conversationIdentityType?: string | null }) | null } | null }
export interface TeamsBody { contentType?: string | null; content?: string | null }

export interface TeamsFile { name: string; address: string }
export interface TeamsNamed { name: string; kind: 'person' | 'bot' | 'channel' | 'team' | 'tag' | 'everybody'; id: string | null }
export interface TeamsText { text: string; files: TeamsFile[]; mentions: TeamsNamed[]; /** The numbers of the pictures that lie at Teams itself, in their order. */ pictures: string[] }

/** A message that is quoted, and one that was passed on. */
const [QUOTED, PASSED_ON] = ['messageReference', 'forwardedMessageReference']
const FILE = 'reference'
const isObject = (value: unknown): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value)
const textIn = (value: unknown): string => (typeof value === 'string' ? value : '')
const objectIn = (text: string | null | undefined): Record<string, Json> => { try { const value: unknown = JSON.parse(text ?? ''); return isObject(value) ? value : {} } catch { return {} } }

/** `isMarked`: people stand in it as `[@Mia](mention:…)`, so that whoever writes the text back names them again. */
export function readTeams(body: TeamsBody | null | undefined, attachments: readonly TeamsAttachment[] = [], mentions: readonly TeamsMention[] = [], isMarked = false): TeamsText {
  const named = mentions.flatMap((one): TeamsNamed[] => { const it = namedIn(one); return it === null ? [] : [it] })
  const files = attachments.filter(({ contentType, contentUrl }) => contentType === FILE && textIn(contentUrl) !== '').map(({ name, contentUrl }): TeamsFile => ({ name: name || lastOf(contentUrl!), address: contentUrl! }))
  if (body?.contentType !== 'html') return { text: textIn(body?.content).trim(), files, mentions: named, pictures: [] }
  const pictures: string[] = []
  const placed = new Set<string>()
  const own = ({ name, attrs, inside }: Tag, look: Look): Array<Block | Inline> | null => {
    const says = (text: string): Inline[] => (text === '' ? [] : [{ kind: 'text', ...look, text }])
    switch (name) {
      case 'at': {
        const name = wordsIn(inside).replace(/^@/, '')
        const user = isMarked ? mentions.find(({ id }) => String(id) === attrs.id)?.mentioned?.user?.id : null
        return user ? [{ kind: 'mention', id: user, name }] : says(`@${name}`)
      }
      case 'emoji': return says(attrs.alt || attrs.title || wordsIn(inside))
      case 'img': {
        // a sticker and a moving picture have an address outside of Teams, and say what they show
        if (/schema\.skype\.com\/(?:Emoji)$/i.test(attrs.itemtype ?? '')) return says(attrs.alt ?? '')
        const [what, picture] = [(attrs.alt ?? '').trim(), /\/hostedContents\/([^/?]+)/.exec(attrs.src ?? '')?.[1]]
        if (picture !== undefined) pictures.push(picture)
        const kind = /Giphy|Sticker/i.test(attrs.itemtype ?? '') ? 'sticker' : 'picture'
        return says(`(${kind}${what === '' || /^image$/i.test(what) ? '' : `: ${what}`})`)
      }
      case 'codeblock': return [{ kind: 'code', text: wordsIn(inside).replace(/^\n|\n$/g, ''), language: attrs.class && !/^plaintext$/i.test(attrs.class) ? attrs.class.toLowerCase() : null }]
      case 'attachment': {
        const found = attachments.find(({ id }) => id !== undefined && id === attrs.id)
        if (found === undefined || placed.has(attrs.id!)) return []
        placed.add(attrs.id!)
        return shownOf(found)
      }
      case 'systemeventmessage': return []
      // the text of a line that nobody sees, such as the first words for a notice
      case 'style':
      case 'script': return []
      default: return null
    }
  }
  const reader = new HtmlReader(new There<string>(), { hasLines: false, own })
  const blocks = reader.blocks(tagsIn(body.content ?? '').map(lower))
  // a card without its place in the text stands below it
  const rest = attachments.filter(({ id }) => !placed.has(id ?? '')).flatMap(shownOf)
  return { text: markdownOf([...blocks, ...rest]).trim(), files, mentions: named, pictures }
}
/** Older programs write their tags in capital letters. */
const lower = (piece: Tag | string): Tag | string => {
  if (!isTag(piece)) return piece
  const tag: Tag = { ...piece, name: piece.name.toLowerCase(), inside: piece.inside.map(lower) }
  return tag.name === 'table' ? withHead(tag) : tag
}
/** Nobody can make a head for a table in Teams, so people write it into the first row. */
function withHead(table: Tag): Tag {
  const inside = [...table.inside]
  const at = inside.findIndex((one) => isTag(one) && ['tr', 'tbody', 'thead'].includes(one.name))
  const first = inside[at]
  if (first === undefined || !isTag(first)) return table
  inside[at] = first.name === 'tr' ? { ...first, inside: first.inside.map((one) => (isTag(one) && one.name === 'td' ? { ...one, name: 'th' } : one)) } : withHead(first)
  return { ...table, inside }
}
const lastOf = (address: string): string => { const last = address.split(/[?#]/)[0]!.split('/').at(-1)!; try { return decodeURIComponent(last) } catch { return last } }

function namedIn({ mentionText, mentioned }: TeamsMention): TeamsNamed | null {
  const { user, application, tag, conversation } = mentioned ?? {}
  const [kind, who]: [TeamsNamed['kind'], Identity] = user ? ['person', user] : application ? ['bot', application] : tag ? ['tag', tag]
    : conversation?.conversationIdentityType === 'chat' ? ['everybody', conversation] : conversation ? [conversation.conversationIdentityType === 'team' ? 'team' : 'channel', conversation] : ['person', null]
  const name = who?.displayName || mentionText || ''
  return name === '' && !who?.id ? null : { name, kind, id: who?.id ?? null }
}

/** What stands in the message in the place of an attachment. A file is named beside the text. */
function shownOf(one: TeamsAttachment): Block[] {
  const type = one.contentType ?? ''
  if (type === FILE) return []
  const content = objectIn(one.content)
  if (type === QUOTED || type === PASSED_ON) {
    const sender = content.messageSender ?? content.originalMessageSender
    const user = isObject(sender) ? sender.user : undefined
    const who = isObject(user) ? textIn(user.displayName) : ''
    const said = textIn(content.messagePreview) || wordsIn(tagsIn(textIn(content.originalMessageContent))).trim()
    return [{ kind: 'quote', blocks: [{ kind: 'paragraph', inside: [{ kind: 'text', text: `${who === '' ? '' : `${who}: `}${said}`.trim() || 'a message' }] }] }]
  }
  if (type.endsWith('.codesnippet')) return [{ kind: 'paragraph', inside: [{ kind: 'text', text: `(code: ${textIn(content.name) || one.name || 'without a name'})` }] }]
  const words = wordsOfCard(content)
  if (words.length === 0) return type.includes('.card.') ? [{ kind: 'paragraph', inside: [{ kind: 'text', text: `(card${one.name ? `: ${one.name}` : ''})` }] }] : []
  return [{ kind: 'quote', blocks: words.flatMap((text) => treeOf(text)) }]
}
/** What a card says, in the order in which people read it. Its buttons do nothing for a reader. */
function wordsOfCard(value: Json | undefined, depth = 0): string[] {
  if (depth > 20) return []
  if (Array.isArray(value)) return value.flatMap((one) => wordsOfCard(one, depth + 1))
  if (!isObject(value)) return []
  if (value.isVisible === false) return []
  if (Array.isArray(value.facts)) return value.facts.flatMap((one) => (isObject(one) ? [`${textIn(one.title ?? one.name)}: ${textIn(one.value)}`] : []))
  return [
    ...[value.title, value.subtitle, value.activityTitle, value.activitySubtitle, value.activityText].map(textIn).filter((text) => text !== ''),
    ...(textIn(value.text) === '' ? [] : [textIn(value.text)]),
    // what its pictures show, in the words of whoever has sent it
    ...[value.altText, value.alt].map(textIn).filter((text) => text.trim() !== ''),
    ...[value.images, value.body, value.items, value.columns, value.rows, value.cells, value.sections, value.inlines].flatMap((one) => wordsOfCard(one, depth + 1)),
  ]
}
