/** Small files that an example makes by itself (TLK-3), so that it runs without anything that somebody has to look for first. Each one is a true file of its kind. */
import { plainType, takesType, TYPES } from '../file-kinds/index.ts'

export type FileBytes = { text: string } | { base64: string }

/** What is easiest to read in code comes first. */
const MADE: ReadonlyArray<readonly [ending: string, type: string, bytes: FileBytes]> = [
  ['txt', TYPES.text, { text: 'This is an example.' }],
  ['csv', TYPES.csv, { text: 'article,count\nlamp,2\n' }],
  ['json', TYPES.json, { text: '{"article": "lamp", "count": 2}' }],
  ['md', TYPES.markdown, { text: '# An example' }],
  ['html', TYPES.html, { text: '<!doctype html><title>Example</title><p>An example' }],
  ['xml', TYPES.xml, { text: '<?xml version="1.0"?><order article="lamp" count="2"/>' }],
  ['jsonl', TYPES.jsonl, { text: '{"article": "lamp"}\n{"article": "chair"}\n' }],
  ['eml', TYPES.eml, { text: 'From: kim@example.com\nTo: shop@example.com\nSubject: An example\n\nThe lamp is broken.\n' }],
  ['pdf', TYPES.pdf, { base64: 'JVBERi0xLjQKMSAwIG9iajw8L1R5cGUvQ2F0YWxvZy9QYWdlcyAyIDAgUj4+IGVuZG9iagoyIDAgb2JqPDwvVHlwZS9QYWdlcy9LaWRzWzMgMCBSXS9Db3VudCAxPj4gZW5kb2JqCjMgMCBvYmo8PC9UeXBlL1BhZ2UvUGFyZW50IDIgMCBSL01lZGlhQm94WzAgMCAzMDAgMTAwXS9Db250ZW50cyA0IDAgUi9SZXNvdXJjZXM8PC9Gb250PDwvRiA1IDAgUj4+Pj4+PiBlbmRvYmoKNCAwIG9iajw8L0xlbmd0aCAzNj4+c3RyZWFtCkJUL0YgMTggVGYgMjAgNDAgVGQoQW4gZXhhbXBsZSlUaiBFVAplbmRzdHJlYW0gZW5kb2JqCjUgMCBvYmo8PC9UeXBlL0ZvbnQvU3VidHlwZS9UeXBlMS9CYXNlRm9udC9IZWx2ZXRpY2E+PiBlbmRvYmoKeHJlZgowIDYKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDA5IDAwMDAwIG4gCjAwMDAwMDAwNTMgMDAwMDAgbiAKMDAwMDAwMDEwMyAwMDAwMCBuIAowMDAwMDAwMjEzIDAwMDAwIG4gCjAwMDAwMDAyOTUgMDAwMDAgbiAKdHJhaWxlcjw8L1NpemUgNi9Sb290IDEgMCBSPj4Kc3RhcnR4cmVmCjM1NwolJUVPRgo=' }],
  ['png', 'image/png', { base64: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwAQMAAABtzGvEAAAABlBMVEX6+vooeFqgN2HDAAAAI0lEQVR42mP8z8DAwMDAxEBFiuH/BwYG9v9UNZOGFCM1gwAAt9wFUANKni8AAAAASUVORK5CYII=' }],
  ['jpg', 'image/jpeg', { base64: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDACgcHiMeGSgjISMtKygwPGRBPDc3PHtYXUlkkYCZlo+AjIqgtObDoKrarYqMyP/L2u71////m8H////6/+b9//j/wAALCAAwADABAREA/8QAFwABAQEBAAAAAAAAAAAAAAAAAAQFA//EAC0QAAEBBQIOAwAAAAAAAAAAAAABAgMEERIFFRMUNENSY3KBkaKxwdHhISJB/9oACAEBAAA/AOAAABRCw2M1femmX5MouzXcvsXZruX2cYmDxd2jeEqmspSkSg0LLzu7uXgktPJ2dtOimWDQsvO7u5eCS08nZ206KZYKoKJYh660aWqUpFV5OdFvgnkXk50W+CeSeMi3b90jLCNIqNT+UIwAAD//2Q==' }],
  ['docx', TYPES.docx, { base64: 'UEsDBBQAAAAIAAAAIV73VP4j2QAAAGQBAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbJWQu1LDMBBFf0WjlrHWUDAMYzsFjxIowgfsyGtbg16jVUL4e9YJSZGOUrpn75G22xyCV3sq7FLs9a1ptaJo0+ji3OvP7WvzoDdDt/3JxErQyL1eas2PAGwXCsgmZYqSTKkErHIsM2S0XzgT3LXtPdgUK8Xa1LVDD90zTbjzVb0c5PqkLeRZq6cTuLp6jTl7Z7FKDvs4XlmaP4ORySPDi8t8I4CGoXuX/xQ3kvrAUt8wSB18pzLCmOwuiMKs4L98aZqcpcv82pZLssQsiwreXJKALp7fAce1Db9QSwMEFAAAAAgAAAAhXqkMzzuhAAAAFgEAAAsAAABfcmVscy8ucmVsc43POw7CMAwG4KtE3qlbBoRQ0y4IiRWVA0SJm0Y0DyXhdXsyMFDEwGj792e57R92ZjeKyXjHoalqYOSkV8ZpDufhsNpC37UnmkUuiTSZkFhZcYnDlHPYISY5kRWp8oFcmYw+WpFLGTUGIS9CE67reoPx04ClyY6KQ2yADc9A/8h+HI2kvZdXSy7/OPCVKLKImjKHu48K1btdFRawa3HxYPcCUEsDBBQAAAAIAAAAIV5xjgY8kwAAAMIAAAARAAAAd29yZC9kb2N1bWVudC54bWxFjsEOgjAQRH+l6V2KHowhgPHiF+gH1HYFEna32VbBv7fFg5c3mczsZNvzirN6g8SJqdP7qtYKyLGfaOj0/XbdnfS5b5fGs3shUFK5T7FZOj2mFBpjohsBbaw4AOXsyYI2ZSuDWVh8EHYQY57D2Rzq+mjQTqTL5IP9p2gokILUX0jBajHM0JriC2Vj2Pi7Mf9/+i9QSwECFAMUAAAACAAAACFe91T+I9kAAABkAQAAEwAAAAAAAAAAAAAAgAEAAAAAW0NvbnRlbnRfVHlwZXNdLnhtbFBLAQIUAxQAAAAIAAAAIV6pDM87oQAAABYBAAALAAAAAAAAAAAAAACAAQoBAABfcmVscy8ucmVsc1BLAQIUAxQAAAAIAAAAIV5xjgY8kwAAAMIAAAARAAAAAAAAAAAAAACAAdQBAAB3b3JkL2RvY3VtZW50LnhtbFBLBQYAAAAAAwADALkAAACWAgAAAAA=' }],
  ['xlsx', TYPES.xlsx, { base64: 'UEsDBBQAAAAIAAAAIV7OUnD65gAAANQBAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbK2RsU7EMAxAfyXKipqUGxBCbW8AbgSG4wNM6rZRkziKc0f5e9IeLCwIicmx/ewnK81+8U6cMbGl0MprVUuBwVBvw9jK1+OhupX7rjl+RGRR0MCtnHKOd1qzmdADK4oYSmeg5CGXNI06gplhRL2r6xttKGQMucrrDtk1DzjAyWXxuJTyRZvQsRT3F3B1tRJidNZALn19Dv0PS/VlUGVyY3iyka8KIHXXPJd7ku1RvEDKT+DLOr04/U5pfiOa1Yr9yUbDYA32ZE6+jCiOCaHnCTF7p7aoPNjwi5//Wbzes72/vXr7pu4TUEsDBBQAAAAIAAAAIV7wFMF0ogAAABQBAAALAAAAX3JlbHMvLnJlbHONz8EOwiAMBuBXIb07Ng/GmLFdjIlXMx8AWcfIBiWAOt9ejs548Nj0/7+mdbvYmT0wRENOQFWUwNAp6o3TAq7dabOHtqkvOMuUE3E0PrJccVHAmJI/cB7ViFbGgjy6vBkoWJnyGDT3Uk1SI9+W5Y6HTwPWJjv3AkIFrHt5/EemYTAKj6TuFl36ceArkWUZNCYBy8yfFKYb0VRkFHhT89V7zRtQSwMEFAAAAAgAAAAhXoLDiKuuAAAACQEAAA8AAAB4bC93b3JrYm9vay54bWyNj7sOwjAMRX8l8g4pDAhVfSyAxA4fEFq3jdrEkR0en0/U0p3J9rV97FvUHzepF7JY8iXsthko9A211vcl3G+XzRHqqngTjw+iUaVpLyUMMYZca2kGdEa2FNCnTkfsTEwl91oCo2llQIxu0vssO2hnrIeFkPM/DOo62+CJmqdDHxcI42Ri+lUGGwSqYr4gv6i8cVjC+WNcmBDULF7b5AsU5zYlvANdFXrd0qux6gtQSwMEFAAAAAgAAAAhXvOvXD6fAAAABQEAABoAAAB4bC9fcmVscy93b3JrYm9vay54bWwucmVsc43Puw7CMAwF0F+JvFMXBoRQ0y4IiRWVD4hSN6naPBSH19+TkUoMjJavz5Wb7uUW8aDEU/AStlUNgrwOw+SNhFt/3hyga5srLSqXBNspsignniXYnOMRkbUlp7gKkXzZjCE5lcuYDEalZ2UId3W9x/RtwNoUl0FC2oLo35H+kcM4TppOQd8d+fyjAJ8hzWyJckFVMpQlcFUUwLbB1T/tB1BLAwQUAAAACAAAACFebv8nLrAAAADzAAAACAAAAHhsL3MueG1sTY/RDoIwDEV/Zdm7FHwwxowRjPEH1A9YoMIi68jWAJ/vQGN8adrT3ntTVS1uEBOGaD2VsshyKZAa31rqSvm4X3dHWWk1+/CKPSKLdE6xlD3zeAKITY/OxMyPSGnz9MEZTmPoII4BTbuJ3AD7PD+AM5akVhu7GDZaBT+LkGITbdamLqTgUloaLOGNQ+I2asW6JoGLceOAClgrWCk0X9V51U+6UDB9KCTfVP+C4PeBfgNQSwECFAMUAAAACAAAACFezlJw+uYAAADUAQAAEwAAAAAAAAAAAAAAgAEAAAAAW0NvbnRlbnRfVHlwZXNdLnhtbFBLAQIUAxQAAAAIAAAAIV7wFMF0ogAAABQBAAALAAAAAAAAAAAAAACAARcBAABfcmVscy8ucmVsc1BLAQIUAxQAAAAIAAAAIV6Cw4irrgAAAAkBAAAPAAAAAAAAAAAAAACAAeIBAAB4bC93b3JrYm9vay54bWxQSwECFAMUAAAACAAAACFe869cPp8AAAAFAQAAGgAAAAAAAAAAAAAAgAG9AgAAeGwvX3JlbHMvd29ya2Jvb2sueG1sLnJlbHNQSwECFAMUAAAACAAAACFebv8nLrAAAADzAAAACAAAAAAAAAAAAAAAgAGUAwAAeGwvcy54bWxQSwUGAAAAAAUABQA1AQAAagQAAAAA' }],
]
const ENDINGS: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(TYPES).map(([ending, type]) => [type, ending]))

/** `number`: the first is `example.pdf`, the second `example-2.pdf`. */
export function madeUpFile(types: readonly string[] | undefined, number: number): { name: string; type: string; bytes: FileBytes | null } {
  const name = number === 1 ? 'example' : `example-${number}`
  const made = MADE.find(([, type]) => takesType(types, type))
  if (made) return { name: `${name}.${made[0]}`, type: made[1], bytes: made[2] }
  const type = plainType(types![0]!)
  // `image/tiff` is "tiff", and of `audio/*` nobody knows the ending
  const ending = ENDINGS[type] ?? type.split('/')[1]!.replace(/^x-/, '')
  return { name: /^[a-z0-9]{2,5}$/.test(ending) ? `${name}.${ending}` : name, type, bytes: null }
}
export const bytesOf = (bytes: FileBytes): Uint8Array<ArrayBuffer> => ('text' in bytes ? new TextEncoder().encode(bytes.text) : Uint8Array.from(atob(bytes.base64), (sign) => sign.charCodeAt(0)))
