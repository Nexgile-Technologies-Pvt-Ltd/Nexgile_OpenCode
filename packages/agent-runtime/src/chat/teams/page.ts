/**
 * A message of Teams as its page has it (DOR-6): HTML with a few elements of its own (https://learn.microsoft.com/en-us/graph/api/resources/chatmessage),
 * `<at>` for who is named, `<attachment id="…">` for where something attached stands, `<emoji alt="👍">` and `<codeblock>`. An agent reads its words, line by
 * line. No sign in them is made to mean something, and what cannot be seen as words is named by the caller.
 */
import { childrenOf, type HtmlElement, type HtmlNode, isBlock, isElement, isText, parseHtml } from '@nexgile/file-readers/html-dom'
import { type Json, listIn, objectIn, wordIn } from '../calls.ts'

export interface Page {
  text: string
  /** The addresses of the pictures that stand in it. */
  pictures: string[]
  /** The numbers of what is attached. */
  attached: string[]
  /** The message that somebody answers: the page puts a part of it on top. */
  quoted: { by: string; text: string } | null
}

const OF_SKYPE = /^https?:\/\/schema\.skype\.com\/(\w+)/i
const kindOf = (el: HtmlElement): string => (OF_SKYPE.exec(el.getAttribute('itemtype') ?? '')?.[1] ?? '').toLowerCase()
/** Teams draws a picture for a sign from its list. */
const isSign = (el: HtmlElement): boolean => el.localName === 'emoji' || /emoji/i.test(el.getAttribute('itemtype') ?? '')

/** `isLeftOut`: a mention that is not said, such as the one of the bot itself, by its number and its words. */
export function readPage(html: string, isLeftOut: (id: string, words: string) => boolean = () => false): Page {
  const page: Page = { text: '', pictures: [], attached: [], quoted: null }
  const lines: string[] = ['']
  const say = (text: string): void => void (lines[lines.length - 1] += text)
  /** The next words begin a line. */
  const breaks = (): void => {
    if (lines.at(-1)!.trim() !== '') lines.push('')
  }
  const inBlock = (work: () => void): void => {
    breaks()
    work()
    breaks()
  }
  const all = (el: HtmlElement): void => childrenOf(el).forEach(read)
  const preformatted = (el: HtmlElement): string => childrenOf(el).map((node) => (isElement(node) ? (node.localName === 'br' ? '\n' : preformatted(node)) : isText(node) ? (node.textContent ?? '') : '')).join('')
  function list(el: HtmlElement): void {
    let n = Number(el.getAttribute('start')) || 1
    for (const node of childrenOf(el)) if (isElement(node)) inBlock(() => {
      say(el.localName === 'ol' ? `${n++}. ` : '- ')
      all(node)
    })
  }
  function read(node: HtmlNode): void {
    if (isText(node)) return say((node.textContent ?? '').replace(/[\s\u00a0]+/g, ' '))
    if (!isElement(node)) return
    const name = node.localName
    const kind = kindOf(node)
    if (kind === 'reply') {
      const [by, text] = [childrenOf(node).filter(isElement).find((one) => one.localName === 'strong')?.textContent ?? '', childrenOf(node).filter(isElement).find((one) => one.getAttribute('itemprop') === 'preview')?.textContent ?? '']
      page.quoted ??= { by: by.trim(), text: text.trim() }
    } else if (kind === 'forward' || name === 'script' || name === 'style' || name === 'systemeventmessage') return
    else if (name === 'br') lines.push('')
    else if (name === 'hr') breaks()
    else if (name === 'attachment') page.attached.push(node.getAttribute('id') ?? '')
    else if (isSign(node)) say(node.getAttribute('alt') ?? node.textContent ?? '')
    else if (name === 'img') page.pictures.push(node.getAttribute('src') ?? '')
    else if (name === 'at' || kind === 'mention') say(isLeftOut(node.getAttribute(name === 'at' ? 'id' : 'itemid') ?? '', node.textContent ?? '') ? ' ' : (node.textContent ?? ''))
    else if (name === 'codeblock' || name === 'pre') inBlock(() => lines.push('```', ...preformatted(node).replace(/^\n|\n$/g, '').split('\n').map((line) => line.trimEnd()), '```', ''))
    else if (name === 'code') say(`\`${node.textContent ?? ''}\``)
    else if (name === 'a') {
      const [text, to] = [(node.textContent ?? '').trim(), node.getAttribute('href') ?? '']
      say(to === '' || to === text || !/^https?:/i.test(to) ? text : `${text} (${to})`)
    } else if (name === 'ul' || name === 'ol') list(node)
    else if (name === 'tr') inBlock(() => say(childrenOf(node).filter(isElement).map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim()).join(' | ')))
    else if (isBlock(node)) inBlock(() => all(node))
    else all(node)
  }
  all(parseHtml(html))
  let isCode = false
  const told = lines.map((line) => {
    if (line === '```') isCode = !isCode
    return isCode ? line : line.replace(/ {2,}/g, ' ').trim()
  })
  page.text = told.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return page
}

/** A message as Microsoft Graph and the menu of a message give it: `chatMessage`. */
export interface GivenMessage extends Page {
  id: string
  /** Who wrote it: a person of the directory, or an app. */
  by: { person: string; app: string; name: string }
  at: string
  namesBot: boolean
  /** Documents, which lie in the folder of the channel or of a person. */
  documents: Array<{ name: string; address: string }>
}

/** `appId`: the bot itself. Null: nobody wrote it, or it was deleted. */
export function givenMessage(message: Json, appId: string): GivenMessage | null {
  const { content, contentType } = objectIn(message.body)
  const { user, application } = objectIn(message.from)
  const [person, app] = [objectIn(user), objectIn(application)]
  const id = wordIn(message.id)
  if (id === '' || (message.messageType ?? 'message') !== 'message' || (typeof message.deletedDateTime === 'string' && message.deletedDateTime !== '') || message.deleted === true) return null
  const own = new Set(listIn(message.mentions).filter(({ mentioned }) => wordIn(objectIn(objectIn(mentioned).application).id).toLowerCase() === appId).map((one) => String(one.id)))
  const page = contentType === 'text' ? { text: wordIn(content).trim(), pictures: [], attached: [], quoted: null } : readPage(wordIn(content), (mention) => own.has(mention))
  return {
    ...page, id, at: wordIn(message.createdDateTime), namesBot: own.size > 0,
    by: { person: wordIn(person.id).toLowerCase(), app: wordIn(app.id).toLowerCase(), name: wordIn(person.displayName) || wordIn(app.displayName) || 'somebody' },
    documents: listIn(message.attachments).filter((one) => wordIn(one.contentType) === 'reference').map((one) => ({ name: wordIn(one.name), address: wordIn(one.contentUrl) })),
  }
}
