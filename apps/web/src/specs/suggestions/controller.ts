/**
 * What Suggesting does on the spec page (SPC-04 steps 3 and 4), registered as SPC-03's `SuggestModeController`:
 * people whose socket lets them write get marks written straight into the shared document (`suggest-plugin.ts`,
 * registered with `POST …/suggestions/register`); everyone else gets drafts sent to `POST …/suggestions`
 * (`suggest-remote.ts`). A change that cannot be suggested is said by the page (`ctx.notify`).
 */
import type { Editor } from '@tiptap/core'
import type { PlatformClient } from '@nexgile/platform-client'
import type { SuggestModeContext, SuggestModeController } from '../editor/registries'
import { suggestionErrorKey } from './errors'
import { suggestionRecordsFor } from './records'
import { createRegistrar, type Registrar } from './registrar'
import { installSuggestWriter, type SuggestRefusal } from './suggest-plugin'
import { collabAnchor, installSuggestRemote, type SuggestRemoteHandle, type SuggestRemoteOptions } from './suggest-remote'

export interface SuggestControllerDeps {
  client: Pick<PlatformClient, 'call'>
  /** Where a writer's unregistered ids wait (localStorage); null keeps them in memory. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
  /** The window, for `online`. */
  target?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
}

type Refusal = SuggestRefusal | 'drop'

/** The sentence of a change that cannot be suggested, with what to do instead: switch to Editing. */
export const REFUSAL_KEYS: Readonly<Record<Refusal, string>> = {
  formatting: 'specs.suggestions.refused.formatting',
  tick: 'specs.suggestions.refused.tick',
  structure: 'specs.suggestions.refused.structure',
  pasted: 'specs.suggestions.refused.pasted',
  code: 'specs.suggestions.refused.code',
  drop: 'specs.suggestions.refused.drop',
}

/** The same for a person who has no Editing mode in this document: say it in a comment. */
export const REFUSAL_KEYS_HERE: Readonly<Record<Refusal | 'tickTask', string>> = {
  ...REFUSAL_KEYS,
  formatting: 'specs.suggestions.refused.formattingHere',
  tick: 'specs.suggestions.refused.tickHere',
  /** In the tasks of a spec, whose boxes follow the work items. */
  tickTask: 'specs.suggestions.refused.tickTask',
  structure: 'specs.suggestions.refused.structureHere',
  pasted: 'specs.suggestions.refused.pastedHere',
  code: 'specs.suggestions.refused.codeHere',
}

export const UNREGISTERED_STORAGE_PREFIX = 'nexgile.specs.suggest.unregistered.'

function safeStorage(): Storage | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser state here (WEB-02); it has no preferences file
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function createSuggestModeController(deps: SuggestControllerDeps): SuggestModeController {
  const active = new Map<Editor, () => void>()
  // drafts that the server does not have yet outlive Suggesting: turned on again, it goes on with them
  const remotes = new WeakMap<Editor, SuggestRemoteHandle>()
  // one per person and document for the page's life: retries go on after Suggesting is turned off
  const registrars = new Map<string, Registrar>()
  const storage = deps.storage === undefined ? safeStorage() : deps.storage
  const target = deps.target === undefined ? (typeof window === 'undefined' ? null : window) : deps.target

  const registrarFor = (ctx: SuggestModeContext): Registrar => {
    const key = `${UNREGISTERED_STORAGE_PREFIX}${ctx.userId}.${ctx.documentId}`
    let registrar = registrars.get(key)
    if (!registrar) {
      registrar = createRegistrar({
        register: (body) => deps.client.call('specs.suggestions.register', { params: { orgId: ctx.orgId, documentId: ctx.documentId }, body }),
        storage,
        storageKey: key,
        target,
        onGiveUp: (_id, error) => ctx.notify(suggestionErrorKey(error)),
      })
      registrars.set(key, registrar)
    }
    return registrar
  }

  return {
    enable(editor, ctx) {
      active.get(editor)?.()
      const refuse = (reason: Refusal) => ctx.notify(ctx.access === 'write' ? REFUSAL_KEYS[reason] : REFUSAL_KEYS_HERE[reason === 'tick' && ctx.kind === 'tasks' ? 'tickTask' : reason])
      let off: () => void
      if (ctx.access === 'write') {
        const registrar = registrarFor(ctx)
        const mine = new Set<string>(registrar.pending())
        // the person's earlier pending suggestions: deleting one of their insertions removes it
        const records = suggestionRecordsFor(deps.client, ctx.orgId, ctx.documentId)
        void records.refresh().then(() => {
          for (const s of records.list()) if (s.source === 'person' && s.authorUserId === ctx.userId) mine.add(s.id)
        })
        off = installSuggestWriter(editor, { mine, onNew: (s) => registrar.add(s), onRefused: refuse })
      } else {
        // what they suggested before they opened this page is theirs to correct
        const records = suggestionRecordsFor(deps.client, ctx.orgId, ctx.documentId)
        void records.refresh()
        const options: SuggestRemoteOptions = {
          api: {
            create: (body, idempotencyKey) => deps.client.call('specs.suggestions.create', { params: { orgId: ctx.orgId, documentId: ctx.documentId }, body }, { idempotencyKey }),
            withdraw: (id) => deps.client.call('specs.suggestions.withdraw', { params: { orgId: ctx.orgId, suggestionId: id } }),
          },
          anchor: (state, from, to) => collabAnchor(ctx.kind, state, from, to),
          t: ctx.t,
          isOwn: (id) => {
            const s = records.get(id)
            return s?.source === 'person' && s.authorUserId === ctx.userId
          },
          onRefused: refuse,
          onNotUndone: ctx.notify,
          target,
        }
        const before = remotes.get(editor)
        const remote = before?.resume(options) ? before : installSuggestRemote(editor, options)
        remotes.set(editor, remote)
        off = remote
      }
      active.set(editor, off)
    },
    disable(editor) {
      const off = active.get(editor)
      active.delete(editor)
      off?.()
    },
  }
}
