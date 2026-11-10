/**
 * PRJ-07: the Environment form's rules (what Save sends, what each row says).
 */
import { describe, expect, it } from 'bun:test'
import {
  basePortProblem,
  canSaveEnvironment,
  environmentFormFromConfig,
  environmentInputFromForm,
  newVariableRow,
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
