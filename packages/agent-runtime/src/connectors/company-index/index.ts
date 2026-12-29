/** The indexes that companies have already, or that a knowledge base of an area writes for itself. The search asks them; nothing here knows what a question is. */
import * as stores from '../../search/stores/index.ts'
import type { CommandLine, HttpLine, IndexStore, SqlLine } from '../../search/stores/index.ts'
import { DatabaseLines } from './databases.ts'
import { type Around, HttpLines, type LineParts } from './line.ts'
import { aboutStore, type StoreName } from './settings.ts'

export { type Around, IndexAway, type LineParts, type OpenConnection } from './line.ts'
export * from './settings.ts'

const OVER_HTTP: Partial<Record<StoreName, IndexStore<HttpLine>>> = {
  'azure-ai-search': stores.azureAiSearch, opensearch: stores.opensearch, elasticsearch: stores.elasticsearch, qdrant: stores.qdrant, weaviate: stores.weaviate, milvus: stores.milvus, pinecone: stores.pinecone, neptune: stores.neptune, 'neptune-analytics': stores.neptuneAnalytics,
}

/** One store with its line, whichever protocol it speaks. */
export type Work<T> = <Line>(store: IndexStore<Line>, line: Line, signal: AbortSignal) => Promise<T>

export class CompanyIndexLines {
  private readonly http: HttpLines
  private readonly databases: DatabaseLines

  constructor(parts: LineParts) {
    this.http = new HttpLines(parts)
    this.databases = new DatabaseLines(parts)
  }

  /** Rejects with an `IndexAway` or a `StoreProblem`. */
  with<T>(name: StoreName, around: Around, work: Work<T>): Promise<T> {
    const { title, over } = aboutStore(name)
    if (over === 'sql') return this.databases.sql<T>(around, title, (line: SqlLine, signal) => work(stores.pgvector, line, signal))
    if (over === 'commands') return this.databases.commands<T>(around, title, (line: CommandLine, signal) => work(stores.mongodbAtlas, line, signal))
    return this.http.with<T>(around, title, (line, signal) => work(OVER_HTTP[name]!, line, signal))
  }

  close(): void {
    this.databases.close()
  }
}
