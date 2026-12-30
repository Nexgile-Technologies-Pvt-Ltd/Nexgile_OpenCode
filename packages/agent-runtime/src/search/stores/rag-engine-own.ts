/**
 * A corpus of our own in the RAG Engine (KNW-1): one file for each document. It takes no vectors, cuts each file itself and makes the vectors itself,
 * with a model that belongs to the corpus. How it is read, and where each thing was read about, is in `rag-engine.ts`. Read on 30 December 2026
 * beside that:
 * - a corpus, a file that is sent by itself, and deleting: https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/rag-engine/manage-your-rag-corpus
 * - its models: https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/rag-engine/use-embedding-models
 * - how it cuts: https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/rag-engine/fine-tune-rag-transformations
 */
import { askGoogle, finished, RAG } from './google.ts'
import { AT_ONCE, FIELDS, idOf, listFrom, pathOf, retrieve, V } from './rag-corpus.ts'
import { type HttpLine, IndexAway, listOf, loose, numberOf, type OwnFiles, StoreProblem, textOf } from './store.ts'

const { title: TITLE } = RAG
/** Those of Google that a corpus can have. The last one finds a text in another language than the question. */
const MODELS = ['text-embedding-005', 'text-embedding-004', 'text-multilingual-embedding-002'] as const
/** In tokens, as Google recommends it. The marks between our parts stand closer together than that. */
const PIECES = { chunkSize: 512, chunkOverlap: 100 }
/** Kinds of a no that can be another answer in a moment (google.rpc.Code): not known, over time, too much, away, broken inside, and another work that goes on. */
const PASSING: readonly unknown[] = [2, 4, 8, 9, 10, 13, 14]

/** The same model as that of the base, where Google has it for a corpus. */
export const modelFor = (model: string): string => MODELS.find((one) => model.toLowerCase().split(/[^a-z0-9.-]+/).includes(one)) ?? MODELS[2]

/** One text with something about it, as a form of a browser sends a file. */
function formOf(about: object, name: string, text: string): { type: string; text: string } {
  const line = `nexgile-${Bun.randomUUIDv7()}`
  const part = (named: string, type: string, value: string): string => `--${line}\r\nContent-Disposition: form-data; ${named}\r\nContent-Type: ${type}\r\n\r\n${value}\r\n`
  return { type: `multipart/form-data; boundary=${line}`, text: `${part('name="metadata"', 'application/json', JSON.stringify(about))}${part(`name="file"; filename="${name}.txt"`, 'text/plain; charset=utf-8', text)}--${line}--\r\n` }
}

async function named(line: HttpLine, name: string, signal: AbortSignal): Promise<string[]> {
  return (await listFrom(line, `${line.home}/ragCorpora`, 'ragCorpora', Infinity, signal)).filter(({ displayName }) => displayName === name).map(idOf)
}

export const ownRagEngine: OwnFiles<HttpLine> = {
  names: { begins: 'nexgile', between: '-' },
  // a text of 10 MB is the most, and the marks need some of it
  longest: 9_000_000,
  // 60 times in a minute is what a project may change or look something up, and others may need some of it
  perMinute: 50,
  async make(line, name, model, signal, hasBegun = false) {
    // two of them can have the same name there, so a second try looks first
    const [there] = hasBegun ? await named(line, name, signal) : []
    if (there !== undefined) return there
    const endpoint = `${line.home}/publishers/google/models/${modelFor(model)}`
    const { answer } = await askGoogle(RAG, line, { method: 'POST', path: `${V}/${line.home}/ragCorpora`, writes: true, once: true, body: { displayName: name, vectorDbConfig: { ragEmbeddingModelConfig: { vertexPredictionEndpoint: { endpoint } } } } }, signal)
    const made = await finished(RAG, line, 'v1beta1', answer, 'make the corpus', signal)
    if (textOf(made.name) === null) throw new StoreProblem('strange', `${TITLE} made a corpus, and did not say which number it has.`)
    return idOf(made)
  },
  async put(line, index, { name, text }, signal) {
    const about = { ragFile: { displayName: name }, uploadRagFileConfig: { ragFileTransformationConfig: { ragFileChunkingConfig: { fixedLengthChunking: PIECES } } } }
    const { answer } = await askGoogle(RAG, line, { method: 'POST', path: `/upload${V}/${pathOf(line, index)}/ragFiles:upload`, writes: true, once: true, headers: { 'x-goog-upload-protocol': 'multipart' }, form: formOf(about, name, text) }, signal)
    const { ragFile, error } = loose(answer)
    // it says that it went well, and in the answer stands that it did not
    if (error !== undefined) {
      if (PASSING.includes(numberOf(loose(error).code))) throw new IndexAway('not_taken', `${TITLE} could not take a document. It gets it once more.`, true)
      return null
    }
    if (textOf(loose(ragFile).name) === null) throw new StoreProblem('strange', `${TITLE} took a document, and did not say which number it has.`)
    return idOf(loose(ragFile))
  },
  async remove(line, index, file, signal) {
    await askGoogle(RAG, line, { method: 'DELETE', path: `${V}/${pathOf(line, index)}/ragFiles/${encodeURIComponent(file)}`, writes: true, takes: [404] }, signal)
  },
  async count(line, index, signal) {
    return numberOf(loose((await askGoogle(RAG, line, { method: 'GET', path: `${V}/${pathOf(line, index)}` }, signal)).answer).ragFilesCount) ?? 0
  },
  async some(line, index, after, signal) {
    const { ragFiles, nextPageToken } = loose((await askGoogle(RAG, line, { method: 'GET', path: `${V}/${pathOf(line, index)}/ragFiles`, query: { pageSize: AT_ONCE, ...(after !== null && { pageToken: after }) } }, signal)).answer)
    return { files: listOf(ragFiles).map((one) => idOf(loose(one))), after: textOf(nextPageToken) || null }
  },
  async drop(line, name, signal) {
    for (const id of await named(line, name, signal)) {
      const { status, answer } = await askGoogle(RAG, line, { method: 'DELETE', path: `${V}/${pathOf(line, id)}`, query: { force: 'true' }, writes: true, takes: [404] }, signal)
      if (status !== 404) await finished(RAG, line, 'v1beta1', answer, 'delete the corpus', signal)
    }
  },
  async near(line, index, { question, most, signal }) {
    return (await retrieve(line, { index, look: {} }, question, most, signal)).map(({ values }) => ({ name: String(values[FIELDS.title]), text: String(values[FIELDS.text] ?? '') }))
  },
}
