/**
 * The routes of the Runtime, written by scripts/api-routes.ts from docs/agents/runtime-openapi.json. Do not change it by hand:
 * run `bun run api` in apps/agent-console.
 */
export interface ApiRoutes {
  /** Whether the program lives. Start it anew when it does not answer. */
  'health.live': {
    params: undefined
    query: undefined
    body: undefined
    answer: {
      live: boolean
    }
  }
  /** Whether the database, the object store and the engine answer, and the program is not stopping. 503 when not. */
  'health.ready': {
    params: undefined
    query: undefined
    body: undefined
    answer: {
      ready: boolean
      stopping: boolean
      parts: Record<string, "ok" | "down">
    }
  }
  /** The description of this API in OpenAPI 3.1. */
  'api.describe': {
    params: undefined
    query: undefined
    body: undefined
    answer: unknown
  }
  /** Sends the browser to the sign-in service. `to` is the page to come back to, a path below this Runtime. */
  'sign_in.begin': {
    params: undefined
    query: {
      to?: string
    }
    body: undefined
    answer: unknown
  }
  /** Where the sign-in service sends the browser back to. Register this address there. */
  'sign_in.complete': {
    params: undefined
    query: {
      state?: string
      code?: string
      error?: string
    }
    body: undefined
    answer: unknown
  }
  /** Ends the session of this browser at once. The session at the sign-in service goes on. */
  'sign_in.end': {
    params: undefined
    query: undefined
    body: undefined
    answer: unknown
  }
  /** Who is signed in or whose access key this is, with the areas and the roles there. */
  'me.get': {
    params: undefined
    query: undefined
    body: undefined
    answer: {
      kind: "person" | "access_key"
      id: string
      name: string
      email: string | null
      areas: Array<{
        id: string
        name: string
        roles: Array<string>
      }>
      version: string
    }
  }
  /** The name and the time zone of an area, and what is looked for in its texts. */
  'area.get': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      name: string
      timeZone: string
      content: {
        places: {
          input: {
            card: "let_through" | "hide" | "ask" | "refuse"
            iban: "let_through" | "hide" | "ask" | "refuse"
            us_ssn: "let_through" | "hide" | "ask" | "refuse"
            email: "let_through" | "hide" | "ask" | "refuse"
            phone: "let_through" | "hide" | "ask" | "refuse"
            secret: "let_through" | "hide" | "ask" | "refuse"
          }
          from_outside: {
            card: "let_through" | "hide" | "ask" | "refuse"
            iban: "let_through" | "hide" | "ask" | "refuse"
            us_ssn: "let_through" | "hide" | "ask" | "refuse"
            email: "let_through" | "hide" | "ask" | "refuse"
            phone: "let_through" | "hide" | "ask" | "refuse"
            secret: "let_through" | "hide" | "ask" | "refuse"
          }
          to_model: {
            card: "let_through" | "hide" | "ask" | "refuse"
            iban: "let_through" | "hide" | "ask" | "refuse"
            us_ssn: "let_through" | "hide" | "ask" | "refuse"
            email: "let_through" | "hide" | "ask" | "refuse"
            phone: "let_through" | "hide" | "ask" | "refuse"
            secret: "let_through" | "hide" | "ask" | "refuse"
          }
          to_system: {
            card: "let_through" | "hide" | "ask" | "refuse"
            iban: "let_through" | "hide" | "ask" | "refuse"
            us_ssn: "let_through" | "hide" | "ask" | "refuse"
            email: "let_through" | "hide" | "ask" | "refuse"
            phone: "let_through" | "hide" | "ask" | "refuse"
            secret: "let_through" | "hide" | "ask" | "refuse"
          }
        }
        marks: {
          speaks_to_model: "approval" | "note"
          invisible_characters: "approval" | "note"
          unseen_text: "approval" | "note"
          coded_part: "approval" | "note"
          foreign_sign: "approval" | "note"
        }
        limits: Array<"pictures" | "names" | "passwords" | "spread" | "other_orders">
      }
    }
  }
  /** Everybody who has a role in the area, by name, and where each role comes from. */
  'people.list': {
    params: {
      area: string
    }
    query: {
      role?: string
    }
    body: undefined
    answer: {
      people: Array<{
        id: string
        name: string
        email: string | null
        lastSeenAt: string | null
        roles: Array<{
          role: string
          source: "group" | "hand"
        }>
      }>
      more: boolean
    }
  }
  /** Those who have signed in here with an email address, to give them a role. */
  'people.find': {
    params: {
      area: string
    }
    query: {
      email: string
    }
    body: undefined
    answer: {
      people: Array<{
        id: string
        name: string
        email: string | null
        lastSeenAt: string | null
      }>
    }
  }
  /** Gives a person a role in the area by hand. The person has to have signed in once. */
  'people.give_role': {
    params: {
      area: string
      person: string
      role: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** Takes back a role that was given by hand. The last administrator of an area stays. */
  'people.take_role': {
    params: {
      area: string
      person: string
      role: string
    }
    query: undefined
    body: undefined
    answer: {
      staysThroughSettings: boolean
    }
  }
  /** The access keys of the area, the newest first, also those that have ended. Never the key itself. */
  'access_keys.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      keys: Array<{
        id: string
        name: string
        start: string
        role: "builder" | "approver" | "operator" | "auditor" | "administrator"
        createdBy: string
        createdByName: string | null
        createdAt: string
        endsAt: string
        lastUsedAt: string | null
        revokedAt: string | null
      }>
      more: boolean
    }
  }
  /** Makes an access key for a program. The answer has the key, and no later one does. It ends after a year at the latest. */
  'access_keys.create': {
    params: {
      area: string
    }
    query: undefined
    body: {
      name: string
      role: "builder" | "operator" | "auditor" | "administrator"
      endsAt: string
    }
    answer: {
      id: string
      key: string
      endsAt: string
    }
  }
  /** Ends an access key at once. It stays in the list. */
  'access_keys.revoke': {
    params: {
      area: string
      key: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** The installed releases, the newest first, with the number of their open runs, and the space that all of them take. */
  'releases.list': {
    params: {
      area: string
    }
    query: {
      package?: string
      before?: string
      limit?: number
    }
    body: undefined
    answer: {
      releases: Array<{
        id: string
        package: string
        version: string
        digest: string
        signer: string
        signedAt: string
        state: "installed" | "retired" | "revoked"
        stateReason: string | null
        installedAt: string
        installedBy: {
          id: string
          name: string | null
        }
        bytes: number
        isActive: boolean
        activated: {
          at: string
          by: {
            id: string
            name: string | null
          }
          reason: string
        } | null
        openRuns: number
      }>
      next: string | null
      space: {
        releases: number
        bytes: number
      }
    }
  }
  /** Installs a release from the bytes of its file, as `nexgile-agents sign` made it. New runs do not take it before it is activated. `error.reason` says why one is refused, such as `unknown_key`. */
  'releases.install': {
    params: {
      area: string
    }
    query: undefined
    body: Blob
    answer: {
      release: {
        id: string
        package: string
        version: string
        digest: string
        signer: string
        signedAt: string
        state: "installed" | "retired" | "revoked"
        stateReason: string | null
        installedAt: string
        installedBy: {
          id: string
          name: string | null
        }
        bytes: number
        isActive: boolean
        activated: {
          at: string
          by: {
            id: string
            name: string | null
          }
          reason: string
        } | null
      }
      missingConnections: Array<string>
      missingModels: Array<string>
      missingReserves: Array<string>
    }
  }
  /** One release, with what the area does not have for it now. */
  'releases.get': {
    params: {
      area: string
      release: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      package: string
      version: string
      digest: string
      signer: string
      signedAt: string
      state: "installed" | "retired" | "revoked"
      stateReason: string | null
      installedAt: string
      installedBy: {
        id: string
        name: string | null
      }
      bytes: number
      isActive: boolean
      activated: {
        at: string
        by: {
          id: string
          name: string | null
        }
        reason: string
      } | null
      openRuns: number
      needsConnections: Array<string>
      missingConnections: Array<string>
      missingModels: Array<string>
      missingReserves: Array<string>
      canBeOpened: boolean
    }
  }
  /** New runs of the package take this release from now on, and open runs stay with theirs. An older one is activated in the same way. `instead` is the id of the release that you saw as the active one, or null for none: when it is another one by now, nothing changes. */
  'releases.activate': {
    params: {
      area: string
      release: string
    }
    query: undefined
    body: {
      reason: string
      instead?: string | null
    }
    answer: {
      release: {
        id: string
        package: string
        version: string
        digest: string
        signer: string
        signedAt: string
        state: "installed" | "retired" | "revoked"
        stateReason: string | null
        installedAt: string
        installedBy: {
          id: string
          name: string | null
        }
        bytes: number
        isActive: boolean
        activated: {
          at: string
          by: {
            id: string
            name: string | null
          }
          reason: string
        } | null
      }
      before: {
        id: string
        package: string
        version: string
        digest: string
        signer: string
        signedAt: string
        state: "installed" | "retired" | "revoked"
        stateReason: string | null
        installedAt: string
        installedBy: {
          id: string
          name: string | null
        }
        bytes: number
        isActive: boolean
        activated: {
          at: string
          by: {
            id: string
            name: string | null
          }
          reason: string
        } | null
      } | null
      missingReserves: Array<string>
    }
  }
  /** No new run takes this release. Its open runs go on to their end. */
  'releases.retire': {
    params: {
      area: string
      release: string
    }
    query: undefined
    body: {
      reason: string
    }
    answer: {
      release: {
        id: string
        package: string
        version: string
        digest: string
        signer: string
        signedAt: string
        state: "installed" | "retired" | "revoked"
        stateReason: string | null
        installedAt: string
        installedBy: {
          id: string
          name: string | null
        }
        bytes: number
        isActive: boolean
        activated: {
          at: string
          by: {
            id: string
            name: string | null
          }
          reason: string
        } | null
      }
      openRuns: number
    }
  }
  /** Deletes a release and its file. One that is active, or of which the record still has a run, is refused. */
  'releases.delete': {
    params: {
      area: string
      release: string
    }
    query: undefined
    body: {
      reason: string
    }
    answer: null
  }
  /** Open runs that hang or have a step that fails, the oldest first, 100 at most. */
  'runs.in_trouble': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      runs: Array<{
        id: string
        package: string
        workflow: string
        startedAt: string
        trouble: "program_missing" | "no_worker" | "step_fails" | "step_is_slow"
        steps: Array<{
          step: string
          attempt: number
          failures: number
          since: string
          error: string | null
        }>
      }>
      more: boolean
    }
  }
  /** Lets the step at which a run failed run again, and the run go on after it. The name and the reason stand in the record of the run. */
  'runs.retry_step': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: {
      step: string
      reason: string
    }
    answer: null
  }
  /** What somebody has to repair in this area beside its runs, the newest first, 100 at most. */
  'troubles.list': {
    params: {
      area: string
    }
    query: {
      withNoted?: "true" | "false"
    }
    body: undefined
    answer: {
      troubles: Array<{
        id: string
        code: string
        about: Record<string, string>
        message: string
        firstAt: string
        lastAt: string
        times: number
        notedBy: string | null
        notedAt: string | null
      }>
      more: boolean
    }
  }
  /** Says that a person has seen it. When it happens again, it is new again. */
  'troubles.note': {
    params: {
      area: string
      trouble: string
    }
    query: undefined
    body: {
      times: number
    }
    answer: null
  }
  /** The stops that hold in the area now, the oldest first, those of the whole Runtime too, and how many runs wait at each. */
  'stops.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      stops: Array<{
        stopId: string
        covers: "run" | "agent" | "workflow" | "release" | "tool" | "connection" | "model" | "area" | "runtime"
        id: string | null
        form: "pause" | "end"
        allowsReserve: boolean
        reason: string
        by: string
        at: string
        byName: string | null
        openRuns: number | null
        waitingRuns: number
        remindedAt: string | null
      }>
    }
  }
  /** Stops a run, an agent, a workflow, the runs of a release, a tool, a connection, a model or the area, from this moment on. "pause" lets nothing new begin; "end" cancels the runs too. */
  'stops.set': {
    params: {
      area: string
    }
    query: undefined
    body: {
      covers: "run" | "agent" | "workflow" | "release" | "tool" | "connection" | "model" | "area"
      id?: string | null
      form: "pause" | "end"
      allowsReserve?: boolean
      reason: string
    }
    answer: {
      stop: {
        stopId: string
        covers: "run" | "agent" | "workflow" | "release" | "tool" | "connection" | "model" | "area" | "runtime"
        id: string | null
        form: "pause" | "end"
        allowsReserve: boolean
        reason: string
        by: string
        at: string
      }
    }
  }
  /** Takes a stop away. What waited goes on by itself, unless another stop covers it. */
  'stops.lift': {
    params: {
      area: string
      stop: string
    }
    query: undefined
    body: {
      reason: string
    }
    answer: null
  }
  /** The reads and actions whose tool is not the approved one any more, the newest first, 100 at most. None of them is used until its owner confirms the new tool. */
  'tools.list_changes': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      changes: Array<{
        package: string
        entry: {
          kind: "read" | "action"
          id: string
        }
        what: "changed" | "gone" | "twice" | "unusable"
        connection: string
        tool: string
        owner: string
        seenAt: string
        mayConfirm: boolean
      }>
      more: boolean
    }
  }
  /** What the server said about the approved tool, and what it says now. */
  'tools.get_change': {
    params: {
      area: string
      package: string
      kind: "read" | "action"
      entry: string
    }
    query: undefined
    body: undefined
    answer: {
      package: string
      entry: {
        kind: "read" | "action"
        id: string
      }
      what: "changed" | "gone" | "twice" | "unusable"
      connection: string
      tool: string
      owner: string
      seenAt: string
      mayConfirm: boolean
      before: {
        title: string | null
        description: string | null
        input: string
        output: string | null
        hints: string | null
      } | null
      after: {
        title: string | null
        description: string | null
        input: string
        output: string | null
        hints: string | null
      } | null
      digest: string | null
    }
  }
  /** The owner of the read or the action takes the new tool. From then on it is used again. The record of the area names the person. */
  'tools.confirm_change': {
    params: {
      area: string
      package: string
      kind: "read" | "action"
      entry: string
    }
    query: undefined
    body: {
      digest: string
    }
    answer: null
  }
  /** The runs of the area, the newest first. `search` finds the beginning of the key of a case, a whole receipt, or the id of a run. */
  'runs.list': {
    params: {
      area: string
    }
    query: {
      search?: string
      state?: string
      package?: string
      workflow?: string
      before?: string
      limit?: number
    }
    body: undefined
    answer: {
      runs: Array<{
        id: string
        caseKey: string
        package: string
        workflow: string
        state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
        startedBy: {
          kind: "person" | "api" | "schedule" | "event" | "workflow"
          id: string
          name: string | null
        }
        isTest: boolean
        createdAt: string
        endedAt: string | null
        deadlineAt: string | null
        costUsd: string
        waitsFor: Array<{
          about: "approval" | "question"
          id: string
          role: string | null
          people: Array<string>
          since: string
          until: string
        }>
      }>
      next: string | null
    }
  }
  /** One run: its state, its release, the names of what is in it, and how many events it has. */
  'runs.get': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      caseKey: string
      package: string
      workflow: string
      state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
      startedBy: {
        kind: "person" | "api" | "schedule" | "event" | "workflow"
        id: string
        name: string | null
      }
      isTest: boolean
      createdAt: string
      endedAt: string | null
      deadlineAt: string | null
      costUsd: string
      waitsFor: Array<{
        about: "approval" | "question"
        id: string
        role: string | null
        people: Array<string>
        since: string
        until: string
      }>
      release: {
        version: string
        digest: string
        state: "installed" | "retired" | "revoked"
      }
      parentRunId: string | null
      children: Array<{
        id: string
        package: string
        workflow: string
        state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
      }>
      error: {
        code: string
        step: string | null
      } | null
      events: number
      lastEventAt: string | null
      values: "shown" | "hidden" | "deleted"
      recordDeleted: boolean
      hasDecisionRecord: boolean
      names: {
        workflows: Record<string, string>
        steps: Record<string, {
          title: string
          kind: string
          parent: string | null
          branch?: string
        }>
        tools: Record<string, string>
        rules: Record<string, {
          title: string
          notes: Record<string, string>
        }>
        agents: Record<string, string>
      }
    }
  }
  /** What happened in a run, in its order, after the event with the number `after`. Ask again with the last number to follow a run. */
  'runs.events': {
    params: {
      area: string
      run: string
    }
    query: {
      after?: number
      limit?: number
    }
    body: undefined
    answer: {
      events: Array<{
        number: number
        at: string
        actor: {
          kind: "person" | "agent" | "workflow" | "schedule" | "system"
          id?: string
        }
        event: {
          type: string
          v: number
          [name: string]: unknown
        }
        values: "shown" | "hidden" | "deleted"
      }>
      people: Record<string, string>
      keys: Record<string, string>
      state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
      more: boolean
    }
  }
  /** Reads every event of the run and checks that nobody has changed, added or taken away one since it was written. */
  'runs.check': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: undefined
    answer: {
      events: number
      notListed: number
      isDeleted: boolean
      problem: {
        code: string
        number: number | null
        message: string
      } | null
      checkedAt: string
    }
  }
  /** The whole record of a run as one JSON file: the result of its check, and every event with its digest. */
  'runs.export': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: undefined
    answer: unknown
  }
  /** The decision record of a run that is over, when its workflow decides about a person: what was decided, why, with which data, and how to ask for a review. For an operator, an auditor, and who has the role for the review. */
  'runs.decision': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: undefined
    answer: unknown
  }
  /** The same as a page to print. The first part is for the person about whom was decided, the second sheet for the people who work here. */
  'runs.decision_page': {
    params: {
      area: string
      run: string
    }
    query: {
      language?: "en" | "de"
    }
    body: undefined
    answer: unknown
  }
  /** Whether the traces of the area hold what goes in and out of its steps now, and until when. */
  'telemetry.content': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      tracesGoOut: boolean
      from: string | null
      until: string | null
    }
  }
  /** From now on, and for 31 days at most, the traces of the area hold what goes in and out of its steps, with personal data. The name and the reason stand in the record of the area. */
  'telemetry.show_content': {
    params: {
      area: string
    }
    query: undefined
    body: {
      until: string
      reason: string
    }
    answer: null
  }
  /** From now on the traces of the area hold no content any more. What the collector has stays there. */
  'telemetry.hide_content': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: null
  }
}

