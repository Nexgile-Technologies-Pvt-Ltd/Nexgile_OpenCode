/** The commands that open a card in the app (`/context`, `/memory`, `/goal`, `/import`, `/migrate-to-skills`, `/spec`, `/btw`), in words. */
import { SPEC_AGENT_ID, BUGFIX_AGENT_ID, QUICK_SPEC_AGENT_ID } from '@nexgile/shared/agents'
import { IMPORT_TOOL_LABELS, IMPORT_TOOLS, matchSpecName, SPEC_COMMAND_USAGE, SPEC_SUBCOMMANDS, type EditorCommand } from '@nexgile/shared/slash-commands/editor-commands'
import type { BtwExchange, ContextUsageReport, EditorCommandRequest, EditorCommandResult, ImportApplyResult, MigrateApplyResult, SessionEvent } from '@nexgile/shared/protocol'
import type { MemoryEntry } from '@nexgile/shared/memory'
import { analyzeRequirements, buildAnalyzeRequirementsPrompt } from '@nexgile/shared/specs/analyze'
import { parseTasksMd, selectRunnableTasks, taskLabel } from '@nexgile/shared/specs/tasks-md'
import { markdown } from '../screen/markdown'
import { clean, wrap, type Line } from '../screen/text'
import { t } from '../words'
import type { Option } from './dialog'
import type { Talk } from './talk'

const QUIET = { tone: 'quiet' } as const
const BOLD = { bold: true } as const

type Of<Id extends EditorCommand['id']> = Extract<EditorCommand, { id: Id }>

async function ask<K extends EditorCommandRequest['kind']>(talk: Talk, request: Extract<EditorCommandRequest, { kind: K }>): Promise<EditorCommandResult<K>> {
  const chat = await talk.ensureChat()
  return await chat.command({ type: 'editorCommand', request }) as EditorCommandResult<K>
}

export function runAppCommand(talk: Talk, command: EditorCommand): unknown {
  switch (command.id) {
    case 'context': return context(talk)
    case 'memory': return memory(talk, command)
    case 'goal': return goal(talk, command)
    case 'import': return importFrom(talk, command)
    case 'migrate-to-skills': return migrate(talk, command)
    case 'spec': return spec(talk, command)
    case 'btw': return aside(talk, command.question)
  }
}

export const tokens = (count: number): string => (count >= 1_000_000 ? `${(count / 1_000_000).toFixed(1)}M` : count >= 1_000 ? `${(count / 1_000).toFixed(1)}k` : String(count))

export function contextLines(data: ContextUsageReport, cells: number): Line[] {
  if (data.usedTokens === null && data.messageCount === 0) return wrap([{ text: t('editorCommands.context.unknown') }], cells)
  const total = data.limitTokens ?? data.categories.reduce((sum, one) => sum + one.tokens, 0)
  const summary = data.usedTokens === null ? t('editorCommands.context.unknown')
    : data.limitTokens ? t('editorCommands.context.summary', { used: tokens(data.usedTokens), limit: tokens(data.limitTokens), percent: Math.round((data.usedTokens / data.limitTokens) * 100) })
      : t('editorCommands.context.summaryNoLimit', { used: tokens(data.usedTokens) })
  const names = data.categories.map((one) => t(`editorCommands.context.category.${one.id}`))
  const left = Math.max(...names.map((name) => name.length)) + 2
  const bar = Math.max(4, Math.min(30, cells - left - 16))
  return [
    ...wrap([{ text: summary, style: BOLD }], cells),
    ...data.categories.map((one, i): Line => {
      const share = total > 0 ? one.tokens / total : 0
      return [{ text: `  ${names[i]!.padEnd(left)}` }, { text: `${tokens(one.tokens).padStart(7)} ` }, { text: '█'.repeat(Math.round(share * bar)).padEnd(bar, '·'), style: { tone: one.id === 'free' ? 'quiet' : 'accent' } }, { text: ` ${Math.round(share * 100)}%`, style: QUIET }]
    }),
    ...wrap([{ text: `${t('editorCommands.context.estimateNote', { count: data.messageCount })}${data.compacted ? ` ${t('editorCommands.context.compactedNote')}` : ''} /compact makes room.`, style: QUIET }], cells),
  ]
}

