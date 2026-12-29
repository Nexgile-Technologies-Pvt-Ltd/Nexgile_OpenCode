/** A secret that a page makes, for a system that gets it from the Runtime: 32 random bytes in letters, digits, `-` and `_`, so every system can take it. */
export const madeSecret = (): string => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
