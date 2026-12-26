import { describe, expect, it } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { validateArtifactMeta } from '@nexgile/shared/artifacts/validation'
import { artifactNameFromFile, officeFileToArtifactInput, OfficeFileError } from '../office-import'

describe('Save as artifact on an Office file (ART-44)', () => {
  it('names the artifact from the file, in 2 to 4 words', () => {
    expect(artifactNameFromFile('/x/quarterly-sales.xlsx', 'xlsx')).toBe('Quarterly sales')
    expect(artifactNameFromFile('/x/budget.xlsx', 'xlsx')).toBe('Budget workbook')
    expect(artifactNameFromFile('/x/LaunchPlanDraft.docx', 'docx')).toBe('Launch Plan Draft')
    expect(artifactNameFromFile('/x/a b c d e f.pptx', 'pptx')).toBe('A b c d')
    expect(artifactNameFromFile('/x/_.pptx', 'pptx')).toBe('Imported deck')
    // A file sent with a message is stored with an id in front of its name
    expect(artifactNameFromFile('/s/attachments/68a5eb8f-8cfb-40ff-8f53-5b776252f9af_Lending rules.docx', 'docx')).toBe('Lending rules')
  })

  it('makes a doc of a .docx with its headings', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'office-import-'))
    const path = join(dir, 'launch-plan.docx')
    writeFileSync(
      path,
      zipSync({
        'word/document.xml': strToU8('<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Goals</w:t></w:r></w:p><w:p><w:r><w:t>Ship it.</w:t></w:r></w:p></w:body></w:document>'),
      }),
    )
    const input = await officeFileToArtifactInput(path)
    expect(input).toMatchObject({ type: 'doc', name: 'Launch plan', icon: 'document', content: '# Goals\n\nShip it.\n', description: 'Made from launch-plan.docx.', dropped: [] })
  })

  // Found by hand (#1121): "Couldn't save as a creation: description must be one sentence; it has 2."
  it('takes any file name: a number or a version in front, a very long one, one in a script without spaces', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'office-import-'))
    const bytes = zipSync({ 'word/document.xml': strToU8('<w:document><w:body><w:p><w:r><w:t>Knock first.</w:t></w:r></w:p></w:body></w:document>') })
    const made = async (file: string) => {
      writeFileSync(join(dir, file), bytes)
      const input = await officeFileToArtifactInput(join(dir, file))
      expect(validateArtifactMeta(input)).toEqual([])
      return { name: input.name, description: input.description }
    }
    expect(await made('1. Notices v2. Final.docx')).toEqual({ name: '1 Notices v2 Final', description: 'Made from a Word file.' })
    expect(await made('Notice 🚰 (Dr. Smith).docx')).toEqual({ name: 'Notice Dr Smith', description: 'Made from a Word file.' })
    expect(await made(`${'n'.repeat(240)}.docx`)).toMatchObject({ name: `N${'n'.repeat(59)} document` })
    expect(await made('年度水道停水通知計画書最終版第二稿改訂.docx')).toEqual({ name: '年度水道停水通知計画書最終版第二 document', description: 'Made from 年度水道停水通知計画書最終版第二稿改訂.docx.' })
    expect(await made('停水_internationalization.docx')).toMatchObject({ name: '停水 internationaliza' })
  })

  it('refuses other files and corrupt ones with a code', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'office-import-'))
    writeFileSync(join(dir, 'bad.xlsx'), 'not a zip')
    await expect(officeFileToArtifactInput(join(dir, 'bad.xlsx'))).rejects.toMatchObject({ code: 'invalid' })
    await expect(officeFileToArtifactInput(join(dir, 'notes.txt'))).rejects.toBeInstanceOf(OfficeFileError)
    await expect(officeFileToArtifactInput(join(dir, 'missing.docx'))).rejects.toMatchObject({ code: 'unreadable' })
  })
})