async function context(talk: Talk): Promise<void> {
  const data = await ask(talk, { kind: 'contextUsage' })
  talk.card((cells) => contextLines(data, cells))
}

async function memory(talk: Talk, command: Of<'memory'>): Promise<void> {
  // Settings are pages of the app; here the ways to use the command stand in their place
  if (!('name' in command)) {
    talk.card((cells) => (['show', 'name', 'edit', 'forget'] as const).flatMap((key) => [[{ text: t(`editorCommands.memory.help.${key}.usage`), style: { tone: 'accent' as const } }], ...wrap([{ text: t(`editorCommands.memory.help.${key}.text`), style: QUIET }], cells, [{ text: '  ' }])]))
    return
  }
  const overview = await talk.api.getMemoryOverview(talk.workspaceId)
  const rows: Array<{ entry: MemoryEntry; where: string; path: string; projectId?: string }> = [
    ...overview.global.entries.map((entry) => ({ entry, where: t('editorCommands.memory.account'), path: overview.global.path })),
    ...overview.projects.flatMap((project) => project.entries.map((entry) => ({ entry, where: project.projectName, path: project.memoryPath, projectId: project.projectId }))),
  ]
  const wanted = command.name.toLowerCase()
  const found = rows.filter(({ entry, where }) => `${entry.title} ${entry.content} ${entry.field ?? ''} ${where}`.toLowerCase().includes(wanted))
  const title = command.action === 'forget' ? t('editorCommands.memory.forgetIntro', { name: clean(command.name) }) : command.name ? t('editorCommands.memory.matching', { name: clean(command.name), count: found.length }) : t('editorCommands.memory.all', { count: found.length })
  if (!found.length) return talk.say(t('editorCommands.memory.none'))
  const words = (entry: MemoryEntry) => clean(entry.content || entry.title)
  if (command.action !== 'forget') {
    talk.card((cells) => [
      ...wrap([{ text: title, style: BOLD }], cells),
      ...found.flatMap(({ entry, where, path }) => [
        ...wrap([{ text: words(entry) }, { text: `  ${t(`settings.memory.types.${entry.type}`)} · ${clean(where)}${command.action === 'edit' ? ` · ${path}` : ''}`, style: QUIET }], cells, [{ text: '• ', style: { tone: 'accent' } }], [{ text: '  ' }]),
      ]),
      ...(command.action === 'edit' ? wrap([{ text: 'Change it in the file that is named here.', style: QUIET }], cells) : []),
    ])
    return
  }
  talk.show({
    id: 'forget',
    body: (cells) => wrap([{ text: title, style: BOLD }], cells),
    options: found.map(({ entry, where }) => ({ label: words(entry).split('\n')[0]!, detail: clean(where), run: () => {} })),
    several: {
      ticked: found.length === 1 ? [0] : [],
      done: async (ticked) => {
        talk.show(null)
        for (const i of ticked) {
          const { entry, projectId } = found[i]!
          await talk.api.deleteMemoryEntry(talk.workspaceId, { scope: entry.scope, id: entry.id, ...(projectId ? { projectId } : {}) })
        }
        talk.say(ticked.length ? t('editorCommands.memory.forgotten') : 'Nothing was forgotten.')
      },
    },
    cancel: () => talk.show(null),
  })
}

async function goal(talk: Talk, command: Of<'goal'>): Promise<void> {
  const data = command.action === 'set' ? await ask(talk, { kind: 'goalSet', condition: command.condition }) : command.action === 'clear' ? await ask(talk, { kind: 'goalClear' }) : await ask(talk, { kind: 'goalGet' })
  if (!data) return talk.say(command.action === 'clear' ? t('editorCommands.goal.cleared') : t('editorCommands.goal.none'))
  talk.card((cells) => [
    ...wrap([{ text: clean(data.condition), style: BOLD }], cells),
    ...wrap([{ text: [t(`editorCommands.goal.status.${data.status}`), data.attempts > 0 ? t('editorCommands.goal.attempts', { count: data.attempts }) : '', t('editorCommands.goal.turnsChecked', { count: data.evaluations ?? 0 })].filter(Boolean).join(' · '), style: QUIET }], cells),
    ...(data.lastReason ? wrap([{ text: t('editorCommands.goal.lastCheck', { reason: clean(data.lastReason) }) }], cells) : []),
  ])
}

