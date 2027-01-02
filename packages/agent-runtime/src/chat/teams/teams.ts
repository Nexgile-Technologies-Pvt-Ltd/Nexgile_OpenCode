/**
 * Agents in Microsoft Teams (CHN-2): what Teams sends as events of the desk, and what the desk says as messages of Teams.
 *
 * A text that grows is a message that is changed. Teams has a way of its own for this ("streaming"), and it is not taken: a text there can only be
 * added to, for ten minutes at most, while an answer here can be taken back at any time by a check of its content or by a person who stops it.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { createHash } from 'node:crypto'
import { addressOf, fieldName, isObject, type Json, listIn, objectIn, wordIn } from '../calls.ts'
import { type AnswerFile, type AtOnce, type Channel, ChannelProblem, type ChannelEvent, type Language, type Message, type OutgoingFile, type Place, type Proof, type RawEvent, type Read, type ReceivedFile } from '../channel.ts'
import { inPieces, meant, plainText } from '../markdown.ts'
import { type Card, cardOf, cardTexts } from './cards.ts'
import { checkMessage, directoryIdOf, whoSignedIn } from './proof.ts'
import { type TeamsDeps, TeamsService, type TeamsSettings } from './service.ts'

const CARD = 'application/vnd.microsoft.card.adaptive'
const SIGN_IN_CARD = 'application/vnd.microsoft.card.oauth'
export const FILE_SENT = 'application/vnd.microsoft.teams.file.download.info'
const FILE_OFFERED = 'application/vnd.microsoft.teams.card.file.consent'
const FILE_GIVEN = 'application/vnd.microsoft.teams.card.file.info'
/** Where a bot begins a chat when nobody has written to it yet: https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages */
export const ANYWHERE = 'smba.trafficmanager.net'
const SIGN_IN_NAME = 'company-account'
/** A message that somebody quotes stands there in the same way, and has a number with digits alone: https://learn.microsoft.com/en-us/graph/api/chatmessage-post */
export const PLACE_OF_FILE = /<attachment\s+id="[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"/i
const MOST_BYTES_OF_EVENT = 1_000_000

/** https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/bot-messages-ai-generated-content */
const BY_AGENT = { type: 'https://schema.org/Message', '@type': 'Message', '@context': 'https://schema.org', additionalType: ['AIGeneratedContent'] }

export interface TeamsBot extends TeamsSettings {
  /** As people see it there. */
  name: string
  /** A person who is signed in to Teams needs no link: an administrator has said so to Microsoft Entra. */
  knowsPeople: boolean
  /** Larger files are not read. */
  mostOfAFile: number
}

/** When a message was changed, and when it was written: its number says that, as milliseconds. */
export function timesOf({ timestamp, id }: Json): Pick<ChannelEvent, 'writtenAt' | 'saidAt'> {
  const changed = Date.parse(wordIn(timestamp))
  return { ...(!Number.isNaN(changed) && { writtenAt: new Date(changed).toISOString() }), ...(/^1\d{12}$/.test(wordIn(id)) && { saidAt: new Date(Number(id)).toISOString() }) }
}

const placeOf = (conversation: string, service: string): string => JSON.stringify([conversation, service.replace(/\/+$/, '')])
function readPlace(place: string): { conversation: string; service: string } {
  const [conversation, service] = JSON.parse(place) as [string, string]
  return { conversation, service }
}

export class TeamsChannel implements Channel {
  readonly kind = 'teams'
  readonly title = 'Microsoft Teams'
  /** "Traditional bots only in personal chats": https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/bots-filesv4 */
  readonly files: Channel['files'] = 'privately'
  readonly takesCards = true
  readonly chatLink: string
  protected readonly service: TeamsService

  constructor(
    protected readonly bot: TeamsBot,
    protected readonly deps: TeamsDeps,
  ) {
    this.service = new TeamsService(bot, deps)
    this.chatLink = `https://teams.microsoft.com/l/chat/0/0?users=28:${bot.appId}`
  }

  // ── what comes in ──────────────────────────────────────────────────────────

  async check({ headers, body }: RawEvent): Promise<Proof> {
    const said = activityIn(body)
    if (!said) return 'wrong'
    const proof = await checkMessage({ authorization: headers.get('authorization'), serviceUrl: wordIn(said.serviceUrl) }, this.bot.appId.toLowerCase(), this.service.botKeys, this.deps.now())
    if (proof !== 'right') return proof
    // a bot of one tenant hears nobody else, also when somebody has made it one for all
    const { tenantId } = await this.service.tenant()
    const from = [objectIn(said.conversation).tenantId, objectIn(objectIn(said.channelData).tenant).id].filter((one) => one !== undefined)
    return from.length > 0 && from.every((one) => wordIn(one).toLowerCase() === tenantId) ? 'right' : 'wrong'
  }

