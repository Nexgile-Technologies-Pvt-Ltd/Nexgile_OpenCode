/**
 * The stored updates of a room (SPC-02): the Markdown copy and versions are made from them, so they never hold text
 * that is not stored yet. They are kept encoded rather than as a second Y.Doc, which takes about five times its
 * encoded state in memory: `read` builds a document for the moment it runs, and keeps the parts as one state again.
 */
import * as Y from 'yjs'

export class StoredState {
  private base: Uint8Array
  private tail: Uint8Array[] = []
  private tailBytes = 0

  /** `foldAfterBytes`: updates past this many bytes are folded into one state at once. */
  constructor(
    state: Uint8Array,
    private readonly foldAfterBytes = 256 * 1024,
  ) {
    this.base = state
  }

  /** A stored update, in the order stored (an update whose dependencies are missing waits in the state, as in a Y.Doc). */
  apply(update: Uint8Array): void {
    this.tail.push(update)
    this.tailBytes += update.byteLength
    if (this.tailBytes > this.foldAfterBytes) this.read(() => undefined)
  }

  /** Makes the empty document `doc` the stored state: for a document that somebody changes and keeps for longer than `read` does. */
  loadInto(doc: Y.Doc, origin?: unknown): void {
    Y.applyUpdate(doc, this.base, origin)
    for (const u of this.tail) Y.applyUpdate(doc, u, origin)
  }

  /** `read` gets a document of the stored state, which is destroyed when it returns. */
  read<T>(read: (doc: Y.Doc) => T): T {
    const doc = new Y.Doc()
    try {
      this.loadInto(doc)
      if (this.tail.length > 0) {
        this.base = Y.encodeStateAsUpdate(doc)
        this.tail = []
        this.tailBytes = 0
      }
      return read(doc)
    } finally {
      doc.destroy()
    }
  }

  /** The bytes kept. */
  get bytes(): number {
    return this.base.byteLength + this.tailBytes
  }
}