const inside = (path: string, root: string): string => clean(path.startsWith(root) ? path.slice(root.length).replace(/^[\\/]/, '') : path)

/** A plan whose rows can be ticked; only those are written. */
function plan(talk: Talk, { id, title, notes, rows, isDry, write }: { id: string; title: string; notes: string[]; rows: Array<{ id: string; option: Option; isTicked: boolean; mayTick: boolean }>; isDry: boolean; write(ids: string[]): Promise<ImportApplyResult | MigrateApplyResult> }): void {
  const head = (cells: number): Line[] => [[{ text: title, style: BOLD }], ...notes.flatMap((note) => wrap([{ text: note, style: QUIET }], cells))]
  const open = rows.filter((row) => row.mayTick)
  if (isDry || !open.length) {
    talk.card((cells) => [...head(cells), ...rows.flatMap(({ option }) => wrap([{ text: option.label }, { text: `  ${option.detail ?? ''}`, style: QUIET }], cells, [{ text: '• ', style: { tone: 'accent' } }], [{ text: '  ' }]))])
    return
  }
  talk.show({
    id,
    body: head,
    options: open.map((row) => row.option),
    several: {
      ticked: open.flatMap((row, i) => (row.isTicked ? [i] : [])),
      done: async (ticked) => {
        talk.show(null)
        if (!ticked.length) return talk.say('Nothing was written.')
        const result = await write(ticked.map((i) => open[i]!.id))
        talk.card((cells) => [
          [{ text: t('editorCommands.plan.written', { count: result.written.length }) }],
          ...('removed' in result && result.removed.length ? [[{ text: t('editorCommands.migrate.removed', { count: result.removed.length }), style: QUIET }]] : []),
          ...('madeManual' in result && result.madeManual.length ? [[{ text: t('editorCommands.migrate.madeManual', { count: result.madeManual.length }), style: QUIET }]] : []),
          ...result.errors.flatMap((error) => wrap([{ text: clean(`${error.id}: ${error.error}`), style: { tone: 'bad' } }], cells)),
        ])
      },
    },
    cancel: () => talk.show(null),
  })
}

async function importFrom(talk: Talk, command: Of<'import'>): Promise<void> {
  if (command.unknown.length) throw new Error(t('editorCommands.import.unknownArgs', { args: clean(command.unknown.join(' ')), tools: IMPORT_TOOLS.join(', ') }))
  const request = { tools: command.tools, ...(command.user ? { user: true } : {}) }
  const data = await ask(talk, { kind: 'importPlan', ...request })
  if (!data.items.length) return talk.say(t(command.user ? 'editorCommands.import.nothingUser' : 'editorCommands.import.nothing'))
  plan(talk, {
    id: 'import',
    title: t('editorCommands.import.title'),
    notes: [command.dryRun ? t('editorCommands.plan.dryRun') : '', command.user ? t('editorCommands.import.user') : t('editorCommands.import.folder', { folder: data.projectRoot }), data.untrusted ? t('editorCommands.import.untrusted') : ''].filter(Boolean),
    isDry: command.dryRun,
    rows: data.items.map((item) => ({
      id: item.id,
      isTicked: item.selected,
      mayTick: item.status !== 'same' && item.status !== 'unsupported',
      option: {
        label: clean(`${t(`editorCommands.import.kind.${item.kind}`)}: ${item.name}`),
        detail: [IMPORT_TOOL_LABELS[item.tool], t(`editorCommands.plan.status.${item.status}`), item.target ? `${inside(item.source, data.projectRoot)} → ${inside(item.target, data.projectRoot)}` : inside(item.source, data.projectRoot), item.note ? clean(t(`editorCommands.import.notes.${item.note.key}`, item.note.params)) : ''].filter(Boolean).join(' · '),
        run: () => {},
      },
    })),
    write: (itemIds) => ask(talk, { kind: 'importApply', ...request, itemIds }),
  })
}