  read({ body }: RawEvent): Read {
    const said = activityIn(body)!
    const from = objectIn(said.from)
    const conversation = objectIn(said.conversation)
    const [id, service] = [wordIn(conversation.id), wordIn(said.serviceUrl)]
    const kind = wordIn(conversation.conversationType)
    const place: Place = { id: placeOf(id, service), isPrivate: kind === 'personal', ...(kind === 'channel' && { isChannel: true }) }
    const language: Language = /^de\b/i.test(wordIn(said.locale)) ? 'de' : 'en'
    const person = personIn(from, conversation)
    const event = (more: Pick<ChannelEvent, 'kind' | 'key'> & Partial<ChannelEvent>): Read => ({ kind: 'event', event: { person, place, text: '', files: [], language, ...more } })
    if (wordIn(said.channelId) !== 'msteams' || id === '') return { kind: 'nothing' }
    const message = `${id}/${wordIn(said.id)}`
    const change = wordIn(objectIn(said.channelData).eventType)
    // a bot that answers another one could go on for ever
    if (said.type !== 'installationUpdate' && (person === null || wordIn(from.id).startsWith('28:') || from.role === 'bot')) return { kind: 'nothing' }
    // only this person sees it, and an answer would be read by everybody. The app file says that the bot takes none of these
    if (objectIn(said.recipient).isTargeted === true) return { kind: 'nothing' }
    switch (said.type) {
      case 'message': {
        const { choice: given, msteams: _, ...rest } = objectIn(said.value)
        const choice = wordIn(given)
        const fields = Object.fromEntries(Object.entries(rest).map(([id, value]) => [fieldName(id), typeof value === 'string' ? value : JSON.stringify(value ?? '')]))
        return choice !== '' ? event({ kind: 'message', key: message, choice, ...(Object.keys(fields).length > 0 && { fields }) }) : event({ kind: 'message', key: message, text: textOf(said), files: this.filesIn(said, service) })
      }
      case 'messageUpdate':
        return change === 'editMessage' ? event({ kind: 'changed', key: `${message}:${wordIn(said.timestamp)}`, about: message, text: textOf(said), files: this.filesIn(said, service), ...timesOf(said) }) : { kind: 'nothing' }
      case 'messageDelete':
        return change === 'softDeleteMessage' ? event({ kind: 'deleted', key: `${message}:${wordIn(said.timestamp)}`, about: message, ...timesOf(said) }) : { kind: 'nothing' }
      case 'installationUpdate':
        if (!wordIn(said.action).startsWith('add')) return event({ kind: 'removed', key: message, person: null })
        // Whoever installs an app in their own chats sees an empty one until it writes. Teams also installs one by itself, for somebody who writes to it or has it
        // from their administrator ("backgroundInstall"), and nobody waits then. In a group and in a team, the app is quiet until somebody names it
        return place.isPrivate && person !== null && said.action === 'add' && objectIn(objectIn(said.channelData).settings).backgroundInstall !== true
          ? event({ kind: 'added', key: message, isWaitingForWords: true })
          : event({ kind: 'added', key: message, person: null })
      case 'invoke':
        return this.asked(said, place, person!, language, event)
      default:
        return { kind: 'nothing' }
    }
  }

  /** What waits for its answer, while the person looks at it. */
  private asked(said: Json, place: Place, person: NonNullable<ChannelEvent['person']>, language: Language, event: (more: Pick<ChannelEvent, 'kind' | 'key'> & Partial<ChannelEvent>) => Read): Read {
    const value = objectIn(said.value)
    if (said.name === 'signin/tokenExchange') {
      const [id, connectionName] = [wordIn(value.id), wordIn(value.connectionName)]
      return {
        kind: 'signs_in', person, place, language, directoryId: () => this.whoSignedIn(wordIn(value.token), person.id),
        known: json({ id, connectionName }), unknown: json({ id, connectionName, failureDetail: 'Nobody here is known by this sign-in.' }, 412),
      }
    }
    if (said.name === 'fileConsent/invoke') {
      const [{ ref }, to] = [objectIn(value.context), value.uploadInfo]
      // the same offer is taken once, however often somebody presses
      return event({ kind: 'file', key: `file:${wordIn(said.replyToId) || wordIn(said.id)}`, file: { ref: wordIn(ref), to: value.action === 'accept' && isObject(to) ? JSON.stringify(to) : null } })
    }
    return { kind: 'answer', ...json({}) }
  }

