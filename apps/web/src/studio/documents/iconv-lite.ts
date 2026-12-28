/**
 * What the reader of Outlook's messages (`@kenjiuno/msgreader`) asks of `iconv-lite`, which needs Node's Buffer: a browser knows the same encodings by itself.
 * `vite.config.ts` puts this file in the place of that package.
 */
export function decode(bytes: Uint8Array, encoding: string): string {
  return new TextDecoder(encoding).decode(bytes)
}
