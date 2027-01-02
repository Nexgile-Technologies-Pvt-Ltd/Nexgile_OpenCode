/**
 * PRJ-07: the Environment form's rules (what Save sends, what each row says).
 */
import { describe, expect, it } from 'bun:test'
import {
  basePortProblem,
  bothEnvironments,
  canSaveEnvironment,
  environmentFormFromConfig,
  environmentInputFromForm,
  newVariableRow,
  sameEnvironment,
  variableRowProblem,
} from '../project-environment'

describe('Environment form', () => {
  it('round-trips the saved environment and drops empty rows', () => {
    const form = environmentFormFromConfig({ environment: { variables: [{ name: 'A', value: '1' }], runCommand: 'bun run dev', basePort: 3000, secretNames: ['T'] } })
    expect(form.variables.map(v => [v.name, v.value])).toEqual([['A', '1']])
    expect(form.basePort).toBe('3000')
    form.variables.push(newVariableRow())
    expect(environmentInputFromForm(form)).toEqual({ variables: [{ name: 'A', value: '1' }], runCommand: 'bun run dev', basePort: 3000 })
    expect(environmentInputFromForm(environmentFormFromConfig({}))).toEqual({})
  })

  it('says why a row can\'t be saved', () => {
    const a = newVariableRow('API', '1')
    const b = newVariableRow('api', '2')
    const rows = [a, b]
    expect(variableRowProblem(a, rows, [])).toBe('duplicate')
    expect(variableRowProblem(newVariableRow('TOKEN', 'x'), [], ['token'])).toBe('secret')
    expect(variableRowProblem(newVariableRow('PATH', 'x'), [], [])).toBe('reserved')
    expect(variableRowProblem(newVariableRow('', 'x'), [], [])).toBe('empty')
    expect(variableRowProblem(newVariableRow('', ''), [], [])).toBeNull()
    expect(canSaveEnvironment({ variables: rows, setupCommand: '', runCommand: '', basePort: '' }, [])).toBe(false)
    expect(canSaveEnvironment({ variables: [a], setupCommand: '', runCommand: '', basePort: '' }, [])).toBe(true)
  })

  it('checks the base port', () => {
    expect(basePortProblem('')).toBe(false)
    expect(basePortProblem('5173')).toBe(false)
    expect(basePortProblem('0')).toBe(true)
    expect(basePortProblem('abc')).toBe(true)
    expect(basePortProblem('70000')).toBe(true)
  })
})

describe('two people change the environment at the same time', () => {
  const form = (variables: Record<string, string>, more: object = {}) => environmentFormFromConfig({ environment: { variables: Object.entries(variables).map(([name, value]) => ({ name, value })), ...more } })
  const begun = form({ REGION: 'eu', LEVEL: '1' }, { runCommand: 'bun run dev' })

  it('each variable and command counts for itself', () => {
    const both = bothEnvironments(begun, form({ REGION: 'eu', LEVEL: '2', MINE: 'm' }, { runCommand: 'bun run dev' }), form({ REGION: 'us', THEIRS: 't', LEVEL: '1' }, { runCommand: 'bun run dev', basePort: 3000 }))!
    expect(environmentInputFromForm(both)).toEqual({
      variables: [{ name: 'REGION', value: 'us' }, { name: 'THEIRS', value: 't' }, { name: 'LEVEL', value: '2' }, { name: 'MINE', value: 'm' }],
      runCommand: 'bun run dev', basePort: 3000,
    })
    expect(both.stored).toMatchObject({ basePort: 3000 })
  })

  it('the same variable with two values, or one takes out what the other changes: a choice', () => {
    expect(bothEnvironments(begun, form({ REGION: 'a', LEVEL: '1' }), form({ REGION: 'b', LEVEL: '1' }))).toBeNull()
    expect(bothEnvironments(begun, form({ LEVEL: '1' }, { runCommand: 'bun run dev' }), form({ REGION: 'b', LEVEL: '1' }, { runCommand: 'bun run dev' }))).toBeNull()
  })

  it('a name that stands twice in the form is not thrown away on the way', () => {
    const twice = { ...begun, variables: [...begun.variables, newVariableRow('REGION', 'x')] }
    expect(bothEnvironments(begun, twice, form({ REGION: 'eu', LEVEL: '3' }, { runCommand: 'bun run dev' }))).toBeNull()
  })

  it('an empty row is no change', () => {
    expect(sameEnvironment(begun, { ...begun, variables: [...begun.variables, newVariableRow()] })).toBe(true)
  })
})
