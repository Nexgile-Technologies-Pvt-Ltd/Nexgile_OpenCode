/**
 * MCH-9 (#2334): how this copy of platform-api reaches a machine. The program on the machine holds one connection open, to one copy (./doors.ts); every other
 * copy, and a worker that serves no pages, goes through that one (./peers.ts). `own_machines.line_*` says which one it is.
 */
import type { Db } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'
import { ask, MachineAwayError, MachineCallError, MachineSilentError } from './calls.ts'
import { Silence } from './silence.ts'
import { isConnected, machineOf } from './store.ts'
import type { CallResult, MachineCall, StreamOpen } from './wire/messages.ts'
import type { Mux, MuxStream } from './wire/mux.ts'

/** A connection that this copy holds. */
export interface HeldLine {
  orgId: string
  machineId: string
  lineId: string
  run: string
  mux: Mux
  close(code: number, reason: string): void
}

/** Names one connection of one organisation's machine. */
export interface LineOf {
  orgId: string
  machineId: string
  lineId: string
}

/** The way to the copy that holds a connection (./peers.ts). */
export interface PeerPort {
  begin(address: string, to: LineOf, header: StreamOpen): Promise<MuxStream>
  isAlive(address: string, to: LineOf, withinMs: number): Promise<boolean>
}

/** Where the connection of a machine is, is read again after this time. */
const PLACE_MS = 2_000
/** For work that takes long (a disk is copied, a large image starts), `providers/own-machines.ts` gives a time of its own. */
export const CALL_MS = 60_000

interface Place {
  lineId: string
  address: string
  until: number
}

export class MachineHub {
  private readonly held = new Map<string, HeldLine>()
  private readonly places = new Map<string, Place>()
  readonly silence = new Silence()
  peers: PeerPort | null = null

  constructor(private readonly o: { db: Db; logger: Logger; now(): number }) {}

  // ---- the connections of this copy ----

  hold(line: HeldLine): void {
    const before = this.held.get(line.machineId)
    this.held.set(line.machineId, line)
    this.silence.begins(line.machineId)
    this.places.delete(`${line.orgId}/${line.machineId}`)
    before?.close(1000, 'the machine has a new connection')
  }

  letGo(line: Pick<HeldLine, 'machineId' | 'lineId'>): void {
    if (this.held.get(line.machineId)?.lineId === line.lineId) this.held.delete(line.machineId)
  }

  heldLine(machineId: string, lineId?: string): HeldLine | null {
    const line = this.held.get(machineId)
    return line && !line.mux.down && (lineId === undefined || line.lineId === lineId) ? line : null
  }

  get lines(): readonly HeldLine[] {
    return [...this.held.values()]
  }

  // ---- reaching a machine, wherever its connection is ----

  private async placeOf(orgId: string, machineId: string): Promise<Place | null> {
    const now = this.o.now()
    // by organisation as well: what is remembered for one is nothing for another
    const key = `${orgId}/${machineId}`
    const known = this.places.get(key)
    if (known && known.until > now) return known
    const m = await this.o.db.withOrg(orgId, (tx) => machineOf(tx, machineId), { name: 'machines.place' })
    this.places.delete(key)
    if (!m || !isConnected(m, now)) return null
    const place = { lineId: m.lineId!, address: m.lineAddress!, until: now + PLACE_MS }
    if (this.places.size > 10_000) this.places.clear()
    this.places.set(key, place)
    return place
  }

  /** Whether the machine has a connection to any copy. It may break in the next moment. */
  async isThere(orgId: string, machineId: string): Promise<boolean> {
    return this.heldLine(machineId)?.orgId === orgId || (await this.placeOf(orgId, machineId)) !== null
  }

  /** A stream to the machine. Throws `MachineAwayError` when it has no connection. */
  async open(orgId: string, machineId: string, header: StreamOpen): Promise<MuxStream> {
    const own = this.heldLine(machineId)
    // the organisation of the connection is the one of the certificate: a machine never gets what is another organisation's
    if (own) {
      if (own.orgId !== orgId) throw new MachineAwayError('the machine is another organisation\'s')
      return own.mux.begin(header)
    }
    const place = await this.placeOf(orgId, machineId)
    if (!place || !this.peers) throw new MachineAwayError()
    try {
      return await this.peers.begin(place.address, { orgId, machineId, lineId: place.lineId }, header)
    } catch (err) {
      this.places.delete(`${orgId}/${machineId}`)
      this.o.logger.debug('Another copy of platform-api could not be reached', { event: 'machines.peer_failed', machine_id: machineId, error_message: err instanceof Error ? err.message.slice(0, 200) : 'error' })
      throw new MachineAwayError('the copy of platform-api that has the connection does not answer')
    }
  }

  async call<C extends MachineCall>(orgId: string, machineId: string, call: C, timeoutMs = CALL_MS): Promise<CallResult<C['do']>> {
    const stream = await this.open(orgId, machineId, { k: 'call' })
    try {
      const result = await ask(stream, call, timeoutMs)
      this.silence.answered(machineId)
      return result
    } catch (err) {
      if (err instanceof MachineCallError) this.silence.answered(machineId)
      if (err instanceof MachineSilentError) this.silence.saidNothing(machineId)
      throw err
    }
  }

  /** Whether the program behind a connection answers now, wherever the connection is. */
  async isAlive(at: LineOf & { address: string }, withinMs: number): Promise<boolean> {
    const own = this.held.get(at.machineId)
    if (own?.lineId === at.lineId) return !own.mux.down && (await own.mux.ping(withinMs)) !== null
    return (await this.peers?.isAlive(at.address, at, withinMs).catch(() => false)) ?? false
  }
}
