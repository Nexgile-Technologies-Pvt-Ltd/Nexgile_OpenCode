/** KB-3: the name on a file's row, and **Rename**: who has it, the ending that stays, and the names no file can have. */
import { describe, expect, test } from 'bun:test'
import type { KnowledgeFile } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { FileName, FileNameForm, type FileNameFormProps } from '../FileName'
import { canRename, nameOf, nameParts } from '../name-model'

type File = Pick<KnowledgeFile, 'name' | 'kind'>
const none = () => undefined
const row = (f: File, props: { busy?: boolean; canRename?: boolean } = {}) =>
  render(<FileName file={f} busy={props.busy ?? false} {...(props.canRename === false ? {} : { onRename: async () => null })}><span>Ready</span></FileName>)
const form = (f: File, props: Partial<FileNameFormProps> = {}) => render(<FileNameForm file={f} busy={false} error={null} onSave={none} onCancel={none} {...props} />)

describe("a file's name", () => {
  test('Rename is there for people who may change files alone, and waits while the row is busy', () => {
    const own = row({ name: 'Glossary', kind: 'note' })
    expect(own).toMatch(/<button[^>]*aria-label="Rename Glossary"/)
    expect(textOf(own)).toBe('Glossary Ready Rename')
    expect(own).not.toContain('data-knowledge-rename-form')
    expect(row({ name: 'Glossary', kind: 'note' }, { canRename: false })).not.toContain('<button')
    expect(row({ name: 'Glossary', kind: 'note' }, { busy: true })).toMatch(/<button[^>]*disabled=""/)
    expect(row({ name: '<b>x</b>', kind: 'note' })).not.toContain('<b>x</b>')
  })

  test('a file of a source, and one that came in an email, have the name they have there', () => {
    const source = { id: 's' } as unknown as KnowledgeFile['source']
    expect(canRename({ source: null, attachedTo: null })).toBe(true)
    expect(canRename({ source, attachedTo: null })).toBe(false)
    expect(canRename({ source: null, attachedTo: { id: 'f', name: 'mail.eml' } })).toBe(false)
  })

  test('the ending of a file stays, and a note has none', () => {
    expect(nameParts({ name: 'Rent rules v1.2.pdf', kind: 'file' })).toEqual({ stem: 'Rent rules v1.2', ending: '.pdf' })
    expect(nameParts({ name: 'Call.MP3', kind: 'file' })).toEqual({ stem: 'Call', ending: '.MP3' })
    expect(nameParts({ name: 'Rent rules v1.2', kind: 'file' })).toEqual({ stem: 'Rent rules v1.2', ending: '' })
    expect(nameParts({ name: '.md', kind: 'file' })).toEqual({ stem: '.md', ending: '' })
    expect(nameParts({ name: 'House rules.md', kind: 'note' })).toEqual({ stem: 'House rules.md', ending: '' })
    const file = form({ name: 'Rent rules.pdf', kind: 'file' })
    expect(file).toContain('value="Rent rules"')
    expect(textOf(file)).toContain('Its ending .pdf stays.')
    expect(textOf(form({ name: 'Glossary', kind: 'note' }))).not.toContain('ending')
  })

  test('the name somebody types: spaces around it go, the ending is not doubled, and a name no file can have is refused', () => {
    expect(nameOf('  Rent 2027 ', '.pdf')).toBe('Rent 2027.pdf')
    expect(nameOf('Rent 2027.PDF', '.pdf')).toBe('Rent 2027.pdf')
    expect(nameOf('Glossary', '')).toBe('Glossary')
    for (const typed of ['', '   ', '.pdf', 'a/b', 'a\\b', 'a\u202egnp', 'x'.repeat(255)]) expect(nameOf(typed, '.pdf')).toBeNull()
  })

  test('a save under way and a save that failed say so', () => {
    const saving = form({ name: 'Glossary', kind: 'note' }, { busy: true })
    expect(textOf(saving)).toContain('Saving…')
    expect(saving.match(/<button[^>]*disabled=""/g)).toHaveLength(2)
    const failed = form({ name: 'Glossary', kind: 'note' }, { error: en('specs.knowledge.errors.nameTaken') })
    expect(textOf(failed)).toContain('This name is taken here')
    expect(failed).toMatch(/<input[^>]*aria-invalid="true"/)
  })
})
