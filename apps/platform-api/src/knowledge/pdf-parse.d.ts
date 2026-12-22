/** pdf-parse (the reader markitdown-js uses) has no types of its own: what `ingest-worker.ts` uses of it. */
declare module 'pdf-parse-tt-message-gone/lib/pdf-parse.js' {
  export default function pdf(data: Uint8Array, options?: { version?: string }): Promise<{ text: string; numpages: number }>
}
