/**
 * A workflow as a picture (docs/agents/canvas.md): its steps as a tree, where each of them stands, what a key, a search and a size do in it,
 * and how a run went on it. It is computed from the package alone and knows no page and no language. What draws it is in `@nexgile/agent-picture/page`.
 */
export * from './arrange.ts'
export * from './beside.ts'
export * from './part.ts'
export * from './picture.ts'
export * from './run.ts'
export * from './size.ts'
export * from './view-model.ts'
