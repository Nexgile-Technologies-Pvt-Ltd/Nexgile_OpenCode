/** The indexes that companies have already, or that a knowledge base of an area writes for itself. The search asks them; nothing here knows what a question is. */
import * as stores from '../../search/stores/index.ts'
import type { CommandLine, GraphLine, HttpLine, IndexStore, SqlLine, Work } from '../../search/stores/index.ts'
import { DatabaseLines } from './databases.ts'
import { isAtGoogle, keyFileOf } from './google.ts'
import { type Around, asHttp, HttpLines, type LineParts } from './line.ts'
import { asDatabase } from './pool.ts'
import type { HttpSettings } from '../http/settings.ts'
import { secretOf as databaseSecret } from '../sql/secret.ts'
import { aboutStore, type CompanyIndexSettings, type StoreName, wayOf } from './settings.ts'

export { IndexAway, StoreProblem, type Work } from '../../search/stores/index.ts'
export type { Around, LineParts, OpenConnection } from './line.ts'
export { DOES, type Does, type IndexForm, indexForms, type WayIntoIndex, type WhatItDoes } from './forms.ts'
export { indexDoor } from './proof.ts'
export * from './settings.ts'
export { testOfIndex, testOfStore } from './test.ts'

const OVER_HTTP: Partial<Record<StoreName, IndexStore<HttpLine>>> = {
  arangodb: stores.arangodb, 'azure-ai-search': stores.azureAiSearch, opensearch: stores.opensearch, elasticsearch: stores.elasticsearch, qdrant: stores.qdrant, weaviate: stores.weaviate, milvus: stores.milvus, pinecone: stores.pinecone, 'vertex-ai-search': stores.vertexAiSearch, 'rag-engine': stores.ragEngine, neptune: stores.neptune, 'neptune-analytics': stores.neptuneAnalytics,
}
const OVER_SQL: Partial<Record<StoreName, IndexStore<SqlLine>>> = { pgvector: stores.pgvector, yugabytedb: stores.yugabytedb, singlestore: stores.singlestore }

/** What a secret of an index is held to before it is kept: the settings of a service, or nothing more where `secretOf` of a database reads it. */
export function settingsOfSecret(settings: CompanyIndexSettings, secret: string): { http: HttpSettings; text: string } | null {
  if (aboutStore(settings.store).over !== 'http') {
    if (wayOf(settings.sign_in) === 'certificate') databaseSecret(asDatabase(settings), secret)
    return null
  }
  if (isAtGoogle(settings)) {
    keyFileOf(settings, secret)
    return null
  }
  const { settings: http, secret: text } = asHttp({ settings, secret })
  return { http: http as unknown as HttpSettings, text: text ?? secret }
}
export const certificateOfIndex = (settings: CompanyIndexSettings, secret: string): string => databaseSecret(asDatabase(settings), secret).certificate!.pem

/** How a store lets the names of our own indexes be. Null: the Runtime makes none there. */
export function ownNamesOf(name: StoreName): { begins: string; between: '-' | '_' } | null {
  const store = storeOf(name)
  return (store.own ?? store.ownFiles)?.names ?? null
}
/** It keeps whole files, and cuts them itself. */
export const keepsFiles = (name: StoreName): boolean => storeOf(name).ownFiles !== undefined
/** Its accounts can ask what they may do there. */
export const saysRights = (name: StoreName): boolean => storeOf(name).tooMuch !== undefined
const storeOf = (name: StoreName): Pick<IndexStore<never>, 'own' | 'ownFiles' | 'tooMuch'> => {
  const { over } = aboutStore(name)
  return over === 'sql' ? OVER_SQL[name]! : over === 'commands' ? stores.mongodbAtlas : over === 'graph' ? stores.neo4j : OVER_HTTP[name]!
}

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
    if (over === 'sql') return this.databases.with(around, title, (line: SqlLine, signal) => work(OVER_SQL[name]!, line, signal))
    if (over === 'commands') return this.databases.with(around, title, (line: CommandLine, signal) => work(stores.mongodbAtlas, line, signal))
    if (over === 'graph') return this.databases.with(around, title, (line: GraphLine, signal) => work(stores.neo4j, line, signal))
    return this.http.with<T>(around, title, (line, signal) => work(OVER_HTTP[name]!, line, signal))
  }

  close(): void {
    this.databases.close()
  }
}