async function migrate(talk: Talk, command: Of<'migrate-to-skills'>): Promise<void> {
  if (command.unknown.length) throw new Error(t('editorCommands.migrate.unknownArgs', { args: clean(command.unknown.join(' ')) }))
  const request = { includeGlob: command.includeGlob, removeOriginals: command.removeOriginals }
  const data = await ask(talk, { kind: 'migratePlan', ...request })
  if (!data.items.length) return talk.say(t(data.noProjectFolder ? 'editorCommands.migrate.noFolder' : 'editorCommands.migrate.nothing'))
  plan(talk, {
    id: 'migrate',
    title: t('editorCommands.migrate.title'),
    notes: [command.dryRun ? t('editorCommands.plan.dryRun') : '', data.untrusted ? t('editorCommands.migrate.untrusted') : '', command.removeOriginals && !command.dryRun ? t('editorCommands.migrate.removeNote') : ''].filter(Boolean),
    isDry: command.dryRun,
    rows: data.items.map((item) => ({
      id: item.id,
      isTicked: item.selected,
      mayTick: item.status === 'new',
      option: { label: clean(`${t(`editorCommands.migrate.kind.${item.kind}`)}: ${item.name}`), detail: [t(`editorCommands.migrate.status.${item.status}`), `${clean(item.relativePath)} → ${inside(item.target, data.projectRoot)}`].join(' · '), run: () => {} },
    })),
    write: (itemIds) => ask(talk, { kind: 'migrateApply', ...request, itemIds }),
  })
}

async function spec(talk: Talk, command: Of<'spec'>): Promise<void> {
  const { workspaceId, folder } = talk
  if (!command.subcommand) {
    talk.card((cells) => [...wrap([{ text: t('editorCommands.spec.usage') }], cells), ...SPEC_SUBCOMMANDS.flatMap((sub) => [...wrap([{ text: SPEC_COMMAND_USAGE[sub], style: { tone: 'accent' } }], cells), ...wrap([{ text: t(`editorCommands.spec.sub.${sub}`), style: QUIET }], cells, [{ text: '  ' }])])])
    return
  }
  if (command.subcommand === 'new') {
    if (!command.name) throw new Error(SPEC_COMMAND_USAGE.new)
    const type = command.variant === 'bugfix' ? 'bugfix' : 'feature'
    const flow = command.variant === 'quick' || command.variant === 'design-first' ? command.variant : 'requirements-first'
    const made = await talk.api.createSpec(workspaceId, { name: command.name, type, ...(command.description ? { description: command.description } : {}), ...(type === 'feature' ? { flow, ...(flow === 'design-first' ? { designLevel: 'high-level' as const } : {}) } : {}), workingDirectory: folder })
    const asked = { mention: `[spec:${made.name}]`, request: (command.description ?? command.name).replace(/[.。\s]+$/, '') }
    // The Spec agent writes it with the person, in a chat of its own
    talk.startAnew()
    const session = await talk.api.createSession(workspaceId, { agentId: type === 'bugfix' ? BUGFIX_AGENT_ID : flow === 'quick' ? QUICK_SPEC_AGENT_ID : SPEC_AGENT_ID, workingDirectory: folder })
    await talk.open(session.id)
    return talk.send(type === 'bugfix' ? t('specs.prompt.writeBugfix', asked) : flow === 'quick' ? t('specs.prompt.writeQuick', asked) : flow === 'design-first' ? t('specs.prompt.writeFeatureDesignFirst', { ...asked, level: t('specs.designLevel.highLevel') }) : t('specs.prompt.writeFeature', asked))
  }
  const names = (await talk.api.listSpecs(workspaceId, folder))?.specs.map((one) => one.name) ?? []
  const name = matchSpecName(command.name, names)
  if (!name) throw new Error([command.name ? t('editorCommands.spec.notFound', { name: clean(command.name) }) : t('editorCommands.spec.needName'), names.length ? t('editorCommands.spec.available', { names: names.join(', ') }) : ''].filter(Boolean).join(' '))
  const mention = `[spec:${name}]`
  if (command.subcommand === 'sync') {
    const started = await talk.api.syncSpecFiles(workspaceId, name, folder)
    return talk.say(started.sessionId ? t('editorCommands.spec.syncStarted', { name }) : t('specs.tasks.allDone'))
  }
  if (command.subcommand === 'trace') return talk.send(t('editorCommands.spec.tracePrompt', { name, mention }))
  if (command.subcommand === 'start' && !command.taskId) return talk.send(t('editorCommands.spec.startPrompt', { name, mention }))
  const contents = (await talk.api.getSpec(workspaceId, name, folder))?.contents
  if (command.subcommand === 'view') {
    const file = command.file ?? (['requirements', 'bugfix', 'design', 'tasks'] as const).find((one) => contents?.[one])
    const text = file && contents?.[file]
    if (!text) throw new Error(`The spec ${name} has no ${command.file ?? 'document'} yet.`)
    talk.card((cells) => markdown(text, cells))
    return
  }
  if (command.subcommand === 'analyze') {
    const requirements = contents?.requirements ?? contents?.bugfix
    if (!requirements) throw new Error(t('editorCommands.spec.noRequirements', { name }))
    return talk.send(`${buildAnalyzeRequirementsPrompt({ specName: name, requirementsPath: `.nexgile/specs/${name}/${contents?.requirements ? 'requirements.md' : 'bugfix.md'}`, analysis: analyzeRequirements(requirements) })}\n\n${mention}`)
  }
  const tasks = contents?.tasks ? parseTasksMd(contents.tasks) : null
  if (!tasks) throw new Error(t('editorCommands.spec.noTasks', { name }))
  if (command.subcommand === 'start') {
    const task = tasks.byId.get(command.taskId!)
    if (!task) throw new Error(t('editorCommands.spec.taskNotFound', { name, taskId: command.taskId, ids: tasks.tasks.filter((one) => !/^t\d+/.test(one.id)).map((one) => one.id).join(', ') }))
    return talk.send(t('editorCommands.spec.startTaskPrompt', { name, taskId: task.id, title: task.title, mention }))
  }
  const runnable = selectRunnableTasks(tasks, { includeOptional: command.includeOptional === true })
  if (!runnable.length) return talk.say(t('editorCommands.spec.runNothing', { name }))
  talk.show({
    id: 'spec-run',
    body: (cells) => [...wrap([{ text: t('editorCommands.spec.runConfirm', { name }), style: BOLD }], cells), ...runnable.slice(0, 12).flatMap((task) => wrap([{ text: clean(taskLabel(task)) }], cells, [{ text: '• ', style: { tone: 'accent' } }], [{ text: '  ' }])), ...(runnable.length > 12 ? [[{ text: `  … ${runnable.length - 12} more`, style: QUIET }]] : [])],
    options: [
      { label: t('editorCommands.spec.runApprove', { count: runnable.length }), run: async () => {
        talk.show(null)
        const started = await talk.api.runSpecTasks(workspaceId, name, { workingDirectory: folder, ...(command.includeOptional ? { includeOptional: true } : {}) })
        talk.say(started.waves.length > 1 ? t('specs.tasks.started', { count: started.taskIds.length, waves: started.waves.length }) : t('specs.tasks.startedOneWave', { count: started.taskIds.length }))
      } },
      { label: 'No', means: 'no', run: () => talk.show(null) },
    ],
    cancel: () => talk.show(null),
  })
}

