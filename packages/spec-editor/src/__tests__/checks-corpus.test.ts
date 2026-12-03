/**
 * SPC-08's checks on SPC-15's corpus. The web app checks the Markdown the serializer writes and places each finding
 * on its block with the line map (`serializeSpecDocWithLines`): for every corpus document the map's Markdown is the
 * serializer's, each block's line holds that block's first line, and every finding's line is inside the document.
 *
 * It also lists where the desktop's two EARS linters disagree on the same criterion (`lintEarsRequirements`, shown as
 * `EARS_FORM` or `EARS_CASE`, and the grammar's `lintEars`, `EARS001` to `EARS006`): the checks show both, and FND-06
 * or a later issue decides which is the reference with these cases in front of it.
 */
import { describe, expect, test } from 'bun:test'
import { runSpecChecks, type SpecCheckDocumentKind } from '@nexgile/spec-model/checks'
import { parseSpecMarkdown, serializeSpecDoc, serializeSpecDocWithLines } from '../codec.ts'
import { corpusFiles } from './corpus.ts'

const CHECKED = new Set(['requirements', 'bugfix', 'design', 'tasks', 'steering', 'product'])

describe('the checks on the corpus', () => {
  test('the line map: the serializer’s Markdown, each block on its own first line, every finding inside the document', () => {
    let files = 0
    let findings = 0
    for (const file of corpusFiles()) {
      const { doc, meta } = parseSpecMarkdown(file.markdown, file.kind)
      const { markdown, blockLines } = serializeSpecDocWithLines(doc, meta)
      expect({ file: file.name, same: markdown === serializeSpecDoc(doc, meta) }).toEqual({ file: file.name, same: true })
      const lines = markdown.split('\n')
      const written = (doc.content ?? []).map((block, k) => ({ block, line: blockLines[k]! })).filter((b) => b.line >= 0)
      // the lines grow with the blocks (a byte-order mark before the first block holds no line of its own), and a block
      // whose source is kept starts on its source's first line
      for (let k = 1; k < written.length; k++) {
        const grows = written[k]!.line > written[k - 1]!.line || (k === 1 && written[0]!.block.attrs?.src === '\uFEFF')
        expect({ file: file.name, k, grows }).toEqual({ file: file.name, k, grows: true })
      }
      for (const { block, line } of written) {
        const src = block.attrs?.src
        if (typeof src !== 'string' || src === '' || src === '﻿') continue
        const first = src.replace(/^﻿/, '').split(/\r?\n/)[0]!
        expect({ file: file.name, line, text: lines[line]!.replace(/^﻿/, '').replace(/\r$/, '') }).toEqual({ file: file.name, line, text: first })
      }
      if (!CHECKED.has(file.kind)) continue
      files++
      const result = runSpecChecks([{ kind: file.kind as SpecCheckDocumentKind, markdown }])
      for (const f of result.findings) {
        findings++
        expect({ file: file.name, code: f.code, inside: f.line >= 1 && f.line <= Math.max(1, lines.length) }).toEqual({ file: file.name, code: f.code, inside: true })
      }
    }
    expect(files).toBeGreaterThan(100)
    expect(findings).toBeGreaterThan(100)
  })

  test('where the two EARS linters disagree on a criterion (both findings are shown)', () => {
    const rows: string[] = []
    for (const file of corpusFiles()) {
      if (file.kind !== 'requirements') continue
      const result = runSpecChecks([{ kind: 'requirements', markdown: file.markdown }])
      const byLine = new Map<number, { desktop: string[]; grammar: string[] }>()
      const at = (line: number) => byLine.get(line) ?? (byLine.set(line, { desktop: [], grammar: [] }), byLine.get(line)!)
      for (const f of result.findings) {
        if (f.source === 'ears') at(f.line).desktop.push(f.code)
        else if (f.source === 'grammar' && /^EARS00\d$/.test(f.code)) at(f.line).grammar.push(f.code)
      }
      for (const [line, found] of [...byLine].sort((a, b) => a[0] - b[0])) {
        if ((found.desktop.length === 0) === (found.grammar.length === 0)) continue
        rows.push(`${file.name}:${line} lintEarsRequirements ${found.desktop.join('+') || '-'} | lintEars ${found.grammar.join('+') || '-'}`)
      }
    }
    expect(rows).toEqual([
      // "2. when a file is dropped, the system shall upload it": lower-case keywords; lintEars reads them in any case
      'ears-test-l75/requirements.md:10 lintEarsRequirements EARS_CASE | lintEars -',
      // "5. WHEN … while an export is running THEN …": lintEars wants WHILE before WHEN; lintEarsRequirements reads it as event-driven
      'live-deepseek-quick-spec-requirements/requirements.md:45 lintEarsRequirements - | lintEars EARS004',
      // "- 2.1 WHEN notes are listed, THE SYSTEM SHALL …": a comma instead of THEN, which only lintEarsRequirements requires
      'spec-parse-test-l153/requirements.md:14 lintEarsRequirements EARS_FORM | lintEars -',
      // "3. WHEN … THE system SHALL show the note quickly": only lintEars checks vague words
      'spec-workflows-e2e-l415/requirements.md:17 lintEarsRequirements - | lintEars EARS005',
    ])
  })
})
