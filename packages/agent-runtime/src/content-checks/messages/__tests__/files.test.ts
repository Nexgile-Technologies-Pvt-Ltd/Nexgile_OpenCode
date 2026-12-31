/** CTL-13 (#2393): what a search, a diff and `head` print of files that a rule names. */
import { describe, expect, test } from 'bun:test'
import { readyCheck, withoutFiles } from '../index.ts'

const ready = readyCheck([
  { id: 'r1', name: 'Certificates', what: { kind: 'files', names: ['*.pem', 'secrets/**'] }, then: 'refuse' },
  { id: 'r2', name: 'Lists', what: { kind: 'files', names: ['*.csv'] }, then: 'note' },
])
const left = (text: string) => withoutFiles(text, ready)
const OUT = '[left out: the rule “Certificates” does not let this file go to a model]'

describe('files that a rule names, in what a command prints', () => {
  test('a search: one sentence for the lines of such a file, and every other line as it was', () => {
    const { text, found } = left('src/a.ts:12:const a = 1\nkeys/a.pem:1:MIIC\nkeys/a.pem:2:abcd\nkeys/a.pem-3-around\nsrc/b.ts:3:b\nsecrets/x/note.txt:hello\nold.pem:z\n')
    expect(text).toBe(`src/a.ts:12:const a = 1\nkeys/a.pem: ${OUT}\nsrc/b.ts:3:b\nsecrets/x/note.txt: ${OUT}\nold.pem: ${OUT}\n`)
    expect(found).toEqual([{ rule: 'r1', name: 'Certificates', kind: 'file', did: 'hide', count: 3, keys: ['file:r1:keys/a.pem', 'file:r1:secrets/x/note.txt', 'file:r1:old.pem'] }])
  })

  test('a diff: the part of such a file, up to the next one or to the words after it', () => {
    const { text } = left('commit 1\n\ndiff --git a/src/a.ts b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/k/a.pem b/k/a.pem\nnew file mode 100644\nindex 000..111\n--- /dev/null\n+++ b/k/a.pem\n@@ -0,0 +1 @@\n+MIIC\n\\ No newline at end of file\ndiff --git a/src/b.ts b/src/b.ts\n+c\ndiff --git a/z.pem b/z.pem\n-MIID\ncommit 2')
    expect(text).toBe(`commit 1\n\ndiff --git a/src/a.ts b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/k/a.pem b/k/a.pem\n${OUT}\ndiff --git a/src/b.ts b/src/b.ts\n+c\ndiff --git a/z.pem b/z.pem\n${OUT}\ncommit 2`)
  })

  test('a file deep in many folders is one of them too', () => {
    const deep = `${'a-long-name-of-a-folder/'.repeat(80)}a.pem`
    expect(left(`${deep}:1:MIIC`).text).toBe(`${deep}: ${OUT}`)
  })

  test('head and tail of several files', () => {
    expect(left('==> a.txt <==\none\n\n==> a.pem <==\nMIIC\n\n==> b.txt <==\ntwo').text).toBe(`==> a.txt <==\none\n\n==> a.pem <==\n${OUT}\n==> b.txt <==\ntwo`)
  })

  test('a rule that only writes down leaves the text as it is, and so does a text without such a file', () => {
    expect(left('people.csv:1:Anna\n')).toEqual({ text: 'people.csv:1:Anna\n', found: [expect.objectContaining({ rule: 'r2', did: 'note', count: 1 })] })
    const plain = 'a.pem is there\nhttps://example.com:8080/a.pem\n{"a.pem": 1}\n\n'
    expect(left(plain)).toEqual({ text: plain, found: [] })
    expect(withoutFiles('a.pem:1:x', readyCheck([]))).toEqual({ text: 'a.pem:1:x', found: [] })
  })

  test('a megabyte of lines takes no time that anybody notices', () => {
    const text = 'packages/a/src/some/file.ts:123:  const value = other(value, "text")\n'.repeat(15_000)
    const from = performance.now()
    expect(left(text).text).toBe(text)
    // nor a line that is one word, nor many that nearly name a file
    const others = [`${'a/'.repeat(250_000)}b.pem:1:x`, `${'secrets-'.repeat(400)}\n`.repeat(300), `${'a/'.repeat(1_500)}x.pen:1:x\n`.repeat(300)]
    for (const other of others) expect(left(other)).toEqual({ text: other, found: [] })
    expect(performance.now() - from).toBeLessThan(600)
  })
})