export type RouteId = keyof ApiRoutes

/** `roles`: who may call the route in an area, '*' for every role; null for a route of no area. The Runtime decides, and this is only what the Console shows. `file`: the body is a file of this type. */
export const API_ROUTES: { readonly [Id in RouteId]: { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string; roles: readonly string[] | null; file?: string } } = {
  'health.live': { method: 'GET', path: '/health/live', roles: null },
  'health.ready': { method: 'GET', path: '/health/ready', roles: null },
  'api.describe': { method: 'GET', path: '/api/v1/openapi.json', roles: null },
  'sign_in.begin': { method: 'GET', path: '/sign-in', roles: null },
  'sign_in.complete': { method: 'GET', path: '/sign-in/callback', roles: null },
  'sign_in.end': { method: 'POST', path: '/sign-out', roles: null },
  'me.get': { method: 'GET', path: '/api/v1/me', roles: null },
  'area.get': { method: 'GET', path: '/api/v1/areas/{area}', roles: ['builder', 'approver', 'operator', 'auditor', 'administrator'] },
  'people.list': { method: 'GET', path: '/api/v1/areas/{area}/people', roles: ['administrator', 'auditor'] },
  'people.find': { method: 'GET', path: '/api/v1/areas/{area}/find-person', roles: ['administrator'] },
  'people.give_role': { method: 'PUT', path: '/api/v1/areas/{area}/people/{person}/roles/{role}', roles: ['administrator'] },
  'people.take_role': { method: 'DELETE', path: '/api/v1/areas/{area}/people/{person}/roles/{role}', roles: ['administrator'] },
  'access_keys.list': { method: 'GET', path: '/api/v1/areas/{area}/access-keys', roles: ['administrator', 'auditor'] },
  'access_keys.create': { method: 'POST', path: '/api/v1/areas/{area}/access-keys', roles: ['administrator'] },
  'access_keys.revoke': { method: 'DELETE', path: '/api/v1/areas/{area}/access-keys/{key}', roles: ['administrator'] },
  'releases.list': { method: 'GET', path: '/api/v1/areas/{area}/releases', roles: ['builder', 'approver', 'operator', 'auditor', 'administrator'] },
  'releases.install': { method: 'POST', path: '/api/v1/areas/{area}/releases', roles: ['operator'], file: 'application/gzip' },
  'releases.get': { method: 'GET', path: '/api/v1/areas/{area}/releases/{release}', roles: ['builder', 'approver', 'operator', 'auditor', 'administrator'] },
  'releases.activate': { method: 'POST', path: '/api/v1/areas/{area}/releases/{release}/activate', roles: ['operator'] },
  'releases.retire': { method: 'POST', path: '/api/v1/areas/{area}/releases/{release}/retire', roles: ['operator'] },
  'releases.delete': { method: 'POST', path: '/api/v1/areas/{area}/releases/{release}/delete', roles: ['operator'] },
  'runs.in_trouble': { method: 'GET', path: '/api/v1/areas/{area}/runs/in-trouble', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'runs.retry_step': { method: 'POST', path: '/api/v1/areas/{area}/runs/{run}/retry-step', roles: ['operator'] },
  'troubles.list': { method: 'GET', path: '/api/v1/areas/{area}/troubles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'troubles.note': { method: 'POST', path: '/api/v1/areas/{area}/troubles/{trouble}/note', roles: ['operator'] },
  'stops.list': { method: 'GET', path: '/api/v1/areas/{area}/stops', roles: ['*'] },
  'stops.set': { method: 'POST', path: '/api/v1/areas/{area}/stops', roles: ['operator'] },
  'stops.lift': { method: 'DELETE', path: '/api/v1/areas/{area}/stops/{stop}', roles: ['operator'] },
  'tools.list_changes': { method: 'GET', path: '/api/v1/areas/{area}/tool-changes', roles: ['*'] },
  'tools.get_change': { method: 'GET', path: '/api/v1/areas/{area}/tool-changes/{package}/{kind}/{entry}', roles: ['*'] },
  'tools.confirm_change': { method: 'POST', path: '/api/v1/areas/{area}/tool-changes/{package}/{kind}/{entry}/confirm', roles: ['*'] },
  'runs.list': { method: 'GET', path: '/api/v1/areas/{area}/runs', roles: ['builder', 'approver', 'operator', 'auditor', 'administrator'] },
  'runs.get': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}', roles: ['builder', 'approver', 'operator', 'auditor', 'administrator'] },
  'runs.events': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/events', roles: ['builder', 'approver', 'operator', 'auditor', 'administrator'] },
  'runs.check': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/check', roles: ['builder', 'approver', 'operator', 'auditor', 'administrator'] },
  'runs.export': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/export', roles: ['builder', 'approver', 'operator', 'auditor', 'administrator'] },
  'runs.decision': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/decision', roles: ['*'] },
  'runs.decision_page': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/decision/page', roles: ['*'] },
  'telemetry.content': { method: 'GET', path: '/api/v1/areas/{area}/telemetry/content', roles: ['operator', 'auditor', 'administrator'] },
  'telemetry.show_content': { method: 'PUT', path: '/api/v1/areas/{area}/telemetry/content', roles: ['administrator'] },
  'telemetry.hide_content': { method: 'DELETE', path: '/api/v1/areas/{area}/telemetry/content', roles: ['administrator'] },
}
