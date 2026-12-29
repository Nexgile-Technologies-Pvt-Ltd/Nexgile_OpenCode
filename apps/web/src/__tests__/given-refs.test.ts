/**
 * A component of our own that is given a `ref` hands it on (`forwardRef`). With React 18 a plain function never hears of it, the compiler
 * says nothing when its props are those of an element, and the page that wants to put the focus there puts it nowhere: a project key that
 * the server refused stood there without the focus.
 */
import { expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { Glob } from 'bun'

const SRC = normalize(join(import.meta.dir, '..'))
const texts = new Map<string, string>()
const read = (file: string): string => {
  if (!texts.has(file)) texts.set(file, readFileSync(file, 'utf8'))
  return texts.get(file)!
}

/** Whether `name` is a function here that does not hand on a ref. */
function isPlain(text: string, name: string): boolean {
  return new RegExp(`function ${name}\\s*(?:<[^(]*>)?\\(`).test(text) && !new RegExp(`forwardRef[^=]{0,200}?function ${name}\\b`).test(text) && !new RegExp(`const ${name}\\b[^=\\n]*=\\s*(?:memo\\()?forwardRef`).test(text)
}

/** Name in this file, with its name and its file where it is written. Only files of this app. */
function imported(file: string, text: string): Map<string, { name: string; file: string }> {
  const found = new Map<string, { name: string; file: string }>()
  for (const [, names, from] of text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'(\.[^']+)'/g)) {
    const at = [`${join(dirname(file), from!)}.tsx`, join(dirname(file), from!, 'index.tsx')].find((one) => existsSync(one))
    if (!at) continue
    for (const one of names!.split(',').map((name) => name.trim().replace(/^type /, '')).filter(Boolean)) {
      const [name, as] = one.split(' as ').map((part) => part.trim())
      found.set(as ?? name!, { name: name!, file: at })
    }
  }
  return found
}

/** The attributes of a tag without what stands in their braces. */
function attributes(text: string, from: number): string {
  let [depth, out] = [0, '']
  for (let at = from; at < text.length; at++) {
    const letter = text[at]!
    if (letter === '>' && depth === 0) break
    if (letter === '}') depth -= 1
    if (depth === 0) out += letter
    if (letter === '{') depth += 1
  }
  return out
}

function deafTo(file: string, text: string): string[] {
  const from = imported(file, text)
  return [...text.matchAll(/<([A-Z]\w+)\b/g)].flatMap((tag) => {
    if (!/\sref=\{/.test(attributes(text, tag.index + tag[0].length))) return []
    const place = from.get(tag[1]!)
    return (place ? isPlain(read(place.file), place.name) : isPlain(text, tag[1]!)) ? [`${file.slice(SRC.length + 1)}:${text.slice(0, tag.index).split('\n').length} ${tag[1]}`] : []
  })
}

test('who is given a ref hands it on', () => {
  const files = [...new Glob('**/*.tsx').scanSync(SRC)].filter((name) => !name.includes('__tests__')).map((name) => join(SRC, name))
  expect(files.length).toBeGreaterThan(500)
  expect(files.flatMap((file) => deafTo(file, read(file)))).toEqual([])
})

test('the search for them finds one', () => {
  const plain = 'function Key({ value, ...input }: Props) { return <input {...input} /> }\n'
  const use = 'const a = <Key onKey={(key) => { if (key > 1) go() }} ref={field} />'
  const at = join(SRC, 'made-up.tsx')
  expect(deafTo(at, plain + use)).toEqual(['made-up.tsx:2 Key'])
  expect(deafTo(at, `const Key = forwardRef<HTMLInputElement, Props>(function Key({ value }, ref) { return <input ref={ref} /> })\n${use}`)).toEqual([])
  expect(deafTo(at, plain + use.replace('ref=', 'field='))).toEqual([])
})
