/**
 * Reads the head of each policy of a `policies/<id>.cedar`: for whom it is, for which action, and whether it has conditions.
 *
 * That is enough to say "nothing here can ever allow this" without the Cedar engine, in a browser and in a test. What the conditions say
 * is not looked at, and whether a call is allowed is decided by Cedar alone (GTW-2).
 */

import { startOf } from '../cut/index.ts'

export interface Entity {
  /** The last word of its type: `Agent` for `Nexgile::Agent::"reader"`. */
  type: string
  id: string
}

/** What stands for `principal`, `action` or `resource`. `is` names a type. `one` and `in` name entities: `one` exactly this one. */
export type PolicyScope = { kind: 'any' } | { kind: 'is'; type: string; within?: Entity } | { kind: 'one'; entity: Entity } | { kind: 'in'; entities: Entity[] }

export interface PolicyHead {
  effect: 'permit' | 'forbid'
  principal: PolicyScope
  action: PolicyScope
  resource: PolicyScope
  /** It has `when` or `unless`, so it may say nothing about a call that its head fits. */
  hasConditions: boolean
  /** Where it begins in the text, without its annotations. */
  offset: number
  /** Behind its ";". */
  end: number
}

/** An entity with its place, so that a check can say that it does not exist. */
export interface NamedEntity extends Entity {
  offset: number
}

export type PolicyHeads = { ok: true; policies: PolicyHead[]; entities: NamedEntity[] } | { ok: false; offset: number; message: string }

type Token = { kind: 'word' | 'text' | 'sign'; value: string; offset: number }

const WORD = /[A-Za-z_][A-Za-z0-9_]*/y
const BLANK = /(?:\s|\/\/[^\n]*)+/y
const SIGN = /::|==|[^\s]/y

class Unreadable extends Error {
  readonly offset: number

  constructor(message: string, offset: number) {
    super(message)
    this.offset = offset
  }
}

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t', '\\': '\\', '0': '\0', "'": "'", '"': '"', '*': '*' }

/** The text between two quotation marks, from the first one on. */
function readText(text: string, start: number): { value: string; end: number } {
  let value = ''
  for (let at = start + 1; at < text.length; at++) {
    const char = text[at]!
    if (char === '"') return { value, end: at + 1 }
    if (char !== '\\') {
      value += char
      continue
    }
    const code = /^u\{([0-9a-fA-F]{1,6})\}|^x([0-7][0-9a-fA-F])/.exec(text.slice(at + 1, at + 11))
    if (code) {
      const number = parseInt(code[1] ?? code[2]!, 16)
      if (number > 0x10ffff) throw new Unreadable('There is no such character.', at)
      value += String.fromCodePoint(number)
      at += code[0].length
      continue
    }
    const plain = ESCAPES[text[at + 1] ?? '']
    if (plain === undefined) throw new Unreadable(`"\\${text[at + 1] ?? ''}" means nothing in a text.`, at)
    value += plain
    at++
  }
  throw new Unreadable('This text has no quotation mark at its end.', start)
}

function* tokensOf(text: string): Generator<Token> {
  let at = 0
  const next = (pattern: RegExp): string | null => {
    pattern.lastIndex = at
    return pattern.exec(text)?.[0] ?? null
  }
  for (;;) {
    at += next(BLANK)?.length ?? 0
    if (at >= text.length) return
    const offset = at
    if (text[at] === '"') {
      const { value, end } = readText(text, at)
      at = end
      yield { kind: 'text', value, offset }
      continue
    }
    const word = next(WORD)
    const value = word ?? next(SIGN)!
    at += value.length
    yield { kind: word === null ? 'sign' : 'word', value, offset }
  }
}

const said = (token: Token | undefined) => (token === undefined ? 'the file ends here' : `here stands ${JSON.stringify(token.value.length > 40 ? `${startOf(token.value, 37)}...` : token.value)}`)

class Reader {
  readonly entities: NamedEntity[] = []
  private readonly tokens: Token[]
  private at = 0

  private readonly text: string

  constructor(text: string) {
    this.text = text
    this.tokens = [...tokensOf(text)]
  }

  policies(): PolicyHead[] {
    const policies: PolicyHead[] = []
    while (this.at < this.tokens.length) policies.push(this.policy())
    return policies
  }

  private policy(): PolicyHead {
    while (this.takes('@')) {
      this.word('the name of an annotation')
      if (!this.takes('(')) continue
      if (this.tokens[this.at]?.kind === 'text') this.at++
      this.expect(')')
    }
    const { offset } = this.tokens[this.at] ?? { offset: this.text.length }
    const effect = this.word('"permit" or "forbid"')
    if (effect !== 'permit' && effect !== 'forbid') this.fail(this.at - 1, 'A policy begins with "permit" or "forbid"')
    this.expect('(')
    const principal = this.scope('principal')
    this.expect(',')
    const action = this.scope('action')
    this.expect(',')
    const resource = this.scope('resource')
    this.takes(',')
    this.expect(')')
    let hasConditions = false
    while (this.isWord('when') || this.isWord('unless')) {
      hasConditions = true
      this.at++
      this.group()
    }
    this.expect(';')
    return { effect, principal, action, resource, hasConditions, offset, end: this.tokens[this.at - 1]!.offset + 1 }
  }

