/**
 * SPC-16 step 2: the New spec form (name, type, flow, design level, description, repository) and the New project and
 * General settings fields: what is checked before sending, the bodies sent, and what the form shows.
 */
import { describe, expect, test } from 'bun:test'
import { NewSpecFields } from '../components/NewSpecDialog'
import { checkNewSpec, folderAskedFor, NEW_SPEC_DEFAULTS, newSpecBody, onlyRepository, SPEC_DESCRIPTION_MAX, SPEC_NAME_MAX } from '../new-spec-form'
import { checkProject, newProjectBody, PROJECT_DESCRIPTION_MAX, PROJECT_NAME_MAX, projectChanges, projectValues } from '../project-form'
import { en, project, render, textOf } from './fixtures'

const REPO = '00000000-0000-4000-8000-000000000701'

describe('checkNewSpec', () => {
  test('a name is required, on one line, at most the 200 characters that the server takes', () => {
    expect(checkNewSpec({ name: '   ', description: '' })).toEqual([{ field: 'name', key: 'specs.project.newSpec.nameRequired' }])
    expect(checkNewSpec({ name: 'x'.repeat(SPEC_NAME_MAX), description: '' })).toEqual([])
    expect(checkNewSpec({ name: 'x'.repeat(SPEC_NAME_MAX + 1), description: '' })).toEqual([{ field: 'name', key: 'specs.project.newSpec.nameTooLong', values: { max: 200 } }])
    expect(checkNewSpec({ name: 'a\nb', description: '' })[0]?.key).toBe('specs.project.newSpec.nameControl')
    expect(checkNewSpec({ name: 'a\u0007b', description: '' })[0]?.key).toBe('specs.project.newSpec.nameControl')
    // Surrounding spaces do not count; a name of symbols only passes here (the server answers invalid_name)
    expect(checkNewSpec({ name: `  ${'x'.repeat(SPEC_NAME_MAX)}  `, description: '' })).toEqual([])
    expect(checkNewSpec({ name: '!!!', description: '' })).toEqual([])
  })

  test('a description keeps line breaks and tabs, no other control characters, at most 10,000 characters', () => {
    expect(checkNewSpec({ name: 'x', description: 'line 1\n\tline 2\r\n' })).toEqual([])
    expect(checkNewSpec({ name: 'x', description: 'bell\u0007' })).toEqual([{ field: 'description', key: 'specs.project.newSpec.descriptionControl' }])
    expect(checkNewSpec({ name: 'x', description: 'y'.repeat(SPEC_DESCRIPTION_MAX + 1) })[0]?.values).toEqual({ max: 10_000 })
  })

  test('both fields at once', () => {
    expect(checkNewSpec({ name: '', description: '\u0000' }).map(f => f.field)).toEqual(['name', 'description'])
  })
})

test('the form starts with the project\'s only repository, and with none to choose from several', () => {
  expect(onlyRepository([{ id: REPO, removed: false }])).toBe(REPO)
  expect(onlyRepository([{ id: 'gone', removed: true }, { id: REPO, removed: false }])).toBe(REPO)
  expect(onlyRepository([{ id: REPO, removed: false }, { id: 'other', removed: false }])).toBeNull()
  expect(onlyRepository([{ id: REPO, removed: true }])).toBeNull()
  expect(onlyRepository([])).toBeNull()
})

describe('newSpecBody', () => {
  test('a feature sends its flow; Design-First also its design level', () => {
    expect(newSpecBody({ ...NEW_SPEC_DEFAULTS, name: ' Dark mode toggle ' })).toEqual({ name: 'Dark mode toggle', type: 'feature', flow: 'requirements-first', repositoryId: null })
    expect(newSpecBody({ ...NEW_SPEC_DEFAULTS, name: 'x', flow: 'design-first', designLevel: 'low-level' })).toEqual({ name: 'x', type: 'feature', flow: 'design-first', designLevel: 'low-level', repositoryId: null })
    expect(newSpecBody({ ...NEW_SPEC_DEFAULTS, name: 'x', flow: 'quick' })).toEqual({ name: 'x', type: 'feature', flow: 'quick', repositoryId: null })
  })

  test('a bug sends no flow (the server gives Bugfix); a description and a repository when given', () => {
    expect(newSpecBody({ ...NEW_SPEC_DEFAULTS, name: 'Login bug', type: 'bugfix', flow: 'design-first', description: '  Crash on submit  ', repositoryId: REPO })).toEqual({
      name: 'Login bug',
      type: 'bugfix',
      description: 'Crash on submit',
      repositoryId: REPO,
    })
  })
})

describe('folderAskedFor', () => {
  test('is the folder that the person came from, also while the folders are being read; none when it is gone', () => {
    const folders = [{ id: 'a' }, { id: 'b' }]
    expect([folderAskedFor('b', folders), folderAskedFor('b', null), folderAskedFor('c', folders), folderAskedFor('b', []), folderAskedFor(null, null), folderAskedFor(null, folders)]).toEqual(['b', 'b', null, null, null, null])
  })
})

