/**
 * No way around the gateway (GTW-1): nothing else in the Runtime calls a business system. The import rule of
 * scripts/ci/agent-packages-scope.ts says who may load a connector. This one asks the type checker who calls one, because an
 * object that was made elsewhere needs no import.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { isTest, posixPath } from '../ci/agent-packages-scope'

const ROOT = join(import.meta.dir, '../..')
const RUNTIME = 'packages/agent-runtime/src'

/** Which methods lead to a business system, by the interface that declares them, and the files that may call them. */
const WAYS: Record<string, Array<{ methods: string[]; by: string[] }>> = {
  ToolConnector: [{ methods: ['read', 'write', 'document'], by: [`${RUNTIME}/gateway/systems.ts`] }],
  Systems: [
    { methods: ['read', 'write', 'look', 'document'], by: [`${RUNTIME}/gateway/gateway.ts`, `${RUNTIME}/gateway/systems.ts`] },
    // No run stands behind the check of a ready connection (RDY-3), so of-check.ts asks before each call what the gateway asks for a run
    // and of-proof.ts before each question to a database, an index, a model or a service that looks at texts (RDY-4),
    // and of-documents.ts before each question whether the source has a record that a document names, with the rights of the person whose list it is (USE-11). Only reads
    { methods: ['ofCheck'], by: [`${RUNTIME}/gateway/of-check.ts`, `${RUNTIME}/gateway/of-proof.ts`, `${RUNTIME}/gateway/of-documents.ts`] },
  ],
  Gateway: [{ methods: ['forCheck'], by: [`${RUNTIME}/connection-checks/checker.ts`] }, { methods: ['forProof'], by: [`${RUNTIME}/connection-proofs/prover.ts`] }],
  // What the gateway hands to the ledger, to repeat a call or to look
  AttemptTools: [{ methods: ['call', 'look'], by: [`${RUNTIME}/ledger/resolve.ts`, `${RUNTIME}/gateway/gateway.ts`] }],
  ConnectorSource: [{ methods: ['of'], by: [`${RUNTIME}/gateway/systems.ts`, `${RUNTIME}/gateway/of-proof.ts`, `${RUNTIME}/gateway/of-documents.ts`] }, { methods: ['ofCheck'], by: [`${RUNTIME}/gateway/of-check.ts`] }],
  // A statement that changes a database: the check of a database makes and takes away a schema of its own (RDY-4), with a login that no agent has
  Session: [{ methods: ['change'], by: [`${RUNTIME}/connectors/sql/proof/place.ts`] }],
}

const METHODS = new Set(Object.values(WAYS).flatMap((ways) => ways.flatMap(({ methods }) => methods)))
/** A name in the code that is none of the methods leads to none of them, so the type checker need not work out what stands before it. It takes gigabytes for all. */
const mayLead = (name: ts.Node): boolean => !(ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) || METHODS.has(name.text)

/** The interface or class that declares a method, with everything that a class says it implements. */
function ownersOf(declaration: ts.Declaration): string[] {
  const parent = declaration.parent
  if (!(ts.isInterfaceDeclaration(parent) || ts.isClassLike(parent))) return []
  const bases = (parent.heritageClauses ?? []).flatMap((clause) => clause.types.map((type) => type.expression.getText()))
  return [...(parent.name ? [parent.name.text] : []), ...bases]
}