/** A question beside the work: it goes to the model with the chat as its background and is no part of the chat. */
async function aside(talk: Talk, question: string): Promise<void> {
  if (!question) throw new Error('Write the question after it, such as /btw what does this test check?')
  const id = crypto.randomUUID()
  const chat = await talk.ensureChat()
  let exchange: BtwExchange = { id, question, answer: '', status: 'pending', askedAt: Date.now() }
  talk.card((cells) => [
    ...wrap([{ text: clean(question), style: BOLD }, { text: '  a side question', style: QUIET }], cells, [{ text: '? ', style: { tone: 'accent' } }], [{ text: '  ' }]),
    ...(exchange.error ? wrap([{ text: clean(exchange.error), style: { tone: 'bad' } }], cells - 2) : exchange.answer ? markdown(exchange.answer, cells - 2) : [[{ text: 'Thinking', style: QUIET }]]).map((line): Line => [{ text: '  ' }, ...line]),
  ])
  const take = (next: BtwExchange) => { exchange = next; talk.onChange() }
  const off = talk.api.onSessionEvent((event: SessionEvent) => {
    if (event.type !== 'btw_update' || event.sessionId !== chat.id || event.exchange.id !== id) return
    take(event.exchange)
    if (event.exchange.status !== 'pending') off()
  })
  try {
    take(await ask(talk, { kind: 'btwAsk', question, exchangeId: id }))
  } catch (error) {
    off()
    take({ ...exchange, status: 'error', error: error instanceof Error ? error.message : String(error) })
  }
}
