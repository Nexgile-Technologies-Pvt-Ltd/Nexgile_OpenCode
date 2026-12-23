/** RPO-11: what an agent is told of a repository's submodules: every state has its reason, names are data, a long list is cut. */
import { describe, expect, test } from 'bun:test'
import { SUBMODULE_STATES, type Submodule } from '../git-pointers.ts'
import { submoduleRepository, SUBMODULES_NAMED, submodulesText } from '../submodule-text.ts'

const span = (text: string) => `<${text}>`
const at = (path: string, state: Submodule['state'], over: Partial<Submodule> = {}): Submodule => ({ path, repository: 'acme/core', host: null, state, ...over })

describe('submodulesText', () => {
  test('nothing for a repository without submodules', () => {
    expect(submodulesText([], span)).toBe('')
  })

  test('each state that is not read says why, and that the folder is not empty', () => {
    for (const state of SUBMODULE_STATES) {
      const text = submodulesText([at('libs/core', state)], span)
      if (state === 'read') expect(text).toBe('Submodules that are read: <libs/core> (<acme/core>). Their files belong to those repositories: name the repository, and the path in it, when you cite or link one.')
      else {
        expect(text).toStartWith('1 submodule is not read: <libs/core> (<acme/core>, ')
        expect(text).toContain('That folder is not empty in the product')
        expect(text.includes('An admin of the project connects')).toBe(state === 'not_connected')
      }
    }
  })

  test('one without a repository, one on another host, and more than are named', () => {
    expect(submodulesText([at('x', 'refused', { repository: null })], span)).toStartWith('1 submodule is not read: <x> (its address is none that is followed).')
    expect(submoduleRepository(at('x', 'other_host', { host: 'git.example.test' }))).toBe('git.example.test/acme/core')
    const many = Array.from({ length: SUBMODULES_NAMED + 5 }, (_, i) => at(`m/${i}`, 'not_connected'))
    const text = submodulesText(many, span)
    expect(text).toStartWith(`${SUBMODULES_NAMED + 5} submodules are not read: `)
    expect(text).toContain('<m/19> (<acme/core>, not connected to the project) and 5 more.')
    expect(text).not.toContain('<m/20>')
  })
})