describe('NewSpecFields', () => {
  test('a feature shows the type toggle and the flow picker (Requirements-First chosen)', () => {
    const html = render(<NewSpecFields values={NEW_SPEC_DEFAULTS} onChange={() => {}} repositories={[]} nameError={null} descriptionError={null} busy={false} />)
    const text = textOf(html)
    for (const words of [en('specs.project.newSpec.name'), en('specs.type.feature'), en('specs.type.bugfix'), en('specs.flow.requirementsFirst'), en('specs.flow.designFirst'), en('specs.flow.quick'), en('specs.project.newSpec.description')]) {
      expect(text).toContain(words)
    }
    expect(html).not.toContain('data-bugfix-flow')
  })

  test('a bug shows the Bugfix flow note instead of the picker', () => {
    const html = render(<NewSpecFields values={{ ...NEW_SPEC_DEFAULTS, type: 'bugfix' }} onChange={() => {}} repositories={[]} nameError={null} descriptionError={null} busy={false} />)
    expect(html).toContain('data-bugfix-flow')
    expect(textOf(html)).toContain('A bug spec starts with the bug, then the design and the tasks.')
    expect(textOf(html)).not.toContain(en('specs.flow.requirementsFirst'))
  })

  test('the connected repositories, after No repository; errors under their fields', () => {
    const html = render(
      <NewSpecFields
        values={{ ...NEW_SPEC_DEFAULTS, repositoryId: REPO }}
        onChange={() => {}}
        repositories={[{ id: REPO, fullName: 'acme-dev/hello-world', removed: false }]}
        nameError={en('specs.project.newSpec.nameRequired')}
        descriptionError={null}
        busy={false}
      />,
    )
    expect(textOf(html)).toContain('No repository')
    expect(html).toContain(`value="${REPO}" selected=""`)
    expect(html).toContain('acme-dev/hello-world')
    expect(html).toContain('aria-invalid="true"')
    expect(textOf(html)).toContain('Enter a name.')
  })

  test('busy: the fields are disabled', () => {
    const html = render(<NewSpecFields values={NEW_SPEC_DEFAULTS} onChange={() => {}} repositories={[]} nameError={null} descriptionError={null} busy />)
    expect(html).toMatch(/<input[^>]*name="name"[^>]*disabled=""/)
  })
})

describe('the project fields', () => {
  test('name, key and description are checked', () => {
    const fine = { name: 'Nexgile Checkout', key: 'NC', description: '', visibility: 'private' as const }
    expect(checkProject(fine)).toEqual([])
    expect(checkProject({ ...fine, name: ' ' })[0]).toEqual({ field: 'name', key: 'specs.project.form.nameRequired' })
    expect(checkProject({ ...fine, name: 'x'.repeat(PROJECT_NAME_MAX + 1) })[0]?.key).toBe('specs.project.form.nameTooLong')
    expect(checkProject({ ...fine, name: 'a\tb' })[0]?.key).toBe('specs.project.form.nameControl')
    expect(checkProject({ ...fine, key: '' })[0]).toEqual({ field: 'key', key: 'specs.project.form.keyRequired' })
    expect(checkProject({ ...fine, key: 'N1-' })[0]).toEqual({ field: 'key', key: 'specs.project.errors.invalidKey' })
    expect(checkProject({ ...fine, key: '' }, { checkKey: false })).toEqual([])
    expect(checkProject({ ...fine, key: 'TC' })).toEqual([{ field: 'key', key: 'specs.project.errors.keyOfTestCases', values: { key: 'TC' } }])
    // a project that has it from before keeps it, and gets no other letters of the app
    expect(checkProject({ ...fine, key: 'TC' }, { kept: 'TC' })).toEqual([])
    expect(checkProject({ ...fine, key: 'OP' }, { kept: 'TC' }).map((f) => f.key)).toEqual(['specs.project.errors.keyOfOpenPoints'])
    expect(checkProject({ ...fine, description: 'x'.repeat(PROJECT_DESCRIPTION_MAX + 1) })[0]?.values).toEqual({ max: 2000 })
    expect(checkProject({ ...fine, description: 'ok\n\tfine' })).toEqual([])
    expect(checkProject({ ...fine, description: '\u001b[31m' })[0]?.key).toBe('specs.project.form.descriptionControl')
  })

  test('the create body: trimmed name, empty description as null', () => {
    expect(newProjectBody({ name: '  Nexgile Checkout ', key: 'NC', description: '  ', visibility: 'organisation' })).toEqual({ name: 'Nexgile Checkout', key: 'NC', description: null, visibility: 'organisation' })
    expect(newProjectBody({ name: 'x', key: 'XY', description: ' About it ', visibility: 'private' }).description).toBe('About it')
  })

  test('General settings sends only what changed', () => {
    const p = project({ name: 'Specs demo', key: 'NEX', description: 'About', visibility: 'private' })
    const values = projectValues(p)
    expect(projectChanges(p, values)).toEqual({})
    expect(projectChanges(p, { ...values, name: ' Specs demo ' })).toEqual({})
    expect(projectChanges(p, { ...values, name: 'Renamed' })).toEqual({ name: 'Renamed' })
    expect(projectChanges(p, { ...values, key: 'NEW' })).toEqual({ key: 'NEW' })
    expect(projectChanges(p, { ...values, description: '' })).toEqual({ description: null })
    expect(projectChanges(p, { ...values, visibility: 'organisation' })).toEqual({ visibility: 'organisation' })
    // the names of a meeting are kept unless somebody says otherwise (KNW-4)
    expect(values.speakerNames).toBe(true)
    expect(projectChanges(p, { ...values, speakerNames: false })).toEqual({ speakerNames: false })
    const without = project({ speakerNames: false })
    expect([projectChanges(without, projectValues(without)), projectChanges(without, { ...projectValues(without), speakerNames: true })]).toEqual([{}, { speakerNames: true }])
    expect(projectChanges(project({ description: null }), { ...projectValues(project({ description: null })), description: 'New' })).toEqual({ description: 'New' })
  })
})
