/**
 * Limits of the collaboration socket (SPC-02 step 13): the message rate of one connection (a token bucket,
 * `SPECS_COLLAB_MESSAGES_PER_SECOND` refilled continuously up to `SPECS_COLLAB_MESSAGES_BURST`), and the open
 * connections of one document and of one person on this instance.
 */

export class TokenBucket {
  private tokens: number
  private last: number

  constructor(
    private readonly ratePerSecond: number,
    private readonly burst: number,
    now: number,
  ) {
    this.tokens = burst
    this.last = now
  }

  /** Takes one token; false when the bucket is empty (the message is over the limit). */
  take(now: number): boolean {
    const elapsed = Math.max(0, now - this.last) / 1000
    this.last = now
    this.tokens = Math.min(this.burst, this.tokens + elapsed * this.ratePerSecond)
    if (this.tokens < 1) return false
    this.tokens -= 1
    return true
  }
}

export type ConnectionLimit = 'connections_per_document' | 'connections_per_person'

/** Counts of open connections by document and by person; `reserve` is checked and counted at the upgrade. */
export class ConnectionCounts {
  private readonly byDocument = new Map<string, number>()
  private readonly byPerson = new Map<string, number>()

  constructor(private readonly limits: { maxConnectionsPerDocument: number; maxConnectionsPerPerson: number }) {}

  /** Counts a new connection, or names the limit it would pass (nothing is counted then). */
  reserve(documentId: string, userId: string): { ok: true } | { ok: false; limit: ConnectionLimit } {
    if ((this.byDocument.get(documentId) ?? 0) >= this.limits.maxConnectionsPerDocument) return { ok: false, limit: 'connections_per_document' }
    if ((this.byPerson.get(userId) ?? 0) >= this.limits.maxConnectionsPerPerson) return { ok: false, limit: 'connections_per_person' }
    this.byDocument.set(documentId, (this.byDocument.get(documentId) ?? 0) + 1)
    this.byPerson.set(userId, (this.byPerson.get(userId) ?? 0) + 1)
    return { ok: true }
  }

  release(documentId: string, userId: string): void {
    const d = (this.byDocument.get(documentId) ?? 1) - 1
    if (d <= 0) this.byDocument.delete(documentId)
    else this.byDocument.set(documentId, d)
    const p = (this.byPerson.get(userId) ?? 1) - 1
    if (p <= 0) this.byPerson.delete(userId)
    else this.byPerson.set(userId, p)
  }

  ofDocument(documentId: string): number {
    return this.byDocument.get(documentId) ?? 0
  }

  ofPerson(userId: string): number {
    return this.byPerson.get(userId) ?? 0
  }

  get total(): number {
    let n = 0
    for (const v of this.byDocument.values()) n += v
    return n
  }
}
