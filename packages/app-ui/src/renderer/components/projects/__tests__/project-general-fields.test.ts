/**
 * The General settings form against a reload of the project: a field the person changed keeps their
 * text, also when the reload is their own Save's and reaches the page after they emptied the field
 * again (the end-to-end test's runner saw Description and Goal come back, and saved again, while the
 * emptied Folder stayed empty).
 */
import { describe, expect, test } from 'bun:test'
import { fieldsAfterSave, reloadedFields, savedFields, savePatch, type GeneralFields } from '../project-general-fields'

const loaded: GeneralFields = { name: 'Shop', description: '', workingDirectory: '~/Shop', goal: '', color: '', icon: '' }

describe('the General settings fields', () => {
  test('a field emptied before its Save\'s own reload arrives stays empty, and the next Save clears it', () => {
    // The person fills Description and Goal and saves
    const filled = { ...loaded, description: 'Store front', goal: 'Ship by June' }
    const patch = savePatch(filled, 'Shop')
    const shown = savedFields(patch)
    // They empty all three before that save's reload reaches the page
    const emptied = { ...filled, description: '', goal: '', workingDirectory: '' }
    const reload = { ...loaded, description: 'Store front', goal: 'Ship by June' }
    const form = reloadedFields(emptied, shown, reload)
    expect(form).toMatchObject({ description: '', goal: '', workingDirectory: '' })
    expect(savePatch(form, 'Shop')).toMatchObject({ description: null, goal: null, workingDirectory: null })

    // Measured against what was loaded before the save, the reload would bring Description and Goal back
    expect(reloadedFields(emptied, loaded, reload)).toMatchObject({ description: 'Store front', goal: 'Ship by June', workingDirectory: '' })
  })

  test('a reload refreshes the fields still as saved and keeps those changed since', () => {
    const edit = { ...loaded, description: 'Store front', workingDirectory: '/home/me/Shop' }
    const shown = savedFields(savePatch(edit, 'Shop'))
    // The app stores the folder under ~; the reload shows it so. Someone else renamed the workstream.
    const reload = { ...loaded, name: 'Shop 2', description: 'Store front', workingDirectory: '~/Shop' }
    expect(reloadedFields(edit, shown, reload)).toEqual(reload)
    expect(reloadedFields({ ...edit, goal: 'June' }, shown, reload)).toEqual({ ...reload, goal: 'June' })
  })

  test('an emptied name shows the name that was kept as soon as Save is pressed; a typed one stays as typed', () => {
    const emptied = { ...loaded, name: '  ', goal: 'June' }
    expect(fieldsAfterSave(emptied, savedFields(savePatch(emptied, 'Shop')))).toEqual({ ...loaded, name: 'Shop', goal: 'June' })
    const renamed = { ...loaded, name: ' Shop 2 ' }
    expect(fieldsAfterSave(renamed, savedFields(savePatch(renamed, 'Shop')))).toBe(renamed)
  })

  test('Save sends null for an emptied field, and the current name for an emptied name', () => {
    const patch = savePatch({ name: '  ', description: ' ', workingDirectory: '', goal: ' Ship ', color: '', icon: '' }, 'Shop')
    expect(patch).toEqual({ name: 'Shop', description: null, goal: 'Ship', workingDirectory: null, color: null, icon: null })
    expect(savedFields(patch)).toEqual({ name: 'Shop', description: '', goal: 'Ship', workingDirectory: '', color: '', icon: '' })
  })
})