  private async whoSignedIn(token: string, personId: string): Promise<string | null> {
    if (!this.bot.knowsPeople) return null
    const { keys, tenantId } = await this.service.tenant()
    const found = await whoSignedIn(token, { appId: this.bot.appId.toLowerCase(), tenant: tenantId, keys, now: this.deps.now() })
    // the token is of whoever wrote, and of nobody else
    return found === personId ? found : null
  }

  protected filesIn(said: Json, service: string): ReceivedFile[] {
    const all = listIn(said.attachments)
    const files = all.flatMap(({ contentType, contentUrl, name, content }, i): ReceivedFile[] => {
      if (contentType === FILE_SENT) {
        const { downloadUrl, tenantId } = objectIn(content)
        return [{ name: wordIn(name) || `file-${i + 1}`, type: 'application/octet-stream', size: null, ref: JSON.stringify({ file: wordIn(downloadUrl), tenant: wordIn(tenantId) || null }) }]
      }
      const type = wordIn(contentType)
      // the token of the bot goes to nobody but the service that has sent this
      if (type.startsWith('image/') && wordIn(contentUrl).startsWith(`${service.replace(/\/+$/, '')}/`)) return [{ name: wordIn(name) || `picture-${i + 1}`, type: type === 'image/*' ? 'application/octet-stream' : type, size: null, ref: JSON.stringify({ picture: contentUrl }) }]
      return []
    })
    // Teams gives a bot no file that somebody has put into a group or a channel. All that can be seen is the place of it in the text
    const isLeftOut = files.length === 0 && all.some(({ contentType, content }) => contentType === 'text/html' && PLACE_OF_FILE.test(wordIn(content)))
    return isLeftOut ? [{ name: 'file', type: 'application/octet-stream', size: null, ref: JSON.stringify({}) }] : files
  }

  async file(ref: string): Promise<Uint8Array> {
    const { file, picture, tenant } = JSON.parse(ref) as { file?: string; picture?: string; tenant?: string | null }
    const address = file ?? picture
    if (address === undefined || address === '') throw new ChannelProblem('refused', 'no_files_in_groups')
    return this.service.load(address, { tenant: tenant ?? null, most: this.bot.mostOfAFile, isPicture: picture !== undefined })
  }

  // ── what goes out ──────────────────────────────────────────────────────────

  /** Where messages of a place go. */
  protected at(place: string): { conversation: string; service: string } {
    return readPlace(place)
  }

  protected card(message: Message, _key: string): Card {
    return cardOf(message)
  }

  parts(message: Message): Message[] {
    if (message.agent === undefined) return [message]
    const said = meant(message)
    return inPieces(said, cardTexts(said.text, said.sources))
  }

  async answer(place: string, message: Message, key = ''): Promise<string> {
    const { conversation, service } = this.at(place)
    const { id } = await this.say('POST', `${service}/v3/conversations/${encodeURIComponent(conversation)}/activities`, message, key)
    // a message with a text and a card becomes two, and only then none has a number. None is sent so here
    return typeof id === 'string' && id !== '' ? id : 'unknown'
  }

  async change(place: string, id: string, message: Message, key = ''): Promise<void> {
    const { conversation, service } = this.at(place)
    await this.say('PUT', `${service}/v3/conversations/${encodeURIComponent(conversation)}/activities/${encodeURIComponent(id)}`, message, key)
  }

  /** Whether a message with these words alone is a text, and no card. */
  protected isText(_address: string): boolean {
    return true
  }

  private async say(method: 'POST' | 'PUT', address: string, message: Message, key: string): Promise<Json> {
    const { agent, buttons = [], file } = message
    if (file) return this.service.call(method, address, given(file))
    const words = plainText(message.text)
    const inWords = { type: 'message', textFormat: 'plain', text: words, ...(agent !== undefined && { entities: [BY_AGENT] }) }
    if (agent === undefined && buttons.length === 0 && !message.card && this.isText(address)) return this.service.call(method, address, inWords)
    // `summary`: what stands in the notice about a new message
    const activity = { type: 'message', summary: startOf(words || agent || this.bot.name, 200), attachments: [message.asksWho ? this.signInCard(message) : { contentType: CARD, content: this.card(message, key) }], ...(agent !== undefined && { entities: [BY_AGENT] }) }
    try {
      return await this.service.call(method, address, activity)
    } catch (error) {
      // a card that Teams does not take is said in words, with the addresses of its buttons
      if (!(error instanceof ChannelProblem) || error.code !== 'refused') throw error
      const links = buttons.flatMap((button) => ('link' in button ? [`${button.label}: ${button.link}`] : []))
      return this.service.call(method, address, { ...inWords, text: startOf([words, ...links].join('\n\n'), 20_000) || this.bot.name })
    }
  }