/** `file:line Interface.method` for each place that calls or hands out one of the methods. */
function callsOf(files: string[], options: ts.CompilerOptions, host?: ts.CompilerHost): string[] {
  const program = ts.createProgram(files, options, host)
  const checker = program.getTypeChecker()
  const found: string[] = []
  // the compiler writes `/` between the folders on every system
  const asked = new Set(files.map(posixPath))
  for (const source of program.getSourceFiles()) {
    const path = posixPath(relative(ROOT, source.fileName))
    if (!asked.has(source.fileName) || isTest(path) || path.startsWith(`${RUNTIME}/testing/`)) continue
    const visit = (node: ts.Node): void => {
      const name = ts.isPropertyAccessExpression(node) ? node.name : ts.isElementAccessExpression(node) ? node.argumentExpression : ts.isBindingElement(node) ? (node.propertyName ?? node.name) : null
      if (name && (ts.isElementAccessExpression(node) && ts.isIdentifier(name) || mayLead(name))) {
        const symbols = symbolsOf(checker, node, name)
        for (const declaration of symbols.flatMap((symbol) => symbol.declarations ?? []))
          for (const owner of ownersOf(declaration)) {
            const method = declaration && 'name' in declaration ? (declaration as ts.MethodDeclaration).name.getText() : ''
            if (Object.hasOwn(WAYS, owner) && WAYS[owner]!.some(({ methods }) => methods.includes(method))) found.push(`${path}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${owner}.${method}`)
          }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return [...new Set(found)]
}

function symbolsOf(checker: ts.TypeChecker, node: ts.Node, name: ts.Node): ts.Symbol[] {
  if (ts.isPropertyAccessExpression(node)) return [checker.getSymbolAtLocation(name)].filter((symbol) => symbol !== undefined)
  const object = ts.isElementAccessExpression(node) ? checker.getTypeAtLocation(node.expression) : checker.getTypeAtLocation(node.parent)
  // `connector[way]` can be each of the names that the type allows; with any text it can be all of them
  const type = checker.getTypeAtLocation(name)
  const names = ts.isBindingElement(node) ? [name.getText()] : type.isUnion() ? type.types.flatMap((one) => (one.isStringLiteral() ? [one.value] : [])) : type.isStringLiteral() ? [type.value] : object.getProperties().map(({ name: each }) => each)
  return names.map((one) => object.getProperty(one)).filter((symbol) => symbol !== undefined)
}

/** Not in the name of an agent or a run: each has its reason here. Never a write. */
const OTHERS: Record<string, string> = {
  'packages/agent-runtime/src/knowledge/desk.ts ToolConnector.read': 'in the Console, the owner of a document looks for it and reads it before they approve it for decisions (KDL-5): in their own name, with their own account, and in no run',
  'packages/agent-runtime/src/knowledge/desk.ts ToolConnector.document': 'the same',
  'apps/agent-runtime/src/try-read.ts ToolConnector.read': 'a command with which somebody tries a connection with their own password, without a Runtime and before an agent has it',
  'apps/agent-runtime/src/package-tests/room.ts ToolConnector.read': 'the tests of a package look at how a system for tests ended (EVL-1): in the name of the test and not of its run, whose rights and observations would hide what is true',
  'apps/agent-runtime/src/package-tests/stored-files.ts ToolConnector.read': 'a connector itself, which only the gateway calls (FIL-5): in the tests of a package its files stand in place of those of the server, and a search for documents goes on to the connector of the made-up ones',
  'apps/agent-runtime/src/package-tests/repositories.ts ToolConnector.read': 'a connector itself, which only the gateway calls (TOL-5): in the tests of a package it adds what the test lets go wrong, and goes on to the connector that it stands around',
  'apps/agent-runtime/src/package-tests/repositories.ts ToolConnector.write': 'the same one',
  'packages/agent-runtime/src/connectors/own-documents/connector.ts ToolConnector.read': 'a connector itself, which only the gateway calls (GRD-3): it leaves out the documents whose class of information this work may not have, and goes on to the connector of the others',
  'packages/agent-runtime/src/connectors/own-documents/connector.ts ToolConnector.document': 'the same one',
  'packages/agent-runtime/src/connectors/knowledge/connector.ts ToolConnector.read': 'the same for the documents of a knowledge base: the connector goes on to itself, and the database shows it no document of such a class',
  'packages/agent-runtime/src/connectors/knowledge/connector.ts ToolConnector.document': 'the same one',
  'packages/agent-runtime/src/ontology-checks/calls.ts Systems.read': 'the command check-map: does the system answer as a draft of the business map says? With the password of the person who starts it, before anybody has approved the draft',
  'packages/agent-runtime/src/ontology-checks/calls.ts Systems.look': 'the same command: the check of an action is a read. It never calls the action',
}

const allowed = (call: string): boolean => {
  const [place, way] = call.split(' ') as [string, string]
  if (Object.hasOwn(OTHERS, `${place.slice(0, place.lastIndexOf(':'))} ${way}`)) return true
  const [owner, method] = way.split('.') as [string, string]
  return WAYS[owner]!.some(({ methods, by }) => methods.includes(method) && by.includes(place.slice(0, place.lastIndexOf(':'))))
}

describe('no way around the gateway', () => {
  test('only the gateway calls a connector', () => {
    const files = ['packages/agent-runtime/src', 'apps/agent-runtime/src'].flatMap((folder) => [...new Bun.Glob('**/*.ts').scanSync({ cwd: join(ROOT, folder), absolute: true })]).filter((path) => !isTest(posixPath(relative(ROOT, path))))
    const config = ts.getParsedCommandLineOfConfigFile(join(ROOT, 'packages/agent-runtime/tsconfig.json'), { noEmit: true }, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} })!
    const calls = callsOf(files, config.options)
    expect(calls.filter((call) => !allowed(call))).toEqual([])
    // and it found the calls that are there
    for (const way of ['ToolConnector.read', 'ToolConnector.write', 'ToolConnector.document', 'Systems.write', 'Systems.document', 'Systems.ofCheck', 'Gateway.forCheck', 'Gateway.forProof', 'AttemptTools.call', 'ConnectorSource.of', 'ConnectorSource.ofCheck', 'Session.change']) expect(calls.some((call) => call.endsWith(` ${way}`))).toBe(true)
    // TypeScript reads the whole Runtime for it: a third of a minute on a quiet machine, more beside other work
  }, 180_000)

  test('only the check of a database reads with a login that may write', () => {
    const files = ['packages/agent-runtime/src', 'apps/agent-runtime/src'].flatMap((folder) => [...new Bun.Glob('**/*.ts').scanSync({ cwd: join(ROOT, folder), absolute: true })].map((path) => posixPath(relative(ROOT, path))))
    const saying = files.filter((path) => !isTest(path) && /isForCheck: true/.test(readFileSync(join(ROOT, path), 'utf8')))
    expect(saying).toEqual([`${RUNTIME}/connectors/sql/proof/connected.ts`])
  })

  test('it finds a call by a name, by a variable, by taking the method out, and on a class that is a connector', () => {
    const file = join(ROOT, RUNTIME, 'agent-step/made-up.ts')
    const text = `
      interface ToolConnector { kind: string; read(call: object): void; write(call: object): void }
      class Http implements ToolConnector { kind = 'http'; read(call: object) {} write(call: object) {} }
      export function a(connector: ToolConnector) { connector.write({}) }
      export function b(connector: ToolConnector, way: 'read' | 'write') { connector[way]({}) }
      export function c(connector: ToolConnector) { const { write } = connector; write({}) }
      export function d() { new Http().write({}) }
      export function e(connector: ToolConnector) { return connector.kind }
    `
    const host = ts.createCompilerHost({})
    const known = host.getSourceFile.bind(host)
    host.getSourceFile = (name, version) => (name === posixPath(file) ? ts.createSourceFile(name, text, version, true) : known(name, version))
    const calls = callsOf([file], { strict: true, target: ts.ScriptTarget.ES2022, types: [] }, host)
    const line = (n: number, method: string) => `${RUNTIME}/agent-step/made-up.ts:${n} ToolConnector.${method}`
    expect(calls).toEqual([line(4, 'write'), line(5, 'read'), line(5, 'write'), line(6, 'write'), line(7, 'write')])
    expect(calls.filter(allowed)).toEqual([])
  }, 60_000)

  test('the only place that names a connector by itself is the one that may', () => {
    expect(readFileSync(join(ROOT, WAYS.ToolConnector![0]!.by[0]!), 'utf8')).toContain('connector[way]')
  })
})
