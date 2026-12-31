/**
 * The same Nexgile Cloud with a chat in its workspace, for one person who brings it to their computer (CLI-6). The file is a real one,
 * made with the code that the runner uses. As strict as the real one: a move has its number and its chat, a file is read only while it is
 * there, and a chat that arrived can not be stopped any more. Nothing of Bun is used here.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CHAT_MOVE_LIMITS, CHAT_MOVE_PART_TYPE, ChatMoveArrivedRequest, ChatMoveLookAnswer, ChatMoveLookRequest, ChatMoveOutAnswer, ChatMoveOutRequest, chatMoveParts,
  type ChatMove, type ChatMoveOutRequest as OutRequest,
} from '@nexgile/platform-client'
import { lookAndAsk, packMove, type ChatToMove } from '../send'
import { FakeMovesCloud, type AskedOut } from './fake-moves-cloud'

interface Out { move: ChatMove; chatId: string; file: Buffer | null; doing: Doing[] }
type Doing = 'starting' | 'ending_step' | 'packing'

export class FakeChatsCloud extends FakeMovesCloud {
  /** The chat in the workspace; null when somebody deleted it. */
  chat: ChatToMove | null = null
  isWorking = false
  /** What the workspace does before the file is there, one word for each question. */
  doing: Doing[] = []
  /** The agent never ends its step by itself. */
  isStuck = false
  outs = new Map<string, Out>()
  requests: OutRequest[] = []
  /** The chats of the computer that it heard of. */
  arrived: string[] = []
  /** How often the workspace does not answer when it is told. */
  deaf = 0
  /** The file is another one than the workspace made. */
  isDamaged = 0
  /** Every file stands in it for a day only. */
  isExpired = false

  constructor(orgId: string, private readonly folder: string) {
    super(orgId)
  }

  protected override async out({ method, id, what, url, body, say, no }: AskedOut): Promise<Response | null> {
    if (method === 'POST' && id === 'look' && !what) {
      const { chatId } = ChatMoveLookRequest.parse(body)
      if (this.starting-- > 0) return say(200, { state: 'starting' })
      if (!this.chat || this.chat.id !== chatId) return no(404, 'not_found', 'no_chat')
      const { look: { keys: _keys, hiddenInChat: _hidden, notSearched: _searched, lacks: _lacks, ...look }, asks } = await lookAndAsk(this.chat)
      return say(200, ChatMoveLookAnswer.parse({ state: 'ready', look: { ...look, asks, isWorking: this.isWorking, moves: this.chat.moves.map(({ id: moveId, lastMessageId }) => ({ id: moveId, lastMessageId })) } }))
    }
    if (method === 'POST' && id === 'out' && !what) {
      const request = ChatMoveOutRequest.parse(body)
      this.requests.push(request)
      let one = this.outs.get(request.id)
      if (one && one.chatId !== request.chatId) return no(409, 'conflict', 'other_move')
      if (!one || one.move.state === 'failed') {
        const move: ChatMove = {
          id: request.id, state: 'packing', sizeBytes: 0, partBytes: CHAT_MOVE_LIMITS.partBytes, parts: 0, arrived: [], failure: null, chatId: null, branchRenamed: false, differs: 0,
          createdAt: '2026-12-31T10:00:00.000Z', finishedAt: null,
        }
        this.outs.set(request.id, one = { move, chatId: request.chatId, file: null, doing: this.doing })
        this.doing = []
      }
      const answer = (doing: Doing | null) => say(200, ChatMoveOutAnswer.parse({ move: one.move, doing }))
      if (one.move.state !== 'packing') return answer(null)
      if (this.isStuck && request.stop === 'after_step') return answer('ending_step')
      const doing = one.doing.shift()
      if (doing) return answer(doing)
      if (this.failure || !this.chat) {
        Object.assign(one.move, { state: 'failed', failure: this.failure ?? 'no_chat' })
        this.failure = null
        return answer(null)
      }
      mkdirSync(this.folder, { recursive: true })
      const path = join(this.folder, `${request.id}.${randomBytes(4).toString('hex')}`)
      await packMove(this.chat, { id: request.id, path, from: { side: 'cloud', system: 'linux' }, answers: 'send', ask: async folders => folders.map((folder, i) => folder.commits.filter(sha => request.has[i]?.includes(sha))) })
      one.file = readFileSync(path)
      Object.assign(one.move, { state: 'ready', sizeBytes: one.file.length, parts: chatMoveParts(one.file.length) })
      return answer(null)
    }
    const one = this.outs.get(id ?? '')
    if (!one) return null
    const { move, file } = one
    if (this.isExpired && move.state === 'ready') Object.assign(move, { state: 'expired' })
    if (method === 'GET' && what === 'content') {
      if (move.state !== 'ready' || !file) return no(409, 'conflict', move.state === 'packing' ? 'not_ready' : 'move_over')
      const offset = Number(url.searchParams.get('offset'))
      const piece = new Uint8Array(file.subarray(offset, offset + CHAT_MOVE_LIMITS.partBytes))
      if (this.isDamaged > 0) {
        this.isDamaged--
        piece.fill(0, 0, 100)
      }
      this.asked.push({ method, path: url.pathname, status: 200 })
      return new Response(piece, { headers: { 'content-type': CHAT_MOVE_PART_TYPE } })
    }
    if (method === 'POST' && what === 'arrived') {
      const { chatId } = ChatMoveArrivedRequest.parse(body)
      if (move.state !== 'taken' && move.state !== 'ready') return no(409, 'conflict', 'move_over')
      Object.assign(move, { state: 'taken', chatId: move.chatId ?? chatId })
      one.file = null
      const isTold = this.deaf-- <= 0
      if (isTold) this.arrived.push(move.chatId!)
      return say(200, { move, isTold })
    }
    if (method === 'DELETE' && !what) {
      if (move.state === 'taken') return no(409, 'conflict', 'chat_is_there')
      if (move.state !== 'expired') Object.assign(move, { state: 'dropped' })
      one.file = null
      return say(200, { move })
    }
    return no(404, 'not_found')
  }
}