  /** Teams answers it by itself with a word of Microsoft Entra about the person, and shows the button when that does not work. */
  private signInCard(message: Message): object {
    const [button] = message.buttons ?? []
    if (!this.bot.knowsPeople || !button || !('link' in button)) return { contentType: CARD, content: cardOf(message) }
    const id = createHash('sha256').update(button.link).digest('hex').slice(0, 32)
    return {
      contentType: SIGN_IN_CARD,
      content: { text: plainText(message.text), connectionName: SIGN_IN_NAME, tokenExchangeResource: { id, uri: `api://botid-${this.bot.appId.toLowerCase()}` }, buttons: [{ type: 'signin', title: button.label, value: button.link }] },
    }
  }

  /** Teams asks the person first whether they want it, and says then where it goes. */
  async sendFile(place: string, { name, size, ref }: OutgoingFile): Promise<string> {
    const { conversation, service } = this.at(place)
    const { id } = await this.service.call('POST', `${service}/v3/conversations/${encodeURIComponent(conversation)}/activities`, {
      type: 'message', summary: name, attachments: [{ contentType: FILE_OFFERED, name, content: { description: name, sizeInBytes: size, acceptContext: { ref }, declineContext: { ref } } }],
    })
    return wordIn(id) || 'unknown'
  }

  async upload(to: string, { bytes }: OutgoingFile): Promise<string> {
    const { uploadUrl, contentUrl, uniqueId, fileType, tenantId } = JSON.parse(to) as Json
    await this.service.bring(wordIn(uploadUrl), wordIn(tenantId) || null, await bytes())
    return JSON.stringify({ contentUrl, uniqueId, fileType })
  }

  async openPrivate(personId: string, near?: string): Promise<string> {
    const { tenantId } = await this.service.tenant()
    const service = near === undefined ? `${addressOf(ANYWHERE, this.deps.at)}/teams` : this.at(near).service
    return placeOf(await this.open(personId.slice(personId.indexOf('/') + 1), service, tenantId), service)
  }

  /** The chat of the bot with one person alone, by a number that Teams takes for them. */
  protected async open(person: string, service: string, tenantId: string): Promise<string> {
    const { id } = await this.service.call('POST', `${service}/v3/conversations`, { isGroup: false, bot: { id: `28:${this.bot.appId.toLowerCase()}` }, members: [{ id: person }], tenantId, channelData: { tenant: { id: tenantId } } })
    if (typeof id !== 'string' || id === '') throw new ChannelProblem('away', 'no_conversation')
    return id
  }

  async works(place: string): Promise<void> {
    const { conversation, service } = this.at(place)
    await this.service.call('POST', `${service}/v3/conversations/${encodeURIComponent(conversation)}/activities`, { type: 'typing' })
  }

  async about(_known?: readonly string[]): Promise<{ bot: string; place: string | null; missing?: readonly string[] }> {
    await this.service.signIn()
    // the settings name the tenant by its address or by its number, and a number says nothing to anybody
    return { bot: this.bot.name, place: this.bot.tenant.includes('.') ? this.bot.tenant : null }
  }
}

function given({ name, stands }: AnswerFile): object {
  const { contentUrl, uniqueId, fileType } = JSON.parse(stands ?? '{}') as Json
  return { type: 'message', summary: name, attachments: [{ contentType: FILE_GIVEN, contentUrl, name, content: { uniqueId, fileType } }] }
}

export const json = (body: object, status?: number): AtOnce => ({ body: JSON.stringify(body), type: 'application/json', ...(status !== undefined && { status }) })

export function activityIn(body: Uint8Array): Json | null {
  if (body.length > MOST_BYTES_OF_EVENT) return null
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

/** By the number in the directory of their own company: somebody who comes from another one has another tenant (`from.tenantId`). */
export function personIn(from: Json, conversation: Json): ChannelEvent['person'] {
  const [object, tenant] = [wordIn(from.aadObjectId), wordIn(from.tenantId) || wordIn(conversation.tenantId)]
  return object === '' ? null : { id: directoryIdOf(tenant, object), name: wordIn(from.name) || object }
}

/** What somebody has written, without the name of the bot in front. `<at>Ada</at>` is a person whom they have named. */
export function textOf(said: Json): string {
  const own = wordIn(objectIn(said.recipient).id)
  let text = wordIn(said.text)
  for (const { type, text: name, mentioned } of listIn(said.entities)) if (type === 'mention' && wordIn(objectIn(mentioned).id) === own && wordIn(name) !== '') text = text.replaceAll(wordIn(name), ' ')
  return text.replace(/<at(?: [^>]*)?>([\s\S]*?)<\/at>/gi, '$1').replaceAll('\u00a0', ' ').replaceAll('\r\n', '\n').trim()
}