  private scope(name: 'principal' | 'action' | 'resource'): PolicyScope {
    if (!this.isWord(name)) this.fail(this.at, `"${name}" has to stand here`)
    this.at++
    if (this.takes('==')) return { kind: 'one', entity: this.entity() }
    if (this.isWord('in')) {
      this.at++
      if (!this.takes('[')) return { kind: 'in', entities: [this.entity()] }
      const entities: Entity[] = []
      while (!this.takes(']')) {
        entities.push(this.entity())
        if (!this.takes(',')) {
          this.expect(']')
          break
        }
      }
      return { kind: 'in', entities }
    }
    if (name !== 'action' && this.isWord('is')) {
      this.at++
      const type = this.path().at(-1)!
      if (!this.isWord('in')) return { kind: 'is', type }
      this.at++
      return { kind: 'is', type, within: this.entity() }
    }
    return { kind: 'any' }
  }

  /** `Agent::"letter-reader"` */
  private entity(): Entity {
    const { offset } = this.tokens[this.at] ?? { offset: this.text.length }
    const path = this.path()
    const id = this.tokens[this.at]
    if (id?.kind !== 'text') this.fail(this.at, `The name of one ${path.at(-1)} stands in quotes: ${path.at(-1)}::"..."`)
    this.at++
    const entity = { type: path.at(-1)!, id: id!.value }
    this.entities.push({ ...entity, offset })
    return entity
  }

  private path(): string[] {
    const path = [this.word('the name of a type')]
    while (this.takes('::')) {
      if (this.tokens[this.at]?.kind === 'text') return path
      path.push(this.word('the name of a type'))
    }
    return path
  }

  /** Goes over `{ … }`, with everything inside. */
  private group(): void {
    this.expect('{')
    for (let depth = 1; depth > 0; this.at++) {
      const token = this.tokens[this.at]
      if (token === undefined) this.fail(this.at, 'This condition has no "}" at its end')
      if (token!.kind !== 'sign') continue
      if (token!.value === '{') depth++
      if (token!.value === '}') depth--
    }
  }

  private isWord(word: string): boolean {
    const token = this.tokens[this.at]
    return token?.kind === 'word' && token.value === word
  }
  private takes(sign: string): boolean {
    const token = this.tokens[this.at]
    if (token?.kind !== 'sign' || token.value !== sign) return false
    this.at++
    return true
  }
  private expect(sign: string): void {
    if (!this.takes(sign)) this.fail(this.at, `"${sign}" is missing`)
  }
  private word(what: string): string {
    const token = this.tokens[this.at]
    if (token?.kind !== 'word') this.fail(this.at, `${what[0]!.toUpperCase()}${what.slice(1)} has to stand here`)
    this.at++
    return token!.value
  }
  private fail(at: number, problem: string): never {
    throw new Unreadable(`${problem}, and ${said(this.tokens[at])}.`, this.tokens[at]?.offset ?? this.text.length)
  }
}

/** The heads of all policies in a file. It never throws. */
export function policyHeads(text: string): PolicyHeads {
  try {
    const reader = new Reader(text)
    return { ok: true, policies: reader.policies(), entities: reader.entities }
  } catch (error) {
    if (error instanceof Unreadable) return { ok: false, offset: error.offset, message: error.message }
    throw error
  }
}

/** The place of a word or a text in quotes, as `amount` in `context.input.amount`. Of a readable policy, and -1 when it is not there. */
export function wordIn(policy: string, word: string): number {
  for (const { kind, value, offset } of tokensOf(policy)) if (kind !== 'sign' && value === word) return offset
  return -1
}

/** The roles that a readable policy names, in its head and in its conditions. */
export function rolesIn(policy: string): string[] {
  const tokens = [...tokensOf(policy)]
  return tokens.flatMap(({ kind, value }, at) => (kind === 'text' && tokens[at - 1]?.value === '::' && tokens[at - 2]?.kind === 'word' && tokens[at - 2]!.value === 'Role' ? [value] : []))
}

/** Somebody whom a policy can be about. Only a person has roles, and `id: null` is whoever has them. */
export interface PolicyPrincipal {
  type: string
  id: string | null
  roles?: readonly string[]
}

const fits = (scope: PolicyScope, entity: PolicyPrincipal): boolean => {
  const isSame = (other: Entity) => other.type === entity.type && other.id === entity.id
  const isIn = (other: Entity) => isSame(other) || (other.type === 'Role' && entity.roles?.includes(other.id) === true)
  switch (scope.kind) {
    case 'any': return true
    // everything is "in" itself. A person is in their roles; an agent and a workflow are in no group (GTW-2)
    case 'is': return scope.type === entity.type && (scope.within === undefined || isIn(scope.within))
    case 'one': return isSame(scope.entity)
    case 'in': return scope.entities.some(isIn)
  }
}

export interface PolicyVerdict {
  /** No policy allows it, whatever the input is. */
  isRefused: boolean
  /** Its place in the list that was given, when a `forbid` without a condition refuses it. */
  forbiddenBy: number | null
}

/** Whether a policy can be about this action or read. */
export const isAboutAction = (head: PolicyHead, tool: string): boolean => fits(head.action, { type: 'Action', id: tool })

/** Whether these policies can ever allow this one to call this tool. */
export function canEverAllow(policies: readonly PolicyHead[], principal: PolicyPrincipal, tool: string): PolicyVerdict {
  const isAbout = (head: PolicyHead) => fits(head.principal, principal) && isAboutAction(head, tool)
  const forbiddenBy = policies.findIndex((head) => head.effect === 'forbid' && !head.hasConditions && head.resource.kind === 'any' && isAbout(head))
  return { isRefused: forbiddenBy >= 0 || !policies.some((head) => head.effect === 'permit' && isAbout(head)), forbiddenBy: forbiddenBy >= 0 ? forbiddenBy : null }
}
