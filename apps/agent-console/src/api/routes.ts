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
  /** Sends the browser to the sign-in service. `to` is the page to come back to, a path below this Runtime. With `again=1` the service asks who it is, also when somebody is signed in there. */
  'sign_in.begin': {
    params: undefined
    query: {
      to?: string
      again?: "1"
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
    answer: null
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
        sees: {
          starts: boolean
          runs: boolean
          bases?: boolean
        }
        features?: Array<"a2a" | "budgets" | "channels" | "chat" | "connections" | "files" | "flows" | "hosted" | "knowledge" | "mcp" | "memory" | "models" | "organization_rules" | "outside_index" | "programs" | "quality" | "runs" | "sealed_box" | "settings" | "signs">
      }>
      version: string
      development: boolean
    }
  }
  /** The name and the time zone of an area, what is looked for in its texts, and the new parts that are on there. */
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
        fromStudio: boolean
        places: {
          input: {
            card: "let_through" | "note" | "hide" | "ask" | "refuse"
            iban: "let_through" | "note" | "hide" | "ask" | "refuse"
            us_ssn: "let_through" | "note" | "hide" | "ask" | "refuse"
            email: "let_through" | "note" | "hide" | "ask" | "refuse"
            phone: "let_through" | "note" | "hide" | "ask" | "refuse"
            secret: "let_through" | "note" | "hide" | "ask" | "refuse"
            name: "let_through" | "note" | "hide" | "ask" | "refuse"
            address: "let_through" | "note" | "hide" | "ask" | "refuse"
            birth_date: "let_through" | "note" | "hide" | "ask" | "refuse"
            user_name: "let_through" | "note" | "hide" | "ask" | "refuse"
            tax_id: "let_through" | "note" | "hide" | "ask" | "refuse"
            national_id: "let_through" | "note" | "hide" | "ask" | "refuse"
            health_id: "let_through" | "note" | "hide" | "ask" | "refuse"
            passport: "let_through" | "note" | "hide" | "ask" | "refuse"
            driving_licence: "let_through" | "note" | "hide" | "ask" | "refuse"
            number_plate: "let_through" | "note" | "hide" | "ask" | "refuse"
            bank_code: "let_through" | "note" | "hide" | "ask" | "refuse"
            ip_address: "let_through" | "note" | "hide" | "ask" | "refuse"
            mac_address: "let_through" | "note" | "hide" | "ask" | "refuse"
            location: "let_through" | "note" | "hide" | "ask" | "refuse"
          }
          from_outside: {
            card: "let_through" | "note" | "hide" | "ask" | "refuse"
            iban: "let_through" | "note" | "hide" | "ask" | "refuse"
            us_ssn: "let_through" | "note" | "hide" | "ask" | "refuse"
            email: "let_through" | "note" | "hide" | "ask" | "refuse"
            phone: "let_through" | "note" | "hide" | "ask" | "refuse"
            secret: "let_through" | "note" | "hide" | "ask" | "refuse"
            name: "let_through" | "note" | "hide" | "ask" | "refuse"
            address: "let_through" | "note" | "hide" | "ask" | "refuse"
            birth_date: "let_through" | "note" | "hide" | "ask" | "refuse"
            user_name: "let_through" | "note" | "hide" | "ask" | "refuse"
            tax_id: "let_through" | "note" | "hide" | "ask" | "refuse"
            national_id: "let_through" | "note" | "hide" | "ask" | "refuse"
            health_id: "let_through" | "note" | "hide" | "ask" | "refuse"
            passport: "let_through" | "note" | "hide" | "ask" | "refuse"
            driving_licence: "let_through" | "note" | "hide" | "ask" | "refuse"
            number_plate: "let_through" | "note" | "hide" | "ask" | "refuse"
            bank_code: "let_through" | "note" | "hide" | "ask" | "refuse"
            ip_address: "let_through" | "note" | "hide" | "ask" | "refuse"
            mac_address: "let_through" | "note" | "hide" | "ask" | "refuse"
            location: "let_through" | "note" | "hide" | "ask" | "refuse"
          }
          to_model: {
            card: "let_through" | "note" | "hide" | "ask" | "refuse"
            iban: "let_through" | "note" | "hide" | "ask" | "refuse"
            us_ssn: "let_through" | "note" | "hide" | "ask" | "refuse"
            email: "let_through" | "note" | "hide" | "ask" | "refuse"
            phone: "let_through" | "note" | "hide" | "ask" | "refuse"
            secret: "let_through" | "note" | "hide" | "ask" | "refuse"
            name: "let_through" | "note" | "hide" | "ask" | "refuse"
            address: "let_through" | "note" | "hide" | "ask" | "refuse"
            birth_date: "let_through" | "note" | "hide" | "ask" | "refuse"
            user_name: "let_through" | "note" | "hide" | "ask" | "refuse"
            tax_id: "let_through" | "note" | "hide" | "ask" | "refuse"
            national_id: "let_through" | "note" | "hide" | "ask" | "refuse"
            health_id: "let_through" | "note" | "hide" | "ask" | "refuse"
            passport: "let_through" | "note" | "hide" | "ask" | "refuse"
            driving_licence: "let_through" | "note" | "hide" | "ask" | "refuse"
            number_plate: "let_through" | "note" | "hide" | "ask" | "refuse"
            bank_code: "let_through" | "note" | "hide" | "ask" | "refuse"
            ip_address: "let_through" | "note" | "hide" | "ask" | "refuse"
            mac_address: "let_through" | "note" | "hide" | "ask" | "refuse"
            location: "let_through" | "note" | "hide" | "ask" | "refuse"
          }
          to_system: {
            card: "let_through" | "note" | "hide" | "ask" | "refuse"
            iban: "let_through" | "note" | "hide" | "ask" | "refuse"
            us_ssn: "let_through" | "note" | "hide" | "ask" | "refuse"
            email: "let_through" | "note" | "hide" | "ask" | "refuse"
            phone: "let_through" | "note" | "hide" | "ask" | "refuse"
            secret: "let_through" | "note" | "hide" | "ask" | "refuse"
            name: "let_through" | "note" | "hide" | "ask" | "refuse"
            address: "let_through" | "note" | "hide" | "ask" | "refuse"
            birth_date: "let_through" | "note" | "hide" | "ask" | "refuse"
            user_name: "let_through" | "note" | "hide" | "ask" | "refuse"
            tax_id: "let_through" | "note" | "hide" | "ask" | "refuse"
            national_id: "let_through" | "note" | "hide" | "ask" | "refuse"
            health_id: "let_through" | "note" | "hide" | "ask" | "refuse"
            passport: "let_through" | "note" | "hide" | "ask" | "refuse"
            driving_licence: "let_through" | "note" | "hide" | "ask" | "refuse"
            number_plate: "let_through" | "note" | "hide" | "ask" | "refuse"
            bank_code: "let_through" | "note" | "hide" | "ask" | "refuse"
            ip_address: "let_through" | "note" | "hide" | "ask" | "refuse"
            mac_address: "let_through" | "note" | "hide" | "ask" | "refuse"
            location: "let_through" | "note" | "hide" | "ask" | "refuse"
          }
        }
        marks: {
          speaks_to_model: "approval" | "note"
          invisible_characters: "approval" | "note"
          unseen_text: "approval" | "note"
          coded_part: "approval" | "note"
          foreign_sign: "approval" | "note"
        }
        own: Array<{
          name: string
          places: {
            input: "let_through" | "note" | "hide" | "ask" | "refuse"
            from_outside: "let_through" | "note" | "hide" | "ask" | "refuse"
            to_model: "let_through" | "note" | "hide" | "ask" | "refuse"
            to_system: "let_through" | "note" | "hide" | "ask" | "refuse"
          }
        }>
        topics: Array<{
          name: string
          about: string
          places: Array<"input" | "from_outside" | "to_model" | "to_system">
          then: "refuse" | "approval" | "note"
        }>
        readable: Array<string>
        shownToPeople: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location">
        namesNotPossible: "too_little_memory" | "does_not_start" | "closed" | null
        harm: {
          places: {
            input: {
              hate: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
              threats: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
              sexual: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
              self_harm: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
            }
            from_outside: {
              hate: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
              threats: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
              sexual: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
              self_harm: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
            }
            to_model: {
              hate: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
              threats: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
              sexual: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
              self_harm: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
            }
            to_system: {
              hate: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
              threats: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
              sexual: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
              self_harm: {
                low: "let_through" | "note" | "ask" | "refuse"
                medium: "let_through" | "note" | "ask" | "refuse"
                high: "let_through" | "note" | "ask" | "refuse"
              }
            }
          }
          away: "wait" | "go_on"
          says: {
            self_harm: Record<string, string>
            refused: Record<string, string>
          }
          tell: Array<string>
          notPossible: "too_little_memory" | "does_not_start" | "closed" | null
        } | null
        harmWords: {
          self_harm: Record<string, string>
          refused: Record<string, string>
        }
        checks: Array<{
          id: string
          name: string
          kind: "http" | "opa" | "azure-content-safety" | "bedrock-guardrail" | "model-armor" | "nemo-guardrails"
          isAsked: boolean
          places: Array<"input" | "from_outside" | "to_model" | "to_system">
          away: "go_on" | "ask" | "stop"
          found: "note" | "ask" | "refuse" | null
          ms: number | null
        }>
        organization: {
          name: string
          number: number
          from: Array<string>
          harm: {
            places: {
              input: {
                hate: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
                threats: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
                sexual: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
                self_harm: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
              }
              from_outside: {
                hate: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
                threats: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
                sexual: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
                self_harm: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
              }
              to_model: {
                hate: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
                threats: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
                sexual: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
                self_harm: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
              }
              to_system: {
                hate: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
                threats: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
                sexual: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
                self_harm: {
                  low: "let_through" | "note" | "ask" | "refuse"
                  medium: "let_through" | "note" | "ask" | "refuse"
                  high: "let_through" | "note" | "ask" | "refuse"
                }
              }
            }
            away: "wait" | "go_on"
          } | null
          leftOut: {
            readable: Array<string>
            shownToPeople: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location">
          }
        } | null
        packages: Array<{
          name: string
          title: string
          version: string
          data: Array<{
            kinds: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location">
            places: Array<"input" | "from_outside" | "to_model" | "to_system">
            then: "let_through" | "note" | "hide" | "ask" | "refuse"
          }>
          own: Array<{
            name: string
            places: Array<"input" | "from_outside" | "to_model" | "to_system">
            then: "let_through" | "note" | "hide" | "ask" | "refuse"
          }>
          topics: Array<{
            name: string
            about: string
            places: Array<"input" | "from_outside" | "to_model" | "to_system">
            then: "refuse" | "approval" | "note"
          }>
          harm: Array<{
            kinds: Array<"hate" | "threats" | "sexual" | "self_harm">
            level: "low" | "medium" | "high"
            places: Array<"input" | "from_outside" | "to_model" | "to_system">
            then: "let_through" | "note" | "ask" | "refuse"
          }>
          ordersWait: boolean
          waits: "too_little_memory" | "does_not_start" | "closed" | null
        }> | null
        limits: Array<"pictures" | "names" | "passwords" | "spread" | "other_orders" | "own_words" | "harm">
      }
      features?: Array<"a2a" | "budgets" | "channels" | "chat" | "connections" | "files" | "flows" | "hosted" | "knowledge" | "mcp" | "memory" | "models" | "organization_rules" | "outside_index" | "programs" | "quality" | "runs" | "sealed_box" | "settings" | "signs">
    }
  }
  /** The connections of the area to its business systems, where the secret of each lies, and which one still waits for its value. No secret is in the answer. */
  'connections.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      connections: Array<{
        name: string
        kind: string
        pausedAt: string | null
        isOfPeople: boolean
        secret: {
          source: "stored" | "file" | "environment" | "vault" | "aws" | "azure"
          kept: {
            changedBy: {
              id: string
              name: string | null
            }
            changedAt: string
            hasOldKey: boolean
            endsAt: string | null
            oldUntil: string | null
          } | null
        } | null
        functionSecrets: Array<{
          source: "stored" | "file" | "environment" | "vault" | "aws" | "azure"
          kept: {
            changedBy: {
              id: string
              name: string | null
            }
            changedAt: string
            hasOldKey: boolean
            endsAt: string | null
            oldUntil: string | null
          } | null
          name: string
        }>
        eventSecret?: {
          source: "stored" | "file" | "environment" | "vault" | "aws" | "azure"
          kept: {
            changedBy: {
              id: string
              name: string | null
            }
            changedAt: string
            hasOldKey: boolean
            endsAt: string | null
            oldUntil: string | null
          } | null
        }
        ready?: {
          app: string
          system: string
          way: "key" | "program" | "certificate" | "area" | "person" | "service_account"
          account: {
            state: "none" | "ready" | "over" | "taken_back"
            agreedBy: {
              id: string
              name: string | null
            } | null
            connectedAt: string | null
          } | null
          look: {
            at: string
            account: {
              id: string
              name: string
            } | null
            problem: {
              code: string
              message: string
            } | null
          } | null
          lacks: {
            rights: Array<{
              right: string
              title: {
                en: string
                de: string
              }
            }>
            page: string
          } | null
          allows: {
            actions: Array<string> | null
            starts: Array<string> | null
            only: Record<string, Record<string, Array<string>>>
          }
          actsFor: Array<string> | null
          people: number | null
          usedAt: string | null
          fields: Record<string, string>
          isMadeUp: boolean
        }
        lastTest?: {
          ok: boolean
          code?: string
          at: string
          by: {
            id: string
            name: string | null
          } | null
          goodAt: string | null
          refusedSince: string | null
        } | null
        waiting?: number
        from?: "file" | "page"
        test?: boolean
        system?: string | null
        usedBy?: Array<string>
      }>
      unused: Array<{
        changedBy: {
          id: string
          name: string | null
        }
        changedAt: string
        hasOldKey: boolean
        endsAt: string | null
        oldUntil: string | null
        name: string
      }>
    }
  }
  /** What a page asks for each kind of connection that it can save: the fields of its settings, and of each way to sign in. */
  'connections.forms': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      forms: Array<{
        kind: "app" | "http" | "mcp" | "servicenow" | "sharepoint" | "sql" | "worker" | "a2a"
        system: {
          id: string
          title: string
          port: number
        } | null
        fields: Array<{
          name: string
          type: "text" | "number" | "choice" | "long_text" | "yes" | "list" | "words" | "group" | "entries"
          isRequired: boolean
          choices?: Array<string>
          least?: number
          most?: number
          longest?: number
          usual?: string | number
          fields?: Array<{
            name: string
            type: "text" | "number" | "choice" | "long_text" | "yes" | "list" | "words" | "group" | "entries"
            isRequired: boolean
            choices?: Array<string>
            least?: number
            most?: number
            longest?: number
            usual?: string | number
          }>
        }>
        account: Array<{
          name: string
          type: "text" | "number" | "choice" | "long_text" | "yes" | "list" | "words" | "group" | "entries"
          isRequired: boolean
          choices?: Array<string>
          least?: number
          most?: number
          longest?: number
          usual?: string | number
          fields?: Array<{
            name: string
            type: "text" | "number" | "choice" | "long_text" | "yes" | "list" | "words" | "group" | "entries"
            isRequired: boolean
            choices?: Array<string>
            least?: number
            most?: number
            longest?: number
            usual?: string | number
          }>
        }>
        signIn: Array<{
          way: string
          isOne: boolean
          isUsual: boolean
          isBeside?: boolean
          fields: Array<{
            name: string
            type: "text" | "number" | "choice" | "long_text" | "yes" | "list" | "words" | "group" | "entries"
            isRequired: boolean
            choices?: Array<string>
            least?: number
            most?: number
            longest?: number
            usual?: string | number
            fields?: Array<{
              name: string
              type: "text" | "number" | "choice" | "long_text" | "yes" | "list" | "words" | "group" | "entries"
              isRequired: boolean
              choices?: Array<string>
              least?: number
              most?: number
              longest?: number
              usual?: string | number
            }>
          }>
        }>
      }>
      entra: {
        token_url: string
        signed: {
          as: string
          algorithm: string
          certificate_as: string
        }
      }
    }
  }
  /** What the settings say about a connection: where it leads, how it signs in, which parts its secret has, and until when its certificate holds. No secret is in the answer. */
  'connections.get': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: undefined
    answer: {
      kind: string
      from: "file" | "page"
      change: number | null
      settings: Record<string, unknown>
      test: boolean
      parts: Array<{
        name: string
        isRequired: boolean
        isLong: boolean
      }>
      secret: "kept" | "missing" | "none" | "elsewhere"
      missing: Array<string>
      certificate: {
        name: string | null
        issuer: string | null
        from: string
        until: string
      } | null
      certificateProblem: string | null
      endsAt: string | null
      oldUntil: string | null
      mayGoOn: boolean
      eventSecret: {
        state: "kept" | "missing" | "elsewhere"
        endsAt: string | null
        oldUntil: string | null
      } | null
      isInFile: boolean
      takeOver: {
        problem: string | null
      } | null
      lastTest: {
        ok: boolean
        version: string | null
        steps: Array<{
          question: "reached" | "certificate" | "sign_in" | "can_read" | "no_write"
          state: "yes" | "no" | "not_tested"
          code?: string
          message: string
          ms?: number
          count?: number
        }>
        warnings: Array<string>
        code?: string
        message?: string
        old?: {
          works: boolean
          until: string | null
        }
        at: string
        by: {
          id: string
          name: string | null
        } | null
        goodAt: string | null
        refusedSince: string | null
      } | null
      waiting: number
      timeZone: string
    }
  }
  /** Saves a connection, a new one or another version of one that a page has saved, and its secret. It is a change of the setting `connections.<name>` with its rules: another address or another way to sign in of an existing one needs a second administrator. The secret is held to the settings first: a key that does not fit, or a certificate that has ended, is not taken. */
  'connections.save': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      settings: Record<string, unknown>
      secret: Record<string, string> | null
      secretEndsAt?: string | null
      test: boolean
      replaces: number | null
      reason: string
      kind: "app" | "http" | "mcp" | "servicenow" | "sharepoint" | "sql" | "worker"
    }
    answer: {
      state: "changed" | "waits"
      number: number | null
      proposal: string | null
      secret: "kept" | "missing" | "none"
    }
  }
  /** Takes a connection of the settings file over into the Console, as it is, with a copy of its secret that nobody sees. From then on pages change it, and what the file says of it does not count. The way back is `settings.back` of `connections.<name>` with 0. */
  'connections.take_over': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      replaces: number | null
      reason: string
    }
    answer: {
      state: "changed" | "waits"
      number: number | null
      proposal: string | null
      secret: "kept" | "missing" | "none"
    }
  }
  /** Tests a connection, question by question: does the system answer, is its certificate right, does it take the account, can the account read, and can it only read. The secret that the connection has now is tried alone; when it is refused, so is the one that goes on beside it. It changes nothing: of a database it asks for a new table, which the database has to refuse. Where each person has an account of their own, the one of whoever asks is tried. */
  'connections.test': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: undefined
    answer: {
      ok: boolean
      version: string | null
      steps: Array<{
        question: "reached" | "certificate" | "sign_in" | "can_read" | "no_write"
        state: "yes" | "no" | "not_tested"
        code?: string
        message: string
        ms?: number
        count?: number
      }>
      warnings: Array<string>
      code?: string
      message?: string
      old?: {
        works: boolean
        until: string | null
      }
      ready?: {
        app: string
        system: string
        way: "key" | "program" | "certificate" | "area" | "person" | "service_account"
        account: {
          state: "none" | "ready" | "over" | "taken_back"
          agreedBy: {
            id: string
            name: string | null
          } | null
          connectedAt: string | null
        } | null
        look: {
          at: string
          account: {
            id: string
            name: string
          } | null
          problem: {
            code: string
            message: string
          } | null
        } | null
        lacks: {
          rights: Array<{
            right: string
            title: {
              en: string
              de: string
            }
          }>
          page: string
        } | null
        allows: {
          actions: Array<string> | null
          starts: Array<string> | null
          only: Record<string, Record<string, Array<string>>>
        }
        actsFor: Array<string> | null
        people: number | null
        usedAt: string | null
        fields: Record<string, string>
        isMadeUp: boolean
      }
    }
  }
  /** Tests a database with settings and a secret that are not saved yet, question by question. The last question asks for a new table, which the database has to refuse. Nothing of it is kept. Without a secret, the one that is kept is tried, when it was given for the same place and the same account. */
  'connections.try': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      settings: Record<string, unknown>
      secret: Record<string, string> | null
      test: boolean
      replaces: number | null
      kind: "sql"
    }
    answer: {
      ok: boolean
      version: string | null
      steps: Array<{
        question: "reached" | "certificate" | "sign_in" | "can_read" | "no_write"
        state: "yes" | "no" | "not_tested"
        code?: string
        message: string
        ms?: number
        count?: number
      }>
      warnings: Array<string>
      code?: string
      message?: string
      old?: {
        works: boolean
        until: string | null
      }
    }
  }
  /** What works with a connection: the agents and workflows of every package in use, the reads and actions with which they do it, whether a person is asked before, what begins when something happens there, and the runs that wait until it works again. */
  'connections.uses': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: undefined
    answer: {
      packages: Array<{
        title: string
        package: string
        version: string
        isActive: boolean
        who: Array<{
          id: string
          title: string
          kind: "agent" | "workflow"
          hasAccess: boolean
        }>
        calls: Array<{
          id: string
          title: string
          part: "reads" | "actions"
          calls: {
            action: string
            version: string
          } | null
          asks: "never" | "sometimes" | "always"
          undoes: string | null
        }>
        starts: Array<{
          id: string
          title: string
          workflow: string
          start: string
          version: string
        }>
      }>
      runs: Array<{
        id: string
        workflow: string
        workflowTitle: string | null
        since: string
      }>
    }
  }
  /** Who added, changed or removed a connection, connected or took back its account, and gave it another secret or took it away, the newest first. It is what the record of the area says. */
  'connections.changes': {
    params: {
      area: string
      connection: string
    }
    query: {
      before?: number
    }
    body: undefined
    answer: {
      changes: Array<{
        number: number
        what: "account_connected" | "account_taken_back" | "secret_stored" | "secret_removed" | "secret_end_set" | "old_secret_ended" | "added" | "changed" | "removed" | "taken_over" | "given_back"
        by: {
          id: string
          name: string | null
        } | null
        at: string
      }>
      more: boolean
    }
  }
  /** Gives the Runtime the secret of a connection with `secret: stored`, or another one in its place. The next call signs in with it. Nobody can read it back. */
  'connections.put_secret': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      value?: string
      parts?: Record<string, string>
      endsAt?: string | null
      oldUntil?: string | null
    }
    answer: {
      wasCut: boolean
    }
  }
  /** The Runtime forgets the secret that an administrator gave it. Calls that need it do not leave until there is another one. */
  'connections.remove_secret': {
    params: {
      area: string
      connection: string
    }
    query: {
      part?: string
    }
    body: undefined
    answer: null
  }
  /** Says when the secret of a connection ends, or that nobody knows it. The operators hear of it 14 days before. A certificate says its last day itself, and no later one counts. */
  'connections.set_secret_end': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      endsAt: string | null
      part?: string
    }
    answer: null
  }
  /** The secret of before does not go on beside the new one any more. The Runtime forgets it, and the next call uses the new one alone. */
  'connections.end_old_secret': {
    params: {
      area: string
      connection: string
    }
    query: {
      part?: string
    }
    body: undefined
    answer: null
  }
  /** The connections of the area to MCP servers, and the well-known servers that it can add. */
  'mcp_servers.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      connections: Array<{
        name: string
        address: string
        server: string | null
        way: "none" | "key" | "header" | "program" | "person"
        header: string | null
        from: "file" | "page"
        needsSecret: boolean
        pausedAt: string | null
        allow: {
          tools: Array<string>
          texts: Array<string>
          prompts: Array<string>
        } | null
        passOn: Array<string>
        test: boolean
        change: number | null
      }>
      servers: Array<{
        id: string
        name: string
        group: "files" | "code" | "work" | "data" | "knowledge" | "customers" | "money" | "talk" | "design"
        address: string
        signIn: Array<"none" | "key" | "header" | "program" | "person">
        about: {
          en: string
          de: string
        }
        docs: string
      }>
      others: boolean
      hosts: Array<string>
      canSave: boolean
      redirectUri: string
      document: string
    }
  }
  /** Asks an MCP server that nobody has saved what it offers and how it wants a sign-in. Without `signIn`, the Runtime finds that out by itself. A secret is used for this question alone. Nothing is saved, and nothing is called there. */
  'mcp_servers.look': {
    params: {
      area: string
    }
    query: undefined
    body: {
      address: string
      signIn: {
        way: "none"
      } | {
        way: "key"
        secret: string | null
      } | {
        way: "header"
        header: string
        secret: string | null
      } | {
        way: "program"
        issuer: string | null
        client: {
          id: string
          secret: string | null
        } | null
      } | {
        way: "person"
        issuer: string | null
        client: {
          id: string
          secret: string | null
        } | null
      } | null
    }
    answer: {
      way: "none" | "key" | "header" | "program" | "person"
      service: {
        issuer: string
        host: string
        program: "document" | "registration" | "by_hand" | null
        person: "document" | "registration" | "by_hand" | null
        scopes: Array<string>
      } | null
      noService: string | null
      tokenHoldsS: number | null
      offer: {
        name: string | null
        version: string | null
        protocol: string
        instructions: string | null
        tools: Array<{
          name: string
          title: string | null
          description: string | null
          effect: "reads" | "changes" | "final" | "wide"
          hasOrders: boolean
          problem: string | null
        }>
        texts: Array<{
          address: string
          name: string
          description: string | null
          fields: Array<string>
          mediaType: string | null
          size: number | null
          problem: string | null
        }>
        prompts: Array<{
          name: string
          title: string | null
          description: string | null
          values: Array<string>
        }>
      } | null
      problem: {
        code: string
        message: string
      } | null
    }
  }
  /** Asks the server of a connection what it offers now. On a server where each person signs in, that is what the account of the caller sees. */
  'mcp_servers.look_again': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: undefined
    answer: {
      way: "none" | "key" | "header" | "program" | "person"
      service: {
        issuer: string
        host: string
        program: "document" | "registration" | "by_hand" | null
        person: "document" | "registration" | "by_hand" | null
        scopes: Array<string>
      } | null
      noService: string | null
      tokenHoldsS: number | null
      offer: {
        name: string | null
        version: string | null
        protocol: string
        instructions: string | null
        tools: Array<{
          name: string
          title: string | null
          description: string | null
          effect: "reads" | "changes" | "final" | "wide"
          hasOrders: boolean
          problem: string | null
        }>
        texts: Array<{
          address: string
          name: string
          description: string | null
          fields: Array<string>
          mediaType: string | null
          size: number | null
          problem: string | null
        }>
        prompts: Array<{
          name: string
          title: string | null
          description: string | null
          values: Array<string>
        }>
      } | null
      problem: {
        code: string
        message: string
      } | null
    }
  }
  /** One tool, text or prompt of the server as a file of a package, a draft with its place in the first line and the digest of what the server says now. For a prompt, `fixed` has the values that are always the same. */
  'mcp_servers.for_package': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      tool: string
    } | {
      text: string
    } | {
      prompt: string
      fixed?: Record<string, string>
    }
    answer: {
      text: string | null
      problem: string | null
    }
  }
  /** Saves a connection to an MCP server, a new one or another version of one that a page has saved. It is a change of the setting `connections.<name>` with its rules: another address or another sign-in of an existing one needs a second administrator. What is not in `allow` is refused to every agent. */
  'mcp_servers.save': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      address: string
      signIn: {
        way: "none"
      } | {
        way: "key"
        secret: string | null
      } | {
        way: "header"
        header: string
        secret: string | null
      } | {
        way: "program"
        issuer: string | null
        client: {
          id: string
          secret: string | null
        } | null
      } | {
        way: "person"
        issuer: string | null
        client: {
          id: string
          secret: string | null
        } | null
      } | null
      passOn: Array<string>
      allow: {
        tools: Array<string>
        texts: Array<string>
        prompts: Array<string>
      }
      test: boolean
      replaces: number | null
      reason: string
    }
    answer: {
      state: "changed" | "waits"
      number: number | null
      proposal: string | null
      secret: "kept" | "missing" | "none"
    }
  }
  /** The connections of the area to agents of other platforms, and what a page asks for a further one. */
  'other_agents.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      agents: Array<{
        name: string
        address: string
        way: string
        from: "file" | "page"
        needsSecret: boolean
        pausedAt: string | null
        reads: number
        changes: number
        test: boolean
      }>
      canSave: boolean
      hosts: Array<string>
      form: {
        forms: Array<{
          kind: "app" | "http" | "mcp" | "servicenow" | "sharepoint" | "sql" | "worker" | "a2a"
          system: {
            id: string
            title: string
            port: number
          } | null
          fields: Array<{
            name: string
            type: "text" | "number" | "choice" | "long_text" | "yes" | "list" | "words" | "group" | "entries"
            isRequired: boolean
            choices?: Array<string>
            least?: number
            most?: number
            longest?: number
            usual?: string | number
            fields?: Array<{
              name: string
              type: "text" | "number" | "choice" | "long_text" | "yes" | "list" | "words" | "group" | "entries"
              isRequired: boolean
              choices?: Array<string>
              least?: number
              most?: number
              longest?: number
              usual?: string | number
            }>
          }>
          account: Array<{
            name: string
            type: "text" | "number" | "choice" | "long_text" | "yes" | "list" | "words" | "group" | "entries"
            isRequired: boolean
            choices?: Array<string>
            least?: number
            most?: number
            longest?: number
            usual?: string | number
            fields?: Array<{
              name: string
              type: "text" | "number" | "choice" | "long_text" | "yes" | "list" | "words" | "group" | "entries"
              isRequired: boolean
              choices?: Array<string>
              least?: number
              most?: number
              longest?: number
              usual?: string | number
            }>
          }>
          signIn: Array<{
            way: string
            isOne: boolean
            isUsual: boolean
            isBeside?: boolean
            fields: Array<{
              name: string
              type: "text" | "number" | "choice" | "long_text" | "yes" | "list" | "words" | "group" | "entries"
              isRequired: boolean
              choices?: Array<string>
              least?: number
              most?: number
              longest?: number
              usual?: string | number
              fields?: Array<{
                name: string
                type: "text" | "number" | "choice" | "long_text" | "yes" | "list" | "words" | "group" | "entries"
                isRequired: boolean
                choices?: Array<string>
                least?: number
                most?: number
                longest?: number
                usual?: string | number
              }>
            }>
          }>
        }>
        entra: {
          token_url: string
          signed: {
            as: string
            algorithm: string
            certificate_as: string
          }
        }
      }
    }
  }
  /** Reads the card of an agent that nobody has saved. A host alone is enough: the protocol says where the card lies. A secret is used for this question alone. Nothing is saved, and the agent gets no task. */
  'other_agents.look': {
    params: {
      area: string
    }
    query: undefined
    body: {
      address: string
      signIn: {
        settings: Record<string, unknown>
        secret: Record<string, string>
      } | null
    }
    answer: {
      address: string
      card: {
        name: string
        version: string
        description: string | null
        provider: {
          name: string
          url: string | null
        } | null
        documentation: string | null
        signature: "right" | "none" | "unknown"
        worksAt: string | null
        speaks: string | null
        needs: Array<string>
        canCallBack: boolean
        hasMore: boolean
        signIns: Array<{
          way: "none" | "bearer" | "basic" | "certificate"
        } | {
          way: "header"
          header: string
        } | {
          way: "program"
          tokenUrl: string
          scopes: Array<string>
        } | {
          way: "other"
          name: string
        }>
        skills: Array<{
          id: string
          name: string
          description: string | null
          tags: Array<string>
          examples: Array<string>
          takes: Array<string>
          gives: Array<string>
          hasOrders: boolean
          problem: string | null
        }>
      } | null
      problem: {
        code: string
        message: string
      } | null
    }
  }
  /** What the settings say about the connection to an agent of another platform. No secret is in the answer. */
  'other_agents.get': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: undefined
    answer: {
      kind: string
      from: "file" | "page"
      change: number | null
      settings: Record<string, unknown>
      test: boolean
      parts: Array<{
        name: string
        isRequired: boolean
        isLong: boolean
      }>
      secret: "kept" | "missing" | "none" | "elsewhere"
      missing: Array<string>
      certificate: {
        name: string | null
        issuer: string | null
        from: string
        until: string
      } | null
      certificateProblem: string | null
      endsAt: string | null
      oldUntil: string | null
      mayGoOn: boolean
      eventSecret: {
        state: "kept" | "missing" | "elsewhere"
        endsAt: string | null
        oldUntil: string | null
      } | null
      isInFile: boolean
      takeOver: {
        problem: string | null
      } | null
      lastTest: {
        ok: boolean
        version: string | null
        steps: Array<{
          question: "reached" | "certificate" | "sign_in" | "can_read" | "no_write"
          state: "yes" | "no" | "not_tested"
          code?: string
          message: string
          ms?: number
          count?: number
        }>
        warnings: Array<string>
        code?: string
        message?: string
        old?: {
          works: boolean
          until: string | null
        }
        at: string
        by: {
          id: string
          name: string | null
        } | null
        goodAt: string | null
        refusedSince: string | null
      } | null
      waiting: number
      timeZone: string
    }
  }
  /** Saves the connection to an agent of another platform, a new one or another version of one that a page has saved, and its secret. It is a change of the setting `connections.<name>` with its rules: another address, another way to sign in, or something that the settings hid or wanted until now needs a second administrator. */
  'other_agents.save': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      settings: Record<string, unknown>
      secret: Record<string, string> | null
      secretEndsAt?: string | null
      test: boolean
      replaces: number | null
      reason: string
    }
    answer: {
      state: "changed" | "waits"
      number: number | null
      proposal: string | null
      secret: "kept" | "missing" | "none"
    }
  }
  /** Reads the card of an agent of a connection as it is now. */
  'other_agents.look_again': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: undefined
    answer: {
      address: string
      card: {
        name: string
        version: string
        description: string | null
        provider: {
          name: string
          url: string | null
        } | null
        documentation: string | null
        signature: "right" | "none" | "unknown"
        worksAt: string | null
        speaks: string | null
        needs: Array<string>
        canCallBack: boolean
        hasMore: boolean
        signIns: Array<{
          way: "none" | "bearer" | "basic" | "certificate"
        } | {
          way: "header"
          header: string
        } | {
          way: "program"
          tokenUrl: string
          scopes: Array<string>
        } | {
          way: "other"
          name: string
        }>
        skills: Array<{
          id: string
          name: string
          description: string | null
          tags: Array<string>
          examples: Array<string>
          takes: Array<string>
          gives: Array<string>
          hasOrders: boolean
          problem: string | null
        }>
      } | null
      problem: {
        code: string
        message: string
      } | null
    }
  }
  /** One skill of the agent as a file of a package, a draft with its place in the first line and the digest of what the card says now. */
  'other_agents.for_package': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      skill: string
    }
    answer: {
      text: string | null
      problem: string | null
    }
  }
  /** An agent of another platform tells that a task of ours has gone on. The Runtime then asks that agent at once how the task stands: what stands in the call itself is not read. */
  'other_agents.called': {
    params: {
      address: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** The workflows and the agents of the active releases that agents of other platforms can ask over A2A: whether each is switched on, who may ask it, how often that happened, and what was refused. */
  'asked.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      on: boolean
      version: number
      changed: {
        at: string
        by: {
          id: string
          name: string | null
        }
      } | null
      days: number
      offers: Array<{
        kind: "workflow" | "agent"
        package: string
        name: string
        title: string
        packageTitle: string
        release: string | null
        card: string | null
        on: boolean
        version: number
        changed: {
          at: string
          by: {
            id: string
            name: string | null
          }
        } | null
        forPrograms: boolean
        forPeople: boolean
        needs: "sign_in" | null
        callers: Array<{
          key: string
          name: string
          clientId: string | null
          hasEnded: boolean
        }>
        asked: {
          tasks: number
          failed: number
          lastAt: string | null
          by: Array<{
            key: string
            name: string
            tasks: number
            lastAt: string
          }>
        }
        refused: Array<{
          key: string | null
          name: string | null
          code: string
          message: string
          count: number
          lastAt: string
        }>
      }>
    }
  }
  /** The programs that can be named for an agent: the access keys that may ask agents or start runs, and those that the sign-in service of the company knows. */
  'asked.callers': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      callers: Array<{
        key: string
        name: string
        role: string
        clientId: string | null
        endsAt: string
        lastUsedAt: string | null
      }>
    }
  }
  /** Switches the whole area on or off for agents of other platforms. While it is off, none of its agents is there for them. What was said about each stays. */
  'asked.switch': {
    params: {
      area: string
    }
    query: undefined
    body: {
      on: boolean
      seen: number
      reason: string
    }
    answer: {
      version: number
    }
  }
  /** Says whether agents of other platforms can ask for a workflow or an agent, and which programs may. Its address comes with the first time and stays. */
  'asked.change': {
    params: {
      area: string
    }
    query: undefined
    body: {
      kind: "workflow" | "agent"
      package: string
      name: string
      on: boolean
      callers: Array<string>
      seen: number
      reason: string
    }
    answer: {
      version: number
      card: string
    }
  }
  /** The card of a workflow or an agent as others read it, or would read it once it is switched on. */
  'asked.card': {
    params: {
      area: string
    }
    query: {
      kind: "workflow" | "agent"
      package: string
      name: string
    }
    body: undefined
    answer: {
      url: string
      card: Record<string, unknown>
    }
  }
  /** The business systems that agents use with the account of the person they work for, and whether you have connected yours. */
  'my_connections.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      connections: Array<{
        connection: string
        state: "none" | "ready" | "over" | "taken_back"
        connectedAt: string | null
      }>
    }
  }
  /** Sends the browser to the sign-in service of the business system, where you agree. It is the target of a form, not of a script. `to` is the page to come back to, a path below this Runtime. */
  'my_connections.connect': {
    params: {
      area: string
      connection: string
    }
    query: {
      to?: string
    }
    body: undefined
    answer: unknown
  }
  /** Takes your access back. It is deleted here, and the next call for you is refused. What the business system keeps about it, you end there. */
  'my_connections.take_back': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** What this program is to the sign-in service of an MCP server: a client with this address as its name, the page that people come back to, and the public key with which it signs. */
  'oauth_client.document': {
    params: undefined
    query: undefined
    body: undefined
    answer: {
      client_id: string
      client_name: string
      client_uri: string
      redirect_uris: Array<string>
      grant_types: Array<string>
      response_types: Array<string>
      token_endpoint_auth_method: string
      token_endpoint_auth_signing_alg: string
      jwks: {
        keys: Array<{
          kty: string
          crv: string
          x: string
          y: string
          kid: string
          alg: string
          use: string
        }>
      }
    }
  }
  /** Sends the browser to the sign-in service of the business system, where an administrator agrees for the area. It is the target of a form, not of a script. `to` is the page to come back to, a path below this Runtime. */
  'connections.connect': {
    params: {
      area: string
      connection: string
    }
    query: {
      to?: string
    }
    body: undefined
    answer: unknown
  }
  /** Takes the account of the area back. It is deleted here, and the next call with it is refused. What the business system keeps about it, you end there. */
  'connections.take_back_account': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** The page on which a person begins to connect their account of a business system, and with `for=area` an administrator the account of the area. Questions of runs lead here. */
  'my_connections.page': {
    params: undefined
    query: {
      area: string
      connection: string
      for?: "area"
      to?: string
    }
    body: undefined
    answer: unknown
  }
  /** Where the sign-in service of a business system sends the browser back to. Register this address there. */
  'my_connections.complete': {
    params: undefined
    query: {
      state?: string
      code?: string
      error?: string
      iss?: string
    }
    body: undefined
    answer: unknown
  }
  /** Takes an event of a chat program, such as a message to the bot. `place` is the area. The answer comes as soon as the event is written down; what it leads to comes later, in the chat. The same event again does nothing. */
  'channels.take': {
    params: {
      channel: string
      place: string
    }
    query: undefined
    body: Blob
    answer: unknown
  }
  /** The chat programs in which agents of the area answer: whether each works, who answers there, and how many people are linked. */
  'channels.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      channels: Array<{
        channel: string
        title: string
        state: "no_secret" | "not_tried" | "works" | "login" | "away"
        stateAt: string
        bot: string | null
        place: string | null
        address: string
        people: number
        linked: number
        agents: Array<{
          id: string
          title: string | null
        }>
        lastAt: string | null
        refused: number
        refusedAt: string | null
      }>
      others: Array<{
        channel: string
        title: string
      }>
    }
  }
  /** Sends a message to yourself, in your own chat with the bot. `not_linked`: the bot does not know you there yet, so write to it first. */
  'channels.test': {
    params: {
      area: string
      channel: string
    }
    query: undefined
    body: {
      language: "en" | "de"
    }
    answer: {
      outcome: "sent" | "not_linked"
    }
  }
  /** Everybody who has written to a bot of the area, and who they are here. Whoever wrote last comes first. */
  'channel_links.list': {
    params: {
      area: string
    }
    query: {
      channel?: string
      state?: "linked" | "not_linked"
      search?: string
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      links: Array<{
        id: string
        channel: string
        channelTitle: string
        name: string
        linkedAt: string | null
        lastAt: string
        person: {
          id: string
          name: string
          email: string | null
        } | null
      }>
      next: string | null
    }
  }
  /** Undoes the link between a person of a chat program and their account here. From this moment they get no answers there, also none that are on their way. They can link themselves again with a new sign-in. */
  'channel_links.undo': {
    params: {
      area: string
      link: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** The chat programs in which agents of the area answer, and what is linked with your account there. */
  'my_channel_links.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      channels: Array<{
        channel: string
        title: string
      }>
      links: Array<{
        id: string
        channel: string
        channelTitle: string
        name: string
        linkedAt: string | null
        lastAt: string
      }>
    }
  }
  /** You say that the person whom the bot gave this link is you. The answer is a page with a number that you write to the bot: until then nothing is linked. It is the target of a form, not of a script. */
  'my_channel_links.claim': {
    params: {
      area: string
    }
    query: {
      link: string
    }
    body: undefined
    answer: unknown
  }
  /** Undoes a link between a chat program and your own account. From this moment you get no answers there. */
  'my_channel_links.undo': {
    params: {
      area: string
      link: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** The page behind the link of a bot: it asks for a new sign-in, and shows whose account would be linked with whom before anything is linked. */
  'my_channel_links.page': {
    params: undefined
    query: {
      area: string
      link: string
    }
    body: undefined
    answer: unknown
  }
  /** How a chat program is set up, or what is needed to set it up. No secret is in the answer. */
  'channels.get': {
    params: {
      area: string
      channel: string
    }
    query: undefined
    body: undefined
    answer: {
      channel: string
      title: string
      from: "file" | "page" | null
      change: number | null
      settings: Record<string, unknown> | null
      secrets: Array<{
        name: string
        state: "kept" | "missing" | "elsewhere"
        changedBy: {
          id: string
          name: string | null
        } | null
        changedAt: string | null
        until: string | null
      }>
      isReady: boolean
      address: string
      reach: "seen" | "open" | "not_encrypted" | "inside" | "unknown"
      canKnowPeople: boolean
      hasAppFile: boolean
      appLink: string | null
      rights: Array<string>
      agents: Array<{
        id: string
        title: string
      }>
      canChange: boolean
      timeZone: string
    }
  }
  /** Sets up a chat program, or changes how it is set up, with the secrets of its bot in the same step. A secret that cannot be right is not taken. With another bot, the secrets of the one before are deleted. The answer comes when the chat program was asked whether it takes the bot. */
  'channels.save': {
    params: {
      area: string
      channel: string
    }
    query: undefined
    body: {
      settings: Record<string, unknown>
      secrets?: Record<string, string>
      replaces: number | null
      reason: string
    }
    answer: {
      state: "changed" | "waits"
      number: number | null
      proposal: string | null
    }
  }
  /** Gives the bot of a chat program a secret, or another one in its place. The chat program is asked at once whether it takes it. Nobody can read it back. */
  'channels.put_secret': {
    params: {
      area: string
      channel: string
      secret: string
    }
    query: undefined
    body: {
      value: string
    }
    answer: null
  }
  /** The Runtime forgets a secret of the bot. Without one that it needs, no answer goes out until there is another. */
  'channels.remove_secret': {
    params: {
      area: string
      channel: string
      secret: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** The file that the administrator of the chat program installs there, with the name and the colour of the bot and the address of this Runtime. There is no secret in it. */
  'channels.app_file': {
    params: {
      area: string
      channel: string
    }
    query: undefined
    body: undefined
    answer: unknown
  }
  /** Everybody who has a role in the area, by name, and where each role comes from. */
  'people.list': {
    params: {
      area: string
    }
    query: {
      role?: string
      search?: string
      after?: string
      limit?: number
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
      next: string | null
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
  /** Somebody has left: takes every role in the area away from them, also those of the settings. Those come back when they sign in again and are still in the group. Nobody can say it about themselves. */
  'people.has_left': {
    params: {
      area: string
      person: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** The access keys of the area, the newest first, also those that have ended. Never the key itself. */
  'access_keys.list': {
    params: {
      area: string
    }
    query: {
      search?: string
      only?: "working"
      before?: string
      limit?: number
    }
    body: undefined
    answer: {
      keys: Array<{
        id: string
        name: string
        start: string
        role: "builder" | "approver" | "operator" | "auditor" | "administrator" | "worker" | "agent" | "caller"
        worker: {
          connection: string
          functions: Array<string>
        } | null
        agent: {
          package: string
          agent: string
          workflow: string
        } | null
        clientId: string | null
        createdBy: string
        createdByName: string | null
        createdAt: string
        endsAt: string
        lastUsedAt: string | null
        revokedAt: string | null
      }>
      more: boolean
      next: string | null
    }
  }
  /** Makes an access key for a program. The answer has the key, and no later one does. It ends after a year at the latest. A key of the role `worker` names the connection and the functions of its action worker. A key of the role `agent` names the agent of another kit that comes with it to the open door. A key of the role `caller` does nothing but ask the agents of this Runtime over A2A, those that name it. */
  'access_keys.create': {
    params: {
      area: string
    }
    query: undefined
    body: {
      name: string
      role: "builder" | "operator" | "auditor" | "administrator" | "worker" | "agent" | "caller"
      worker?: {
        connection: string
        functions: Array<string>
      }
      agent?: {
        package: string
        agent: string
        workflow: string
      }
      client?: {
        id: string
      }
      endsAt: string
    }
    answer: {
      id: string
      key: string | null
      endsAt: string
    }
  }
  /** What a new key can be for: the connections of the kind `worker` with the functions that the active packages call and the settings name, and the agents of the active packages with the workflows in which they work and those of their tools that the open door does not give, because they need a person. */
  'access_keys.choices': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      workers: Array<{
        connection: string
        functions: Array<{
          name: string
          usedBy: Array<{
            package: string
            title: string
          }>
          secrets: Array<string>
        }>
      }>
      agents: Array<{
        package: string
        packageTitle: string
        agent: string
        title: string
        workflows: Array<{
          id: string
          title: string
        }>
        forPerson: Array<{
          kind: "read" | "action"
          id: string
          title: string
        }>
      }>
      clients: boolean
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
  /** The agents and workflows that may use connections of the area, who answers for each, and which ones of the active packages still have no access. */
  'identities.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      identities: Array<{
        kind: "agent" | "workflow"
        package: string
        id: string
        title: string | null
        needs: Array<string>
        sponsor: {
          id: string
          name: string
          isHere: boolean
        }
        until: string
        connections: Record<string, string>
        state: "active" | "sponsor_gone" | "paused"
        pausesAt: string | null
        changedBy: {
          id: string
          name: string | null
        }
        changedAt: string
      }>
      shared: Array<{
        account: string
        usedBy: Array<{
          kind: "agent" | "workflow"
          package: string
          id: string
        }>
      }>
      missing: Array<{
        kind: "agent" | "workflow"
        package: string
        id: string
        title: string
        connections: Array<string>
      }>
    }
  }
  /** Says who answers for an agent or a workflow, until which day, and which connections it may use. It holds from the next call on. */
  'identities.put': {
    params: {
      area: string
      kind: "agent" | "workflow"
      package: string
      id: string
    }
    query: undefined
    body: {
      sponsor: string
      until: string
      connections: Record<string, string>
      seen?: string | null
    }
    answer: {
      shared: Array<{
        account: string
        usedBy: Array<{
          kind: "agent" | "workflow"
          package: string
          id: string
        }>
      }>
    }
  }
  /** From now on the agent or the workflow may use no connection. What is out at a system comes to its end. */
  'identities.remove': {
    params: {
      area: string
      kind: "agent" | "workflow"
      package: string
      id: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** The agents of the active releases, and of those with open runs: who answers for each, whether something stops it, what it did and cost today, and what is wrong with it. */
  'agents.list': {
    params: {
      area: string
    }
    query: {
      search?: string
      only?: "problems" | "stopped" | "limits"
      from?: number
      limit?: number
    }
    body: undefined
    answer: {
      day: string
      timeZone: string
      agents: Array<{
        package: string
        packageTitle: string
        id: string
        title: string
        level: "native" | "governed"
        door: {
          keys: number
          runs: number
          runsWithoutCase: number
        } | null
        release: {
          id: string
          version: string
          isActive: boolean
        }
        workflows: Array<{
          id: string
          title: string
          openRuns: number
        }>
        sponsor: {
          id: string
          name: string
          isHere: boolean
        } | null
        until: string | null
        state: "active" | "partly_stopped" | "stopped"
        stops: Array<string>
        today: {
          runs: number
          costUsd: string
          callsWithoutPrice: number
        }
        openRuns: number
        problems: Array<"unknown_results" | "paused" | "sponsor_gone" | "no_sponsor" | "no_access" | "no_model" | "limit_full" | "limit_near" | "no_price">
      }>
      found: number
      all: number
      withProblems: number
      stopped: number
      nearLimits: number
      openRuns: number
    }
  }
  /** One agent: what its package lets it do, its limits with how much of them is used, and its last actions. */
  'agents.get': {
    params: {
      area: string
      package: string
      agent: string
    }
    query: undefined
    body: undefined
    answer: {
      day: string
      timeZone: string
      openRuns: number
      agent: {
        package: string
        packageTitle: string
        id: string
        title: string
        level: "native" | "governed"
        door: {
          keys: number
          runs: number
          runsWithoutCase: number
        } | null
        release: {
          id: string
          version: string
          isActive: boolean
        }
        workflows: Array<{
          id: string
          title: string
          openRuns: number
        }>
        sponsor: {
          id: string
          name: string
          isHere: boolean
        } | null
        until: string | null
        state: "active" | "partly_stopped" | "stopped"
        stops: Array<string>
        today: {
          runs: number
          costUsd: string
          callsWithoutPrice: number
        }
        openRuns: number
        problems: Array<"unknown_results" | "paused" | "sponsor_gone" | "no_sponsor" | "no_access" | "no_model" | "limit_full" | "limit_near" | "no_price">
        description: string | null
        mode: "read" | "act"
        model: {
          role: string
          connection: string | null
          name: string | null
        }
        step: {
          money: {
            amount: string
            currency: string
          }
          modelCalls: number
          toolCalls: number | null
          time: string | null
        }
        helpers: Array<{
          id: string
          title: string
        }>
        askedBy: Array<{
          id: string
          title: string
        }>
        tools: Array<{
          id: string
          title: string
          kind: "read" | "action" | "rule"
          description: string | null
          connection: string | null
          account: string | null
          isForHelpers: boolean
          isRefused: boolean
          change: {
            effect: "reversible" | "compensated" | "final"
            undo: {
              id: string
              title: string
            } | null
            approval: {
              when: string
              by: string
              people: number
            } | null
            limits: Array<{
              per: "hour" | "day" | "week" | "month" | "case"
              for: "agent" | "workflow" | "person" | "area"
              currency: string | null
              max: string
              used: string | null
              workflow: string | null
              until: string | null
              isNear: boolean
              isFull: boolean
            }>
            noLimit: string | null
          } | null
        }>
        sameName: Array<{
          package: string
          packageTitle: string
          title: string
        }>
        actions: Array<{
          id: string
          runId: string
          workflow: string
          action: string
          title: string | null
          state: "claimed" | "sent" | "done" | "failed" | "unknown"
          at: string
          endedAt: string | null
          problem: string | null
        }>
      }
    }
  }
  /** What the calls of models cost by day, agent, workflow and model, counted from the record of the runs. Of today, when no days are given; 92 days at most. */
  'costs.list': {
    params: {
      area: string
    }
    query: {
      from?: string
      to?: string
    }
    body: undefined
    answer: {
      timeZone: string
      today: string
      from: string
      to: string
      total: {
        costUsd: string
        calls: number
        callsWithoutPrice: number
        runs: number
        tokensIn: number
        tokensOut: number
      }
      days: Array<{
        costUsd: string
        calls: number
        callsWithoutPrice: number
        runs: number
        tokensIn: number
        tokensOut: number
        day: string
      }>
      agents: Array<{
        costUsd: string
        calls: number
        callsWithoutPrice: number
        runs: number
        tokensIn: number
        tokensOut: number
        package: string
        agent: string
        title: string | null
      }>
      workflows: Array<{
        costUsd: string
        calls: number
        callsWithoutPrice: number
        runs: number
        tokensIn: number
        tokensOut: number
        package: string
        workflow: string
        title: string | null
      }>
      models: Array<{
        costUsd: string
        calls: number
        callsWithoutPrice: number
        runs: number
        tokensIn: number
        tokensOut: number
        connection: string | null
        model: string | null
      }>
    }
  }
  /** The budgets of the area for the day, the week or the month that runs now: how much is used, how much is set aside for runs at work, and how many runs wait. A new budget and a change are settings with the name `budgets.<id>`. */
  'budgets.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      timeZone: string
      locked: boolean
      twoPeople: boolean
      budgets: Array<{
        id: string
        for: "unit" | "area" | "package" | "other_packages" | "agent" | "person" | "access_key"
        unit: string | null
        package: string | null
        packageTitle: string | null
        agent: string | null
        agentTitle: string | null
        per: "day" | "week" | "month"
        what: "money" | "tokens" | "runs"
        limit: string
        atEnd: "warn" | "wait" | "refuse"
        locked: boolean
        twoPeople: boolean
        start: string
        end: string
        all: {
          subject: {
            id: string
            name: string | null
          } | null
          limit: string
          used: string
          guessed: string
          held: string
          isFull: boolean
          hasNothingFree: boolean
          warnedAt: string | null
          stoppedAt: string | null
          waiting: number
          waitingSince: string | null
          given: Array<{
            id: string
            amount: string
            reason: string
            by: {
              id: string
              name: string | null
            }
            at: string
            forAll: boolean
          }>
        } | null
        each: {
          count: number
          limit: string
          those: Array<{
            subject: {
              id: string
              name: string | null
            } | null
            limit: string
            used: string
            guessed: string
            held: string
            isFull: boolean
            hasNothingFree: boolean
            warnedAt: string | null
            stoppedAt: string | null
            waiting: number
            waitingSince: string | null
            given: Array<{
              id: string
              amount: string
              reason: string
              by: {
                id: string
                name: string | null
              }
              at: string
              forAll: boolean
            }>
          }>
        } | null
      }>
    }
  }
  /** Gives more of a budget for the day, the week or the month that runs now, with a reason that stands in the record. Runs that wait begin at once, as far as it goes. For good, the budget itself is changed. With the header Idempotency-Key, the same request can be sent again and gives once. */
  'budgets.give': {
    params: {
      area: string
      budget: string
    }
    query: undefined
    body: {
      subject?: string
      amount: string
      reason: string
      limit: string
      until: string
    }
    answer: {
      isNew: boolean
    }
  }
  /** How good the work of each agent is: the average of its judged runs of the last seven days from 1 to 5, by how much that changed, and what somebody has to know. What is judged is a setting with the name `quality.<id>`. */
  'quality.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      timeZone: string
      today: string
      locked: boolean
      twoPeople: boolean
      caseTests: "on" | "off" | "no_studio"
      agents: Array<{
        id: string | null
        package: string
        packageTitle: string | null
        agent: string
        agentTitle: string | null
        setting: {
          judges: Array<{
            id: string
            title: string
          }>
          percent: number
          atLeast: number
          atMost: number
          money: string
          warnUnder: number | null
        } | null
        locked: boolean
        twoPeople: boolean
        runs: number
        judged: number
        average: number | null
        change: {
          by: number
          since: string | null
        } | null
        warnings: Array<{
          why: "under"
          day: string
          days: number
          average: number
          judged: number
          limit: number
        } | {
          why: "fell"
          day: string
          version: string
          since: string
          average: number
          judged: number
          before: number
        }>
        isUnsure: boolean
        newest: {
          day: string
          chosen: number
          judged: number
          waits: number
          leftOut: number
          noResult: number
          problem: string | null
        } | null
        spentToday: string
      }>
    }
  }
  /** The scores of one agent day by day, with the releases that came in between, what each judge said, and how often people and judges say the same. */
  'quality.days': {
    params: {
      area: string
    }
    query: {
      package: string
      agent: string
      days?: number
    }
    body: undefined
    answer: {
      timeZone: string
      from: string
      to: string
      warnUnder: number | null
      days: Array<{
        day: string
        average: number | null
        runs: number
        chosen: number
        judged: number
        waits: number
        leftOut: number
        noResult: number
        problem: string | null
        marksGood: number
        marksBad: number
        warned: "under" | "fell" | null
        versions: Array<{
          version: string
          average: number | null
          judged: number
          runs: number
        }>
      }>
      releases: Array<{
        version: string
        day: string
        at: string
      }>
      judges: Array<{
        id: string
        title: string
        average: number
        judged: number
        low: number
      }>
      people: {
        good: number
        bad: number
        compared: number
        agreed: number
      }
    }
  }
  /** The runs that were judged, the newest day first, with what each judge said. `low`: only those that a judge did not find good. */
  'quality.runs': {
    params: {
      area: string
    }
    query: {
      package?: string
      agent?: string
      low?: "true" | "false"
      before?: string
      limit?: number
    }
    body: undefined
    answer: {
      runs: Array<{
        run: string
        caseKey: string
        subject: string | null
        package: string
        agent: string
        agentTitle: string | null
        day: string
        version: string
        why: "sample" | "mark" | "repair"
        state: "waits" | "judged" | "none" | "left"
        problem: string | null
        score: number | null
        isLow: boolean
        judges: Array<{
          id: string
          title: string
          result: number | null
          least: number
          most: number
          goodFrom: number
          problem: string | null
          model: string | null
          reason: string | null
          at: string
        }>
        words: "shown" | "hidden" | "others_data"
        caseTest: {
          id: string
          state: "draft" | "asked" | "agreed" | "sent"
        } | null
        mayMakeTest: boolean
      }>
      next: string | null
    }
  }
  /** The agents whose work can be judged, the judges that can look at it, how many of its runs end well on a day, and what one judgement is going to cost. */
  'quality.choices': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      agents: Array<{
        package: string
        packageTitle: string
        agent: string
        agentTitle: string
        runsADay: number
        judges: Array<{
          judge: {
            judge?: string
            ready?: string
            version?: number
          }
          id: string
          title: string
          about: string | null
          role: string | null
          isMissing: boolean
          costUsd: number | null
        }>
      }>
    }
  }
  /** What judges and people say about one run. Whoever has only a role that a package names gets their own mark alone, of a run that works in their name. */
  'quality.run': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: undefined
    answer: {
      judged: Array<{
        run: string
        caseKey: string
        subject: string | null
        package: string
        agent: string
        agentTitle: string | null
        day: string
        version: string
        why: "sample" | "mark" | "repair"
        state: "waits" | "judged" | "none" | "left"
        problem: string | null
        score: number | null
        isLow: boolean
        judges: Array<{
          id: string
          title: string
          result: number | null
          least: number
          most: number
          goodFrom: number
          problem: string | null
          model: string | null
          reason: string | null
          at: string
        }>
        words: "shown" | "hidden" | "others_data"
        caseTest: {
          id: string
          state: "draft" | "asked" | "agreed" | "sent"
        } | null
        mayMakeTest: boolean
      }>
      marks: Array<{
        by: {
          id: string
          name: string | null
        }
        good: boolean
        why: string | null
        at: string
        isMine: boolean
      }>
      mayMark: boolean
      caseTest: {
        id: string
        state: "draft" | "asked" | "agreed" | "sent"
      } | null
      mayMakeTest: boolean
    }
  }
  /** Says whether a run was good, with one line why. A person has one mark for a run, and a new one takes the place of the old one. The work in a run with a bad mark is always judged, where the area judges it. */
  'quality.mark': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: {
      good: boolean
      why?: string
    }
    answer: null
  }
  /** Takes the own mark of a run back. */
  'quality.unmark': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** Makes a draft of a test out of a run that is over, with made-up data in the place of people, or finds the one that somebody has made of it. Nothing leaves the Runtime. */
  'case_tests.make': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: Record<string, never>
    answer: {
      id: string
      revision: number
    }
  }
  /** The tests that were made out of cases of this area, the newest first, 50 at a time, all or those of a state or a case: who made each one, who agreed to it, and whether Studio has it. */
  'case_tests.list': {
    params: {
      area: string
    }
    query: {
      state?: "draft" | "asked" | "agreed" | "sent"
      search?: string
      before?: string
    }
    body: undefined
    answer: {
      timeZone: string
      caseTests: "on" | "off" | "no_studio"
      tests: Array<{
        id: string
        run: string
        caseKey: string
        subject: string | null
        package: string
        packageTitle: string | null
        version: string
        state: "draft" | "asked" | "agreed" | "sent"
        made: {
          by: {
            id: string
            name: string | null
          }
          at: string
        }
        asked: {
          by: {
            id: string
            name: string | null
          }
          at: string
        } | null
        returned: {
          by: {
            id: string
            name: string | null
          }
          at: string
        } | null
        agreed: {
          by: {
            id: string
            name: string | null
          }
          at: string
        } | null
        waits: string | null
        sentAt: string | null
      }>
      next: string | null
      counts: {
        draft: number
        asked: number
        agreed: number
        sent: number
      }
    }
  }
  /** One test out of a case, with each made-up value marked, what a person said would have been right, and what the caller may do with it. */
  'case_tests.get': {
    params: {
      area: string
      test: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      run: string
      caseKey: string
      subject: string | null
      package: string
      packageTitle: string | null
      version: string
      state: "draft" | "asked" | "agreed" | "sent"
      made: {
        by: {
          id: string
          name: string | null
        }
        at: string
      }
      asked: {
        by: {
          id: string
          name: string | null
        }
        at: string
      } | null
      returned: {
        by: {
          id: string
          name: string | null
        }
        at: string
      } | null
      agreed: {
        by: {
          id: string
          name: string | null
        }
        at: string
      } | null
      waits: string | null
      sentAt: string | null
      timeZone: string
      revision: number
      may: Array<"change" | "agree" | "return" | "withdraw">
      words: "shown" | "hidden" | "others_data"
      open: {
        shown: {
          workflow: {
            id: string
            title: string
          }
          at: string
          input: Array<{
            name: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
            }>
            value: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
            }>
            plain?: string | number | boolean
          }>
          files: Array<{
            name: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
            }>
            text: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
            }> | null
          }>
          recorded: Array<{
            kind: "read" | "action" | "function"
            id: string
            title: string
            after: string | null
            asked: Array<{
              name: Array<{
                text: string
                kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
              }>
              value: Array<{
                text: string
                kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
              }>
              plain?: string | number | boolean
            }>
            gave: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
            }> | null
            refused: string | null
          }>
          documents: Array<{
            connection: string
            title: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
            }>
            text: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
            }>
          }>
          memory: Array<{
            agent: string
            title: string
            about: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
            }> | null
            text: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
            }>
          }>
          kept: Array<{
            name: string
            when: "before" | "after"
            value: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
            }>
          }>
          answers: Array<{
            step: string
            title: string
            by: string | null
            answer: "yes" | "no" | "none" | null
            after: string | null
            value: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
            }> | null
            reason: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
            }> | null
          }>
          end: {
            result: string | null
            state: string
            actions: Array<{
              action: string
              title: string
              times: number
              fields: Array<{
                name: Array<{
                  text: string
                  kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
                }>
                value: Array<{
                  text: string
                  kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
                }>
                plain?: string | number | boolean
              }>
            }>
          }
          replaced: Array<{
            kind: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "own" | "id" | "date" | "by_hand"
            count: number
          }>
          could: {
            results: Array<string>
            actions: Array<{
              id: string
              title: string
            }>
          }
        }
        notes: Array<"waited_for_event" | "no_known_end" | "file_without_text" | "long_file">
        judges: Array<{
          judge: string
          title: string
        }>
        right: {
          asItWas: boolean
          text: string
          result: string | null
          actions: Array<{
            action: string
            times: number
            at: number | null
            with: Record<string, unknown>
          }>
          unasked: Array<number>
          judge: string | null
        } | null
        why: string | null
        asks: Array<{
          check: string
          reason: string | null
        }>
        file: string | null
      } | null
    }
  }
  /** Deletes a test that Studio does not have yet. The case stays as it is. */
  'case_tests.withdraw': {
    params: {
      area: string
      test: string
    }
    query: {
      revision: number
    }
    body: undefined
    answer: null
  }
  /** Replaces something that a person has found in a draft by made-up data, in every place where it stands. */
  'case_tests.replace': {
    params: {
      area: string
      test: string
    }
    query: undefined
    body: {
      revision: number
      text: string
    }
    answer: {
      revision: number
    }
  }
  /** Says what would have been right, and asks for the second look. With `left`, nothing was done: these texts still have the form of data of a person, and somebody has to replace them first. */
  'case_tests.ask': {
    params: {
      area: string
      test: string
    }
    query: undefined
    body: {
      revision: number
      right: {
        asItWas?: boolean
        text?: string
        result?: string
        actions?: Array<{
          action: string
          times: number
          at?: number
          with?: Record<string, unknown>
        }>
        unasked?: Array<number>
        judge?: string
      }
    }
    answer: {
      revision: number
      left: Array<string>
    }
  }
  /** Does not agree, and says why: it is a draft again. Whoever asked for the second look takes it back with it, and needs no reason. */
  'case_tests.return': {
    params: {
      area: string
      test: string
    }
    query: undefined
    body: {
      revision: number
      why?: string
    }
    answer: {
      revision: number
    }
  }
  /** The second yes, from somebody else than the one who asked. Now it goes to Studio, and the record keeps who gave it out and every word of it. */
  'case_tests.agree': {
    params: {
      area: string
      test: string
    }
    query: undefined
    body: {
      revision: number
    }
    answer: {
      revision: number
    }
  }
  /** The installed releases, the newest first, with the number of their open runs, and the space that all of them take. */
  'releases.list': {
    params: {
      area: string
    }
    query: {
      package?: string
      only?: "active"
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
        before: {
          id: string
          version: string
          state: "installed" | "retired" | "revoked"
        } | null
        openRuns: number
      }>
      next: string | null
      space: {
        releases: number
        bytes: number
      }
      packages: Array<string>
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
        before: {
          id: string
          version: string
          state: "installed" | "retired" | "revoked"
        } | null
      }
      missingConnections: Array<string>
      missingModels: Array<string>
      missingLabels?: Array<{
        role: string
        agent: string
        labels: Array<string>
      }>
      missingReserves: Array<string>
      missingAccess: Array<{
        kind: "agent" | "workflow"
        package: string
        id: string
        title: string
        connections: Array<string>
      }>
      missingFeatures?: Array<string>
      missingAccounts?: Array<{
        connection: string
        system: string
        state: "ready" | "none" | "over" | "taken_back"
        rights: Array<{
          right: string
          title: {
            en: string
            de: string
          }
        }>
        page: string
      }>
      missingAsks: {
        isOff: boolean
        kinds: Array<"amount" | "person" | "text">
        domains: Array<string>
        hasNoDomain: boolean
      } | null
      missingBases?: Array<{
        base: string
        connections: Array<string>
        why: "not_there" | "not_open" | "not_approved"
      }>
    }
  }
  /** One release, with what the area does not have for it now, and what its tests say here. */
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
      before: {
        id: string
        version: string
        state: "installed" | "retired" | "revoked"
      } | null
      openRuns: number
      needsConnections: Array<string>
      missingConnections: Array<string>
      missingModels: Array<string>
      missingLabels?: Array<{
        role: string
        agent: string
        labels: Array<string>
      }>
      missingReserves: Array<string>
      missingAccess: Array<{
        kind: "agent" | "workflow"
        package: string
        id: string
        title: string
        connections: Array<string>
      }>
      missingFeatures?: Array<string>
      missingAccounts?: Array<{
        connection: string
        system: string
        state: "ready" | "none" | "over" | "taken_back"
        rights: Array<{
          right: string
          title: {
            en: string
            de: string
          }
        }>
        page: string
      }>
      missingAsks: {
        isOff: boolean
        kinds: Array<"amount" | "person" | "text">
        domains: Array<string>
        hasNoDomain: boolean
      } | null
      missingBases?: Array<{
        base: string
        connections: Array<string>
        why: "not_there" | "not_open" | "not_approved"
      }>
      canBeOpened: boolean
      tests: {
        result: "passed" | "failed" | "passed_with_exception" | null
        testedAt: string | null
        testedBy: string | null
        reasons: Array<{
          code: string
          message: string
        }>
      } | null
    }
  }
  /** The test report of a release in the words of a person who was not there, as Markdown: which package, which models, which cases, what came out, and what the rules say to it. */
  'releases.report': {
    params: {
      area: string
      release: string
    }
    query: undefined
    body: undefined
    answer: {
      markdown: string
    }
  }
  /** What this release does that another one does not, with what lets it do more first. Without `from`, the other one is the active release of the package; for the active one itself, the release that it replaced. */
  'releases.changes': {
    params: {
      area: string
      release: string
    }
    query: {
      from?: string
    }
    body: undefined
    answer: {
      before: {
        id: string
        version: string
      } | null
      total: {
        riskier: number
        unclear: number
        neutral: number
        safer: number
      }
      changes: Array<{
        key: string
        kind: "added" | "removed" | "changed" | "moved" | "renamed"
        risk: "riskier" | "unclear" | "neutral" | "safer"
        part: string
        id?: string
        title?: string
        inside: Array<{
          what: string
          id?: string
          title?: string
        }>
        before?: unknown
        after?: unknown
        words?: Array<{
          kind: "same" | "removed" | "added" | "gap"
          text: string
        }>
        isCut: boolean
      }>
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
        before: {
          id: string
          version: string
          state: "installed" | "retired" | "revoked"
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
        before: {
          id: string
          version: string
          state: "installed" | "retired" | "revoked"
        } | null
      } | null
      missingReserves: Array<string>
      missingAccess: Array<{
        kind: "agent" | "workflow"
        package: string
        id: string
        title: string
        connections: Array<string>
      }>
      missingAsks: {
        isOff: boolean
        kinds: Array<"amount" | "person" | "text">
        domains: Array<string>
        hasNoDomain: boolean
      } | null
      missingAccounts?: Array<{
        connection: string
        system: string
        state: "ready" | "none" | "over" | "taken_back"
        rights: Array<{
          right: string
          title: {
            en: string
            de: string
          }
        }>
        page: string
      }>
      missingBases?: Array<{
        base: string
        connections: Array<string>
        why: "not_there" | "not_open" | "not_approved"
      }>
      warnings: Array<{
        code: string
        message: string
      }>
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
        before: {
          id: string
          version: string
          state: "installed" | "retired" | "revoked"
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
        caseKey: string
        subject: string | null
        package: string
        workflow: string
        workflowTitle: string | null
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
  /** Runs that failed and can go on, together where they failed at the same step for the same reason, the largest group first. Of each group the first 200 by name. */
  'runs.failed': {
    params: {
      area: string
    }
    query: {
      endedWithinHours?: number
    }
    body: undefined
    answer: {
      groups: Array<{
        package: string
        workflow: string
        workflowTitle: string | null
        step: {
          id: string
          title: string | null
          isAgent: boolean
        }
        code: string
        isOneByOne: boolean
        count: number
        firstAt: string
        lastAt: string
        runs: Array<{
          id: string
          caseKey: string
          subject: string | null
          isTest: boolean
          endedAt: string
          after: {
            id: string
            workflow: string
            state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
            workflowTitle: string | null
          } | null
          isUnknown: boolean
        }>
      }>
      cannot: number
      more: boolean
    }
  }
  /** Lets many runs that failed go on, 200 at most, each at the step at which it failed, as `runs.retry_step` does for one. The answer says what became of each. When no answer comes, send the same again: a run that goes on already stays as it is. */
  'runs.retry_steps': {
    params: {
      area: string
    }
    query: undefined
    body: {
      runs: Array<string>
      reason: string
    }
    answer: {
      results: Array<{
        id: string
        outcome: "goes_on" | "not_failed" | "run_inside" | "overdue" | "data_deleted" | "one_by_one" | "result_unknown" | "no_such_run" | "repeated" | "not_tried"
        after: {
          id: string
          workflow: string
          state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
        } | null
      }>
    }
  }
  /** What would happen when this run is repeated from one of its steps: which results the new run takes over, what it does again one by one with what the run before has done there, and with which release. Nothing is changed. */
  'runs.repeat_look': {
    params: {
      area: string
      run: string
    }
    query: {
      step: string
    }
    body: undefined
    answer: {
      run: {
        id: string
        caseKey: string
        subject: string | null
        package: string
        workflow: string
      }
      from: Array<string>
      begins: {
        step: string
        title: string
        kind: string
      }
      isEarlier: boolean
      whyNot: {
        reason: "run_open" | "repeat_open" | "not_repeatable" | "done_anew" | "begins_unknown" | "data_deleted" | "release_retired" | "release_revoked" | "release_unusable" | "steps_differ" | "input_differs" | "in_their_name" | "release_changed" | "no_values" | "input_wrong" | "content_refused" | "other_input" | "budget_over" | "no_such_run" | "no_such_step"
        message: string
        runId?: string
        step?: string
      } | null
      releases: Array<{
        digest: string
        version: string
        isSame: boolean
        whyNot: {
          reason: "run_open" | "repeat_open" | "not_repeatable" | "done_anew" | "begins_unknown" | "data_deleted" | "release_retired" | "release_revoked" | "release_unusable" | "steps_differ" | "input_differs" | "in_their_name" | "release_changed" | "no_values" | "input_wrong" | "content_refused" | "other_input" | "budget_over" | "no_such_run" | "no_such_step"
          message: string
          runId?: string
          step?: string
        } | null
      }>
      taken: Array<{
        inside: Array<string>
        step: string
        title: string
        kind: string
        key: string
        result: "done" | "failed" | "skipped"
      }>
      takenCount: number
      again: Array<{
        inside: Array<string>
        step: string
        title: string
        kind: string
        before: "waiting" | "running" | "done" | "failed" | "skipped" | "canceled" | null
        places: number
        asks: boolean
        actions: Array<{
          id: string
          action: string
          title: string
          state: "claimed" | "sent" | "done" | "failed" | "unknown" | "taken_back"
          at: string
          canLook: boolean
        }>
        hasMore: boolean
      }>
      values: {
        form: Record<string, unknown> | null
        input: Record<string, unknown> | null
        whyNot: "in_their_name" | "no_values" | null
      }
    }
  }
  /** Repeats a run from one of its steps, as a new run in the same case. It takes over the results of the steps before. An action whose key was used is not done a second time, and people are asked again. The name, the reason and changed values stand in the record of both runs. With the header Idempotency-Key, the same request can be sent again. */
  'runs.repeat': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: {
      step: string
      release?: string
      reason: string
      input?: Record<string, unknown>
    }
    answer: {
      runId: string
      isNew: boolean
      waitsFor?: {
        for: "unit" | "area" | "package" | "other_packages" | "agent" | "person" | "access_key"
        package?: string
        agent?: string
        unit?: string | null
        per: "day" | "week" | "month"
        until: string
        isHeld: boolean
        message: string
      }
    }
  }
  /** Asks the business system how it stands with an action now: whether it shows there. What the look finds goes into the ledger, as after the looks that the Runtime does by itself. */
  'actions.look': {
    params: {
      area: string
      action: string
    }
    query: undefined
    body: undefined
    answer: {
      saw: "happened" | "not_happened" | "unclear"
      times: number | null
      system: string
      at: string
    }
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
  /** The stops that hold in the area now, the oldest first, those of the whole Runtime too, how many runs wait at each, and what became of the actions that were at work. Whoever has only a role that a package names gets those that hold their own runs. */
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
        waitingRuns: number | null
        actions: {
          running: number
          done: number
          failed: number
          unknown: number
        } | null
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
  /** After the database came back from a backup: whether the actions of the area still wait, and for what. */
  'recovery.get': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      recovery: {
        why: "older" | "other" | "missing" | "by_hand"
        beganAt: string
        backTo: string | null
        openedAt: string | null
        openedBy: string | null
        openedByName: string | null
        reason: string | null
        lookUntil: string | null
      } | null
      otherRuns: "yes" | "no" | "unknown"
      waiting: {
        notThere: number
        unclear: number
      }
      actions: Array<{
        questionId: string
        runId: string
        action: string
        saw: "not_there" | "unclear"
        askedAt: string
      }>
    }
  }
  /** Lets the actions of the area leave again after a restore. Those that their business system does not show are done now. */
  'recovery.open': {
    params: {
      area: string
    }
    query: undefined
    body: {
      reason: string
    }
    answer: {
      opened: true
    }
  }
  /** The rules of the whole organisation: which version holds in every area of this Runtime, what of it does not hold here, and whether newer ones come in from Studio by themselves. */
  'organization_rules.get': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      version: {
        number: number
        organization: string
        approvedAt: string
        reason: string
        writtenBy: Array<string>
        approvedBy: string
        digest: string
        takenAt: string
        through: {
          kind: "studio" | "person" | "server"
          name: string | null
        }
        models: {
          names: Array<string> | null
          labels: Array<string>
        } | null
      } | null
      notHeld: Array<{
        what: string
        why: "not_known" | "no_server" | "no_places" | "no_judge"
      }>
      takes: boolean | null
      isLocked: boolean
      choice: {
        by: {
          kind: "studio" | "person" | "server"
          name: string | null
        }
        at: string
        reason: string
      } | null
      studio: {
        organization: string
      } | null
      offered: {
        number: number
        problem: string
      } | null
      mayDecide: boolean
    }
  }
  /** Takes a version from its signed file, for every area of this Runtime: only for an administrator of all of them. Its signature has to be of a key that the settings trust ("releases.keys"). `error.reason` says why one is refused: not_rules, unknown_key, key_revoked, key_expired, bad_signature, format_too_new, other_organization, older_number. */
  'organization_rules.take': {
    params: {
      area: string
    }
    query: undefined
    body: Blob
    answer: {
      version: {
        number: number
        organization: string
        approvedAt: string
        reason: string
        writtenBy: Array<string>
        approvedBy: string
        digest: string
        takenAt: string
        through: {
          kind: "studio" | "person" | "server"
          name: string | null
        }
        models: {
          names: Array<string> | null
          labels: Array<string>
        } | null
      } | null
      notHeld: Array<{
        what: string
        why: "not_known" | "no_server" | "no_places" | "no_judge"
      }>
      takes: boolean | null
      isLocked: boolean
      choice: {
        by: {
          kind: "studio" | "person" | "server"
          name: string | null
        }
        at: string
        reason: string
      } | null
      studio: {
        organization: string
      } | null
      offered: {
        number: number
        problem: string
      } | null
      mayDecide: boolean
    }
  }
  /** Decides whether new versions of Studio come in by themselves, for every area of this Runtime: only for an administrator of all of them. The version that holds goes on holding after a no. */
  'organization_rules.choose': {
    params: {
      area: string
    }
    query: undefined
    body: {
      takes: boolean
      reason: string
    }
    answer: {
      version: {
        number: number
        organization: string
        approvedAt: string
        reason: string
        writtenBy: Array<string>
        approvedBy: string
        digest: string
        takenAt: string
        through: {
          kind: "studio" | "person" | "server"
          name: string | null
        }
        models: {
          names: Array<string> | null
          labels: Array<string>
        } | null
      } | null
      notHeld: Array<{
        what: string
        why: "not_known" | "no_server" | "no_places" | "no_judge"
      }>
      takes: boolean | null
      isLocked: boolean
      choice: {
        by: {
          kind: "studio" | "person" | "server"
          name: string | null
        }
        at: string
        reason: string
      } | null
      studio: {
        organization: string
      } | null
      offered: {
        number: number
        problem: string
      } | null
      mayDecide: boolean
    }
  }
  /** The releases that Studio has for this Runtime, as it said last, and which of them this area has. `connection` is null while the two are not connected. */
  'studio.releases': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      connection: {
        name: string
        organization: string
        heardAt: string | null
        refused: string | null
        clockBehindMs: number
      } | null
      releases: Array<{
        package: string
        version: string
        digest: string
        bytes: number
        state: "published" | "taken_back"
        installed: {
          id: string
          state: "installed" | "retired" | "revoked"
          isActive: boolean
        } | null
      }>
    }
  }
  /** Fetches a release of the list from Studio and installs it. Its signature is checked like that of every other file, so Studio alone brings nothing in. New runs do not take it before it is activated. */
  'studio.install': {
    params: {
      area: string
      digest: string
    }
    query: undefined
    body: undefined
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
        before: {
          id: string
          version: string
          state: "installed" | "retired" | "revoked"
        } | null
      }
      missingConnections: Array<string>
      missingModels: Array<string>
      missingLabels?: Array<{
        role: string
        agent: string
        labels: Array<string>
      }>
      missingReserves: Array<string>
      missingAccess: Array<{
        kind: "agent" | "workflow"
        package: string
        id: string
        title: string
        connections: Array<string>
      }>
      missingFeatures?: Array<string>
      missingAccounts?: Array<{
        connection: string
        system: string
        state: "ready" | "none" | "over" | "taken_back"
        rights: Array<{
          right: string
          title: {
            en: string
            de: string
          }
        }>
        page: string
      }>
      missingAsks: {
        isOff: boolean
        kinds: Array<"amount" | "person" | "text">
        domains: Array<string>
        hasNoDomain: boolean
      } | null
      missingBases?: Array<{
        base: string
        connections: Array<string>
        why: "not_there" | "not_open" | "not_approved"
      }>
    }
  }
  /** The entries of the business map whose source is not as it was: those of the caller first, then the newest, 500 at most. And the sources that could not be read at the last look. */
  'sources.list_changes': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      changes: Array<{
        package: string
        entry: {
          kind: "object" | "link" | "number" | "rule" | "read" | "action"
          id: string
        }
        title: string
        owner: string
        source: {
          kind: "database" | "service" | "document" | "dates"
          name: string
        }
        state: "asked" | "waiting" | "stopped"
        why: string
        foundAt: string
        until: string | null
        mayConfirm: boolean
      }>
      more: boolean
      unseen: Array<{
        kind: "database" | "service" | "document" | "dates"
        name: string
        since: string
        tries: number
      }>
    }
  }
  /** What has changed about the sources of one entry, and who uses it. */
  'sources.get_changes': {
    params: {
      area: string
      package: string
      kind: "object" | "link" | "number" | "rule" | "read" | "action"
      entry: string
    }
    query: undefined
    body: undefined
    answer: {
      package: string
      entry: {
        kind: "object" | "link" | "number" | "rule" | "read" | "action"
        id: string
      }
      title: string
      owner: string
      usedBy: {
        workflows: Array<{
          id: string
          title: string
        }>
        agents: Array<{
          id: string
          title: string
        }>
      }
      sources: Array<{
        source: {
          kind: "database" | "service" | "document" | "dates"
          name: string
        }
        state: "asked" | "waiting" | "stopped"
        foundAt: string
        until: string | null
        changes: Array<{
          effect: "broken" | "maybe"
          place: string
          text: string
        }>
        seen: string
        mayConfirm: boolean
      }>
    }
  }
  /** The owner of the entry says that it is still right. From then on it is compared with its source as it is now. The record of the area names the person. */
  'sources.confirm': {
    params: {
      area: string
      package: string
      kind: "object" | "link" | "number" | "rule" | "read" | "action"
      entry: string
    }
    query: undefined
    body: {
      source: {
        kind: "database" | "service" | "document" | "dates"
        name: string
      }
      seen: string
    }
    answer: null
  }
  /** The documents that are approved for decisions: all of them for a builder, an operator, an auditor and an administrator, and for others those that they own. */
  'pages.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      pages: Array<{
        connection: string
        page: string
        title: string
        address: string
        version: string
        owner: string
        from: string
        until: string
        holdsFor: Record<string, Array<string>>
        note: string | null
        approvedBy: {
          id: string
          name: string | null
        }
        approvedAt: string
        state: "used" | "ends" | "newer" | "over" | "later"
        newerVersion: string | null
        newerAt: string | null
        mayApprove: boolean
        mayWithdraw: boolean
      }>
      connections: Array<string>
      owners: Array<string>
    }
  }
  /** Agents may decide with this version of the document from now on, on these days and for these cases. It takes the place of the version that was approved before. The record of the area names the person. */
  'pages.approve': {
    params: {
      area: string
    }
    query: undefined
    body: {
      connection: string
      page: string
      version: string
      owner: string
      from: string
      until: string
      holdsFor: Record<string, Array<string>>
      note: string | null
    }
    answer: null
  }
  /** Nobody decides with this document any more. For its owner and for an administrator. The record of the area names the person. */
  'pages.withdraw': {
    params: {
      area: string
    }
    query: {
      connection: string
      page: string
    }
    body: undefined
    answer: null
  }
  /** The documents that the person finds with these words, with their own account. Only for somebody who may own pages. */
  'pages.find': {
    params: {
      area: string
    }
    query: undefined
    body: {
      connection: string
      question: string
    }
    answer: {
      documents: Array<{
        page: string
        title: string
        address: string
        version: string
        changedAt: string | null
        isDraft: boolean
        approved: {
          version: string
          owner: string
          until: string
        } | null
      }>
    }
  }
  /** One document as an agent gets it, read with the account of the person. Only for somebody who may own pages. */
  'pages.read': {
    params: {
      area: string
    }
    query: {
      connection: string
      page: string
    }
    body: undefined
    answer: {
      page: string
      title: string
      address: string
      version: string
      changedAt: string | null
      isDraft: boolean
      approved: {
        version: string
        owner: string
        until: string
      } | null
      connection: string
      parts: Array<{
        place: string
        text: string
      }>
    }
  }
  /** What owners have said when two approved sources disagreed, the newest first, each with a draft of a rule for the business map. For the owners of one of the two sources and for auditors. Whoever else sees every page gets it without the words of the documents. */
  'pages.answers': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      answers: Array<{
        package: string
        agent: string
        field: string
        values: "shown" | "other_person"
        said: [{
          title: string
          address: string | null
          owner: string
          quote: string | null
        }, {
          title: string
          address: string | null
          owner: string
          quote: string | null
        }]
        right: number | null
        note: string | null
        by: {
          id: string
          name: string | null
        }
        at: string
        run: string
        draft: {
          path: string
          text: string
        } | null
      }>
    }
  }
  /** The knowledge bases that the caller may see: all of them for a builder, an operator, an auditor and an administrator, and for others those in which a role of theirs is named. */
  'knowledge_bases.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      timeZone: string
      bases: Array<{
        id: string
        title: string
        about: string
        owner: string
        editors: Array<string>
        searchers: Array<string>
        agents: Array<string>
        needsApproval: boolean
        forTests: boolean
        keepDays: number
        state: "empty" | "reads" | "waits" | "unreadable" | "ready"
        inUse: number
        latest: number
        documents: number
        parts: number
        waiting: number
        unreadable: number
        worse: {
          number: number
          version: number
          lost: number
          won: number
        } | null
        may: {
          search: boolean
          change: boolean
          set: boolean
          give: boolean
          approve: boolean
        }
        users: Array<{
          package: string
          kind: "agent" | "workflow" | "package"
          id: string
          title: string
        }>
        madeBy: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        madeAt: string
        changedAt: string
        seen: string
      }>
      mayMake: boolean
    }
  }
  /** Makes a knowledge base, which is empty then. A package searches in it by its `id`. The record of the area names who made it. */
  'knowledge_bases.make': {
    params: {
      area: string
    }
    query: undefined
    body: {
      id: string
      title: string
      about?: string
      owner: string
      editors?: Array<string>
      searchers?: Array<string>
      agents?: Array<string>
      needsApproval?: boolean
      forTests?: boolean
      keepDays?: number
    }
    answer: {
      id: string
      title: string
      about: string
      owner: string
      editors: Array<string>
      searchers: Array<string>
      agents: Array<string>
      needsApproval: boolean
      forTests: boolean
      keepDays: number
      state: "empty" | "reads" | "waits" | "unreadable" | "ready"
      inUse: number
      latest: number
      documents: number
      parts: number
      waiting: number
      unreadable: number
      worse: {
        number: number
        version: number
        lost: number
        won: number
      } | null
      may: {
        search: boolean
        change: boolean
        set: boolean
        give: boolean
        approve: boolean
      }
      users: Array<{
        package: string
        kind: "agent" | "workflow" | "package"
        id: string
        title: string
      }>
      madeBy: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      madeAt: string
      changedAt: string
      seen: string
    }
  }
  /** One knowledge base: who may do what with it, how much is in it, and which agents and workflows search in it. */
  'knowledge_bases.get': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      title: string
      about: string
      owner: string
      editors: Array<string>
      searchers: Array<string>
      agents: Array<string>
      needsApproval: boolean
      forTests: boolean
      keepDays: number
      state: "empty" | "reads" | "waits" | "unreadable" | "ready"
      inUse: number
      latest: number
      documents: number
      parts: number
      waiting: number
      unreadable: number
      worse: {
        number: number
        version: number
        lost: number
        won: number
      } | null
      may: {
        search: boolean
        change: boolean
        set: boolean
        give: boolean
        approve: boolean
      }
      users: Array<{
        package: string
        kind: "agent" | "workflow" | "package"
        id: string
        title: string
      }>
      madeBy: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      madeAt: string
      changedAt: string
      seen: string
      timeZone: string
    }
  }
  /** Changes the name, the roles, the packages or the rules of a knowledge base. For its owner and an administrator; only an administrator gives it another owner. The record of the area has what was before and after. */
  'knowledge_bases.set': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      title?: string
      about?: string
      owner?: string
      editors?: Array<string>
      searchers?: Array<string>
      agents?: Array<string>
      needsApproval?: boolean
      forTests?: boolean
      keepDays?: number
      seen?: string
    }
    answer: {
      id: string
      title: string
      about: string
      owner: string
      editors: Array<string>
      searchers: Array<string>
      agents: Array<string>
      needsApproval: boolean
      forTests: boolean
      keepDays: number
      state: "empty" | "reads" | "waits" | "unreadable" | "ready"
      inUse: number
      latest: number
      documents: number
      parts: number
      waiting: number
      unreadable: number
      worse: {
        number: number
        version: number
        lost: number
        won: number
      } | null
      may: {
        search: boolean
        change: boolean
        set: boolean
        give: boolean
        approve: boolean
      }
      users: Array<{
        package: string
        kind: "agent" | "workflow" | "package"
        id: string
        title: string
      }>
      madeBy: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      madeAt: string
      changedAt: string
      seen: string
    }
  }
  /** Deletes a knowledge base with all of its documents, files and versions. For its owner and an administrator. While an agent or a workflow searches in it, it is refused, and the answer names them. */
  'knowledge_bases.delete': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** What somebody chooses from when they make a knowledge base or say who may do what with it: the roles of the area, with the number of people who have each, and the packages. For an administrator, a builder, and the owner of a base. */
  'knowledge_bases.choices': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      roles: Array<{
        role: string
        people: number
      }>
      packages: Array<{
        name: string
        title: string
      }>
    }
  }
  /** The documents of a version by their names: all of them for whoever changes documents, and for others those that they may read. */
  'knowledge_bases.documents': {
    params: {
      area: string
      base: string
    }
    query: {
      version?: number
      search?: string
      kind?: "pdf" | "picture" | "word" | "excel" | "powerpoint" | "text" | "csv" | "web" | "zip" | "email" | "sound" | "film" | "program" | "other"
      only?: "in_part" | "own_readers"
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      version: number
      count: number
      documents: Array<{
        name: string
        title: string
        address: string | null
        changedOn: string | null
        version: number
        type: string
        bytes: number
        parts: number
        words: number
        notes: Array<string>
        noticed: Array<{
          code: string
          count: number
        }> | null
        isInPart: boolean
        readers?: Array<string> | null
        fields: Record<string, Array<string>>
        said: Array<string>
      }>
      next: string | null
    }
  }
  /** Brings one document: the body is its file, as PDF, Word, web page, Markdown, table or text. A document with this name gets a new version. It is read in the background, and answers when `version` of the change is there. For the owner, the editors and an administrator. */
  'knowledge_bases.put_document': {
    params: {
      area: string
      base: string
    }
    query: {
      name: string
      file?: string
      title?: string
      address?: string
      changed_on?: string
      readers?: string
      fields?: string
      type?: string
      digest?: string
      size?: number
      wait?: number
    }
    body: Blob
    answer: {
      number: number
      by: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      at: string
      endedAt: string | null
      version: number | null
      put: number
      same: number
      unreadable: number
      removed: number
      waiting: number
    }
  }
  /** One document with its text, as agents get it, in the version that answers or in an older one. For whoever searches in the base and may read this document, and without its text for whoever changes documents. */
  'knowledge_bases.document': {
    params: {
      area: string
      base: string
    }
    query: {
      name: string
      version?: number
    }
    body: undefined
    answer: {
      name: string
      title: string
      address: string | null
      changedOn: string | null
      version: number
      type: string
      bytes: number
      parts: number
      words: number
      notes: Array<string>
      noticed: Array<{
        code: string
        count: number
      }> | null
      isInPart: boolean
      readers?: Array<string> | null
      fields: Record<string, Array<string>>
      said: Array<string>
      inVersion: number
      texts: Array<{
        place: string
        text: string
      }> | null
      hasFile: boolean
      people?: Array<{
        id: string
        name: string | null
      }>
    }
  }
  /** Takes a document out of every version for ever, with its files: what must not be kept, such as the data of a person. To take it out of the next version only, send a change with `remove`. For the owner and an administrator. */
  'knowledge_bases.erase': {
    params: {
      area: string
      base: string
    }
    query: {
      name: string
    }
    body: undefined
    answer: null
  }
  /** The file of a document as somebody gave it, to be saved. For whoever searches in the base and may read this document. */
  'knowledge_bases.document_file': {
    params: {
      area: string
      base: string
    }
    query: {
      name: string
      version?: number
    }
    body: undefined
    answer: unknown
  }
  /** Says who may read a document from now on, in every version: a search of others does not find it, and says nothing about it. For the owner, the editors and an administrator. */
  'knowledge_bases.set_readers': {
    params: {
      area: string
      base: string
    }
    query: {
      name: string
    }
    body: {
      readers: Array<string> | null
    }
    answer: null
  }
  /** Takes in a file for a change, or its first bytes. The answer has its number, which the change names, and says how much is here. For whoever changes documents. */
  'knowledge_bases.begin_file': {
    params: {
      area: string
      base: string
    }
    query: {
      name: string
      size?: number
      digest?: string
      type?: string
    }
    body: Blob
    answer: {
      id: string
      name: string
      type: string
      size: number
      givenBy: string | null
      madeBy: {
        agent: string | null
        step: string
        template: string | null
      } | null
      addedAt: string
      question: string | null
      state: "coming" | "waiting" | "ready" | "refused"
      received: number
      digest: string | null
      problem: {
        code: string
        message: string
      } | null
      hasPassword: boolean
      lookedBy: string | null
      until: string | null
      run: string | null
      read: {
        why: string | null
        holds: Array<{
          what: string
          count: number
        }>
        noticed: Array<{
          code: string
          count: number
        }>
      } | null
      recognised: {
        pages: number
        words: number
        unsure: number
        unread: number
      } | null
      hasPictures: boolean
    }
  }
  /** Takes the next bytes of a file, which begin where the last ones ended (`received`), such as after a line that broke. */
  'knowledge_bases.go_on_with_file': {
    params: {
      area: string
      base: string
      file: string
    }
    query: {
      from: number
    }
    body: Blob
    answer: {
      id: string
      name: string
      type: string
      size: number
      givenBy: string | null
      madeBy: {
        agent: string | null
        step: string
        template: string | null
      } | null
      addedAt: string
      question: string | null
      state: "coming" | "waiting" | "ready" | "refused"
      received: number
      digest: string | null
      problem: {
        code: string
        message: string
      } | null
      hasPassword: boolean
      lookedBy: string | null
      until: string | null
      run: string | null
      read: {
        why: string | null
        holds: Array<{
          what: string
          count: number
        }>
        noticed: Array<{
          code: string
          count: number
        }>
      } | null
      recognised: {
        pages: number
        words: number
        unsure: number
        unread: number
      } | null
      hasPictures: boolean
    }
  }
  /** Deletes a file that the caller has handed in for a change and that no change names yet. One that nobody deletes goes by itself after a day. */
  'knowledge_bases.drop_file': {
    params: {
      area: string
      base: string
      file: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** Brings documents and takes others out, up to 200 of them. All of it answers in one step, as the next version, when everything is read. What nobody can read is named under `knowledge_bases.unreadable`, and all the others come. For the owner, the editors and an administrator. */
  'knowledge_bases.change': {
    params: {
      area: string
      base: string
    }
    query: {
      wait?: number
    }
    body: {
      put?: Array<{
        name: string
        title?: string
        address?: string | null
        changedOn?: string
        readers?: "all" | Array<string>
        text?: string
        file?: string
        fields?: Record<string, string | number | boolean | Array<string | number | boolean>>
      }>
      remove?: Array<string>
      removeAll?: {
        search?: string
        kind?: "pdf" | "picture" | "word" | "excel" | "powerpoint" | "text" | "csv" | "web" | "zip" | "email" | "sound" | "film" | "program" | "other"
        only?: "in_part" | "own_readers"
      }
      seen?: number
    }
    answer: {
      number: number
      by: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      at: string
      endedAt: string | null
      version: number | null
      put: number
      same: number
      unreadable: number
      removed: number
      waiting: number
    }
  }
  /** What was brought and taken out, the newest first, with how far the reading is. For whoever changes documents. */
  'knowledge_bases.changes': {
    params: {
      area: string
      base: string
    }
    query: {
      after?: number
      limit?: number
    }
    body: undefined
    answer: {
      changes: Array<{
        number: number
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        endedAt: string | null
        version: number | null
        put: number
        same: number
        unreadable: number
        removed: number
        waiting: number
      }>
    }
  }
  /** One change: how many of its documents are still being read, and which version it has made. */
  'knowledge_bases.get_change': {
    params: {
      area: string
      base: string
      change: number
    }
    query: undefined
    body: undefined
    answer: {
      number: number
      by: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      at: string
      endedAt: string | null
      version: number | null
      put: number
      same: number
      unreadable: number
      removed: number
      waiting: number
    }
  }
  /** The documents that nobody could read, and why. One is taken off the list when it comes again, or when a change takes it out. */
  'knowledge_bases.unreadable': {
    params: {
      area: string
      base: string
    }
    query: {
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      documents: Array<{
        name: string
        title: string | null
        why: string
        message: string
        change: number
        at: string
        isThere: boolean
      }>
    }
  }
  /** Takes a document off the list of those that nobody could read, or all of them when no name is said. No document changes by it: an older text of the same one stays. For whoever changes documents. */
  'knowledge_bases.forget_unreadable': {
    params: {
      area: string
      base: string
    }
    query: {
      name?: string
    }
    body: undefined
    answer: null
  }
  /** The versions of a knowledge base, the newest first: what each changed, who made it, since when it answered, and what its owner said. */
  'knowledge_bases.versions': {
    params: {
      area: string
      base: string
    }
    query: {
      after?: number
      limit?: number
    }
    body: undefined
    answer: {
      inUse: number
      versions: Array<{
        number: number
        what: "change" | "back" | "refused" | "settings"
        backTo: number | null
        added: number
        changed: number
        removed: number
        documents: number
        parts: number
        named: Array<{
          name: string
          title: string
          what: "added" | "changed" | "removed"
        }>
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        state: "answers" | "waits" | "refused" | "before"
        answersFrom: string | null
        decision: {
          by: {
            kind: "person" | "access_key" | "system"
            id: string
            name: string | null
          }
          at: string
          note: string | null
          until: string | null
        } | null
        isGone: boolean
        settings: {
          by: "words" | "meaning" | "both"
          meaning: number
          limit: number
          least: number
          alike: "keep" | "once"
          sort: boolean
          draft: boolean
          draftUsd: number
          where: Array<{
            field: string
            is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
            values: Array<string>
            today: boolean
            orEmpty: boolean
          }>
          length: number
          shared: number
        } | null
      }>
    }
  }
  /** Which documents one version has other than another one: those that came, those that were changed, and those that went. A document that was only cut into other parts is the same. For whoever changes documents. */
  'knowledge_bases.compare': {
    params: {
      area: string
      base: string
    }
    query: {
      from: number | "0"
      to: number
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      added: number
      changed: number
      removed: number
      documents: Array<{
        name: string
        title: string
        what: "added" | "changed" | "removed"
        isOtherText: boolean
      }>
      next: string | null
    }
  }
  /** From now on this version answers, and agents may decide by it until the last day. For the owner of the base, who has read what is new in it. */
  'knowledge_bases.approve': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      version: number
      until?: string
      note?: string | null
    }
    answer: null
  }
  /** Nothing of what waits ever answers. The next change builds on what answers now. For the owner of the base. */
  'knowledge_bases.refuse': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      note: string
    }
    answer: {
      number: number
      what: "change" | "back" | "refused" | "settings"
      backTo: number | null
      added: number
      changed: number
      removed: number
      documents: number
      parts: number
      named: Array<{
        name: string
        title: string
        what: "added" | "changed" | "removed"
      }>
      by: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      at: string
      state: "answers" | "waits" | "refused" | "before"
      answersFrom: string | null
      decision: {
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        note: string | null
        until: string | null
      } | null
      isGone: boolean
      settings: {
        by: "words" | "meaning" | "both"
        meaning: number
        limit: number
        least: number
        alike: "keep" | "once"
        sort: boolean
        draft: boolean
        draftUsd: number
        where: Array<{
          field: string
          is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
          values: Array<string>
          today: boolean
          orEmpty: boolean
        }>
        length: number
        shared: number
      } | null
    }
  }
  /** Agents do not decide any more by the version that answers. They still explain with it. For the owner of the base and an administrator. */
  'knowledge_bases.withdraw': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      note?: string | null
    }
    answer: null
  }
  /** Makes the documents of an older version the next version. For the owner, the editors and an administrator. Where new versions have to be approved, it answers at once only when its owner goes back. */
  'knowledge_bases.back': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      version: number
    }
    answer: {
      number: number
      what: "change" | "back" | "refused" | "settings"
      backTo: number | null
      added: number
      changed: number
      removed: number
      documents: number
      parts: number
      named: Array<{
        name: string
        title: string
        what: "added" | "changed" | "removed"
      }>
      by: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      at: string
      state: "answers" | "waits" | "refused" | "before"
      answersFrom: string | null
      decision: {
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        note: string | null
        until: string | null
      } | null
      isGone: boolean
      settings: {
        by: "words" | "meaning" | "both"
        meaning: number
        limit: number
        least: number
        alike: "keep" | "once"
        sort: boolean
        draft: boolean
        draftUsd: number
        where: Array<{
          field: string
          is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
          values: Array<string>
          today: boolean
          orEmpty: boolean
        }>
        length: number
        shared: number
      } | null
    }
  }
  /** How a knowledge base is searched: by words, by meaning or by both, how many parts an agent gets, the lowest score, and how its documents are cut. While a new index is being made, also how far that is. */
  'knowledge_bases.settings': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: undefined
    answer: {
      settings: {
        by: "words" | "meaning" | "both"
        meaning: number
        limit: number
        least: number
        alike: "keep" | "once"
        sort: boolean
        draft: boolean
        draftUsd: number
        where: Array<{
          field: string
          is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
          values: Array<string>
          today: boolean
          orEmpty: boolean
        }>
        length: number
        shared: number
      }
      isEarlier: boolean
      answering: {
        version: number
        settings: {
          by: "words" | "meaning" | "both"
          meaning: number
          limit: number
          least: number
          alike: "keep" | "once"
          sort: boolean
          draft: boolean
          draftUsd: number
          where: Array<{
            field: string
            is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
            values: Array<string>
            today: boolean
            orEmpty: boolean
          }>
          length: number
          shared: number
        }
      } | null
      rebuild: {
        settings: {
          by: "words" | "meaning" | "both"
          meaning: number
          limit: number
          least: number
          alike: "keep" | "once"
          sort: boolean
          draft: boolean
          draftUsd: number
          where: Array<{
            field: string
            is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
            values: Array<string>
            today: boolean
            orEmpty: boolean
          }>
          length: number
          shared: number
        }
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        documents: number
        read: number
        waiting: number
      } | null
      drafts: {
        day: string
        usd: string
        drafts: number
      }
      models: {
        meaning: boolean
        sorts: boolean
        drafts: boolean
      }
      seen: string
    }
  }
  /** Changes how a knowledge base is searched. What is not named stays as it is. It is a new version at once; where the owner approves new versions, it waits for them. Another length of the parts reads all documents once more, and until that is done everybody finds what they found before. For the owner, the editors and an administrator. */
  'knowledge_bases.set_settings': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      by?: "words" | "meaning" | "both"
      meaning?: number
      limit?: number
      least?: number
      alike?: "keep" | "once"
      sort?: boolean
      draft?: boolean
      draftUsd?: number
      where?: Array<{
        field: string
        is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
        values?: Array<string>
        today?: boolean
        orEmpty?: boolean
      }>
      length?: number
      shared?: number
      seen?: string
    }
    answer: {
      settings: {
        by: "words" | "meaning" | "both"
        meaning: number
        limit: number
        least: number
        alike: "keep" | "once"
        sort: boolean
        draft: boolean
        draftUsd: number
        where: Array<{
          field: string
          is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
          values: Array<string>
          today: boolean
          orEmpty: boolean
        }>
        length: number
        shared: number
      }
      isEarlier: boolean
      answering: {
        version: number
        settings: {
          by: "words" | "meaning" | "both"
          meaning: number
          limit: number
          least: number
          alike: "keep" | "once"
          sort: boolean
          draft: boolean
          draftUsd: number
          where: Array<{
            field: string
            is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
            values: Array<string>
            today: boolean
            orEmpty: boolean
          }>
          length: number
          shared: number
        }
      } | null
      rebuild: {
        settings: {
          by: "words" | "meaning" | "both"
          meaning: number
          limit: number
          least: number
          alike: "keep" | "once"
          sort: boolean
          draft: boolean
          draftUsd: number
          where: Array<{
            field: string
            is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
            values: Array<string>
            today: boolean
            orEmpty: boolean
          }>
          length: number
          shared: number
        }
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        documents: number
        read: number
        waiting: number
      } | null
      drafts: {
        day: string
        usd: string
        drafts: number
      }
      models: {
        meaning: boolean
        sorts: boolean
        drafts: boolean
      }
      seen: string
    }
  }
  /** Gives up the settings for which all documents are being read once more. It is searched as before. For the owner, the editors and an administrator. */
  'knowledge_bases.stop_rebuild': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: undefined
    answer: {
      settings: {
        by: "words" | "meaning" | "both"
        meaning: number
        limit: number
        least: number
        alike: "keep" | "once"
        sort: boolean
        draft: boolean
        draftUsd: number
        where: Array<{
          field: string
          is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
          values: Array<string>
          today: boolean
          orEmpty: boolean
        }>
        length: number
        shared: number
      }
      isEarlier: boolean
      answering: {
        version: number
        settings: {
          by: "words" | "meaning" | "both"
          meaning: number
          limit: number
          least: number
          alike: "keep" | "once"
          sort: boolean
          draft: boolean
          draftUsd: number
          where: Array<{
            field: string
            is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
            values: Array<string>
            today: boolean
            orEmpty: boolean
          }>
          length: number
          shared: number
        }
      } | null
      rebuild: {
        settings: {
          by: "words" | "meaning" | "both"
          meaning: number
          limit: number
          least: number
          alike: "keep" | "once"
          sort: boolean
          draft: boolean
          draftUsd: number
          where: Array<{
            field: string
            is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
            values: Array<string>
            today: boolean
            orEmpty: boolean
          }>
          length: number
          shared: number
        }
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        documents: number
        read: number
        waiting: number
      } | null
      drafts: {
        day: string
        usd: string
        drafts: number
      }
      models: {
        meaning: boolean
        sorts: boolean
        drafts: boolean
      }
      seen: string
    }
  }
  /** What an agent would find in the knowledge base with these words, and only what the caller may read. For the owner, the editors and those who search in it. The owner and an administrator can also see what another person finds; the record of the area says that they did. */
  'knowledge_bases.search': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      question: string
      by?: "words" | "meaning" | "both"
      limit?: number
      version?: number
      tries?: {
        by?: "words" | "meaning" | "both"
        meaning?: number
        limit?: number
        least?: number
        alike?: "keep" | "once"
        sort?: boolean
        draft?: boolean
        draftUsd?: number
        where?: Array<{
          field: string
          is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
          values?: Array<string>
          today?: boolean
          orEmpty?: boolean
        }>
        length?: number
        shared?: number
      }
      as?: "nobody" | {
        person: string
      }
      where?: Array<{
        field: string
        is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
        values?: Array<string>
        today?: boolean
        orEmpty?: boolean
      }>
      isForDecision?: boolean
    }
    answer: {
      version: number
      mayNot: boolean
      known: string | null
      parts: Array<{
        document: {
          name: string
          title: string
          address: string | null
          version: number
          at: string | null
        }
        number: number
        place: string
        text: string
        by: "words" | "meaning" | "both"
        score: number
        inWords: number | null
        inMeaning: number | null
        likeness: number | null
        alsoIn: Array<string>
        words: Array<string>
        is: "right" | "wrong" | null
      }>
      more: boolean
      isHeld: boolean
      under: Array<{
        document: {
          name: string
          title: string
          address: string | null
          version: number
          at: string | null
        }
        number: number
        place: string
        text: string
        by: "words" | "meaning" | "both"
        score: number
        inWords: number | null
        inMeaning: number | null
        likeness: number | null
        alsoIn: Array<string>
        words: Array<string>
        is: "right" | "wrong" | null
      }>
      underCount: number
      alike: Array<{
        document: {
          name: string
          title: string
          address: string | null
          version: number
          at: string | null
        }
        number: number
        place: string
        text: string
        by: "words" | "meaning" | "both"
        score: number
        inWords: number | null
        inMeaning: number | null
        likeness: number | null
        alsoIn: Array<string>
        words: Array<string>
        is: "right" | "wrong" | null
      }>
      withoutMeaning: string | null
      sortedBy: string | null
      notSorted: string | null
      draft: string | null
      notDrafted: string | null
      ms: number
    }
  }
  /** The questions of a knowledge base whose answer is known, or the drafts of a model that nobody has looked at, the newest first. For the owner, the editors and an administrator. */
  'knowledge_bases.questions': {
    params: {
      area: string
      base: string
    }
    query: {
      state?: "known" | "draft"
      search?: string
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      questions: Array<{
        id: string
        question: string
        state: "known" | "draft"
        from: "search" | "hand" | "file" | "model"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        changedAt: string
        marks: Array<{
          name: string
          title: string
          place: string
          text: string | null
          isHidden: boolean
          isRight: boolean
        }>
      }>
      count: number
      counts: {
        known: number
        marked: number
        drafts: number
        most: number
      }
      drafting: {
        wanted: number
        written: number
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        endedAt: string | null
        why: string | null
      } | null
      next: string | null
    }
  }
  /** Adds a question with the places in which its answer stands. The same question again gets these places beside the ones that it has. A knowledge base can have 1000 questions. */
  'knowledge_bases.add_question': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      question: string
      right?: Array<{
        document: string
        text?: string | null
        isWrong?: boolean
      }>
    }
    answer: {
      id: string
      question: string
      state: "known" | "draft"
      from: "search" | "hand" | "file" | "model"
      by: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      at: string
      changedAt: string
      marks: Array<{
        name: string
        title: string
        place: string
        text: string | null
        isHidden: boolean
        isRight: boolean
      }>
    }
  }
  /** Says of a part that a search has found whether it answers the question. The question is a known one from then on. The same again changes nothing. */
  'knowledge_bases.mark_part': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      question: string
      document: string
      version: number
      part: number
      is: "right" | "wrong" | null
    }
    answer: {
      question: {
        id: string
        question: string
        state: "known" | "draft"
        from: "search" | "hand" | "file" | "model"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        changedAt: string
        marks: Array<{
          name: string
          title: string
          place: string
          text: string | null
          isHidden: boolean
          isRight: boolean
        }>
      } | null
    }
  }
  /** Changes the words of a question or the places in which its answer stands, or says that a draft is good. What is left out stays as it is. */
  'knowledge_bases.set_question': {
    params: {
      area: string
      base: string
      question: string
    }
    query: undefined
    body: {
      question?: string
      right?: Array<{
        document: string
        text?: string | null
      }>
      isGood?: true
    }
    answer: {
      id: string
      question: string
      state: "known" | "draft"
      from: "search" | "hand" | "file" | "model"
      by: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      at: string
      changedAt: string
      marks: Array<{
        name: string
        title: string
        place: string
        text: string | null
        isHidden: boolean
        isRight: boolean
      }>
    }
  }
  /** Deletes questions for ever, with everything that was measured of them, or all drafts that no person has said anything about. */
  'knowledge_bases.remove_questions': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      questions: Array<string>
    } | {
      drafts: true
    }
    answer: {
      removed: number
    }
  }
  /** Brings a table of questions: CSV as a spreadsheet saves it, with the columns "question", "document", "text" and "right or wrong", of which only the first one is needed. A question with several places has a row for each. All rows come but those with a mistake, and the answer names these. */
  'knowledge_bases.bring_questions': {
    params: {
      area: string
      base: string
    }
    query: {
      try?: "true" | "false"
    }
    body: Blob
    answer: {
      questions: number
      rows: number
      problems: Array<{
        line: number
        why: "broken" | "not_right_or_wrong" | "no_question" | "too_long" | "no_words" | "no_document" | "no_text" | "too_many"
        document: string | null
      }>
      isKept: boolean
    }
  }
  /** All known questions as a table that a spreadsheet opens, and that can be brought again. A text that the caller may not read is left out. */
  'knowledge_bases.questions_file': {
    params: {
      area: string
      base: string
    }
    query: {
      language?: "en" | "de"
    }
    body: undefined
    answer: unknown
  }
  /** A model writes questions to the documents that everybody in the knowledge base may read, in the background. Each one is a draft until a person has said that it is good. What the area keeps from its models is not shown to it, and it costs what the drafts of a day may cost. */
  'knowledge_bases.draft_questions': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      count?: number
    }
    answer: {
      wanted: number
      written: number
      by: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      at: string
      endedAt: string | null
      why: string | null
    }
  }
  /** The model writes no more questions. The drafts that are there stay. */
  'knowledge_bases.stop_drafting': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** How well a knowledge base finds what its known questions want: the newest measurement, which settings are compared, and whether the last change has made it worse. For the owner, the editors and an administrator. */
  'knowledge_bases.measured': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: undefined
    answer: {
      compared: Array<{
        key: string
        tries: {
          by?: "words" | "meaning" | "both"
          meaning?: number
          limit?: number
          least?: number
          alike?: "keep" | "once"
          sort?: boolean
          draft?: boolean
          where?: Array<{
            field: string
            is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
            values: Array<string>
            today: boolean
            orEmpty: boolean
          }>
        }
      }>
      inUse: number
      newest: {
        number: number
        version: number
        why: "asked" | "changed"
        state: "open" | "done" | "stopped" | "failed"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        endedAt: string | null
        questions: number
        done: number
        total: number
        before: number | null
        lost: number
        won: number
        again: number
        ways: Array<{
          tries: {
            by?: "words" | "meaning" | "both"
            meaning?: number
            limit?: number
            least?: number
            alike?: "keep" | "once"
            sort?: boolean
            draft?: boolean
            where?: Array<{
              field: string
              is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
              values: Array<string>
              today: boolean
              orEmpty: boolean
            }>
          } | null
          settings: {
            by: "words" | "meaning" | "both"
            meaning: number
            limit: number
            least: number
            alike: "keep" | "once"
            sort: boolean
            draft: boolean
            draftUsd: number
            where: Array<{
              field: string
              is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
              values: Array<string>
              today: boolean
              orEmpty: boolean
            }>
            length: number
            shared: number
          } | null
          numbers: {
            counted: number
            among: number
            first: number
            wrong: number
            gone: number
            notMarked: number
            lacking: number
            p50: number | null
            p95: number | null
          }
        }>
      } | null
      complete: {
        number: number
        version: number
        why: "asked" | "changed"
        state: "open" | "done" | "stopped" | "failed"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        endedAt: string | null
        questions: number
        done: number
        total: number
        before: number | null
        lost: number
        won: number
        again: number
        ways: Array<{
          tries: {
            by?: "words" | "meaning" | "both"
            meaning?: number
            limit?: number
            least?: number
            alike?: "keep" | "once"
            sort?: boolean
            draft?: boolean
            where?: Array<{
              field: string
              is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
              values: Array<string>
              today: boolean
              orEmpty: boolean
            }>
          } | null
          settings: {
            by: "words" | "meaning" | "both"
            meaning: number
            limit: number
            least: number
            alike: "keep" | "once"
            sort: boolean
            draft: boolean
            draftUsd: number
            where: Array<{
              field: string
              is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
              values: Array<string>
              today: boolean
              orEmpty: boolean
            }>
            length: number
            shared: number
          } | null
          numbers: {
            counted: number
            among: number
            first: number
            wrong: number
            gone: number
            notMarked: number
            lacking: number
            p50: number | null
            p95: number | null
          }
        }>
      } | null
      worse: {
        number: number
        version: number
        lost: number
        won: number
      } | null
      most: number
    }
  }
  /** From the next measurement on, these settings are measured beside those of the knowledge base, too. What is left out is as in the base. Nothing changes for an agent. */
  'knowledge_bases.compare_settings': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      by?: "words" | "meaning" | "both"
      meaning?: number
      limit?: number
      least?: number
      alike?: "keep" | "once"
      sort?: boolean
      draft?: boolean
      where?: Array<{
        field: string
        is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
        values?: Array<string>
        today?: boolean
        orEmpty?: boolean
      }>
    }
    answer: {
      compared: Array<{
        key: string
        tries: {
          by?: "words" | "meaning" | "both"
          meaning?: number
          limit?: number
          least?: number
          alike?: "keep" | "once"
          sort?: boolean
          draft?: boolean
          where?: Array<{
            field: string
            is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
            values: Array<string>
            today: boolean
            orEmpty: boolean
          }>
        }
      }>
    }
  }
  /** These settings are not measured any more. What was measured with them stays. */
  'knowledge_bases.compare_no_more': {
    params: {
      area: string
      base: string
      key: string
    }
    query: undefined
    body: undefined
    answer: {
      compared: Array<{
        key: string
        tries: {
          by?: "words" | "meaning" | "both"
          meaning?: number
          limit?: number
          least?: number
          alike?: "keep" | "once"
          sort?: boolean
          draft?: boolean
          where?: Array<{
            field: string
            is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
            values: Array<string>
            today: boolean
            orEmpty: boolean
          }>
        }
      }>
    }
  }
  /** The last measurements, the newest first, each with the numbers of the settings of the knowledge base alone. */
  'knowledge_bases.measurements': {
    params: {
      area: string
      base: string
    }
    query: {
      after?: number
      limit?: number
    }
    body: undefined
    answer: {
      measurements: Array<{
        number: number
        version: number
        why: "asked" | "changed"
        state: "open" | "done" | "stopped" | "failed"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        endedAt: string | null
        questions: number
        done: number
        total: number
        before: number | null
        lost: number
        won: number
        again: number
        ways: Array<{
          tries: {
            by?: "words" | "meaning" | "both"
            meaning?: number
            limit?: number
            least?: number
            alike?: "keep" | "once"
            sort?: boolean
            draft?: boolean
            where?: Array<{
              field: string
              is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
              values: Array<string>
              today: boolean
              orEmpty: boolean
            }>
          } | null
          settings: {
            by: "words" | "meaning" | "both"
            meaning: number
            limit: number
            least: number
            alike: "keep" | "once"
            sort: boolean
            draft: boolean
            draftUsd: number
            where: Array<{
              field: string
              is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
              values: Array<string>
              today: boolean
              orEmpty: boolean
            }>
            length: number
            shared: number
          } | null
          numbers: {
            counted: number
            among: number
            first: number
            wrong: number
            gone: number
            notMarked: number
            lacking: number
            p50: number | null
            p95: number | null
          }
        }>
      }>
    }
  }
  /** Asks all known questions in the version that answers, in the background. While a measurement is open, the answer is that one. After a change it happens by itself. */
  'knowledge_bases.measure': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: undefined
    answer: {
      number: number
      version: number
      why: "asked" | "changed"
      state: "open" | "done" | "stopped" | "failed"
      by: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      at: string
      endedAt: string | null
      questions: number
      done: number
      total: number
      before: number | null
      lost: number
      won: number
      again: number
      ways: Array<{
        tries: {
          by?: "words" | "meaning" | "both"
          meaning?: number
          limit?: number
          least?: number
          alike?: "keep" | "once"
          sort?: boolean
          draft?: boolean
          where?: Array<{
            field: string
            is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
            values: Array<string>
            today: boolean
            orEmpty: boolean
          }>
        } | null
        settings: {
          by: "words" | "meaning" | "both"
          meaning: number
          limit: number
          least: number
          alike: "keep" | "once"
          sort: boolean
          draft: boolean
          draftUsd: number
          where: Array<{
            field: string
            is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
            values: Array<string>
            today: boolean
            orEmpty: boolean
          }>
          length: number
          shared: number
        } | null
        numbers: {
          counted: number
          among: number
          first: number
          wrong: number
          gone: number
          notMarked: number
          lacking: number
          p50: number | null
          p95: number | null
        }
      }>
    }
  }
  /** One measurement, and what each question found: the newest question first. */
  'knowledge_bases.measurement': {
    params: {
      area: string
      base: string
      number: number
    }
    query: {
      only?: "all" | "missed" | "lost" | "won" | "gone" | "wrong"
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      measurement: {
        number: number
        version: number
        why: "asked" | "changed"
        state: "open" | "done" | "stopped" | "failed"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        endedAt: string | null
        questions: number
        done: number
        total: number
        before: number | null
        lost: number
        won: number
        again: number
        ways: Array<{
          tries: {
            by?: "words" | "meaning" | "both"
            meaning?: number
            limit?: number
            least?: number
            alike?: "keep" | "once"
            sort?: boolean
            draft?: boolean
            where?: Array<{
              field: string
              is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
              values: Array<string>
              today: boolean
              orEmpty: boolean
            }>
          } | null
          settings: {
            by: "words" | "meaning" | "both"
            meaning: number
            limit: number
            least: number
            alike: "keep" | "once"
            sort: boolean
            draft: boolean
            draftUsd: number
            where: Array<{
              field: string
              is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
              values: Array<string>
              today: boolean
              orEmpty: boolean
            }>
            length: number
            shared: number
          } | null
          numbers: {
            counted: number
            among: number
            first: number
            wrong: number
            gone: number
            notMarked: number
            lacking: number
            p50: number | null
            p95: number | null
          }
        }>
      }
      questions: Array<{
        id: string
        question: string
        right: Array<{
          name: string
          title: string
        }>
        ways: Array<{
          place: number | null
          wrongPlace: number | null
          why: "gone" | "text_gone" | "not_marked" | null
          lacks: string | null
          ms: number
          found: Array<{
            name: string | null
            title: string | null
            part: number
            score: number
            is: "right" | "wrong" | null
          }>
        } | null>
      }>
      count: number
      next: string | null
    }
  }
  /** Ends a measurement. What was measured by then stays, and says that it is not complete. */
  'knowledge_bases.stop_measuring': {
    params: {
      area: string
      base: string
      number: number
    }
    query: undefined
    body: undefined
    answer: {
      number: number
      version: number
      why: "asked" | "changed"
      state: "open" | "done" | "stopped" | "failed"
      by: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      at: string
      endedAt: string | null
      questions: number
      done: number
      total: number
      before: number | null
      lost: number
      won: number
      again: number
      ways: Array<{
        tries: {
          by?: "words" | "meaning" | "both"
          meaning?: number
          limit?: number
          least?: number
          alike?: "keep" | "once"
          sort?: boolean
          draft?: boolean
          where?: Array<{
            field: string
            is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
            values: Array<string>
            today: boolean
            orEmpty: boolean
          }>
        } | null
        settings: {
          by: "words" | "meaning" | "both"
          meaning: number
          limit: number
          least: number
          alike: "keep" | "once"
          sort: boolean
          draft: boolean
          draftUsd: number
          where: Array<{
            field: string
            is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
            values: Array<string>
            today: boolean
            orEmpty: boolean
          }>
          length: number
          shared: number
        } | null
        numbers: {
          counted: number
          among: number
          first: number
          wrong: number
          gone: number
          notMarked: number
          lacking: number
          p50: number | null
          p95: number | null
        }
      }>
    }
  }
  /** A measurement as a table that a spreadsheet opens: a row for each question in each of the settings, with the place of its right part, the time and the first 5 parts. Whoever counts the rows gets the numbers of the measurement. */
  'knowledge_bases.measurement_file': {
    params: {
      area: string
      base: string
      number: number
    }
    query: {
      language?: "en" | "de"
    }
    body: undefined
    answer: unknown
  }
  /** The people of the area, for whoever wants to see what one of them finds in the knowledge base. For its owner and an administrator. */
  'knowledge_bases.people': {
    params: {
      area: string
      base: string
    }
    query: {
      search?: string
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      people: Array<{
        id: string
        name: string
        maySearch: boolean
      }>
    }
  }
  /** What a run has asked a knowledge base, so that somebody can ask the same once more: the question, the version of then, and for whom. For whoever may see what this search has answered. */
  'knowledge_bases.search_of_run': {
    params: {
      area: string
      run: string
      receipt: string
    }
    query: undefined
    body: undefined
    answer: {
      base: string
      version: number | null
      question: string
      by: "words" | "meaning" | "both" | null
      limit: number | null
      where: Array<{
        field: string
        is: "equals" | "not_equals" | "less" | "at_most" | "more" | "at_least" | "one_of" | "begins_with" | "is_empty" | "is_not_empty"
        values: Array<string>
        today: boolean
        orEmpty: boolean
      }>
      whereOfCase: Array<{
        field: string
        case: string
      }>
      isForDecision: boolean
      person: {
        id: string
        name: string | null
      } | null
      at: string
    }
  }
  /** What agents remember, the memory that changed last first, 50 at a time. Without those of tries. */
  'memory.list': {
    params: {
      area: string
    }
    query: {
      search?: string
      package?: string
      agent?: string
      after?: string
    }
    body: undefined
    answer: {
      memories: Array<{
        id: string
        package: string
        agent: string
        about: {
          field: string
          is: "plain" | "hidden" | "long"
          value: string | null
        } | null
        entries: number
        changedAt: string
      }>
      next: string | null
      agents: Array<{
        package: string
        agent: string
      }>
    }
  }
  /** What an agent remembers about one subject: each entry, the newest first, with what stood there before. */
  'memory.get': {
    params: {
      area: string
      memory: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      package: string
      agent: string
      about: {
        field: string
        is: "plain" | "hidden" | "long"
        value: string | null
      } | null
      entries: Array<{
        number: number
        versions: Array<{
          version: number
          text: string
          at: string
          until: string
          run: string | null
          by: {
            id: string
            name: string | null
          } | null
          reason: string | null
        }>
      }>
    }
  }
  /** Puts an entry right. What stood there before stays in its history. Refused (`conflict`): `changed`, when it is another version by now, and `hidden`, when the text holds a value that the area hides. */
  'memory.correct': {
    params: {
      area: string
      memory: string
      number: string
    }
    query: undefined
    body: {
      version: number
      text: string
      reason: string
    }
    answer: null
  }
  /** Deletes an entry with everything that stood in it before. */
  'memory.delete_entry': {
    params: {
      area: string
      memory: string
      number: string
    }
    query: undefined
    body: {
      version: number
      reason: string
    }
    answer: null
  }
  /** Deletes everything that this agent remembers about this subject. */
  'memory.delete': {
    params: {
      area: string
      memory: string
    }
    query: undefined
    body: {
      reason: string
    }
    answer: null
  }
  /** What workflows keep between their runs, the value that changed last first, 50 at a time. Without those of tries. */
  'kept.list': {
    params: {
      area: string
    }
    query: {
      search?: string
      package?: string
      workflow?: string
      after?: string
    }
    body: undefined
    answer: {
      values: Array<{
        id: string
        package: string
        workflow: string
        title: string | null
        name: string
        key: {
          is: "plain" | "hidden" | "long"
          value: string | null
        } | null
        value: unknown
        entries: number | null
        version: number
        changedAt: string
        until: string
      }>
      next: string | null
      workflows: Array<{
        package: string
        workflow: string
        title: string | null
      }>
    }
  }
  /** One value that a workflow keeps, with its shape and its last 50 changes, the newest first. */
  'kept.get': {
    params: {
      area: string
      kept: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      package: string
      workflow: string
      title: string | null
      name: string
      key: {
        is: "plain" | "hidden" | "long"
        value: string | null
      } | null
      value: unknown
      entries: number | null
      version: number
      changedAt: string
      until: string
      shape: {
        description: string | null
        keep: string
        schema: unknown
      } | null
      changes: Array<{
        version: number
        does: "set" | "add" | "put" | "forget"
        before: unknown
        after: unknown
        wasThere: boolean | null
        at: string
        run: string | null
        by: {
          id: string
          name: string | null
        } | null
        reason: string | null
      }>
    }
  }
  /** Puts a value right. The next run goes on from it. Refused (`conflict`): `changed`, when it is another version by now, `unused`, when no workflow in use keeps it any more, and `hidden`, `harmful` or `marked`, when it is nothing that is handed on to other runs. */
  'kept.correct': {
    params: {
      area: string
      kept: string
    }
    query: undefined
    body: {
      version: number
      value: unknown
      reason: string
    }
    answer: null
  }
  /** Whether an entry stands in a long list. The list itself cannot be read: only digests of it are kept. */
  'kept.look': {
    params: {
      area: string
      kept: string
    }
    query: undefined
    body: {
      entry: string
    }
    answer: {
      wasThere: boolean
    }
  }
  /** Takes one entry out of a long list, so that the next run takes it as new. The answer says whether it stood there. */
  'kept.delete_entry': {
    params: {
      area: string
      kept: string
    }
    query: undefined
    body: {
      entry: string
      reason: string
    }
    answer: {
      wasThere: boolean
    }
  }
  /** Deletes a value with its history. The next run begins as if nothing had been kept. `version` is null for a long list, which grows while somebody looks at it. Refused (`conflict`): `changed`, when it is another version by now. */
  'kept.delete': {
    params: {
      area: string
      kept: string
    }
    query: undefined
    body: {
      version: number | null
      reason: string
    }
    answer: null
  }
  /** The sealed boxes in which code runs: whether an administrator has allowed it in this area, what a program in a box can do, how strong its walls are, and how many boxes are at work. */
  'box.get': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      switch: {
        isOn: boolean
        reason: string
        by: {
          id: string
          name: string | null
        }
        at: string
      } | null
      service: "there" | "none" | "silent"
      state: {
        way: "gvisor" | "container" | null
        why: string | null
        limits: {
          seconds: number
          memory: number
          processes: number
          disk: number
          output: number
          files: number
        }
        atWork: number
        most: number
        waiting: number
        startMs: number | null
        trials: Array<{
          about: "network" | "files" | "secrets" | "rights"
          what: string
          refused: boolean
        }>
        triedAt: string | null
      } | null
      brokenOff: Array<{
        limit: "time" | "memory" | "processes" | "disk" | "output" | "files"
        times: number
      }>
    }
  }
  /** Allows that code of packages and agents runs in this area, or forbids it again. It holds from the next program on; one that is at work comes to its end. Who did it and why stands in the record of the area. */
  'box.set': {
    params: {
      area: string
    }
    query: undefined
    body: {
      isOn: boolean
      reason: string
    }
    answer: {
      switch: {
        isOn: boolean
        reason: string
        by: {
          id: string
          name: string | null
        }
        at: string
      } | null
      service: "there" | "none" | "silent"
      state: {
        way: "gvisor" | "container" | null
        why: string | null
        limits: {
          seconds: number
          memory: number
          processes: number
          disk: number
          output: number
          files: number
        }
        atWork: number
        most: number
        waiting: number
        startMs: number | null
        trials: Array<{
          about: "network" | "files" | "secrets" | "rights"
          what: string
          refused: boolean
        }>
        triedAt: string | null
      } | null
      brokenOff: Array<{
        limit: "time" | "memory" | "processes" | "disk" | "output" | "files"
        times: number
      }>
    }
  }
  /** Runs a program that an agent has written once more in a sealed box, with the same files, and says whether the same comes out. The run and its record stay as they are. For whoever may see what the program printed; who did it stands in the record of the area. */
  'runs.program_again': {
    params: {
      area: string
      run: string
      number: number
    }
    query: undefined
    body: undefined
    answer: {
      isSame: boolean
      output: {
        text: string
        isSame: boolean
      }
      errors: {
        text: string
        isSame: boolean
      }
      exit: number | null
      brokeOff: string | null
      files: Array<{
        name: string
        bytes: number
        is: "same" | "other" | "new" | "missing"
      }>
      tookMs: number
    }
  }
  /** The settings of the area that a page can change: what holds, whether it comes from the settings file or from here, the newest change of each, and what waits for another administrator. Never a secret. */
  'settings.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      timeZone: string
      settings: Array<{
        name: string
        value: unknown
        from: "file" | "console" | "both" | "program" | "nothing"
        file: unknown
        may: "free" | "stricter" | "locked" | "unknown"
        second: "never" | "looser" | "always"
        forRuns: "kept" | "at_once"
        change: {
          number: number
          name: string
          by: {
            id: string
            name: string | null
          }
          approvedBy: {
            id: string
            name: string | null
          } | null
          at: string
          reason: string
          replaces: number | null
          backTo: number | null
        } | null
        problem: {
          code: "off" | "locked" | "not_usable"
          fields: Array<{
            field: string
            message: string
          }>
        } | null
      }>
      proposals: Array<{
        id: string
        name: string
        value: unknown
        digest: string
        by: {
          id: string
          name: string | null
        }
        at: string
        reason: string
        backTo: number | null
        differences: Array<{
          path: Array<string>
          before?: unknown
          after?: unknown
        }>
        more: boolean
      }>
      onlyInFile: Array<string>
    }
  }
  /** Every change of a setting, the newest first: who made it, when and why. None is ever deleted. */
  'settings.changes': {
    params: {
      area: string
    }
    query: {
      search?: string
      name?: string
      before?: number
      limit?: number
    }
    body: undefined
    answer: {
      timeZone: string
      changes: Array<{
        number: number
        name: string
        by: {
          id: string
          name: string | null
        }
        approvedBy: {
          id: string
          name: string | null
        } | null
        at: string
        reason: string
        replaces: number | null
        backTo: number | null
      }>
      next: number | null
    }
  }
  /** One change with its value, and what it made different. With `beside=now`: what would be different if somebody went back to it. */
  'settings.get_change': {
    params: {
      area: string
      number: number
    }
    query: {
      beside?: "before" | "now"
    }
    body: undefined
    answer: {
      number: number
      name: string
      by: {
        id: string
        name: string | null
      }
      approvedBy: {
        id: string
        name: string | null
      } | null
      at: string
      reason: string
      replaces: number | null
      backTo: number | null
      value: unknown
      timeZone: string
      isNow: boolean
      differences: Array<{
        path: Array<string>
        before?: unknown
        after?: unknown
      }>
      more: boolean
    }
  }
  /** Changes a setting. It holds in every running copy of the Runtime within five seconds, without a restart. `replaces` is the number of its newest change, so that nobody writes over a change that they have not seen. Where another administrator has to agree, the answer is `waits`, and nothing holds yet. */
  'settings.set': {
    params: {
      area: string
      name: string
    }
    query: undefined
    body: {
      value: unknown
      replaces: number | null
      reason: string
    }
    answer: {
      state: "changed" | "waits"
      number: number | null
      proposal: string | null
    }
  }
  /** Goes back to the value of an older change of this setting, or with `"to": 0` to what the settings file says. That is a new change with the old value: nothing is deleted. Where another administrator has to agree, the answer is `waits`, and nothing holds yet. */
  'settings.back': {
    params: {
      area: string
      name: string
    }
    query: undefined
    body: {
      to: number
      replaces: number | null
      reason: string
    }
    answer: {
      state: "changed" | "waits"
      number: number | null
      proposal: string | null
    }
  }
  /** The changes that wait for another administrator, the oldest first, each with what it would make different. */
  'settings.proposals': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      proposals: Array<{
        id: string
        name: string
        value: unknown
        digest: string
        by: {
          id: string
          name: string | null
        }
        at: string
        reason: string
        backTo: number | null
        differences: Array<{
          path: Array<string>
          before?: unknown
          after?: unknown
        }>
        more: boolean
      }>
    }
  }
  /** Agrees to the change of another administrator. From then on it holds. Nobody agrees to their own. */
  'settings.approve': {
    params: {
      area: string
      proposal: string
    }
    query: undefined
    body: {
      digest: string
    }
    answer: {
      state: "changed" | "waits"
      number: number | null
      proposal: string | null
    }
  }
  /** Refuses the change of another administrator, or takes one of your own back. Nothing changes. */
  'settings.refuse': {
    params: {
      area: string
      proposal: string
    }
    query: undefined
    body: {
      reason: string
    }
    answer: {
      state: "refused" | "withdrawn"
    }
  }
  /** The models of the area by their roles, in the order in which they step in: when each one does, how its last test ended, whether it answers now, and for which agents it does not work. Never a key. */
  'models.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      timeZone: string
      connections: Array<{
        name: string
        kind: string
        labels: Array<string>
        at: string
        mostTemperature: number
        from: "file" | "page"
        signIn: "key" | "machine" | "client" | "none"
        signsInAs: string | null
        key: "kept" | "missing" | "none" | "elsewhere"
        tested: Array<{
          model: string
          problem: {
            code: string
            message: string
          } | null
          at: string
        }>
        good: number
        change: {
          number: number
          by: {
            id: string
            name: string | null
          }
          at: string
          reason: string
        } | null
        waits: {
          by: {
            id: string
            name: string | null
          }
          at: string
          reason: string
        } | null
      }>
      canAdd: boolean
      newOnes: Array<{
        name: string
        by: {
          id: string
          name: string | null
        }
        at: string
        reason: string
      }>
      labels: Array<string>
      roles: Array<{
        role: string
        writes: boolean
        agents: number
        packages: Array<string>
        labels: Array<string>
        thinking: "off" | "low" | "medium" | "high"
        temperature: number | null
        topP: number | null
        mostTemperature: number
        agentsMaySet: {
          temperature: {
            from: number
            to: number
          } | null
          topP: {
            from: number
            to: number
          } | null
        }
        slowAfter: number
        models: Array<{
          connection: string
          model: string
          knownAs: string | null
          when: Array<"away" | "slow" | "limit"> | null
          price: {
            input: string
            output: string
            from: "settings" | "list"
          } | null
          contextTokens: number | null
          doesNotTake: Array<"temperature" | "top_p">
          test: {
            problem: {
              code: string
              message: string
            } | null
            at: string
            ms: number
            version: string | null
            costUsd: string | null
            by: {
              id: string
              name: string | null
            } | null
          } | null
          isTesting: boolean
          away: {
            reason: "away" | "slow" | "limit"
            since: string
            nextTryAt: string
            message: string
          } | null
          stopped: {
            by: string | null
            reason: string
            allowsReserve: boolean
          } | null
          staysOut: "not_tested" | "test_failed" | "no_price" | null
          notAllowed: {
            labels: Array<string>
          } | null
          notFor: Array<{
            package: string
            agent: string | null
            why: "labels" | "tests"
            labels: Array<string>
          }>
          moreNotFor: boolean
        }>
        setting: {
          value: unknown
          may: "free" | "locked"
          change: {
            number: number
            by: {
              id: string
              name: string | null
            }
            at: string
            reason: string
          } | null
          waits: {
            by: {
              id: string
              name: string | null
            }
            at: string
            reason: string
          } | null
        } | null
      }>
    }
  }
  /** Tests a model with one small question and a tool, with the connection, the key and the values of the body. Nothing of a case is in it. A good test holds for a day, also for a model that is saved after it. An administrator can test any model of the connections, an operator those of the settings. */
  'models.test': {
    params: {
      area: string
    }
    query: undefined
    body: {
      connection: string
      model: string
      knownAs?: string
      prices?: {
        input: string
        output: string
        cacheRead?: string
        cacheWrite?: string
        above?: Array<{
          inputTokens: number
          input: string
          output: string
          cacheRead?: string
          cacheWrite?: string
        }>
      }
      contextTokens?: number
      maxOutputTokens?: number
      thinking?: "off" | "low" | "medium" | "high"
      temperature?: number
      topP?: number
    }
    answer: {
      state: "over" | "running"
      test: {
        problem: {
          code: string
          message: string
        } | null
        at: string
        ms: number
        version: string | null
        costUsd: string | null
        by: {
          id: string
          name: string | null
        } | null
      } | null
    }
  }
  /** A connection to models, for whoever changes it: what a page has saved, and which keys it needs. Of one that the settings file names, only that is shown. Never a key. */
  'models.connection': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: undefined
    answer: {
      from: "file" | "page"
      change: number | null
      value: Record<string, unknown> | null
      parts: Array<string>
      key: "kept" | "missing" | "none" | "elsewhere"
    }
  }
  /** Saves a connection to models, a new one or another version of one that a page has saved, and its key. It is a change of the setting `modelConnections.<name>` with its rules: another address of an existing one, or a new label, needs a second administrator. The key is held to the connection first: one that is cut, that belongs to a person, or a certificate that has ended, is not taken. */
  'models.save_connection': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      value: Record<string, unknown>
      keys: Record<string, string> | null
      replaces: number | null
      reason: string
    }
    answer: {
      state: "changed" | "waits"
      number: number | null
      proposal: string | null
      key: "kept" | "missing" | "none"
    }
  }
  /** Gives the Runtime the key of a connection to models that says `stored`, or another one in its place. The next call signs in with it. All parts of a sign-in are given together. No route gives them out again. */
  'models.give_key': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      keys: Record<string, string>
      seen: number | null
    }
    answer: null
  }
  /** Sends a harmless and a harmful text to the service of a cloud that the settings file names, both made up, and says what it found in each. Nothing of a case is in them, and nothing is changed. The area does not have to ask this service yet. */
  'checks.test': {
    params: {
      area: string
      check: string
    }
    query: undefined
    body: undefined
    answer: {
      isAnswered: true
      ms: number
      harmless: Array<string>
      harmful: Array<string>
    } | {
      isAnswered: false
      why: string
    }
  }
  /** The reads and actions whose tool, prompt or skill is not the approved one any more, the newest first, 100 at most. None of them is used until its owner confirms the new one. */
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
        thing: "tool" | "prompt" | "skill"
        tool: string
        owner: string
        seenAt: string
        mayConfirm: boolean
      }>
      more: boolean
    }
  }
  /** What the server, or the card of the other agent, said about the approved tool, prompt or skill, and what it says now. */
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
      thing: "tool" | "prompt" | "skill"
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
  /** The owner of the read or the action takes the new tool, prompt or skill. From then on it is used again. The record of the area names the person. */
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
  /** What starts runs in the area, as its active releases say: people, programs, events and the clock, each with its limit and the runs that wait in its line. Whoever has only a role that a package names gets the starts that are open to them. */
  'starts.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      starts: Array<{
        id: string
        package: string
        workflow: string
        workflowTitle: string | null
        name: string
        title: string | null
        kind: "manual" | "api" | "event" | "app" | "schedule"
        openTo: Array<string>
        isForYou: boolean
        limit: {
          atOnce: number | null
          perHour: number | null
        }
        line: {
          waiting: number
          since: string
        } | null
        event: {
          address: string
          proof: "signature" | "access_key"
          hasSecret: boolean
        } | null
        schedule: {
          cron: string
          timeZone: string
          isNeverLate: boolean
          nextAt: string | null
          lastAt: string | null
        } | null
        app: {
          connection: string
          app: string
          system: string
          start: string
          version: string
          what: {
            en: string
            de: string
          } | null
          everySeconds: number
          since: string | null
          askedAt: string | null
          eventAt: string | null
          problem: {
            code: string
            message: string
          } | null
          events: {
            address: string
            page: string
            hasSecret: boolean
          } | null
        } | null
      }>
    }
  }
  /** What the workflow of a start wants to know, as its active release says: its titles, its input, and whether it has to work in the name of a person, for a form that a person fills in. For an operator, a builder, and who has a role that the start is open to. */
  'starts.form': {
    params: {
      area: string
      start: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      kind: "manual" | "api" | "event" | "app" | "schedule"
      title: string | null
      package: string
      packageTitle: string
      workflow: string
      workflowTitle: string
      description: string | null
      input: Record<string, unknown>
      needsPerson: {
        connections: Array<{
          id: string
          title: string
        }>
        limits: Array<{
          id: string
          title: string
        }>
      } | null
      isInYourName: boolean
      files: {
        most: number
        lookedBy: string | null
      } | null
    }
  }
  /** Starts a run of the active release, and answers before its work begins. The same case gives the run that is there. For an operator, a builder, and who has a role that the start is open to. With the header Idempotency-Key, the same request can be sent again. */
  'runs.start': {
    params: {
      area: string
      workflow: string
    }
    query: undefined
    body: {
      input: Record<string, unknown>
      package?: string
      trigger?: string
      inMyName?: boolean
      trial?: boolean
      webhook?: {
        address: string
        events?: Array<"run.done" | "run.failed" | "run.waits" | "approval.decided">
      }
    }
    answer: {
      runId: string
      isNew: boolean
      waitsFor?: {
        for: "unit" | "area" | "package" | "other_packages" | "agent" | "person" | "access_key"
        package?: string
        agent?: string
        unit?: string | null
        per: "day" | "week" | "month"
        until: string
        isHeld: boolean
        message: string
      }
      callsWebhook?: boolean
    }
  }
  /** The same with the files in the request: a form (multipart/form-data) whose part `input` is the input as JSON, and in which each file has the name of its field. Several files for a list have the same name. For small programs; whoever has large files or a slow line sends them first, with files.begin. A release and a start are named with `package` and `trigger`, as in runs.start. */
  'runs.start_with_files': {
    params: {
      area: string
      workflow: string
    }
    query: undefined
    body: Blob
    answer: {
      runId: string
      isNew: boolean
      waitsFor?: {
        for: "unit" | "area" | "package" | "other_packages" | "agent" | "person" | "access_key"
        package?: string
        agent?: string
        unit?: string | null
        per: "day" | "week" | "month"
        until: string
        isHeld: boolean
        message: string
      }
      callsWebhook?: boolean
    }
  }
  /** Takes an event of another system and starts the workflow that waits for it. When the answer comes, the run is written down. Signed as Standard Webhooks has it (webhook-id, webhook-timestamp, webhook-signature), or with an access key. */
  'events.take': {
    params: {
      address: string
    }
    query: undefined
    body: Blob
    answer: {
      runId: string
      isNew: boolean
      waitsFor?: {
        for: "unit" | "area" | "package" | "other_packages" | "agent" | "person" | "access_key"
        package?: string
        agent?: string
        unit?: string | null
        per: "day" | "week" | "month"
        until: string
        isHeld: boolean
        message: string
      }
      callsWebhook?: boolean
    }
  }
  /** Takes what a ready connection tells by itself, and starts the workflows that wait for it. One address for each connection: the area and its name. An event that no workflow waits for is taken and forgotten. The same event again gives the same run. */
  'events.take_of_connection': {
    params: {
      address: string
    }
    query: undefined
    body: Blob
    answer: {
      runs: number
    }
  }
  /** Brings an event to the runs whose step waits for it, and says how many heard it. Nobody keeps an event that no step waits for. With the header Idempotency-Key, the same request can be sent again. */
  'events.tell': {
    params: {
      area: string
    }
    query: undefined
    body: {
      event: string
      key: string
      value?: Record<string, unknown>
    }
    answer: {
      heard: number
    }
  }
  /** What happens in the runs that the caller has started, or in all runs of the area, as one stream: each event of their records once, in one order. With "Accept: text/event-stream" the answer stays open. */
  'events.follow': {
    params: {
      area: string
    }
    query: {
      of?: "mine" | "all"
      package?: string
      workflow?: string
      events?: string
      tries?: "yes" | "no"
      after?: string
    }
    body: undefined
    answer: {
      events: Array<{
        id: string
        type: string
        run: string
        number: number
        at: string
        package: string
        workflow: string
        [name: string]: unknown
      }>
      last: string
      more: boolean
    }
  }
  /** Takes in a file with which a run will begin, or its first bytes. The answer has its number, which the input of the start names, and says how much is here. Send no bytes at first to be able to go on after a break. For an operator, a builder, and who has a role that a start is open to or with which an agent talks. */
  'files.begin': {
    params: {
      area: string
    }
    query: {
      name: string
      size?: number
      digest?: string
      type?: string
    }
    body: Blob
    answer: {
      id: string
      name: string
      type: string
      size: number
      givenBy: string | null
      madeBy: {
        agent: string | null
        step: string
        template: string | null
      } | null
      addedAt: string
      question: string | null
      state: "coming" | "waiting" | "ready" | "refused"
      received: number
      digest: string | null
      problem: {
        code: string
        message: string
      } | null
      hasPassword: boolean
      lookedBy: string | null
      until: string | null
      run: string | null
      read: {
        why: string | null
        holds: Array<{
          what: string
          count: number
        }>
        noticed: Array<{
          code: string
          count: number
        }>
      } | null
      recognised: {
        pages: number
        words: number
        unsure: number
        unread: number
      } | null
      hasPictures: boolean
    }
  }
  /** Takes the next bytes of a file, which begin where the last ones ended (`received`). After a break, files.get says how much has arrived. The answer to the last ones says what a look into the file has found. */
  'files.go_on': {
    params: {
      area: string
      file: string
    }
    query: {
      from: number
    }
    body: Blob
    answer: {
      id: string
      name: string
      type: string
      size: number
      givenBy: string | null
      madeBy: {
        agent: string | null
        step: string
        template: string | null
      } | null
      addedAt: string
      question: string | null
      state: "coming" | "waiting" | "ready" | "refused"
      received: number
      digest: string | null
      problem: {
        code: string
        message: string
      } | null
      hasPassword: boolean
      lookedBy: string | null
      until: string | null
      run: string | null
      read: {
        why: string | null
        holds: Array<{
          what: string
          count: number
        }>
        noticed: Array<{
          code: string
          count: number
        }>
      } | null
      recognised: {
        pages: number
        words: number
        unsure: number
        unread: number
      } | null
      hasPictures: boolean
    }
  }
  /** Deletes a file that the caller has handed in and that no run has begun with. */
  'files.drop': {
    params: {
      area: string
      file: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** What a file is, and how much of it is here: one with which a run began or will begin, or one that a person gave with an answer. For whoever sees the input or the answer, or decides or answers something that names the file. Before that, for whoever handed it in. */
  'files.get': {
    params: {
      area: string
      file: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      name: string
      type: string
      size: number
      givenBy: string | null
      madeBy: {
        agent: string | null
        step: string
        template: string | null
      } | null
      addedAt: string
      question: string | null
      state: "coming" | "waiting" | "ready" | "refused"
      received: number
      digest: string | null
      problem: {
        code: string
        message: string
      } | null
      hasPassword: boolean
      lookedBy: string | null
      until: string | null
      run: string | null
      read: {
        why: string | null
        holds: Array<{
          what: string
          count: number
        }>
        noticed: Array<{
          code: string
          count: number
        }>
      } | null
      recognised: {
        pages: number
        words: number
        unsure: number
        unread: number
      } | null
      hasPictures: boolean
    }
  }
  /** The file itself, to be saved. It is as it was given, and its name says nothing about what is in it. `lookedBy` of files.get says whether somebody has looked for viruses. */
  'files.content': {
    params: {
      area: string
      file: string
    }
    query: undefined
    body: undefined
    answer: unknown
  }
  /** The files of the case to which a run belongs: those with which it began, those that people gave with an answer, and those that agents have made. Only those that the caller may open. */
  'runs.files': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: undefined
    answer: {
      files: Array<{
        id: string
        name: string
        type: string
        size: number
        givenBy: string | null
        madeBy: {
          agent: string | null
          step: string
          template: string | null
        } | null
        addedAt: string
        question: string | null
        state: "coming" | "waiting" | "ready" | "refused"
        received: number
        digest: string | null
        problem: {
          code: string
          message: string
        } | null
        hasPassword: boolean
        lookedBy: string | null
        until: string | null
        run: string | null
        read: {
          why: string | null
          holds: Array<{
            what: string
            count: number
          }>
          noticed: Array<{
            code: string
            count: number
          }>
        } | null
        recognised: {
          pages: number
          words: number
          unsure: number
          unread: number
        } | null
        hasPictures: boolean
      }>
      hidden: number
    }
  }
  /** The pages of a file that are pictures and that a program has read for an agent: how many words, and how many of them a person has to look at; and how many pages the file has. For whoever may open the file. */
  'files.pages': {
    params: {
      area: string
      file: string
    }
    query: undefined
    body: undefined
    answer: {
      pages: Array<{
        page: number
        state: "read" | "unclear" | "blank" | "failed"
        words: number
        unsure: number
      }>
      count: number | null
      papers: Array<{
        name: string
        first: number
        count: number
      }>
    }
  }
  /** What a program has read on one page of a scan or a photo: each word with its place and whether it is sure. */
  'files.page': {
    params: {
      area: string
      file: string
      page: number
    }
    query: undefined
    body: undefined
    answer: {
      page: number
      state: "read" | "unclear" | "blank" | "failed"
      words: number
      unsure: number
      width: number
      height: number
      angle: number
      lines: Array<Array<Array<{
        number: number
        text: string
        x: number
        y: number
        w: number
        h: number
        isSure: boolean
        corrected: {
          was: string
          by: string | null
          at: string
        } | null
      }>>>
      mayCorrect: boolean
    }
  }
  /** One page of a photo, a scan or a PDF as a picture. It is drawn anew: nothing of the file goes along but what is to be seen. */
  'files.page_picture': {
    params: {
      area: string
      file: string
      page: number
    }
    query: {
      side?: number
    }
    body: undefined
    answer: unknown
  }
  /** The first rows of a workbook or of a table that is written as text, as they are shown to somebody who opens the file. For whoever may open the file. */
  'files.table': {
    params: {
      area: string
      file: string
    }
    query: {
      sheet?: number
    }
    body: undefined
    answer: {
      sheets: Array<string>
      sheet: number
      rows: Array<{
        number: number
        cells: Array<string | null>
      }>
      count: number
      columns: number
    }
  }
  /** A person has looked at a word of a scan or a photo, and says what stands there. Agents read it so from then on, and the record of the run says who has said it. For an operator, and for whoever is asked something that names the file. */
  'files.correct_word': {
    params: {
      area: string
      file: string
      page: number
      word: number
    }
    query: undefined
    body: {
      was: string
      since?: string | null
      now: string
    }
    answer: {
      page: number
      state: "read" | "unclear" | "blank" | "failed"
      words: number
      unsure: number
      width: number
      height: number
      angle: number
      lines: Array<Array<Array<{
        number: number
        text: string
        x: number
        y: number
        w: number
        h: number
        isSure: boolean
        corrected: {
          was: string
          by: string | null
          at: string
        } | null
      }>>>
      mayCorrect: boolean
    }
  }
  /** The agents with which the caller can talk: those whose file has "chat" and opens it to a role of theirs. */
  'conversations.agents': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      agents: Array<{
        package: string
        agent: string
        title: string
        description: string | null
        examples: Array<string>
        keepMs: number | null
      }>
      files: {
        most: number
        lookedBy: string | null
      } | null
    }
  }
  /** Begins a conversation with its first message, and answers before the agent does. With the header Idempotency-Key, the same request can be sent again and is one message. */
  'conversations.begin': {
    params: {
      area: string
    }
    query: undefined
    body: {
      package: string
      agent: string
      text?: string
      files?: Array<string>
    }
    answer: {
      conversation: string
      turn: number
      run: string
      isNew: boolean
    }
  }
  /** The conversations of the caller, the one with the newest message first. With "search", those in which all of its words stand, in the title or in what was said. Such an answer can have few or none and still a "next": there are older ones in which nobody has looked yet. */
  'conversations.list': {
    params: {
      area: string
    }
    query: {
      package?: string
      agent?: string
      before?: string
      limit?: number
      search?: string
    }
    body: undefined
    answer: {
      conversations: Array<{
        id: string
        package: string
        agent: string
        agentTitle: string
        state: "open" | "waits" | "ended"
        isAtWork: boolean
        turns: number
        mostTurns: number | null
        release: {
          version: string
          digest: string
          since: string
        }
        costUsd: string
        tokens: number
        createdAt: string
        lastAt: string
        endedAt: string | null
        until: string
        title: string | null
        titleBy: "program" | "person"
        excerpt?: string | null
      }>
      next: string | null
    }
  }
  /** One conversation of the caller, without its messages. */
  'conversations.get': {
    params: {
      area: string
      conversation: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      package: string
      agent: string
      agentTitle: string
      state: "open" | "waits" | "ended"
      isAtWork: boolean
      turns: number
      mostTurns: number | null
      release: {
        version: string
        digest: string
        since: string
      }
      costUsd: string
      tokens: number
      createdAt: string
      lastAt: string
      endedAt: string | null
      until: string
      title: string | null
      titleBy: "program" | "person"
    }
  }
  /** Gives a conversation another title. The first one comes from the first message. */
  'conversations.rename': {
    params: {
      area: string
      conversation: string
    }
    query: undefined
    body: {
      title: string
    }
    answer: null
  }
  /** Deletes what was said, for everybody and for ever, and stops an answer that is on its way. The record keeps that there was a conversation, what it changed in other systems, and that it was deleted. */
  'conversations.delete': {
    params: {
      area: string
      conversation: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** Ends a conversation: from now on it takes no message, and it can still be read. An answer that is on its way still comes. */
  'conversations.end': {
    params: {
      area: string
      conversation: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** What an agent has read or done for an answer: what it asked, the documents that it found, and what the system said, for whoever may see that. */
  'conversations.tool': {
    params: {
      area: string
      conversation: string
      tool: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      tool: {
        kind: "read" | "action" | "code"
        id: string
      }
      title: string
      at: string
      values: "shown" | "no_right" | "deleted" | "too_large" | "none"
      question: unknown
      questionFields: {
        titles: Record<string, string>
        forms: Record<string, {
          format: "decimal" | "date-time"
          currency: string | null
          currencyField: string | null
        }>
      }
      data: unknown
      fields: {
        titles: Record<string, string>
        forms: Record<string, {
          format: "decimal" | "date-time"
          currency: string | null
          currencyField: string | null
        }>
      }
      documents: Array<{
        title: string
        address: string
        version: string
        changedAt: string | null
        isUsed: boolean
        texts: Array<{
          place: string
          text: string
        }>
      }>
    }
  }
  /** What was said, the oldest first: the newest messages, or a page before or after one of them. Each message of the person comes with its answer, or with the state of it. */
  'conversations.messages': {
    params: {
      area: string
      conversation: string
    }
    query: {
      after?: number
      before?: number
      limit?: number
    }
    body: undefined
    answer: {
      messages: Array<{
        role: "person"
        number: number
        turn: number
        at: string
        isReadable: boolean
        parts: Array<{
          kind: "text"
          text: string
        } | {
          kind: "file"
          id: string
          name: string
          type: string
          size: number
        } | {
          kind: "before"
          messages: Array<{
            by: string
            at: string
            text: string
          }>
        } | {
          kind: "source"
          number: number
          title: string
          tool: string
          receipt: string
          document: {
            page: string
            address: string
            version: string
            changedAt: string | null
            places?: Array<string>
          } | null
        } | {
          kind: "tool"
          id: string | null
          call: string | null
          tool: {
            kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file"
            id: string
          }
          title: string
          state: "works" | "read" | "not_done" | "before" | "claimed" | "sent" | "done" | "failed" | "unknown"
          at: string
          ms: number | null
        } | {
          kind: "approval"
          id: string
          call: string
          from: number
          role: string | null
          to: Array<string>
          standIn: string | null
          at: string
          until: string
          endedAt: string | null
          action: string | null
          title: string | null
          effect: "reversible" | "compensated" | "final"
          amount: {
            value: string
            currency: string
          } | null
          state: "open" | "given" | "refused" | "over" | "withdrawn" | "used"
          peopleNeeded: number
          decisions: Array<{
            person: string
            isMine: boolean
            answer: "yes" | "no"
            at: string
          }>
          you: {
            may: boolean
            why: "closed" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "said_yes" | null
            sees: "shown" | "not_yet" | "no_right" | null
          } | null
        } | {
          kind: "question"
          id: string
          call: string
          from: number
          role: string | null
          to: Array<string>
          standIn: string | null
          at: string
          until: string
          endedAt: string | null
          title: string | null
          state: "open" | "answered" | "over" | "withdrawn"
          about: string | null
          answeredBy: string | null
          you: {
            may: boolean
            why: "closed" | "not_here" | "not_asked" | "not_yet" | null
            sees: "shown" | "not_yet" | "no_right" | null
          } | null
        }>
      } | {
        role: "agent"
        number: number
        turn: number
        at: string
        isReadable: boolean
        parts: Array<{
          kind: "text"
          text: string
        } | {
          kind: "file"
          id: string
          name: string
          type: string
          size: number
        } | {
          kind: "before"
          messages: Array<{
            by: string
            at: string
            text: string
          }>
        } | {
          kind: "source"
          number: number
          title: string
          tool: string
          receipt: string
          document: {
            page: string
            address: string
            version: string
            changedAt: string | null
            places?: Array<string>
          } | null
        } | {
          kind: "tool"
          id: string | null
          call: string | null
          tool: {
            kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file"
            id: string
          }
          title: string
          state: "works" | "read" | "not_done" | "before" | "claimed" | "sent" | "done" | "failed" | "unknown"
          at: string
          ms: number | null
        } | {
          kind: "approval"
          id: string
          call: string
          from: number
          role: string | null
          to: Array<string>
          standIn: string | null
          at: string
          until: string
          endedAt: string | null
          action: string | null
          title: string | null
          effect: "reversible" | "compensated" | "final"
          amount: {
            value: string
            currency: string
          } | null
          state: "open" | "given" | "refused" | "over" | "withdrawn" | "used"
          peopleNeeded: number
          decisions: Array<{
            person: string
            isMine: boolean
            answer: "yes" | "no"
            at: string
          }>
          you: {
            may: boolean
            why: "closed" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "said_yes" | null
            sees: "shown" | "not_yet" | "no_right" | null
          } | null
        } | {
          kind: "question"
          id: string
          call: string
          from: number
          role: string | null
          to: Array<string>
          standIn: string | null
          at: string
          until: string
          endedAt: string | null
          title: string | null
          state: "open" | "answered" | "over" | "withdrawn"
          about: string | null
          answeredBy: string | null
          you: {
            may: boolean
            why: "closed" | "not_here" | "not_asked" | "not_yet" | null
            sees: "shown" | "not_yet" | "no_right" | null
          } | null
        }>
        state: "in_line" | "works" | "waits" | "held" | "answered" | "stopped" | "failed"
        problem: {
          code: string
          message: string
        } | null
        waitsFor: {
          for: "unit" | "area" | "package" | "other_packages" | "agent" | "person" | "access_key"
          package?: string
          agent?: string
          unit?: string | null
          per: "day" | "week" | "month"
          until: string
          isHeld: boolean
          message: string
        } | null
        canTryAgain: boolean
        release: {
          version: string
          digest: string
        }
        isNewer: boolean
        tokens: number
        costUsd: string
        run: string
        mark?: "good" | "bad" | null
        later: Array<{
          from: number
          after: number
        }>
      }>
      summary: {
        number: number
        messages: number
        upTo: number
        by: "agent" | "person"
        isCorrected: boolean
        at: string
      } | null
      deleted: number
      hasEarlier: boolean
      hasLater: boolean
      events: number
    }
  }
  /** Sends the next message, and answers before the agent does. While an earlier one is still being answered, it waits. With the header Idempotency-Key, the same request can be sent again and is one message. */
  'conversations.send': {
    params: {
      area: string
      conversation: string
    }
    query: undefined
    body: {
      text?: string
      files?: Array<string>
    }
    answer: {
      conversation: string
      turn: number
      run: string
      isNew: boolean
    }
  }
  /** What the agent hears in the place of the older messages, when a conversation is long: a summary that a model has written, and the numbers, amounts and days that a program has copied out of them. 404 with "no_such_summary": there is none, because it hears every message word for word. */
  'conversations.summary': {
    params: {
      area: string
      conversation: string
    }
    query: {
      number?: number
    }
    body: undefined
    answer: {
      number: number
      messages: number
      upTo: number
      by: "agent" | "person"
      isCorrected: boolean
      at: string
      isReadable: boolean
      isNewest: boolean
      text: string
      values: Array<{
        turn: number
        by: "person" | "agent"
        values: Array<string>
      }>
      acts: Array<{
        turn: number
        action: string
        title: string
        input: string | null
        state: "done" | "failed" | "unknown" | "approved" | "refused" | "over" | "withdrawn" | "open"
      }>
      earlier: Array<{
        number: number
        messages: number
        upTo: number
        by: "agent" | "person"
        isCorrected: boolean
        at: string
      }>
    }
  }
  /** The person writes the summary anew, and the agent goes on from theirs with the next message. The one before stays, and the record names both. "instead": the number of the summary that is corrected. When a newer one has come in between, 409 with "summary_changed". */
  'conversations.correct_summary': {
    params: {
      area: string
      conversation: string
    }
    query: undefined
    body: {
      text: string
      instead: number
    }
    answer: {
      number: number
      messages: number
      upTo: number
      by: "agent" | "person"
      isCorrected: boolean
      at: string
    }
  }
  /** What happens in a conversation, while it happens: the words of an answer as the model writes them, its tools, its sources, and its end. */
  'conversations.events': {
    params: {
      area: string
      conversation: string
    }
    query: {
      after?: number
      as?: "stream" | "list"
    }
    body: undefined
    answer: {
      events: Array<{
        type: "turn.began"
        number: number
        turn: number
      } | {
        type: "text"
        number: number
        turn: number
        from: number
        text: string
      } | {
        type: "source"
        number: number
        turn: number
        source: {
          number: number
          title: string
          tool: string
          receipt: string
          document: {
            page: string
            address: string
            version: string
            changedAt: string | null
            places?: Array<string>
          } | null
        }
      } | {
        type: "tool.began"
        number: number
        turn: number
        call: string
        tool: {
          kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file"
          id: string
        }
        title: string
      } | {
        type: "tool.ended"
        number: number
        turn: number
        call: string
        tool: {
          kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file"
          id: string
        }
        title: string
        state: "done" | "not_done" | "unknown"
        id: string | null
        ms?: number
      } | {
        type: "approval"
        number: number
        turn: number
        call: string
        tool: {
          kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file"
          id: string
        }
        title: string
        id: string
        state: "open" | "over"
        after?: number
      } | {
        type: "question"
        number: number
        turn: number
        call: string
        id: string
        state: "open" | "over"
        after?: number
      } | {
        type: "turn.ended"
        number: number
        turn: number
        state: "answered" | "stopped"
      } | {
        type: "turn.failed"
        number: number
        turn: number
        problem: {
          code: string
          message: string
        }
        canTryAgain: boolean
      } | {
        type: "state"
        turn: number
        state: "in_line" | "works" | "waits" | "held"
        asks: Array<{
          kind: "approval" | "question"
          id: string
          role: string | null
          said: number
          isStandInAsked: boolean
        }>
      } | {
        type: "again"
        number: number
      }>
      last: number
    }
  }
  /** Stops the answers that are on their way or wait in the line. What was shown of them stays. An action that has begun in another system comes to its end. */
  'conversations.stop': {
    params: {
      area: string
      conversation: string
    }
    query: undefined
    body: {
      turn?: number
    }
    answer: {
      turns: Array<number>
    }
  }
  /** Lets the last message be answered once more, when its answer has failed. What was done before is not done again. */
  'conversations.again': {
    params: {
      area: string
      conversation: string
    }
    query: undefined
    body: undefined
    answer: {
      conversation: string
      turn: number
      run: string
      isNew: boolean
    }
  }
  /** The whole conversation as a file, to take along: as JSON for programs, or as Markdown to read. */
  'conversations.export': {
    params: {
      area: string
      conversation: string
    }
    query: {
      format?: "json" | "markdown"
      language?: "en" | "de"
    }
    body: undefined
    answer: {
      format: "nexgile.conversation/v1"
      conversation: {
        id: string
        package: string
        agent: string
        agentTitle: string
        state: "open" | "waits" | "ended"
        isAtWork: boolean
        turns: number
        mostTurns: number | null
        release: {
          version: string
          digest: string
          since: string
        }
        costUsd: string
        tokens: number
        createdAt: string
        lastAt: string
        endedAt: string | null
        until: string
        title: string | null
        titleBy: "program" | "person"
      }
      deleted?: number
      messages: Array<{
        role: "person"
        number: number
        turn: number
        at: string
        isReadable: boolean
        parts: Array<{
          kind: "text"
          text: string
        } | {
          kind: "file"
          id: string
          name: string
          type: string
          size: number
        } | {
          kind: "before"
          messages: Array<{
            by: string
            at: string
            text: string
          }>
        } | {
          kind: "source"
          number: number
          title: string
          tool: string
          receipt: string
          document: {
            page: string
            address: string
            version: string
            changedAt: string | null
            places?: Array<string>
          } | null
        } | {
          kind: "tool"
          id: string | null
          call: string | null
          tool: {
            kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file"
            id: string
          }
          title: string
          state: "works" | "read" | "not_done" | "before" | "claimed" | "sent" | "done" | "failed" | "unknown"
          at: string
          ms: number | null
        } | {
          kind: "approval"
          id: string
          call: string
          from: number
          role: string | null
          to: Array<string>
          standIn: string | null
          at: string
          until: string
          endedAt: string | null
          action: string | null
          title: string | null
          effect: "reversible" | "compensated" | "final"
          amount: {
            value: string
            currency: string
          } | null
          state: "open" | "given" | "refused" | "over" | "withdrawn" | "used"
          peopleNeeded: number
          decisions: Array<{
            person: string
            isMine: boolean
            answer: "yes" | "no"
            at: string
          }>
          you: {
            may: boolean
            why: "closed" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "said_yes" | null
            sees: "shown" | "not_yet" | "no_right" | null
          } | null
        } | {
          kind: "question"
          id: string
          call: string
          from: number
          role: string | null
          to: Array<string>
          standIn: string | null
          at: string
          until: string
          endedAt: string | null
          title: string | null
          state: "open" | "answered" | "over" | "withdrawn"
          about: string | null
          answeredBy: string | null
          you: {
            may: boolean
            why: "closed" | "not_here" | "not_asked" | "not_yet" | null
            sees: "shown" | "not_yet" | "no_right" | null
          } | null
        }>
      } | {
        role: "agent"
        number: number
        turn: number
        at: string
        isReadable: boolean
        parts: Array<{
          kind: "text"
          text: string
        } | {
          kind: "file"
          id: string
          name: string
          type: string
          size: number
        } | {
          kind: "before"
          messages: Array<{
            by: string
            at: string
            text: string
          }>
        } | {
          kind: "source"
          number: number
          title: string
          tool: string
          receipt: string
          document: {
            page: string
            address: string
            version: string
            changedAt: string | null
            places?: Array<string>
          } | null
        } | {
          kind: "tool"
          id: string | null
          call: string | null
          tool: {
            kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file"
            id: string
          }
          title: string
          state: "works" | "read" | "not_done" | "before" | "claimed" | "sent" | "done" | "failed" | "unknown"
          at: string
          ms: number | null
        } | {
          kind: "approval"
          id: string
          call: string
          from: number
          role: string | null
          to: Array<string>
          standIn: string | null
          at: string
          until: string
          endedAt: string | null
          action: string | null
          title: string | null
          effect: "reversible" | "compensated" | "final"
          amount: {
            value: string
            currency: string
          } | null
          state: "open" | "given" | "refused" | "over" | "withdrawn" | "used"
          peopleNeeded: number
          decisions: Array<{
            person: string
            isMine: boolean
            answer: "yes" | "no"
            at: string
          }>
          you: {
            may: boolean
            why: "closed" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "said_yes" | null
            sees: "shown" | "not_yet" | "no_right" | null
          } | null
        } | {
          kind: "question"
          id: string
          call: string
          from: number
          role: string | null
          to: Array<string>
          standIn: string | null
          at: string
          until: string
          endedAt: string | null
          title: string | null
          state: "open" | "answered" | "over" | "withdrawn"
          about: string | null
          answeredBy: string | null
          you: {
            may: boolean
            why: "closed" | "not_here" | "not_asked" | "not_yet" | null
            sees: "shown" | "not_yet" | "no_right" | null
          } | null
        }>
        state: "in_line" | "works" | "waits" | "held" | "answered" | "stopped" | "failed"
        problem: {
          code: string
          message: string
        } | null
        waitsFor: {
          for: "unit" | "area" | "package" | "other_packages" | "agent" | "person" | "access_key"
          package?: string
          agent?: string
          unit?: string | null
          per: "day" | "week" | "month"
          until: string
          isHeld: boolean
          message: string
        } | null
        canTryAgain: boolean
        release: {
          version: string
          digest: string
        }
        isNewer: boolean
        tokens: number
        costUsd: string
        run: string
        mark?: "good" | "bad" | null
        later: Array<{
          from: number
          after: number
        }>
      }>
      summary?: {
        number: number
        messages: number
        upTo: number
        by: "agent" | "person"
        isCorrected: boolean
        at: string
        isReadable: boolean
        text: string
        values: Array<{
          turn: number
          by: "person" | "agent"
          values: Array<string>
        }>
        acts: Array<{
          turn: number
          action: string
          title: string
          input: string | null
          state: "done" | "failed" | "unknown" | "approved" | "refused" | "over" | "withdrawn" | "open"
        }>
      }
    }
  }
  /** The conversations of everybody in the area, the one with the newest message first: who talks with which agent, in which state it is and what it costs, and nothing of what is said. */
  'conversations.all': {
    params: {
      area: string
    }
    query: {
      package?: string
      agent?: string
      before?: string
      limit?: number
      person?: string
    }
    body: undefined
    answer: {
      conversations: Array<{
        id: string
        package: string
        agent: string
        agentTitle: string
        state: "open" | "waits" | "ended"
        isAtWork: boolean
        turns: number
        mostTurns: number | null
        release: {
          version: string
          digest: string
          since: string
        }
        costUsd: string
        tokens: number
        createdAt: string
        lastAt: string
        endedAt: string | null
        until: string
        person: {
          id: string
          name: string | null
        }
      }>
      next: string | null
      mayRead: boolean
    }
  }
  /** What was said in the conversation of somebody else, where the settings of the area allow it to a role of the caller ("conversations.textsFor"). Each look stands in the record of the area. What the area hides stays hidden. */
  'conversations.read': {
    params: {
      area: string
      conversation: string
    }
    query: {
      after?: number
      before?: number
      limit?: number
    }
    body: undefined
    answer: {
      messages: Array<{
        role: "person"
        number: number
        turn: number
        at: string
        isReadable: boolean
        parts: Array<{
          kind: "text"
          text: string
        } | {
          kind: "file"
          id: string
          name: string
          type: string
          size: number
        } | {
          kind: "before"
          messages: Array<{
            by: string
            at: string
            text: string
          }>
        } | {
          kind: "source"
          number: number
          title: string
          tool: string
          receipt: string
          document: {
            page: string
            address: string
            version: string
            changedAt: string | null
            places?: Array<string>
          } | null
        } | {
          kind: "tool"
          id: string | null
          call: string | null
          tool: {
            kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file"
            id: string
          }
          title: string
          state: "works" | "read" | "not_done" | "before" | "claimed" | "sent" | "done" | "failed" | "unknown"
          at: string
          ms: number | null
        } | {
          kind: "approval"
          id: string
          call: string
          from: number
          role: string | null
          to: Array<string>
          standIn: string | null
          at: string
          until: string
          endedAt: string | null
          action: string | null
          title: string | null
          effect: "reversible" | "compensated" | "final"
          amount: {
            value: string
            currency: string
          } | null
          state: "open" | "given" | "refused" | "over" | "withdrawn" | "used"
          peopleNeeded: number
          decisions: Array<{
            person: string
            isMine: boolean
            answer: "yes" | "no"
            at: string
          }>
          you: {
            may: boolean
            why: "closed" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "said_yes" | null
            sees: "shown" | "not_yet" | "no_right" | null
          } | null
        } | {
          kind: "question"
          id: string
          call: string
          from: number
          role: string | null
          to: Array<string>
          standIn: string | null
          at: string
          until: string
          endedAt: string | null
          title: string | null
          state: "open" | "answered" | "over" | "withdrawn"
          about: string | null
          answeredBy: string | null
          you: {
            may: boolean
            why: "closed" | "not_here" | "not_asked" | "not_yet" | null
            sees: "shown" | "not_yet" | "no_right" | null
          } | null
        }>
      } | {
        role: "agent"
        number: number
        turn: number
        at: string
        isReadable: boolean
        parts: Array<{
          kind: "text"
          text: string
        } | {
          kind: "file"
          id: string
          name: string
          type: string
          size: number
        } | {
          kind: "before"
          messages: Array<{
            by: string
            at: string
            text: string
          }>
        } | {
          kind: "source"
          number: number
          title: string
          tool: string
          receipt: string
          document: {
            page: string
            address: string
            version: string
            changedAt: string | null
            places?: Array<string>
          } | null
        } | {
          kind: "tool"
          id: string | null
          call: string | null
          tool: {
            kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file"
            id: string
          }
          title: string
          state: "works" | "read" | "not_done" | "before" | "claimed" | "sent" | "done" | "failed" | "unknown"
          at: string
          ms: number | null
        } | {
          kind: "approval"
          id: string
          call: string
          from: number
          role: string | null
          to: Array<string>
          standIn: string | null
          at: string
          until: string
          endedAt: string | null
          action: string | null
          title: string | null
          effect: "reversible" | "compensated" | "final"
          amount: {
            value: string
            currency: string
          } | null
          state: "open" | "given" | "refused" | "over" | "withdrawn" | "used"
          peopleNeeded: number
          decisions: Array<{
            person: string
            isMine: boolean
            answer: "yes" | "no"
            at: string
          }>
          you: {
            may: boolean
            why: "closed" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "said_yes" | null
            sees: "shown" | "not_yet" | "no_right" | null
          } | null
        } | {
          kind: "question"
          id: string
          call: string
          from: number
          role: string | null
          to: Array<string>
          standIn: string | null
          at: string
          until: string
          endedAt: string | null
          title: string | null
          state: "open" | "answered" | "over" | "withdrawn"
          about: string | null
          answeredBy: string | null
          you: {
            may: boolean
            why: "closed" | "not_here" | "not_asked" | "not_yet" | null
            sees: "shown" | "not_yet" | "no_right" | null
          } | null
        }>
        state: "in_line" | "works" | "waits" | "held" | "answered" | "stopped" | "failed"
        problem: {
          code: string
          message: string
        } | null
        waitsFor: {
          for: "unit" | "area" | "package" | "other_packages" | "agent" | "person" | "access_key"
          package?: string
          agent?: string
          unit?: string | null
          per: "day" | "week" | "month"
          until: string
          isHeld: boolean
          message: string
        } | null
        canTryAgain: boolean
        release: {
          version: string
          digest: string
        }
        isNewer: boolean
        tokens: number
        costUsd: string
        run: string
        mark?: "good" | "bad" | null
        later: Array<{
          from: number
          after: number
        }>
      }>
      summary: {
        number: number
        messages: number
        upTo: number
        by: "agent" | "person"
        isCorrected: boolean
        at: string
      } | null
      deleted: number
      hasEarlier: boolean
      hasLater: boolean
      events: number
    }
  }
  /** The summary of the older messages in the conversation of somebody else, by the same rules as their messages ("conversations.textsFor"). Each look stands in the record of the area. What the area hides stays hidden. */
  'conversations.read_summary': {
    params: {
      area: string
      conversation: string
    }
    query: {
      number?: number
    }
    body: undefined
    answer: {
      number: number
      messages: number
      upTo: number
      by: "agent" | "person"
      isCorrected: boolean
      at: string
      isReadable: boolean
      isNewest: boolean
      text: string
      values: Array<{
        turn: number
        by: "person" | "agent"
        values: Array<string>
      }>
      acts: Array<{
        turn: number
        action: string
        title: string
        input: string | null
        state: "done" | "failed" | "unknown" | "approved" | "refused" | "over" | "withdrawn" | "open"
      }>
      earlier: Array<{
        number: number
        messages: number
        upTo: number
        by: "agent" | "person"
        isCorrected: boolean
        at: string
      }>
    }
  }
  /** How the pages for employees look in the area: the name of the company, its colour and its sign, the text about the data, and who may read conversations. */
  'work.get': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      name: string | null
      colour: string | null
      sign: string | null
      about: Record<string, string> | null
      contact: string | null
      textsFor: Array<"builder" | "approver" | "operator" | "auditor" | "administrator">
    }
  }
  /** The runs of the area, the newest first. Whoever has only a role that a package names gets the runs that work in their name. `search` finds the beginning of the key of a case, a whole receipt, or the id of a run. `own=cases` gives the cases of the caller alone. */
  'runs.list': {
    params: {
      area: string
    }
    query: {
      search?: string
      endedWithinHours?: number
      last?: "24h" | "7d" | "30d" | "90d"
      from?: string
      to?: string
      package?: string
      workflow?: string
      agent?: string
      release?: string
      state?: string
      who?: string
      startedBy?: "person" | "api" | "schedule" | "event" | "workflow"
      model?: string
      tool?: string
      longerThanMs?: number
      dearerThanUsd?: string
      error?: string
      tag?: string
      own?: "cases"
      before?: string
      limit?: number
      with?: "facts"
    }
    body: undefined
    answer: {
      runs: Array<{
        id: string
        caseKey: string
        subject: string | null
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
          about: "approval" | "question" | "event" | "time" | "worker" | "agent" | "connection"
          id: string
          role: string | null
          people: Array<string>
          name: string | null
          key: string | null
          since: string
          until: string | null
        }>
        door: {
          agent: string
          namedCase: boolean
        } | null
        workflowTitle: string | null
        facts?: {
          version: string
          tookMs: number | null
          isWorking: boolean
          tools: Array<{
            id: string
            title: string | null
            times: number
            errors: number
            tookMs: number
          }>
          tags: Array<string>
        } | null
      }>
      next: string | null
      timeZone?: string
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
      subject: string | null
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
        about: "approval" | "question" | "event" | "time" | "worker" | "agent" | "connection"
        id: string
        role: string | null
        people: Array<string>
        name: string | null
        key: string | null
        since: string
        until: string | null
      }>
      door: {
        agent: string
        namedCase: boolean
      } | null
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
        subject: string | null
        state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
      }>
      error: {
        code: string
        step: string | null
      } | null
      goesOnFrom: {
        step: string
        after: {
          id: string
          workflow: string
          state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
        } | null
      } | null
      repeats: {
        run: string
        from: Array<string> | null
      } | null
      repeatedBy: Array<{
        id: string
        state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
        createdAt: string
        by: string | null
      }>
      isSettled: boolean
      events: number
      lastEventAt: string | null
      values: "shown" | "own" | "own_conversation" | "hidden" | "conversation" | "deleted"
      conversation: string | null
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
        undo: Array<string>
        rules: Record<string, {
          title: string
          notes: Record<string, string>
        }>
        agents: Record<string, string>
      }
      facts?: {
        version: string
        tookMs: number | null
        isWorking: boolean
        tools: Array<{
          id: string
          title: string | null
          times: number
          errors: number
          tookMs: number
        }>
        tags: Array<string>
      } | null
      budget?: {
        for: "unit" | "area" | "package" | "other_packages" | "agent" | "person" | "access_key"
        package?: string
        agent?: string
        unit?: string | null
        per: "day" | "week" | "month"
        until: string
        isHeld: boolean
        message: string
      } | null
    }
  }
  /** What happened in a run, in its order, after the event with the number `after`. With "Accept: text/event-stream" the answer stays open and says what happens from then on, until the run is over. */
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
          calledBy?: string
          key?: string
        }
        event: {
          type: string
          v: number
          [name: string]: unknown
        }
        values: "shown" | "hidden" | "other_person" | "conversation" | "deleted" | "too_large"
        bytes?: number
      }>
      people: Record<string, string>
      keys: Record<string, string>
      state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
      more: boolean
    }
  }
  /** Who asked whom in a run, as a tree with the cost of each agent: each place stands behind the one that asked. An agent that was asked several times at one place stands there once. */
  'runs.agents': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: undefined
    answer: {
      asked: Array<{
        id: string
        askedBy: string | null
        kind: "workflow" | "agent" | "helper"
        workflow: string
        step: string | null
        agent: string | null
        times: number
        done: number
        failed: number
        canceled: number
        open: number
        calls: number
        callsWithoutPrice: number
        costUsd: string
        totalUsd: string
      }>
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
  /** The numbers of the runs that a filter finds: how many, how long they worked, how many had an error and what they cost, of all together and of each hour, day, week or month. The filter is that of `runs.list`, and only runs that the caller may see count. */
  'runs.numbers': {
    params: {
      area: string
    }
    query: {
      search?: string
      endedWithinHours?: number
      last?: "24h" | "7d" | "30d" | "90d"
      from?: string
      to?: string
      package?: string
      workflow?: string
      agent?: string
      release?: string
      state?: string
      who?: string
      startedBy?: "person" | "api" | "schedule" | "event" | "workflow"
      model?: string
      tool?: string
      longerThanMs?: number
      dearerThanUsd?: string
      error?: string
      tag?: string
      per?: "hour" | "day" | "week" | "month"
    }
    body: undefined
    answer: {
      runs: number
      errors: number
      costUsd: string
      half: number | null
      p95: number | null
      p99: number | null
      timeZone: string
      from: string
      to: string
      per: "hour" | "day" | "week" | "month"
      of: number
      hasRuns: boolean
      bars: Array<{
        runs: number
        errors: number
        costUsd: string
        half: number | null
        p95: number | null
        p99: number | null
        from: string
        to: string
      }>
      isComplete: boolean
      completeFrom: string | null
      at: string
    }
  }
  /** What the runs that a filter finds have used: each tool and each model, how often, how long, with how many errors and at what cost. The one that took the longest comes first. */
  'runs.uses': {
    params: {
      area: string
    }
    query: {
      search?: string
      endedWithinHours?: number
      last?: "24h" | "7d" | "30d" | "90d"
      from?: string
      to?: string
      package?: string
      workflow?: string
      agent?: string
      release?: string
      state?: string
      who?: string
      startedBy?: "person" | "api" | "schedule" | "event" | "workflow"
      model?: string
      tool?: string
      longerThanMs?: number
      dearerThanUsd?: string
      error?: string
      tag?: string
    }
    body: undefined
    answer: {
      uses: Array<{
        kind: "read" | "action" | "model"
        package: string
        name: string
        title: string | null
        runs: number
        times: number
        errors: number
        refused: number
        tookMs: number
        costUsd: string
      }>
      isComplete: boolean
      completeFrom: string | null
    }
  }
  /** What there is to choose from in the filter of the runs: the workflows, agents, releases, people, access keys, tools, models, errors and tags of the runs of a time that the caller may see. */
  'runs.choices': {
    params: {
      area: string
    }
    query: {
      last?: "24h" | "7d" | "30d" | "90d"
      from?: string
      to?: string
    }
    body: undefined
    answer: {
      packages: Array<{
        id: string
        title: string | null
        workflows: Array<{
          id: string
          title: string | null
        }>
        agents: Array<{
          id: string
          title: string | null
        }>
        tools: Array<{
          id: string
          title: string | null
        }>
        releases: Array<{
          id: string
          version: string
        }>
      }>
      who: Array<{
        id: string
        kind: "person" | "api"
        name: string | null
      }>
      startedBy: Array<"person" | "api" | "schedule" | "event" | "workflow">
      models: Array<string>
      errors: Array<string>
      tags: Array<string>
    }
  }
  /** Puts words on a run by which people find it again, or takes them off, 20 at most. Everybody with a role of the Runtime in the area sees them. They are deleted with the personal data of the case. */
  'runs.tag': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: {
      add?: Array<string>
      remove?: Array<string>
    }
    answer: {
      tags: Array<string>
    }
  }
  /** The filters of runs that the caller keeps, and those that others share with the area, by name. */
  'run_views.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      views: Array<{
        id: string
        name: string
        isShared: boolean
        owner: {
          id: string
          name: string
          isMe: boolean
        }
        filter: Record<string, string>
        version: number
        changedAt: string
        mayChange: boolean
      }>
    }
  }
  /** Keeps a filter of runs under a name, for the caller or for everybody of the area. 100 for each person at most. */
  'run_views.add': {
    params: {
      area: string
    }
    query: undefined
    body: {
      name: string
      isShared?: boolean
      filter: Record<string, string>
    }
    answer: {
      id: string
      name: string
      isShared: boolean
      owner: {
        id: string
        name: string
        isMe: boolean
      }
      filter: Record<string, string>
      version: number
      changedAt: string
      mayChange: boolean
    }
  }
  /** Gives a view another name or another filter, shares it, or shares it no longer. Only its owner and an administrator may. */
  'run_views.change': {
    params: {
      area: string
      view: string
    }
    query: undefined
    body: {
      version: number
      name: string
      isShared: boolean
      filter: Record<string, string>
    }
    answer: {
      id: string
      name: string
      isShared: boolean
      owner: {
        id: string
        name: string
        isMe: boolean
      }
      filter: Record<string, string>
      version: number
      changedAt: string
      mayChange: boolean
    }
  }
  /** Deletes a view. Its runs stay as they are. Only its owner and an administrator may. */
  'run_views.delete': {
    params: {
      area: string
      view: string
    }
    query: {
      version: number
    }
    body: undefined
    answer: null
  }
  /** The workflow of a run as its release has it, for a picture: its steps with their titles, and which one stands in which. How each step went say the events of the run (`runs.events`). */
  'runs.picture': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: undefined
    answer: {
      workflow: {
        id: string
        title: string
        steps: Array<{
          id: string
          title: string
          kind: string
          [name: string]: unknown
        }>
        on_failure?: {
          steps: Array<{
            id: string
            [name: string]: unknown
          }>
          [name: string]: unknown
        }
      } | null
      inner: Array<{
        step: string
        run: string
      }>
    }
  }
  /** What a step of a run was given, the last time that it began. `step` is its key in the run, such as `book/2` for the second item. Of a step that a repeat has taken over: what the run before gave it, and what came out. */
  'runs.step_input': {
    params: {
      area: string
      run: string
    }
    query: {
      step: string
    }
    body: undefined
    answer: {
      input: unknown
      values: "shown" | "hidden" | "other_person" | "conversation" | "deleted"
      taken: {
        run: string
        output: unknown
      } | null
      action: string | null
    }
  }
  /** One action by its receipt: what was sent and answered, whether it can be taken back and with which values, and who has done so already. */
  'actions.get': {
    params: {
      area: string
      action: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      state: "claimed" | "sent" | "done" | "failed" | "unknown"
      action: string
      at: string
      values: "shown" | "deleted"
      input: Record<string, unknown>
      inputFields: {
        titles: Record<string, string>
        forms: Record<string, {
          format: "decimal" | "date-time"
          currency: string | null
          currencyField: string | null
        }>
      }
      output: unknown
      outputFields: {
        titles: Record<string, string>
        forms: Record<string, {
          format: "decimal" | "date-time"
          currency: string | null
          currencyField: string | null
        }>
      }
      undo: {
        action: string
        input: Record<string, unknown>
        inputFields: {
          titles: Record<string, string>
          forms: Record<string, {
            format: "decimal" | "date-time"
            currency: string | null
            currencyField: string | null
          }>
        }
      } | null
      why: {
        reason: "is_undo" | "final" | "did_not_happen" | "unknown" | "not_in_release" | "missing_field" | "no_release"
        message: string
      } | null
      undone: {
        id: string
        state: "claimed" | "sent" | "done" | "failed" | "unknown"
        at: string
        person: string | null
      } | null
      approval: {
        id: string
        state: "open" | "given" | "used" | "refused" | "over" | "withdrawn"
      } | null
      run: {
        id: string
        caseKey: string
        subject: string | null
        package: string
        workflow: string
        isTest: boolean
        createdAt: string
        startedBy: {
          kind: "person" | "api" | "schedule" | "event" | "workflow"
          id: string
          name: string | null
        }
        mayOpen: boolean
        state: string
      }
      you: {
        mayUndo: boolean
      }
      names: {
        workflows: Record<string, string>
        steps: Record<string, {
          title: string
          kind: string
          parent: string | null
          branch?: string
        }>
        tools: Record<string, string>
        undo: Array<string>
        rules: Record<string, {
          title: string
          notes: Record<string, string>
        }>
        agents: Record<string, string>
      }
    }
  }
  /** Takes back what an action did, with the action that its package names for that, in the name of the person who asks. It happens once. When it needs an approval, ask again after the yes. */
  'actions.undo': {
    params: {
      area: string
      action: string
    }
    query: undefined
    body: undefined
    answer: {
      outcome: "done" | "done_before" | "waiting" | "unknown" | "refused"
      problem: {
        code: string
        message: string
      } | null
      action: {
        id: string
        state: "claimed" | "sent" | "done" | "failed" | "unknown"
        action: string
        at: string
        values: "shown" | "deleted"
        input: Record<string, unknown>
        inputFields: {
          titles: Record<string, string>
          forms: Record<string, {
            format: "decimal" | "date-time"
            currency: string | null
            currencyField: string | null
          }>
        }
        output: unknown
        outputFields: {
          titles: Record<string, string>
          forms: Record<string, {
            format: "decimal" | "date-time"
            currency: string | null
            currencyField: string | null
          }>
        }
        undo: {
          action: string
          input: Record<string, unknown>
          inputFields: {
            titles: Record<string, string>
            forms: Record<string, {
              format: "decimal" | "date-time"
              currency: string | null
              currencyField: string | null
            }>
          }
        } | null
        why: {
          reason: "is_undo" | "final" | "did_not_happen" | "unknown" | "not_in_release" | "missing_field" | "no_release"
          message: string
        } | null
        undone: {
          id: string
          state: "claimed" | "sent" | "done" | "failed" | "unknown"
          at: string
          person: string | null
        } | null
        approval: {
          id: string
          state: "open" | "given" | "used" | "refused" | "over" | "withdrawn"
        } | null
        run: {
          id: string
          caseKey: string
          subject: string | null
          package: string
          workflow: string
          isTest: boolean
          createdAt: string
          startedBy: {
            kind: "person" | "api" | "schedule" | "event" | "workflow"
            id: string
            name: string | null
          }
          mayOpen: boolean
          state: string
        }
        you: {
          mayUndo: boolean
        }
        names: {
          workflows: Record<string, string>
          steps: Record<string, {
            title: string
            kind: string
            parent: string | null
            branch?: string
          }>
          tools: Record<string, string>
          undo: Array<string>
          rules: Record<string, {
            title: string
            notes: Record<string, string>
          }>
          agents: Record<string, string>
        }
      }
    }
  }
  /** The decision record of a run that is over, when its workflow decides about a person: what was decided, why, with which data, and how to ask for a review. For an operator, an auditor, and who has the role for the review. An operator reads none that rests on data that was read with the own access of a person. */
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
  /** What waits for the person who asks, the next deadline first. `for`: `me` for what names the person, `role` for what waits for one of their roles. */
  'inbox.list': {
    params: {
      area: string
    }
    query: {
      for?: "me" | "role"
      role?: string
      kind?: "approval" | "question"
      until?: string
      search?: string
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      entries: Array<{
        kind: "approval" | "question"
        id: string
        title: string
        effect: "reversible" | "compensated" | "final" | null
        amount: {
          value: string
          currency: string
        } | null
        role: string | null
        standInAsked: boolean
        askedAt: string
        until: string
        isOwn: boolean
        hasSaidYes: boolean
        run: string
        caseKey: string
        subject: string | null
        isTest: boolean
        isTalk: boolean
      }>
      next: string | null
      roles: Array<string>
    }
  }
  /** How many approvals and questions wait for the person who asks (1,000 at most), and for operators and auditors how many results nobody knows (100 at most). */
  'inbox.count': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      waiting: number
      unknown: number
    }
  }
  /** One approval: what will happen, the limits, the data behind it, what changed since the request before, what people said, and what the person who asks may do. */
  'approvals.get': {
    params: {
      area: string
      approval: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      state: "open" | "given" | "refused" | "over" | "withdrawn" | "used"
      values: "shown" | "not_yet" | "no_right" | "deleted"
      trueValues: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location">
      title: string
      action: string
      takesBack: boolean
      effect: "reversible" | "compensated" | "final"
      amount: {
        value: string
        currency: string
      } | null
      limits: Array<{
        name: string
        per: string
        max: string
        takes: string
        left: string
        currency: string | null
        until: string | null
      }>
      input: Record<string, unknown>
      inputFields: {
        titles: Record<string, string>
        forms: Record<string, {
          format: "decimal" | "date-time"
          currency: string | null
          currencyField: string | null
        }>
      }
      seen: Array<{
        receipt: string
        source: {
          kind: "read" | "action" | "code" | "unknown"
          id: string
        }
        at: string | null
        forPerson: string | null
        values: "shown" | "other_person" | "deleted" | "too_large" | "not_here"
        question: unknown
        data: unknown
        newest: string | null
        questionFields: {
          titles: Record<string, string>
          forms: Record<string, {
            format: "decimal" | "date-time"
            currency: string | null
            currencyField: string | null
          }>
        }
        fields: {
          titles: Record<string, string>
          forms: Record<string, {
            format: "decimal" | "date-time"
            currency: string | null
            currencyField: string | null
          }>
        }
      }>
      files: Array<{
        id: string
        name: string
        type: string
        size: number
        givenBy: string | null
        madeBy: {
          agent: string | null
          step: string
          template: string | null
        } | null
        lookedBy: string | null
        read: {
          why: string | null
          holds: Array<{
            what: string
            count: number
          }>
          noticed: Array<{
            code: string
            count: number
          }>
        } | null
        recognised: {
          pages: number
          words: number
          unsure: number
          unread: number
        } | null
        hasPictures: boolean
      }>
      seenLeftOut: number
      askedBy: string
      checks: Array<{
        name: string
        reason: string | null
        isAway: boolean
      }>
      hasOpenDocuments: boolean
      isCalculated: boolean
      takenBack: {
        person: string | null
        at: string
      } | null
      because: string | null
      ownAllowed: string | null
      together: string | null
      peopleNeeded: number
      role: string
      standIn: string | null
      standInAskedAt: string | null
      handedOverBy: string | null
      askedAt: string
      until: string
      endsAt: string
      endedAt: string | null
      endedReason: string | null
      replacedBy: string | null
      earlier: Array<{
        id: string
        state: "open" | "given" | "refused" | "over" | "withdrawn" | "used"
        amount: {
          value: string
          currency: string
        } | null
        askedAt: string
        endedReason: string | null
        decisions: Array<{
          person: string
          isMine: boolean
          answer: "yes" | "no"
          reason: string | null
          wanted: Record<string, unknown> | null
          role: string | null
          at: string
          channel: string | null
          saw: string
        }>
      }>
      changes: Array<{
        in: "input" | "amount" | "data"
        source: string | null
        path: Array<string>
        before?: unknown
        now?: unknown
      }>
      hasMoreChanges: boolean
      questions: Array<{
        id: string
        text: string
        askedBy: string
        askedAt: string
        state: "open" | "answered" | "over" | "withdrawn"
        to: Array<string>
        role: string | null
        answer: string | null
        answeredBy: string | null
        answeredAt: string | null
      }>
      decisions: Array<{
        person: string
        isMine: boolean
        answer: "yes" | "no"
        reason: string | null
        wanted: Record<string, unknown> | null
        role: string | null
        at: string
        channel: string | null
        saw: string
      }>
      outside: Array<{
        id: string
        name: string | null
        address: string
        language: "en" | "de"
        state: "asked" | "answered" | "not_needed" | "taken_back" | "over" | "closed" | "not_delivered" | "not_allowed"
        why: "address" | "twice" | "domain" | "account" | "no_mail" | "content" | null
        askedAt: string
        until: string
        openedAt: string | null
        endedAt: string | null
        endedBy: string | null
        link: number
        mails: Array<{
          kind: "asked" | "remind" | "again" | "taken_back"
          createdAt: string
          endedAt: string | null
          result: "sent" | "unsure" | "not_needed" | "refused" | "given_up" | null
        }>
        subject: string
        text: string
        page: string
        mayAct: boolean
        mayRenew: boolean
        mayTakeBack: boolean
      }>
      run: {
        id: string
        caseKey: string
        subject: string | null
        package: string
        workflow: string
        isTest: boolean
        createdAt: string
        startedBy: {
          kind: "person" | "api" | "schedule" | "event" | "workflow"
          id: string
          name: string | null
        }
        mayOpen: boolean
      }
      you: {
        may: boolean
        why: "closed" | "said_yes" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | null
        asStandIn: boolean
        mayAskBack: boolean
        mayHandOver: boolean
      }
      names: {
        workflows: Record<string, string>
        steps: Record<string, {
          title: string
          kind: string
          parent: string | null
          branch?: string
        }>
        tools: Record<string, string>
        undo: Array<string>
        rules: Record<string, {
          title: string
          notes: Record<string, string>
        }>
        agents: Record<string, string>
      }
    }
  }
  /** What is different now of the data behind an open approval. The business systems are asked, at most every 10 seconds. Only what counts for the action is compared. For whoever sees the values of the approval. */
  'approvals.now': {
    params: {
      area: string
      approval: string
    }
    query: undefined
    body: undefined
    answer: {
      kind: "same" | "changed" | "cannot_tell"
      why: "stopped" | "no_access" | "unavailable" | null
      at: string
      changes: Array<{
        receipt: string
        record: string | null
        field: string | null
        isGone: boolean
        values: "shown" | "other_person" | "too_large"
        before?: unknown
        now?: unknown
      }>
      isCut: boolean
    }
  }
  /** Says yes to exactly what is shown, or no with a reason. It cannot be taken back. The same answer a second time changes nothing. */
  'approvals.decide': {
    params: {
      area: string
      approval: string
    }
    query: undefined
    body: {
      answer: "yes" | "no"
      reason?: string | null
      wanted?: Record<string, unknown> | null
    }
    answer: {
      outcome: "taken" | "late" | "refused"
      problem: {
        code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "answer_refused" | "content_refused" | "unknown_field" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
        message: string
        fields?: Array<{
          field: string
          code: string
          message: string
        }>
      } | null
      approval: {
        id: string
        state: "open" | "given" | "refused" | "over" | "withdrawn" | "used"
        values: "shown" | "not_yet" | "no_right" | "deleted"
        trueValues: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location">
        title: string
        action: string
        takesBack: boolean
        effect: "reversible" | "compensated" | "final"
        amount: {
          value: string
          currency: string
        } | null
        limits: Array<{
          name: string
          per: string
          max: string
          takes: string
          left: string
          currency: string | null
          until: string | null
        }>
        input: Record<string, unknown>
        inputFields: {
          titles: Record<string, string>
          forms: Record<string, {
            format: "decimal" | "date-time"
            currency: string | null
            currencyField: string | null
          }>
        }
        seen: Array<{
          receipt: string
          source: {
            kind: "read" | "action" | "code" | "unknown"
            id: string
          }
          at: string | null
          forPerson: string | null
          values: "shown" | "other_person" | "deleted" | "too_large" | "not_here"
          question: unknown
          data: unknown
          newest: string | null
          questionFields: {
            titles: Record<string, string>
            forms: Record<string, {
              format: "decimal" | "date-time"
              currency: string | null
              currencyField: string | null
            }>
          }
          fields: {
            titles: Record<string, string>
            forms: Record<string, {
              format: "decimal" | "date-time"
              currency: string | null
              currencyField: string | null
            }>
          }
        }>
        files: Array<{
          id: string
          name: string
          type: string
          size: number
          givenBy: string | null
          madeBy: {
            agent: string | null
            step: string
            template: string | null
          } | null
          lookedBy: string | null
          read: {
            why: string | null
            holds: Array<{
              what: string
              count: number
            }>
            noticed: Array<{
              code: string
              count: number
            }>
          } | null
          recognised: {
            pages: number
            words: number
            unsure: number
            unread: number
          } | null
          hasPictures: boolean
        }>
        seenLeftOut: number
        askedBy: string
        checks: Array<{
          name: string
          reason: string | null
          isAway: boolean
        }>
        hasOpenDocuments: boolean
        isCalculated: boolean
        takenBack: {
          person: string | null
          at: string
        } | null
        because: string | null
        ownAllowed: string | null
        together: string | null
        peopleNeeded: number
        role: string
        standIn: string | null
        standInAskedAt: string | null
        handedOverBy: string | null
        askedAt: string
        until: string
        endsAt: string
        endedAt: string | null
        endedReason: string | null
        replacedBy: string | null
        earlier: Array<{
          id: string
          state: "open" | "given" | "refused" | "over" | "withdrawn" | "used"
          amount: {
            value: string
            currency: string
          } | null
          askedAt: string
          endedReason: string | null
          decisions: Array<{
            person: string
            isMine: boolean
            answer: "yes" | "no"
            reason: string | null
            wanted: Record<string, unknown> | null
            role: string | null
            at: string
            channel: string | null
            saw: string
          }>
        }>
        changes: Array<{
          in: "input" | "amount" | "data"
          source: string | null
          path: Array<string>
          before?: unknown
          now?: unknown
        }>
        hasMoreChanges: boolean
        questions: Array<{
          id: string
          text: string
          askedBy: string
          askedAt: string
          state: "open" | "answered" | "over" | "withdrawn"
          to: Array<string>
          role: string | null
          answer: string | null
          answeredBy: string | null
          answeredAt: string | null
        }>
        decisions: Array<{
          person: string
          isMine: boolean
          answer: "yes" | "no"
          reason: string | null
          wanted: Record<string, unknown> | null
          role: string | null
          at: string
          channel: string | null
          saw: string
        }>
        outside: Array<{
          id: string
          name: string | null
          address: string
          language: "en" | "de"
          state: "asked" | "answered" | "not_needed" | "taken_back" | "over" | "closed" | "not_delivered" | "not_allowed"
          why: "address" | "twice" | "domain" | "account" | "no_mail" | "content" | null
          askedAt: string
          until: string
          openedAt: string | null
          endedAt: string | null
          endedBy: string | null
          link: number
          mails: Array<{
            kind: "asked" | "remind" | "again" | "taken_back"
            createdAt: string
            endedAt: string | null
            result: "sent" | "unsure" | "not_needed" | "refused" | "given_up" | null
          }>
          subject: string
          text: string
          page: string
          mayAct: boolean
          mayRenew: boolean
          mayTakeBack: boolean
        }>
        run: {
          id: string
          caseKey: string
          subject: string | null
          package: string
          workflow: string
          isTest: boolean
          createdAt: string
          startedBy: {
            kind: "person" | "api" | "schedule" | "event" | "workflow"
            id: string
            name: string | null
          }
          mayOpen: boolean
        }
        you: {
          may: boolean
          why: "closed" | "said_yes" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | null
          asStandIn: boolean
          mayAskBack: boolean
          mayHandOver: boolean
        }
        names: {
          workflows: Record<string, string>
          steps: Record<string, {
            title: string
            kind: string
            parent: string | null
            branch?: string
          }>
          tools: Record<string, string>
          undo: Array<string>
          rules: Record<string, {
            title: string
            notes: Record<string, string>
          }>
          agents: Record<string, string>
        }
      }
    }
  }
  /** Asks the person who started the run, or the operators, before the decision. The clock goes on. */
  'approvals.ask_back': {
    params: {
      area: string
      approval: string
    }
    query: undefined
    body: {
      question: string
    }
    answer: {
      outcome: "taken" | "late" | "refused"
      problem: {
        code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "answer_refused" | "content_refused" | "unknown_field" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
        message: string
        fields?: Array<{
          field: string
          code: string
          message: string
        }>
      } | null
      approval: {
        id: string
        state: "open" | "given" | "refused" | "over" | "withdrawn" | "used"
        values: "shown" | "not_yet" | "no_right" | "deleted"
        trueValues: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location">
        title: string
        action: string
        takesBack: boolean
        effect: "reversible" | "compensated" | "final"
        amount: {
          value: string
          currency: string
        } | null
        limits: Array<{
          name: string
          per: string
          max: string
          takes: string
          left: string
          currency: string | null
          until: string | null
        }>
        input: Record<string, unknown>
        inputFields: {
          titles: Record<string, string>
          forms: Record<string, {
            format: "decimal" | "date-time"
            currency: string | null
            currencyField: string | null
          }>
        }
        seen: Array<{
          receipt: string
          source: {
            kind: "read" | "action" | "code" | "unknown"
            id: string
          }
          at: string | null
          forPerson: string | null
          values: "shown" | "other_person" | "deleted" | "too_large" | "not_here"
          question: unknown
          data: unknown
          newest: string | null
          questionFields: {
            titles: Record<string, string>
            forms: Record<string, {
              format: "decimal" | "date-time"
              currency: string | null
              currencyField: string | null
            }>
          }
          fields: {
            titles: Record<string, string>
            forms: Record<string, {
              format: "decimal" | "date-time"
              currency: string | null
              currencyField: string | null
            }>
          }
        }>
        files: Array<{
          id: string
          name: string
          type: string
          size: number
          givenBy: string | null
          madeBy: {
            agent: string | null
            step: string
            template: string | null
          } | null
          lookedBy: string | null
          read: {
            why: string | null
            holds: Array<{
              what: string
              count: number
            }>
            noticed: Array<{
              code: string
              count: number
            }>
          } | null
          recognised: {
            pages: number
            words: number
            unsure: number
            unread: number
          } | null
          hasPictures: boolean
        }>
        seenLeftOut: number
        askedBy: string
        checks: Array<{
          name: string
          reason: string | null
          isAway: boolean
        }>
        hasOpenDocuments: boolean
        isCalculated: boolean
        takenBack: {
          person: string | null
          at: string
        } | null
        because: string | null
        ownAllowed: string | null
        together: string | null
        peopleNeeded: number
        role: string
        standIn: string | null
        standInAskedAt: string | null
        handedOverBy: string | null
        askedAt: string
        until: string
        endsAt: string
        endedAt: string | null
        endedReason: string | null
        replacedBy: string | null
        earlier: Array<{
          id: string
          state: "open" | "given" | "refused" | "over" | "withdrawn" | "used"
          amount: {
            value: string
            currency: string
          } | null
          askedAt: string
          endedReason: string | null
          decisions: Array<{
            person: string
            isMine: boolean
            answer: "yes" | "no"
            reason: string | null
            wanted: Record<string, unknown> | null
            role: string | null
            at: string
            channel: string | null
            saw: string
          }>
        }>
        changes: Array<{
          in: "input" | "amount" | "data"
          source: string | null
          path: Array<string>
          before?: unknown
          now?: unknown
        }>
        hasMoreChanges: boolean
        questions: Array<{
          id: string
          text: string
          askedBy: string
          askedAt: string
          state: "open" | "answered" | "over" | "withdrawn"
          to: Array<string>
          role: string | null
          answer: string | null
          answeredBy: string | null
          answeredAt: string | null
        }>
        decisions: Array<{
          person: string
          isMine: boolean
          answer: "yes" | "no"
          reason: string | null
          wanted: Record<string, unknown> | null
          role: string | null
          at: string
          channel: string | null
          saw: string
        }>
        outside: Array<{
          id: string
          name: string | null
          address: string
          language: "en" | "de"
          state: "asked" | "answered" | "not_needed" | "taken_back" | "over" | "closed" | "not_delivered" | "not_allowed"
          why: "address" | "twice" | "domain" | "account" | "no_mail" | "content" | null
          askedAt: string
          until: string
          openedAt: string | null
          endedAt: string | null
          endedBy: string | null
          link: number
          mails: Array<{
            kind: "asked" | "remind" | "again" | "taken_back"
            createdAt: string
            endedAt: string | null
            result: "sent" | "unsure" | "not_needed" | "refused" | "given_up" | null
          }>
          subject: string
          text: string
          page: string
          mayAct: boolean
          mayRenew: boolean
          mayTakeBack: boolean
        }>
        run: {
          id: string
          caseKey: string
          subject: string | null
          package: string
          workflow: string
          isTest: boolean
          createdAt: string
          startedBy: {
            kind: "person" | "api" | "schedule" | "event" | "workflow"
            id: string
            name: string | null
          }
          mayOpen: boolean
        }
        you: {
          may: boolean
          why: "closed" | "said_yes" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | null
          asStandIn: boolean
          mayAskBack: boolean
          mayHandOver: boolean
        }
        names: {
          workflows: Record<string, string>
          steps: Record<string, {
            title: string
            kind: string
            parent: string | null
            branch?: string
          }>
          tools: Record<string, string>
          undo: Array<string>
          rules: Record<string, {
            title: string
            notes: Record<string, string>
          }>
          agents: Record<string, string>
        }
      }
    }
  }
  /** Gives it to the stand-in before the deadline. The last end stays. */
  'approvals.hand_over': {
    params: {
      area: string
      approval: string
    }
    query: undefined
    body: undefined
    answer: {
      outcome: "taken" | "late" | "refused"
      problem: {
        code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "answer_refused" | "content_refused" | "unknown_field" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
        message: string
        fields?: Array<{
          field: string
          code: string
          message: string
        }>
      } | null
      approval: {
        id: string
        state: "open" | "given" | "refused" | "over" | "withdrawn" | "used"
        values: "shown" | "not_yet" | "no_right" | "deleted"
        trueValues: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location">
        title: string
        action: string
        takesBack: boolean
        effect: "reversible" | "compensated" | "final"
        amount: {
          value: string
          currency: string
        } | null
        limits: Array<{
          name: string
          per: string
          max: string
          takes: string
          left: string
          currency: string | null
          until: string | null
        }>
        input: Record<string, unknown>
        inputFields: {
          titles: Record<string, string>
          forms: Record<string, {
            format: "decimal" | "date-time"
            currency: string | null
            currencyField: string | null
          }>
        }
        seen: Array<{
          receipt: string
          source: {
            kind: "read" | "action" | "code" | "unknown"
            id: string
          }
          at: string | null
          forPerson: string | null
          values: "shown" | "other_person" | "deleted" | "too_large" | "not_here"
          question: unknown
          data: unknown
          newest: string | null
          questionFields: {
            titles: Record<string, string>
            forms: Record<string, {
              format: "decimal" | "date-time"
              currency: string | null
              currencyField: string | null
            }>
          }
          fields: {
            titles: Record<string, string>
            forms: Record<string, {
              format: "decimal" | "date-time"
              currency: string | null
              currencyField: string | null
            }>
          }
        }>
        files: Array<{
          id: string
          name: string
          type: string
          size: number
          givenBy: string | null
          madeBy: {
            agent: string | null
            step: string
            template: string | null
          } | null
          lookedBy: string | null
          read: {
            why: string | null
            holds: Array<{
              what: string
              count: number
            }>
            noticed: Array<{
              code: string
              count: number
            }>
          } | null
          recognised: {
            pages: number
            words: number
            unsure: number
            unread: number
          } | null
          hasPictures: boolean
        }>
        seenLeftOut: number
        askedBy: string
        checks: Array<{
          name: string
          reason: string | null
          isAway: boolean
        }>
        hasOpenDocuments: boolean
        isCalculated: boolean
        takenBack: {
          person: string | null
          at: string
        } | null
        because: string | null
        ownAllowed: string | null
        together: string | null
        peopleNeeded: number
        role: string
        standIn: string | null
        standInAskedAt: string | null
        handedOverBy: string | null
        askedAt: string
        until: string
        endsAt: string
        endedAt: string | null
        endedReason: string | null
        replacedBy: string | null
        earlier: Array<{
          id: string
          state: "open" | "given" | "refused" | "over" | "withdrawn" | "used"
          amount: {
            value: string
            currency: string
          } | null
          askedAt: string
          endedReason: string | null
          decisions: Array<{
            person: string
            isMine: boolean
            answer: "yes" | "no"
            reason: string | null
            wanted: Record<string, unknown> | null
            role: string | null
            at: string
            channel: string | null
            saw: string
          }>
        }>
        changes: Array<{
          in: "input" | "amount" | "data"
          source: string | null
          path: Array<string>
          before?: unknown
          now?: unknown
        }>
        hasMoreChanges: boolean
        questions: Array<{
          id: string
          text: string
          askedBy: string
          askedAt: string
          state: "open" | "answered" | "over" | "withdrawn"
          to: Array<string>
          role: string | null
          answer: string | null
          answeredBy: string | null
          answeredAt: string | null
        }>
        decisions: Array<{
          person: string
          isMine: boolean
          answer: "yes" | "no"
          reason: string | null
          wanted: Record<string, unknown> | null
          role: string | null
          at: string
          channel: string | null
          saw: string
        }>
        outside: Array<{
          id: string
          name: string | null
          address: string
          language: "en" | "de"
          state: "asked" | "answered" | "not_needed" | "taken_back" | "over" | "closed" | "not_delivered" | "not_allowed"
          why: "address" | "twice" | "domain" | "account" | "no_mail" | "content" | null
          askedAt: string
          until: string
          openedAt: string | null
          endedAt: string | null
          endedBy: string | null
          link: number
          mails: Array<{
            kind: "asked" | "remind" | "again" | "taken_back"
            createdAt: string
            endedAt: string | null
            result: "sent" | "unsure" | "not_needed" | "refused" | "given_up" | null
          }>
          subject: string
          text: string
          page: string
          mayAct: boolean
          mayRenew: boolean
          mayTakeBack: boolean
        }>
        run: {
          id: string
          caseKey: string
          subject: string | null
          package: string
          workflow: string
          isTest: boolean
          createdAt: string
          startedBy: {
            kind: "person" | "api" | "schedule" | "event" | "workflow"
            id: string
            name: string | null
          }
          mayOpen: boolean
        }
        you: {
          may: boolean
          why: "closed" | "said_yes" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | null
          asStandIn: boolean
          mayAskBack: boolean
          mayHandOver: boolean
        }
        names: {
          workflows: Record<string, string>
          steps: Record<string, {
            title: string
            kind: string
            parent: string | null
            branch?: string
          }>
          tools: Record<string, string>
          undo: Array<string>
          rules: Record<string, {
            title: string
            notes: Record<string, string>
          }>
          agents: Record<string, string>
        }
      }
    }
  }
  /** What the run did before it asked: the last 200 events before the request. For whoever may open the approval, also with a role that opens no run. */
  'approvals.steps': {
    params: {
      area: string
      approval: string
    }
    query: undefined
    body: undefined
    answer: {
      events: Array<{
        number: number
        at: string
        actor: {
          kind: "person" | "agent" | "workflow" | "schedule" | "system"
          id?: string
          calledBy?: string
          key?: string
        }
        event: {
          type: string
          v: number
          [name: string]: unknown
        }
        values: "shown" | "hidden" | "other_person" | "conversation" | "deleted" | "too_large"
        bytes?: number
      }>
      people: Record<string, string>
      keys: Record<string, string>
      hasEarlier: boolean
    }
  }
  /** The approvals that the person can decide together with this one, itself included. Only when the package allows it, and says why. */
  'approvals.alike': {
    params: {
      area: string
      approval: string
    }
    query: undefined
    body: undefined
    answer: {
      reason: string | null
      approvals: Array<{
        id: string
        title: string
        amount: {
          value: string
          currency: string
        } | null
        input: Record<string, unknown>
        inputFields: {
          titles: Record<string, string>
          forms: Record<string, {
            format: "decimal" | "date-time"
            currency: string | null
            currencyField: string | null
          }>
        }
        files: Array<{
          id: string
          name: string
          type: string
          size: number
          givenBy: string | null
          madeBy: {
            agent: string | null
            step: string
            template: string | null
          } | null
          lookedBy: string | null
          read: {
            why: string | null
            holds: Array<{
              what: string
              count: number
            }>
            noticed: Array<{
              code: string
              count: number
            }>
          } | null
          recognised: {
            pages: number
            words: number
            unsure: number
            unread: number
          } | null
          hasPictures: boolean
        }>
        until: string
        run: string
        caseKey: string
        subject: string | null
      }>
    }
  }
  /** One answer for several approvals of a list from `approvals.alike`. Each is decided by itself, so one that somebody was faster with does not hold up the others. */
  'approvals.decide_together': {
    params: {
      area: string
    }
    query: undefined
    body: {
      approvals: Array<string>
      answer: "yes" | "no"
      reason?: string | null
    }
    answer: {
      results: Array<{
        id: string
        outcome: "taken" | "late" | "refused" | "not_together"
        problem: {
          code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "answer_refused" | "content_refused" | "unknown_field" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
          message: string
          fields?: Array<{
            field: string
            code: string
            message: string
          }>
        } | null
      }>
    }
  }
  /** One question: its text, its form, its answer when there is one, and whether the person who asks may answer. */
  'questions.get': {
    params: {
      area: string
      question: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      state: "open" | "answered" | "over" | "withdrawn"
      values: "shown" | "not_yet" | "no_right" | "deleted" | "other_person" | "conversation"
      trueValues: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location">
      title: string
      text: string
      form: Record<string, unknown>
      details: Record<string, {
        options?: Record<string, string>
        min?: string
        max?: string
        types?: Array<string>
        maxBytes?: number
      }>
      answer: unknown
      answeredBy: string | null
      answeredIn: string | null
      files: Array<{
        id: string
        field: string
        name: string
        type: string
        size: number
        addedAt: string
      }>
      role: string | null
      standIn: string | null
      standInAskedAt: string | null
      to: Array<string>
      outside: Array<{
        id: string
        name: string | null
        address: string
        language: "en" | "de"
        state: "asked" | "answered" | "not_needed" | "taken_back" | "over" | "closed" | "not_delivered" | "not_allowed"
        why: "address" | "twice" | "domain" | "account" | "no_mail" | "content" | null
        askedAt: string
        until: string
        openedAt: string | null
        endedAt: string | null
        endedBy: string | null
        link: number
        mails: Array<{
          kind: "asked" | "remind" | "again" | "taken_back"
          createdAt: string
          endedAt: string | null
          result: "sent" | "unsure" | "not_needed" | "refused" | "given_up" | null
        }>
        subject: string
        text: string
        page: string
        mayAct: boolean
        mayRenew: boolean
        mayTakeBack: boolean
      }>
      about: {
        approval: string
        title: string
        askedBy: string
      } | null
      connects: string | null
      system: string | null
      askedAt: string
      until: string
      endsAt: string
      endedAt: string | null
      run: {
        id: string
        caseKey: string
        subject: string | null
        package: string
        workflow: string
        isTest: boolean
        createdAt: string
        startedBy: {
          kind: "person" | "api" | "schedule" | "event" | "workflow"
          id: string
          name: string | null
        }
        mayOpen: boolean
      }
      you: {
        may: boolean
        why: "closed" | "not_here" | "not_asked" | "not_yet" | null
        asStandIn: boolean
      }
    }
  }
  /** Answers. The first answer that fits the form counts; what does not fit is said for each field, and the question stays open. Null: the person does not answer what a business system asks. */
  'questions.answer': {
    params: {
      area: string
      question: string
    }
    query: undefined
    body: {
      answer: Record<string, unknown> | null
    }
    answer: {
      outcome: "taken" | "late" | "refused"
      problem: {
        code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "answer_refused" | "content_refused" | "unknown_field" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
        message: string
        fields?: Array<{
          field: string
          code: string
          message: string
        }>
      } | null
      question: {
        id: string
        state: "open" | "answered" | "over" | "withdrawn"
        values: "shown" | "not_yet" | "no_right" | "deleted" | "other_person" | "conversation"
        trueValues: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location">
        title: string
        text: string
        form: Record<string, unknown>
        details: Record<string, {
          options?: Record<string, string>
          min?: string
          max?: string
          types?: Array<string>
          maxBytes?: number
        }>
        answer: unknown
        answeredBy: string | null
        answeredIn: string | null
        files: Array<{
          id: string
          field: string
          name: string
          type: string
          size: number
          addedAt: string
        }>
        role: string | null
        standIn: string | null
        standInAskedAt: string | null
        to: Array<string>
        outside: Array<{
          id: string
          name: string | null
          address: string
          language: "en" | "de"
          state: "asked" | "answered" | "not_needed" | "taken_back" | "over" | "closed" | "not_delivered" | "not_allowed"
          why: "address" | "twice" | "domain" | "account" | "no_mail" | "content" | null
          askedAt: string
          until: string
          openedAt: string | null
          endedAt: string | null
          endedBy: string | null
          link: number
          mails: Array<{
            kind: "asked" | "remind" | "again" | "taken_back"
            createdAt: string
            endedAt: string | null
            result: "sent" | "unsure" | "not_needed" | "refused" | "given_up" | null
          }>
          subject: string
          text: string
          page: string
          mayAct: boolean
          mayRenew: boolean
          mayTakeBack: boolean
        }>
        about: {
          approval: string
          title: string
          askedBy: string
        } | null
        connects: string | null
        system: string | null
        askedAt: string
        until: string
        endsAt: string
        endedAt: string | null
        run: {
          id: string
          caseKey: string
          subject: string | null
          package: string
          workflow: string
          isTest: boolean
          createdAt: string
          startedBy: {
            kind: "person" | "api" | "schedule" | "event" | "workflow"
            id: string
            name: string | null
          }
          mayOpen: boolean
        }
        you: {
          may: boolean
          why: "closed" | "not_here" | "not_asked" | "not_yet" | null
          asStandIn: boolean
        }
      }
    }
  }
  /** Keeps a file for a field of the form. The body is the file itself. The answer to the question names it by the id that comes back. */
  'questions.add_file': {
    params: {
      area: string
      question: string
    }
    query: {
      field: string
      name: string
      type?: string
    }
    body: Blob
    answer: {
      outcome: "taken" | "late" | "refused"
      problem: {
        code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "answer_refused" | "content_refused" | "unknown_field" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
        message: string
        fields?: Array<{
          field: string
          code: string
          message: string
        }>
      } | null
      file: {
        id: string
        field: string
        name: string
        type: string
        size: number
        addedAt: string
      } | null
    }
  }
  /** What was sent to a business system and nobody knows whether it happened, and what was seen later and does not fit. The oldest first, 100 of each at most. */
  'unknown_results.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      results: Array<{
        id: string
        kind: "unknown" | "happened_after_all" | "did_not_happen" | "more_than_once"
        action: string
        title: string | null
        since: string
        run: string
        caseKey: string
        subject: string | null
      }>
    }
  }
  /** One of them: what was sent, what the system said when it was last asked, and who has looked. */
  'unknown_results.get': {
    params: {
      area: string
      attempt: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      state: "claimed" | "sent" | "done" | "failed" | "unknown"
      action: string
      values: "shown" | "deleted"
      input: Record<string, unknown>
      inputFields: {
        titles: Record<string, string>
        forms: Record<string, {
          format: "decimal" | "date-time"
          currency: string | null
          currencyField: string | null
        }>
      }
      key: Array<string>
      sentKey: string | null
      sentAt: string | null
      sent: number
      system: {
        code: string
        message: string
        at: string | null
        nextAt: string | null
        saidDone: boolean
        asPerson: string | null
        values: "shown" | "other_person"
      }
      looks: Array<{
        person: string
        at: string
        where: string
        words: string
      }>
      answered: {
        person: string
        saw: string
        at: string
      } | null
      contradiction: {
        kind: "happened_after_all" | "did_not_happen" | "more_than_once"
        message: string
        at: string
        times: number
        isNoted: boolean
      } | null
      step: string
      run: {
        id: string
        caseKey: string
        subject: string | null
        package: string
        workflow: string
        isTest: boolean
        createdAt: string
        startedBy: {
          kind: "person" | "api" | "schedule" | "event" | "workflow"
          id: string
          name: string | null
        }
        mayOpen: boolean
        state: string
      }
      you: {
        mayAnswer: boolean
        mayNote: boolean
      }
      names: {
        workflows: Record<string, string>
        steps: Record<string, {
          title: string
          kind: string
          parent: string | null
          branch?: string
        }>
        tools: Record<string, string>
        undo: Array<string>
        rules: Record<string, {
          title: string
          notes: Record<string, string>
        }>
        agents: Record<string, string>
      }
    }
  }
  /** Says what a person saw in the business system. `cannot_tell` settles nothing: it stands in the record, and the system is asked again. */
  'unknown_results.answer': {
    params: {
      area: string
      attempt: string
    }
    query: undefined
    body: {
      saw: "happened" | "not_happened" | "cannot_tell"
      where: string
      words: string
    }
    answer: {
      outcome: "taken" | "late"
      result: {
        id: string
        state: "claimed" | "sent" | "done" | "failed" | "unknown"
        action: string
        values: "shown" | "deleted"
        input: Record<string, unknown>
        inputFields: {
          titles: Record<string, string>
          forms: Record<string, {
            format: "decimal" | "date-time"
            currency: string | null
            currencyField: string | null
          }>
        }
        key: Array<string>
        sentKey: string | null
        sentAt: string | null
        sent: number
        system: {
          code: string
          message: string
          at: string | null
          nextAt: string | null
          saidDone: boolean
          asPerson: string | null
          values: "shown" | "other_person"
        }
        looks: Array<{
          person: string
          at: string
          where: string
          words: string
        }>
        answered: {
          person: string
          saw: string
          at: string
        } | null
        contradiction: {
          kind: "happened_after_all" | "did_not_happen" | "more_than_once"
          message: string
          at: string
          times: number
          isNoted: boolean
        } | null
        step: string
        run: {
          id: string
          caseKey: string
          subject: string | null
          package: string
          workflow: string
          isTest: boolean
          createdAt: string
          startedBy: {
            kind: "person" | "api" | "schedule" | "event" | "workflow"
            id: string
            name: string | null
          }
          mayOpen: boolean
          state: string
        }
        you: {
          mayAnswer: boolean
          mayNote: boolean
        }
        names: {
          workflows: Record<string, string>
          steps: Record<string, {
            title: string
            kind: string
            parent: string | null
            branch?: string
          }>
          tools: Record<string, string>
          undo: Array<string>
          rules: Record<string, {
            title: string
            notes: Record<string, string>
          }>
          agents: Record<string, string>
        }
      }
    }
  }
  /** Takes note of something that was seen later and does not fit. It leaves the list, and stays in the record. */
  'unknown_results.note': {
    params: {
      area: string
      attempt: string
    }
    query: undefined
    body: undefined
    answer: {
      outcome: "taken" | "late"
      result: {
        id: string
        state: "claimed" | "sent" | "done" | "failed" | "unknown"
        action: string
        values: "shown" | "deleted"
        input: Record<string, unknown>
        inputFields: {
          titles: Record<string, string>
          forms: Record<string, {
            format: "decimal" | "date-time"
            currency: string | null
            currencyField: string | null
          }>
        }
        key: Array<string>
        sentKey: string | null
        sentAt: string | null
        sent: number
        system: {
          code: string
          message: string
          at: string | null
          nextAt: string | null
          saidDone: boolean
          asPerson: string | null
          values: "shown" | "other_person"
        }
        looks: Array<{
          person: string
          at: string
          where: string
          words: string
        }>
        answered: {
          person: string
          saw: string
          at: string
        } | null
        contradiction: {
          kind: "happened_after_all" | "did_not_happen" | "more_than_once"
          message: string
          at: string
          times: number
          isNoted: boolean
        } | null
        step: string
        run: {
          id: string
          caseKey: string
          subject: string | null
          package: string
          workflow: string
          isTest: boolean
          createdAt: string
          startedBy: {
            kind: "person" | "api" | "schedule" | "event" | "workflow"
            id: string
            name: string | null
          }
          mayOpen: boolean
          state: string
        }
        you: {
          mayAnswer: boolean
          mayNote: boolean
        }
        names: {
          workflows: Record<string, string>
          steps: Record<string, {
            title: string
            kind: string
            parent: string | null
            branch?: string
          }>
          tools: Record<string, string>
          undo: Array<string>
          rules: Record<string, {
            title: string
            notes: Record<string, string>
          }>
          agents: Record<string, string>
        }
      }
    }
  }
  /** What the page behind a link says before the code: whether it still waits for an answer, and at which mailbox the code arrives. It says nothing about the case, and uses nothing up. */
  'outside_page.look': {
    params: {
      place: string
      invitation: string
    }
    query: undefined
    body: {
      number: number
      secret: string
    }
    answer: {
      standing: "open" | "answered" | "not_needed" | "taken_back" | "over" | "replaced" | "closed"
      language: "en" | "de"
      area: {
        name: string
        timeZone: string
      }
      until: string | null
      address: string | null
      isOpen: boolean
    }
  }
  /** Sends a code to the address that was asked. `sent`: it is good until `until`. `wait`: the next one can be sent at `until`. `not_sent`: the mail server did not take it. `ended`: the link opens nothing any more. */
  'outside_page.code': {
    params: {
      place: string
      invitation: string
    }
    query: undefined
    body: {
      number: number
      secret: string
    }
    answer: {
      outcome: "sent" | "wait" | "not_sent" | "ended"
      until: string | null
    }
  }
  /** Opens the page in this browser with the code, for an hour. A code opens it once. `wrong`: `left` says how many more tries the link has, and `until` when the next one is taken. `no_code`: the code is too old or used, so ask for another one. */
  'outside_page.open': {
    params: {
      place: string
      invitation: string
    }
    query: undefined
    body: {
      number: number
      secret: string
      code: string
    }
    answer: {
      outcome: "opened" | "wrong" | "wait" | "no_code" | "ended"
      left: number | null
      until: string | null
    }
  }
  /** The page itself, for the browser that has typed the code: what is asked, the form, the files, and afterwards what was answered. */
  'outside_page.get': {
    params: {
      place: string
      invitation: string
    }
    query: undefined
    body: undefined
    answer: {
      standing: "open" | "answered" | "not_needed" | "taken_back" | "over" | "replaced" | "closed"
      language: "en" | "de"
      area: {
        name: string
        timeZone: string
      }
      until: string | null
      about: "approval" | "question"
      name: string | null
      from: string
      text: string
      form: {
        form: Record<string, unknown>
        details: Record<string, {
          options?: Record<string, string>
          min?: string
          max?: string
          types?: Array<string>
          maxBytes?: number
        }>
        words: Record<string, {
          label?: string
          help?: string
          options?: Record<string, string>
        }>
      } | null
      files: Array<{
        id: string
        name: string
        type: string
        size: number
      }>
      given: Array<{
        id: string
        field: string
        name: string
        type: string
        size: number
        addedAt: string
      }>
      openUntil: string
      answered: {
        at: string
        answer: "yes" | "no" | null
        reason: string | null
      } | null
    }
  }
  /** Answers a question with its form, or an approval with yes, or no with a reason. It counts once. `late`: somebody was first, or it is over. */
  'outside_page.answer': {
    params: {
      place: string
      invitation: string
    }
    query: undefined
    body: {
      form: Record<string, unknown>
    } | {
      answer: "yes" | "no"
      reason?: string | null
    }
    answer: {
      outcome: "taken" | "late" | "refused"
      problem: {
        code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "answer_refused" | "content_refused" | "unknown_field" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
        message: string
        fields?: Array<{
          field: string
          code: string
          message: string
        }>
      } | null
      page: {
        standing: "open" | "answered" | "not_needed" | "taken_back" | "over" | "replaced" | "closed"
        language: "en" | "de"
        area: {
          name: string
          timeZone: string
        }
        until: string | null
        about: "approval" | "question"
        name: string | null
        from: string
        text: string
        form: {
          form: Record<string, unknown>
          details: Record<string, {
            options?: Record<string, string>
            min?: string
            max?: string
            types?: Array<string>
            maxBytes?: number
          }>
          words: Record<string, {
            label?: string
            help?: string
            options?: Record<string, string>
          }>
        } | null
        files: Array<{
          id: string
          name: string
          type: string
          size: number
        }>
        given: Array<{
          id: string
          field: string
          name: string
          type: string
          size: number
          addedAt: string
        }>
        openUntil: string
        answered: {
          at: string
          answer: "yes" | "no" | null
          reason: string | null
        } | null
      }
    }
  }
  /** Keeps a file for a field of the form. The body is the file itself. The answer names it by the id that comes back. */
  'outside_page.add_file': {
    params: {
      place: string
      invitation: string
    }
    query: {
      field: string
      name: string
      type?: string
    }
    body: Blob
    answer: {
      outcome: "taken" | "late" | "refused"
      problem: {
        code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "answer_refused" | "content_refused" | "unknown_field" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
        message: string
        fields?: Array<{
          field: string
          code: string
          message: string
        }>
      } | null
      file: {
        id: string
        field: string
        name: string
        type: string
        size: number
        addedAt: string
      } | null
    }
  }
  /** A file that this person may open, or has given themselves. */
  'outside_page.file': {
    params: {
      place: string
      invitation: string
      file: string
    }
    query: undefined
    body: undefined
    answer: unknown
  }
  /** At which domains people outside the company may be asked, by which packages, and which values an email may say. At the beginning: none. */
  'outside_rules.get': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      domains: Array<{
        domain: string
        packages: Array<string> | null
        reason: string
        addedBy: string
        addedAt: string
      }>
      kinds: {
        kinds: Array<"amount" | "person" | "text">
        reason: string
        setBy: string
        setAt: string
      } | null
      packages: Array<string>
      sends: boolean
    }
  }
  /** Allows that people with an address at this domain are asked, by some packages or by all. A domain below it is another one. Who did it and why stands in the record of the area. */
  'outside_rules.allow_domain': {
    params: {
      area: string
      domain: string
    }
    query: undefined
    body: {
      packages: Array<string> | null
      seen: string | null
      reason: string
    }
    answer: {
      outcome: "done" | "same" | "changed"
      rules: {
        domains: Array<{
          domain: string
          packages: Array<string> | null
          reason: string
          addedBy: string
          addedAt: string
        }>
        kinds: {
          kinds: Array<"amount" | "person" | "text">
          reason: string
          setBy: string
          setAt: string
        } | null
        packages: Array<string>
        sends: boolean
      }
    }
  }
  /** Nobody at this domain is asked any more, and whoever was asked and has not answered cannot answer now. People of the area are asked in their place. */
  'outside_rules.forbid_domain': {
    params: {
      area: string
      domain: string
    }
    query: undefined
    body: {
      reason: string
    }
    answer: {
      outcome: "done" | "same" | "changed"
      rules: {
        domains: Array<{
          domain: string
          packages: Array<string> | null
          reason: string
          addedBy: string
          addedAt: string
        }>
        kinds: {
          kinds: Array<"amount" | "person" | "text">
          reason: string
          setBy: string
          setAt: string
        } | null
        packages: Array<string>
        sends: boolean
      }
    }
  }
  /** Which values of a case an email may say, when its package asks for it: amounts, what a person is called and how they are reached, other texts. It holds for the emails from now on. */
  'outside_rules.allow_kinds': {
    params: {
      area: string
    }
    query: undefined
    body: {
      kinds: Array<"amount" | "person" | "text">
      seen: string | null
      reason: string
    }
    answer: {
      outcome: "done" | "same" | "changed"
      rules: {
        domains: Array<{
          domain: string
          packages: Array<string> | null
          reason: string
          addedBy: string
          addedAt: string
        }>
        kinds: {
          kinds: Array<"amount" | "person" | "text">
          reason: string
          setBy: string
          setAt: string
        } | null
        packages: Array<string>
        sends: boolean
      }
    }
  }
  /** Sends a new link to somebody outside, and ends the one before. For who decides there, and for an operator. `late`: somebody was faster, or it is over. `not_asked`: `why` says what speaks against it now. */
  'outside_people.renew': {
    params: {
      area: string
      invitation: string
    }
    query: undefined
    body: {
      link: number
    }
    answer: {
      outcome: "done" | "late" | "not_asked"
      why: "address" | "twice" | "domain" | "account" | "no_mail" | "content" | null
    }
  }
  /** Ends the link of somebody outside, who gets an email that no answer is needed. People of the area are asked in their place. For who decides there, and for an operator. */
  'outside_people.take_back': {
    params: {
      area: string
      invitation: string
    }
    query: undefined
    body: {
      link: number
    }
    answer: {
      outcome: "done" | "late"
    }
  }
  /** The addresses that the Runtime calls when a run waits for a person or is over, the hosts at which the start of a run may name one, and how the last call to each went. */
  'webhooks.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      webhooks: Array<{
        id: string
        kind: "address" | "host"
        address: string
        events: Array<string>
        workflows: Array<string> | null
        withOutput: boolean
        version: number
        addedAt: string
        addedBy: string
        secret: {
          source: "stored" | "vault" | "aws" | "azure"
          reference: string | null
          since: string
          oldUntil: string | null
        }
        off: {
          since: string
          why: "person" | "gone" | "failed"
        } | null
        waiting: number
        last: {
          at: string
          status: number | null
          code: string | null
          tookMs: number | null
          again: string | null
        } | null
      }>
      workflows: Array<{
        id: string
        title: string
      }>
      services: Array<"vault" | "aws" | "azure">
    }
  }
  /** Adds an address that is called from now on. Who did it and why stands in the record of the area. */
  'webhooks.add': {
    params: {
      area: string
    }
    query: undefined
    body: {
      address: string
      events: Array<"run.done" | "run.failed" | "run.waits" | "approval.decided">
      workflows: Array<string> | null
      withOutput: boolean
      secret: {
        service: "vault" | "aws" | "azure"
        reference: string
      } | null
      reason: string
    }
    answer: {
      id: string
      secret: string | null
    }
  }
  /** Allows that the start of a run names an address at this host. The calls to all addresses there are signed with the secret of the host. */
  'webhooks.allow_host': {
    params: {
      area: string
    }
    query: undefined
    body: {
      host: string
      secret: {
        service: "vault" | "aws" | "azure"
        reference: string
      } | null
      reason: string
    }
    answer: {
      id: string
      secret: string | null
    }
  }
  /** Changes for what an address is called. Another address is another entry: it gets a secret of its own. */
  'webhooks.change': {
    params: {
      area: string
      webhook: string
    }
    query: undefined
    body: {
      events: Array<"run.done" | "run.failed" | "run.waits" | "approval.decided">
      workflows: Array<string> | null
      withOutput: boolean
      seen: number
      reason: string
    }
    answer: {
      id: string
      secret: string | null
    }
  }
  /** Switches an address or a host off or on again. While it is off, nothing new is kept for it. What waited before is sent when it is on again. */
  'webhooks.switch': {
    params: {
      area: string
      webhook: string
    }
    query: undefined
    body: {
      on: boolean
      seen: number
      reason: string
    }
    answer: {
      id: string
      secret: string | null
    }
  }
  /** Gives an address or a host a new secret. For a day, each call is signed with both, so that the receiver has time to change. */
  'webhooks.renew_secret': {
    params: {
      area: string
      webhook: string
    }
    query: undefined
    body: {
      secret: {
        service: "vault" | "aws" | "azure"
        reference: string
      } | null
      seen: number
      reason: string
    }
    answer: {
      id: string
      secret: string | null
    }
  }
  /** Takes an address or a host away, with its secret. What waits for it is not sent. */
  'webhooks.remove': {
    params: {
      area: string
      webhook: string
    }
    query: undefined
    body: {
      reason: string
    }
    answer: {
      id: string
      secret: string | null
    }
  }
  /** Sends a signed test, which has to do with no run, and says what the receiver answered. It is never tried again. */
  'webhooks.test': {
    params: {
      area: string
      webhook: string
    }
    query: undefined
    body: {
      address?: string
    }
    answer: {
      taken: boolean
      status: number | null
      code: string | null
      tookMs: number | null
    }
  }
  /** What was sent in the last 30 days and what waits, the newest first. */
  'webhook_calls.list': {
    params: {
      area: string
    }
    query: {
      webhook?: string
      run?: string
      state?: "waits" | "sent" | "given_up" | "not_needed"
      before?: string
      limit?: number
    }
    body: undefined
    answer: {
      calls: Array<{
        id: string
        webhook: string
        address: string
        event: string
        run: string | null
        number: number | null
        state: "waits" | "sent" | "given_up" | "not_needed"
        at: string
        tries: number
        triedAt: string | null
        again: string | null
        status: number | null
        code: string | null
        tookMs: number | null
        canSendAgain: boolean
      }>
      next: string | null
    }
  }
  /** Sends a call once more, with the same number, so that a receiver that has it already knows it again. */
  'webhook_calls.send_again': {
    params: {
      area: string
      call: string
    }
    query: undefined
    body: Record<string, never>
    answer: {
      id: string
    }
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
  /** An action worker asks for work. The answer comes as soon as there is some, and at the latest after `waitSeconds`. */
  'worker.next': {
    params: undefined
    query: undefined
    body: {
      worker: string
      connection: string
      functions: Array<{
        name: string
        version: string
        kind: "read" | "action"
        input?: Record<string, unknown>
        output?: Record<string, unknown>
      }>
      waitSeconds: number
    }
    answer: {
      call: {
        ticket: string
        function: string
        version: string
        kind: "read" | "action"
        input: unknown
        secrets: Record<string, string>
        key: string
        attempt: number
        timeoutSeconds: number
        run: string
        step: string
        system?: string
      } | null
    }
  }
  /** The worker asks whether it may begin, once before the function begins, and says every 10 seconds that it still runs. */
  'worker.alive': {
    params: {
      ticket: string
    }
    query: undefined
    body: Record<string, never>
    answer: {
      goOn: boolean
      why?: "canceled" | "too_late" | "unknown"
    }
  }
  /** The worker gives what the function gave, or why it failed, or gives the call back because it has to stop. The same once more changes nothing. */
  'worker.result': {
    params: {
      ticket: string
    }
    query: undefined
    body: {
      output?: unknown
      error?: {
        code: string
        message: string
        again?: boolean
        nothingHappened?: boolean
      }
      givenBack?: true
    }
    answer: {
      taken: boolean
      why?: "canceled" | "too_late" | "unknown"
    }
  }
  /** The action workers of the area that are there, what they offer, and what waits for a worker. */
  'workers.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      workers: Array<{
        name: string
        connection: string
        key: string
        functions: Array<{
          name: string
          version: string
          kind: "read" | "action"
        }>
        firstAt: string
        seenAt: string
      }>
      waiting: Array<{
        connection: string
        function: string
        version: string
        kind: "read" | "action"
        count: number
        since: string
      }>
    }
  }
  /** The open door, a server of the Model Context Protocol over Streamable HTTP for the versions 2026-07-28 and 2025-11-25, without a session. An agent of another kit lists its tools (`tools/list`) and calls them (`tools/call`). The header `Nexgile-Case` says which case its calls belong to. A key that sends more requests in a minute than the settings of its area allow (`doorRequestsPerMinute`, 300 without it) gets 429 with `retry-after`. */
  'door.mcp': {
    params: undefined
    query: undefined
    body: undefined
    answer: unknown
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
  'connections.list': { method: 'GET', path: '/api/v1/areas/{area}/connections', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'connections.forms': { method: 'GET', path: '/api/v1/areas/{area}/connection-forms', roles: ['administrator'] },
  'connections.get': { method: 'GET', path: '/api/v1/areas/{area}/connections/{connection}', roles: ['operator', 'auditor', 'administrator'] },
  'connections.save': { method: 'PUT', path: '/api/v1/areas/{area}/connections/{connection}', roles: ['administrator'] },
  'connections.take_over': { method: 'POST', path: '/api/v1/areas/{area}/connections/{connection}/take-over', roles: ['administrator'] },
  'connections.test': { method: 'POST', path: '/api/v1/areas/{area}/connections/{connection}/test', roles: ['operator', 'administrator'] },
  'connections.try': { method: 'POST', path: '/api/v1/areas/{area}/connections/{connection}/try', roles: ['administrator'] },
  'connections.uses': { method: 'GET', path: '/api/v1/areas/{area}/connections/{connection}/uses', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'connections.changes': { method: 'GET', path: '/api/v1/areas/{area}/connections/{connection}/changes', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'connections.put_secret': { method: 'PUT', path: '/api/v1/areas/{area}/connections/{connection}/secret', roles: ['administrator'] },
  'connections.remove_secret': { method: 'DELETE', path: '/api/v1/areas/{area}/connections/{connection}/secret', roles: ['administrator'] },
  'connections.set_secret_end': { method: 'PUT', path: '/api/v1/areas/{area}/connections/{connection}/secret/end', roles: ['administrator'] },
  'connections.end_old_secret': { method: 'DELETE', path: '/api/v1/areas/{area}/connections/{connection}/secret/old', roles: ['administrator'] },
  'mcp_servers.list': { method: 'GET', path: '/api/v1/areas/{area}/mcp-servers', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'mcp_servers.look': { method: 'POST', path: '/api/v1/areas/{area}/mcp-servers/look', roles: ['administrator'] },
  'mcp_servers.look_again': { method: 'POST', path: '/api/v1/areas/{area}/mcp-servers/{connection}/look', roles: ['builder', 'administrator'] },
  'mcp_servers.for_package': { method: 'POST', path: '/api/v1/areas/{area}/mcp-servers/{connection}/for-package', roles: ['builder', 'administrator'] },
  'mcp_servers.save': { method: 'PUT', path: '/api/v1/areas/{area}/mcp-servers/{connection}', roles: ['administrator'] },
  'other_agents.list': { method: 'GET', path: '/api/v1/areas/{area}/other-agents', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'other_agents.look': { method: 'POST', path: '/api/v1/areas/{area}/other-agents/look', roles: ['administrator'] },
  'other_agents.get': { method: 'GET', path: '/api/v1/areas/{area}/other-agents/{connection}', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'other_agents.save': { method: 'PUT', path: '/api/v1/areas/{area}/other-agents/{connection}', roles: ['administrator'] },
  'other_agents.look_again': { method: 'POST', path: '/api/v1/areas/{area}/other-agents/{connection}/look', roles: ['builder', 'administrator'] },
  'other_agents.for_package': { method: 'POST', path: '/api/v1/areas/{area}/other-agents/{connection}/for-package', roles: ['builder', 'administrator'] },
  'other_agents.called': { method: 'POST', path: '/api/v1/agent-calls/{address}', roles: null },
  'asked.list': { method: 'GET', path: '/api/v1/areas/{area}/asked', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'asked.callers': { method: 'GET', path: '/api/v1/areas/{area}/asked/callers', roles: ['administrator'] },
  'asked.switch': { method: 'POST', path: '/api/v1/areas/{area}/asked/switch', roles: ['administrator'] },
  'asked.change': { method: 'POST', path: '/api/v1/areas/{area}/asked/offers', roles: ['administrator'] },
  'asked.card': { method: 'GET', path: '/api/v1/areas/{area}/asked/card', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'my_connections.list': { method: 'GET', path: '/api/v1/areas/{area}/my-connections', roles: ['*'] },
  'my_connections.connect': { method: 'POST', path: '/api/v1/areas/{area}/my-connections/{connection}/connect', roles: ['*'] },
  'my_connections.take_back': { method: 'DELETE', path: '/api/v1/areas/{area}/my-connections/{connection}', roles: ['*'] },
  'oauth_client.document': { method: 'GET', path: '/connect/client.json', roles: null },
  'connections.connect': { method: 'POST', path: '/api/v1/areas/{area}/connections/{connection}/connect', roles: ['administrator'] },
  'connections.take_back_account': { method: 'DELETE', path: '/api/v1/areas/{area}/connections/{connection}/account', roles: ['administrator'] },
  'my_connections.page': { method: 'GET', path: '/connect', roles: null },
  'my_connections.complete': { method: 'GET', path: '/connect/callback', roles: null },
  'channels.take': { method: 'POST', path: '/api/v1/channels/{channel}/{place}', roles: null, file: 'application/json' },
  'channels.list': { method: 'GET', path: '/api/v1/areas/{area}/channels', roles: ['administrator', 'operator', 'auditor'] },
  'channels.test': { method: 'POST', path: '/api/v1/areas/{area}/channels/{channel}/test', roles: ['administrator', 'operator'] },
  'channel_links.list': { method: 'GET', path: '/api/v1/areas/{area}/channel-links', roles: ['administrator', 'auditor'] },
  'channel_links.undo': { method: 'DELETE', path: '/api/v1/areas/{area}/channel-links/{link}', roles: ['administrator'] },
  'my_channel_links.list': { method: 'GET', path: '/api/v1/areas/{area}/my-channel-links', roles: ['*'] },
  'my_channel_links.claim': { method: 'POST', path: '/api/v1/areas/{area}/my-channel-links', roles: ['*'] },
  'my_channel_links.undo': { method: 'DELETE', path: '/api/v1/areas/{area}/my-channel-links/{link}', roles: ['*'] },
  'my_channel_links.page': { method: 'GET', path: '/channel-link', roles: null },
  'channels.get': { method: 'GET', path: '/api/v1/areas/{area}/channels/{channel}', roles: ['administrator', 'auditor'] },
  'channels.save': { method: 'PUT', path: '/api/v1/areas/{area}/channels/{channel}', roles: ['administrator'] },
  'channels.put_secret': { method: 'PUT', path: '/api/v1/areas/{area}/channels/{channel}/secrets/{secret}', roles: ['administrator'] },
  'channels.remove_secret': { method: 'DELETE', path: '/api/v1/areas/{area}/channels/{channel}/secrets/{secret}', roles: ['administrator'] },
  'channels.app_file': { method: 'GET', path: '/api/v1/areas/{area}/channels/{channel}/app-file', roles: ['administrator'] },
  'people.list': { method: 'GET', path: '/api/v1/areas/{area}/people', roles: ['administrator', 'auditor'] },
  'people.find': { method: 'GET', path: '/api/v1/areas/{area}/find-person', roles: ['administrator'] },
  'people.give_role': { method: 'PUT', path: '/api/v1/areas/{area}/people/{person}/roles/{role}', roles: ['administrator'] },
  'people.take_role': { method: 'DELETE', path: '/api/v1/areas/{area}/people/{person}/roles/{role}', roles: ['administrator'] },
  'people.has_left': { method: 'DELETE', path: '/api/v1/areas/{area}/people/{person}', roles: ['administrator'] },
  'access_keys.list': { method: 'GET', path: '/api/v1/areas/{area}/access-keys', roles: ['administrator', 'auditor'] },
  'access_keys.create': { method: 'POST', path: '/api/v1/areas/{area}/access-keys', roles: ['administrator'] },
  'access_keys.choices': { method: 'GET', path: '/api/v1/areas/{area}/access-keys/choices', roles: ['administrator'] },
  'access_keys.revoke': { method: 'DELETE', path: '/api/v1/areas/{area}/access-keys/{key}', roles: ['administrator'] },
  'identities.list': { method: 'GET', path: '/api/v1/areas/{area}/identities', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'identities.put': { method: 'PUT', path: '/api/v1/areas/{area}/identities/{kind}/{package}/{id}', roles: ['administrator'] },
  'identities.remove': { method: 'DELETE', path: '/api/v1/areas/{area}/identities/{kind}/{package}/{id}', roles: ['administrator'] },
  'agents.list': { method: 'GET', path: '/api/v1/areas/{area}/agents', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'agents.get': { method: 'GET', path: '/api/v1/areas/{area}/agents/{package}/{agent}', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'costs.list': { method: 'GET', path: '/api/v1/areas/{area}/costs', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'budgets.list': { method: 'GET', path: '/api/v1/areas/{area}/budgets', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'budgets.give': { method: 'POST', path: '/api/v1/areas/{area}/budgets/{budget}/more', roles: ['administrator'] },
  'quality.list': { method: 'GET', path: '/api/v1/areas/{area}/quality', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'quality.days': { method: 'GET', path: '/api/v1/areas/{area}/quality/days', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'quality.runs': { method: 'GET', path: '/api/v1/areas/{area}/quality/runs', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'quality.choices': { method: 'GET', path: '/api/v1/areas/{area}/quality/choices', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'quality.run': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/quality', roles: ['*'] },
  'quality.mark': { method: 'PUT', path: '/api/v1/areas/{area}/runs/{run}/mark', roles: ['*'] },
  'quality.unmark': { method: 'DELETE', path: '/api/v1/areas/{area}/runs/{run}/mark', roles: ['*'] },
  'case_tests.make': { method: 'POST', path: '/api/v1/areas/{area}/runs/{run}/case-test', roles: ['operator'] },
  'case_tests.list': { method: 'GET', path: '/api/v1/areas/{area}/case-tests', roles: ['operator', 'auditor'] },
  'case_tests.get': { method: 'GET', path: '/api/v1/areas/{area}/case-tests/{test}', roles: ['operator', 'auditor'] },
  'case_tests.withdraw': { method: 'DELETE', path: '/api/v1/areas/{area}/case-tests/{test}', roles: ['operator'] },
  'case_tests.replace': { method: 'POST', path: '/api/v1/areas/{area}/case-tests/{test}/replace', roles: ['operator'] },
  'case_tests.ask': { method: 'POST', path: '/api/v1/areas/{area}/case-tests/{test}/ask', roles: ['operator'] },
  'case_tests.return': { method: 'POST', path: '/api/v1/areas/{area}/case-tests/{test}/return', roles: ['operator'] },
  'case_tests.agree': { method: 'POST', path: '/api/v1/areas/{area}/case-tests/{test}/agree', roles: ['operator'] },
  'releases.list': { method: 'GET', path: '/api/v1/areas/{area}/releases', roles: ['builder', 'approver', 'operator', 'auditor', 'administrator'] },
  'releases.install': { method: 'POST', path: '/api/v1/areas/{area}/releases', roles: ['operator'], file: 'application/gzip' },
  'releases.get': { method: 'GET', path: '/api/v1/areas/{area}/releases/{release}', roles: ['builder', 'approver', 'operator', 'auditor', 'administrator'] },
  'releases.report': { method: 'GET', path: '/api/v1/areas/{area}/releases/{release}/report', roles: ['builder', 'approver', 'operator', 'auditor', 'administrator'] },
  'releases.changes': { method: 'GET', path: '/api/v1/areas/{area}/releases/{release}/changes', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'releases.activate': { method: 'POST', path: '/api/v1/areas/{area}/releases/{release}/activate', roles: ['operator'] },
  'releases.retire': { method: 'POST', path: '/api/v1/areas/{area}/releases/{release}/retire', roles: ['operator'] },
  'releases.delete': { method: 'POST', path: '/api/v1/areas/{area}/releases/{release}/delete', roles: ['operator'] },
  'runs.in_trouble': { method: 'GET', path: '/api/v1/areas/{area}/runs/in-trouble', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'runs.retry_step': { method: 'POST', path: '/api/v1/areas/{area}/runs/{run}/retry-step', roles: ['operator'] },
  'runs.failed': { method: 'GET', path: '/api/v1/areas/{area}/runs/failed', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'runs.retry_steps': { method: 'POST', path: '/api/v1/areas/{area}/runs/retry-steps', roles: ['operator'] },
  'runs.repeat_look': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/repeat', roles: ['operator'] },
  'runs.repeat': { method: 'POST', path: '/api/v1/areas/{area}/runs/{run}/repeat', roles: ['operator'] },
  'actions.look': { method: 'POST', path: '/api/v1/areas/{area}/actions/{action}/look', roles: ['operator'] },
  'troubles.list': { method: 'GET', path: '/api/v1/areas/{area}/troubles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'troubles.note': { method: 'POST', path: '/api/v1/areas/{area}/troubles/{trouble}/note', roles: ['operator'] },
  'stops.list': { method: 'GET', path: '/api/v1/areas/{area}/stops', roles: ['*'] },
  'stops.set': { method: 'POST', path: '/api/v1/areas/{area}/stops', roles: ['operator'] },
  'stops.lift': { method: 'DELETE', path: '/api/v1/areas/{area}/stops/{stop}', roles: ['operator'] },
  'recovery.get': { method: 'GET', path: '/api/v1/areas/{area}/recovery', roles: ['*'] },
  'recovery.open': { method: 'POST', path: '/api/v1/areas/{area}/recovery/open', roles: ['operator'] },
  'organization_rules.get': { method: 'GET', path: '/api/v1/areas/{area}/organization-rules', roles: ['builder', 'approver', 'operator', 'auditor', 'administrator'] },
  'organization_rules.take': { method: 'POST', path: '/api/v1/areas/{area}/organization-rules/versions', roles: ['administrator'], file: 'application/json' },
  'organization_rules.choose': { method: 'PUT', path: '/api/v1/areas/{area}/organization-rules/from-studio', roles: ['administrator'] },
  'studio.releases': { method: 'GET', path: '/api/v1/areas/{area}/studio/releases', roles: ['builder', 'approver', 'operator', 'auditor', 'administrator'] },
  'studio.install': { method: 'POST', path: '/api/v1/areas/{area}/studio/releases/{digest}/install', roles: ['operator'] },
  'sources.list_changes': { method: 'GET', path: '/api/v1/areas/{area}/source-changes', roles: ['*'] },
  'sources.get_changes': { method: 'GET', path: '/api/v1/areas/{area}/source-changes/{package}/{kind}/{entry}', roles: ['*'] },
  'sources.confirm': { method: 'POST', path: '/api/v1/areas/{area}/source-changes/{package}/{kind}/{entry}/confirm', roles: ['*'] },
  'pages.list': { method: 'GET', path: '/api/v1/areas/{area}/pages', roles: ['*'] },
  'pages.approve': { method: 'PUT', path: '/api/v1/areas/{area}/pages', roles: ['*'] },
  'pages.withdraw': { method: 'DELETE', path: '/api/v1/areas/{area}/pages', roles: ['*'] },
  'pages.find': { method: 'POST', path: '/api/v1/areas/{area}/pages/find', roles: ['*'] },
  'pages.read': { method: 'GET', path: '/api/v1/areas/{area}/pages/text', roles: ['*'] },
  'pages.answers': { method: 'GET', path: '/api/v1/areas/{area}/pages/answers', roles: ['*'] },
  'knowledge_bases.list': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases', roles: ['*'] },
  'knowledge_bases.make': { method: 'POST', path: '/api/v1/areas/{area}/knowledge-bases', roles: ['administrator', 'builder'] },
  'knowledge_bases.get': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}', roles: ['*'] },
  'knowledge_bases.set': { method: 'PATCH', path: '/api/v1/areas/{area}/knowledge-bases/{base}', roles: ['*'] },
  'knowledge_bases.delete': { method: 'DELETE', path: '/api/v1/areas/{area}/knowledge-bases/{base}', roles: ['*'] },
  'knowledge_bases.choices': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-base-choices', roles: ['*'] },
  'knowledge_bases.documents': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/documents', roles: ['*'] },
  'knowledge_bases.put_document': { method: 'PUT', path: '/api/v1/areas/{area}/knowledge-bases/{base}/documents', roles: ['*'], file: 'application/octet-stream' },
  'knowledge_bases.document': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/document', roles: ['*'] },
  'knowledge_bases.erase': { method: 'DELETE', path: '/api/v1/areas/{area}/knowledge-bases/{base}/document', roles: ['*'] },
  'knowledge_bases.document_file': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/document/file', roles: ['*'] },
  'knowledge_bases.set_readers': { method: 'PUT', path: '/api/v1/areas/{area}/knowledge-bases/{base}/document/readers', roles: ['*'] },
  'knowledge_bases.begin_file': { method: 'POST', path: '/api/v1/areas/{area}/knowledge-bases/{base}/files', roles: ['*'], file: 'application/octet-stream' },
  'knowledge_bases.go_on_with_file': { method: 'PATCH', path: '/api/v1/areas/{area}/knowledge-bases/{base}/files/{file}', roles: ['*'], file: 'application/octet-stream' },
  'knowledge_bases.drop_file': { method: 'DELETE', path: '/api/v1/areas/{area}/knowledge-bases/{base}/files/{file}', roles: ['*'] },
  'knowledge_bases.change': { method: 'POST', path: '/api/v1/areas/{area}/knowledge-bases/{base}/changes', roles: ['*'] },
  'knowledge_bases.changes': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/changes', roles: ['*'] },
  'knowledge_bases.get_change': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/changes/{change}', roles: ['*'] },
  'knowledge_bases.unreadable': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/unreadable', roles: ['*'] },
  'knowledge_bases.forget_unreadable': { method: 'DELETE', path: '/api/v1/areas/{area}/knowledge-bases/{base}/unreadable', roles: ['*'] },
  'knowledge_bases.versions': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/versions', roles: ['*'] },
  'knowledge_bases.compare': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/compare', roles: ['*'] },
  'knowledge_bases.approve': { method: 'POST', path: '/api/v1/areas/{area}/knowledge-bases/{base}/approve', roles: ['*'] },
  'knowledge_bases.refuse': { method: 'POST', path: '/api/v1/areas/{area}/knowledge-bases/{base}/refuse', roles: ['*'] },
  'knowledge_bases.withdraw': { method: 'POST', path: '/api/v1/areas/{area}/knowledge-bases/{base}/withdraw', roles: ['*'] },
  'knowledge_bases.back': { method: 'POST', path: '/api/v1/areas/{area}/knowledge-bases/{base}/back', roles: ['*'] },
  'knowledge_bases.settings': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/settings', roles: ['*'] },
  'knowledge_bases.set_settings': { method: 'PATCH', path: '/api/v1/areas/{area}/knowledge-bases/{base}/settings', roles: ['*'] },
  'knowledge_bases.stop_rebuild': { method: 'DELETE', path: '/api/v1/areas/{area}/knowledge-bases/{base}/settings/rebuild', roles: ['*'] },
  'knowledge_bases.search': { method: 'POST', path: '/api/v1/areas/{area}/knowledge-bases/{base}/search', roles: ['*'] },
  'knowledge_bases.questions': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/questions', roles: ['*'] },
  'knowledge_bases.add_question': { method: 'POST', path: '/api/v1/areas/{area}/knowledge-bases/{base}/questions', roles: ['*'] },
  'knowledge_bases.mark_part': { method: 'PUT', path: '/api/v1/areas/{area}/knowledge-bases/{base}/questions/mark', roles: ['*'] },
  'knowledge_bases.set_question': { method: 'PATCH', path: '/api/v1/areas/{area}/knowledge-bases/{base}/questions/{question}', roles: ['*'] },
  'knowledge_bases.remove_questions': { method: 'POST', path: '/api/v1/areas/{area}/knowledge-bases/{base}/questions/remove', roles: ['*'] },
  'knowledge_bases.bring_questions': { method: 'POST', path: '/api/v1/areas/{area}/knowledge-bases/{base}/questions/file', roles: ['*'], file: 'text/csv' },
  'knowledge_bases.questions_file': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/questions/file', roles: ['*'] },
  'knowledge_bases.draft_questions': { method: 'POST', path: '/api/v1/areas/{area}/knowledge-bases/{base}/questions/drafting', roles: ['*'] },
  'knowledge_bases.stop_drafting': { method: 'DELETE', path: '/api/v1/areas/{area}/knowledge-bases/{base}/questions/drafting', roles: ['*'] },
  'knowledge_bases.measured': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/measured', roles: ['*'] },
  'knowledge_bases.compare_settings': { method: 'PUT', path: '/api/v1/areas/{area}/knowledge-bases/{base}/measured/compared', roles: ['*'] },
  'knowledge_bases.compare_no_more': { method: 'DELETE', path: '/api/v1/areas/{area}/knowledge-bases/{base}/measured/compared/{key}', roles: ['*'] },
  'knowledge_bases.measurements': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/measurements', roles: ['*'] },
  'knowledge_bases.measure': { method: 'POST', path: '/api/v1/areas/{area}/knowledge-bases/{base}/measurements', roles: ['*'] },
  'knowledge_bases.measurement': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/measurements/{number}', roles: ['*'] },
  'knowledge_bases.stop_measuring': { method: 'POST', path: '/api/v1/areas/{area}/knowledge-bases/{base}/measurements/{number}/stop', roles: ['*'] },
  'knowledge_bases.measurement_file': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/measurements/{number}/file', roles: ['*'] },
  'knowledge_bases.people': { method: 'GET', path: '/api/v1/areas/{area}/knowledge-bases/{base}/people', roles: ['*'] },
  'knowledge_bases.search_of_run': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/searches/{receipt}', roles: ['*'] },
  'memory.list': { method: 'GET', path: '/api/v1/areas/{area}/memory', roles: ['operator', 'auditor'] },
  'memory.get': { method: 'GET', path: '/api/v1/areas/{area}/memory/{memory}', roles: ['operator', 'auditor'] },
  'memory.correct': { method: 'PUT', path: '/api/v1/areas/{area}/memory/{memory}/entries/{number}', roles: ['operator'] },
  'memory.delete_entry': { method: 'POST', path: '/api/v1/areas/{area}/memory/{memory}/entries/{number}/delete', roles: ['operator'] },
  'memory.delete': { method: 'POST', path: '/api/v1/areas/{area}/memory/{memory}/delete', roles: ['operator'] },
  'kept.list': { method: 'GET', path: '/api/v1/areas/{area}/kept', roles: ['operator', 'auditor'] },
  'kept.get': { method: 'GET', path: '/api/v1/areas/{area}/kept/{kept}', roles: ['operator', 'auditor'] },
  'kept.correct': { method: 'PUT', path: '/api/v1/areas/{area}/kept/{kept}', roles: ['operator'] },
  'kept.look': { method: 'POST', path: '/api/v1/areas/{area}/kept/{kept}/look', roles: ['operator', 'auditor'] },
  'kept.delete_entry': { method: 'POST', path: '/api/v1/areas/{area}/kept/{kept}/entries/delete', roles: ['operator'] },
  'kept.delete': { method: 'POST', path: '/api/v1/areas/{area}/kept/{kept}/delete', roles: ['operator'] },
  'box.get': { method: 'GET', path: '/api/v1/areas/{area}/box', roles: ['administrator', 'operator', 'auditor'] },
  'box.set': { method: 'PUT', path: '/api/v1/areas/{area}/box', roles: ['administrator'] },
  'runs.program_again': { method: 'POST', path: '/api/v1/areas/{area}/runs/{run}/programs/{number}/again', roles: ['*'] },
  'settings.list': { method: 'GET', path: '/api/v1/areas/{area}/settings', roles: ['administrator', 'auditor'] },
  'settings.changes': { method: 'GET', path: '/api/v1/areas/{area}/settings/changes', roles: ['administrator', 'auditor'] },
  'settings.get_change': { method: 'GET', path: '/api/v1/areas/{area}/settings/changes/{number}', roles: ['administrator', 'auditor'] },
  'settings.set': { method: 'PUT', path: '/api/v1/areas/{area}/settings/{name}', roles: ['administrator'] },
  'settings.back': { method: 'POST', path: '/api/v1/areas/{area}/settings/{name}/back', roles: ['administrator'] },
  'settings.proposals': { method: 'GET', path: '/api/v1/areas/{area}/settings/proposals', roles: ['administrator', 'auditor'] },
  'settings.approve': { method: 'POST', path: '/api/v1/areas/{area}/settings/proposals/{proposal}/approve', roles: ['administrator'] },
  'settings.refuse': { method: 'POST', path: '/api/v1/areas/{area}/settings/proposals/{proposal}/refuse', roles: ['administrator'] },
  'models.list': { method: 'GET', path: '/api/v1/areas/{area}/models', roles: ['builder', 'operator', 'auditor', 'administrator'] },
  'models.test': { method: 'POST', path: '/api/v1/areas/{area}/models/test', roles: ['operator', 'administrator'] },
  'models.connection': { method: 'GET', path: '/api/v1/areas/{area}/models/connections/{connection}', roles: ['administrator'] },
  'models.save_connection': { method: 'PUT', path: '/api/v1/areas/{area}/models/connections/{connection}', roles: ['administrator'] },
  'models.give_key': { method: 'PUT', path: '/api/v1/areas/{area}/models/connections/{connection}/key', roles: ['administrator'] },
  'checks.test': { method: 'POST', path: '/api/v1/areas/{area}/checks/{check}/test', roles: ['administrator'] },
  'tools.list_changes': { method: 'GET', path: '/api/v1/areas/{area}/tool-changes', roles: ['*'] },
  'tools.get_change': { method: 'GET', path: '/api/v1/areas/{area}/tool-changes/{package}/{kind}/{entry}', roles: ['*'] },
  'tools.confirm_change': { method: 'POST', path: '/api/v1/areas/{area}/tool-changes/{package}/{kind}/{entry}/confirm', roles: ['*'] },
  'starts.list': { method: 'GET', path: '/api/v1/areas/{area}/starts', roles: ['*'] },
  'starts.form': { method: 'GET', path: '/api/v1/areas/{area}/starts/{start}/form', roles: ['*'] },
  'runs.start': { method: 'POST', path: '/api/v1/areas/{area}/workflows/{workflow}/runs', roles: ['*'] },
  'runs.start_with_files': { method: 'POST', path: '/api/v1/areas/{area}/workflows/{workflow}/runs/with-files', roles: ['*'], file: 'multipart/form-data' },
  'events.take': { method: 'POST', path: '/api/v1/events/{address}', roles: null, file: 'application/json' },
  'events.take_of_connection': { method: 'POST', path: '/api/v1/connection-events/{address}', roles: null, file: 'application/json' },
  'events.tell': { method: 'POST', path: '/api/v1/areas/{area}/events', roles: ['operator', 'builder'] },
  'events.follow': { method: 'GET', path: '/api/v1/areas/{area}/events', roles: ['*'] },
  'files.begin': { method: 'POST', path: '/api/v1/areas/{area}/files', roles: ['*'], file: 'application/octet-stream' },
  'files.go_on': { method: 'PATCH', path: '/api/v1/areas/{area}/files/{file}', roles: ['*'], file: 'application/octet-stream' },
  'files.drop': { method: 'DELETE', path: '/api/v1/areas/{area}/files/{file}', roles: ['*'] },
  'files.get': { method: 'GET', path: '/api/v1/areas/{area}/files/{file}', roles: ['*'] },
  'files.content': { method: 'GET', path: '/api/v1/areas/{area}/files/{file}/content', roles: ['*'] },
  'runs.files': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/files', roles: ['*'] },
  'files.pages': { method: 'GET', path: '/api/v1/areas/{area}/files/{file}/pages', roles: ['*'] },
  'files.page': { method: 'GET', path: '/api/v1/areas/{area}/files/{file}/pages/{page}', roles: ['*'] },
  'files.page_picture': { method: 'GET', path: '/api/v1/areas/{area}/files/{file}/pages/{page}/picture', roles: ['*'] },
  'files.table': { method: 'GET', path: '/api/v1/areas/{area}/files/{file}/table', roles: ['*'] },
  'files.correct_word': { method: 'POST', path: '/api/v1/areas/{area}/files/{file}/pages/{page}/words/{word}', roles: ['*'] },
  'conversations.agents': { method: 'GET', path: '/api/v1/areas/{area}/chat-agents', roles: ['*'] },
  'conversations.begin': { method: 'POST', path: '/api/v1/areas/{area}/conversations', roles: ['*'] },
  'conversations.list': { method: 'GET', path: '/api/v1/areas/{area}/conversations', roles: null },
  'conversations.get': { method: 'GET', path: '/api/v1/areas/{area}/conversations/{conversation}', roles: null },
  'conversations.rename': { method: 'PATCH', path: '/api/v1/areas/{area}/conversations/{conversation}', roles: null },
  'conversations.delete': { method: 'DELETE', path: '/api/v1/areas/{area}/conversations/{conversation}', roles: null },
  'conversations.end': { method: 'POST', path: '/api/v1/areas/{area}/conversations/{conversation}/end', roles: null },
  'conversations.tool': { method: 'GET', path: '/api/v1/areas/{area}/conversations/{conversation}/tools/{tool}', roles: null },
  'conversations.messages': { method: 'GET', path: '/api/v1/areas/{area}/conversations/{conversation}/messages', roles: null },
  'conversations.send': { method: 'POST', path: '/api/v1/areas/{area}/conversations/{conversation}/messages', roles: null },
  'conversations.summary': { method: 'GET', path: '/api/v1/areas/{area}/conversations/{conversation}/summary', roles: null },
  'conversations.correct_summary': { method: 'PUT', path: '/api/v1/areas/{area}/conversations/{conversation}/summary', roles: null },
  'conversations.events': { method: 'GET', path: '/api/v1/areas/{area}/conversations/{conversation}/events', roles: null },
  'conversations.stop': { method: 'POST', path: '/api/v1/areas/{area}/conversations/{conversation}/stop', roles: null },
  'conversations.again': { method: 'POST', path: '/api/v1/areas/{area}/conversations/{conversation}/again', roles: null },
  'conversations.export': { method: 'GET', path: '/api/v1/areas/{area}/conversations/{conversation}/export', roles: null },
  'conversations.all': { method: 'GET', path: '/api/v1/areas/{area}/all-conversations', roles: ['operator', 'auditor'] },
  'conversations.read': { method: 'GET', path: '/api/v1/areas/{area}/all-conversations/{conversation}/messages', roles: ['*'] },
  'conversations.read_summary': { method: 'GET', path: '/api/v1/areas/{area}/all-conversations/{conversation}/summary', roles: ['*'] },
  'work.get': { method: 'GET', path: '/api/v1/areas/{area}/work', roles: ['*'] },
  'runs.list': { method: 'GET', path: '/api/v1/areas/{area}/runs', roles: ['*'] },
  'runs.get': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}', roles: ['*'] },
  'runs.events': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/events', roles: ['*'] },
  'runs.agents': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/agents', roles: ['*'] },
  'runs.check': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/check', roles: ['*'] },
  'runs.export': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/export', roles: ['*'] },
  'runs.numbers': { method: 'GET', path: '/api/v1/areas/{area}/runs/numbers', roles: ['*'] },
  'runs.uses': { method: 'GET', path: '/api/v1/areas/{area}/runs/uses', roles: ['*'] },
  'runs.choices': { method: 'GET', path: '/api/v1/areas/{area}/runs/choices', roles: ['*'] },
  'runs.tag': { method: 'POST', path: '/api/v1/areas/{area}/runs/{run}/tags', roles: ['builder', 'approver', 'operator', 'auditor', 'administrator'] },
  'run_views.list': { method: 'GET', path: '/api/v1/areas/{area}/run-views', roles: ['*'] },
  'run_views.add': { method: 'POST', path: '/api/v1/areas/{area}/run-views', roles: ['*'] },
  'run_views.change': { method: 'PUT', path: '/api/v1/areas/{area}/run-views/{view}', roles: ['*'] },
  'run_views.delete': { method: 'DELETE', path: '/api/v1/areas/{area}/run-views/{view}', roles: ['*'] },
  'runs.picture': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/picture', roles: ['*'] },
  'runs.step_input': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/step-input', roles: ['*'] },
  'actions.get': { method: 'GET', path: '/api/v1/areas/{area}/actions/{action}', roles: ['operator', 'auditor'] },
  'actions.undo': { method: 'POST', path: '/api/v1/areas/{area}/actions/{action}/undo', roles: ['operator'] },
  'runs.decision': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/decision', roles: ['*'] },
  'runs.decision_page': { method: 'GET', path: '/api/v1/areas/{area}/runs/{run}/decision/page', roles: ['*'] },
  'inbox.list': { method: 'GET', path: '/api/v1/areas/{area}/inbox', roles: ['*'] },
  'inbox.count': { method: 'GET', path: '/api/v1/areas/{area}/inbox/count', roles: ['*'] },
  'approvals.get': { method: 'GET', path: '/api/v1/areas/{area}/approvals/{approval}', roles: ['*'] },
  'approvals.now': { method: 'GET', path: '/api/v1/areas/{area}/approvals/{approval}/now', roles: ['*'] },
  'approvals.decide': { method: 'POST', path: '/api/v1/areas/{area}/approvals/{approval}/decide', roles: ['*'] },
  'approvals.ask_back': { method: 'POST', path: '/api/v1/areas/{area}/approvals/{approval}/ask-back', roles: ['*'] },
  'approvals.hand_over': { method: 'POST', path: '/api/v1/areas/{area}/approvals/{approval}/hand-over', roles: ['*'] },
  'approvals.steps': { method: 'GET', path: '/api/v1/areas/{area}/approvals/{approval}/steps', roles: ['*'] },
  'approvals.alike': { method: 'GET', path: '/api/v1/areas/{area}/approvals/{approval}/alike', roles: ['*'] },
  'approvals.decide_together': { method: 'POST', path: '/api/v1/areas/{area}/approvals/decide-together', roles: ['*'] },
  'questions.get': { method: 'GET', path: '/api/v1/areas/{area}/questions/{question}', roles: ['*'] },
  'questions.answer': { method: 'POST', path: '/api/v1/areas/{area}/questions/{question}/answer', roles: ['*'] },
  'questions.add_file': { method: 'POST', path: '/api/v1/areas/{area}/questions/{question}/files', roles: ['*'], file: 'application/octet-stream' },
  'unknown_results.list': { method: 'GET', path: '/api/v1/areas/{area}/unknown-results', roles: ['operator', 'auditor'] },
  'unknown_results.get': { method: 'GET', path: '/api/v1/areas/{area}/unknown-results/{attempt}', roles: ['operator', 'auditor'] },
  'unknown_results.answer': { method: 'POST', path: '/api/v1/areas/{area}/unknown-results/{attempt}/answer', roles: ['operator'] },
  'unknown_results.note': { method: 'POST', path: '/api/v1/areas/{area}/unknown-results/{attempt}/note', roles: ['operator'] },
  'outside_page.look': { method: 'POST', path: '/api/v1/outside/{place}/{invitation}/look', roles: null },
  'outside_page.code': { method: 'POST', path: '/api/v1/outside/{place}/{invitation}/code', roles: null },
  'outside_page.open': { method: 'POST', path: '/api/v1/outside/{place}/{invitation}/open', roles: null },
  'outside_page.get': { method: 'GET', path: '/api/v1/outside/{place}/{invitation}', roles: null },
  'outside_page.answer': { method: 'POST', path: '/api/v1/outside/{place}/{invitation}/answer', roles: null },
  'outside_page.add_file': { method: 'POST', path: '/api/v1/outside/{place}/{invitation}/files', roles: null, file: 'application/octet-stream' },
  'outside_page.file': { method: 'GET', path: '/api/v1/outside/{place}/{invitation}/files/{file}/content', roles: null },
  'outside_rules.get': { method: 'GET', path: '/api/v1/areas/{area}/outside', roles: ['administrator', 'operator', 'builder', 'auditor'] },
  'outside_rules.allow_domain': { method: 'PUT', path: '/api/v1/areas/{area}/outside/domains/{domain}', roles: ['administrator'] },
  'outside_rules.forbid_domain': { method: 'POST', path: '/api/v1/areas/{area}/outside/domains/{domain}/forbid', roles: ['administrator'] },
  'outside_rules.allow_kinds': { method: 'PUT', path: '/api/v1/areas/{area}/outside/kinds', roles: ['administrator'] },
  'outside_people.renew': { method: 'POST', path: '/api/v1/areas/{area}/outside/people/{invitation}/renew', roles: ['*'] },
  'outside_people.take_back': { method: 'POST', path: '/api/v1/areas/{area}/outside/people/{invitation}/take-back', roles: ['*'] },
  'webhooks.list': { method: 'GET', path: '/api/v1/areas/{area}/webhooks', roles: ['administrator', 'operator', 'auditor'] },
  'webhooks.add': { method: 'POST', path: '/api/v1/areas/{area}/webhooks', roles: ['administrator'] },
  'webhooks.allow_host': { method: 'POST', path: '/api/v1/areas/{area}/webhooks/hosts', roles: ['administrator'] },
  'webhooks.change': { method: 'PUT', path: '/api/v1/areas/{area}/webhooks/{webhook}', roles: ['administrator'] },
  'webhooks.switch': { method: 'POST', path: '/api/v1/areas/{area}/webhooks/{webhook}/switch', roles: ['administrator'] },
  'webhooks.renew_secret': { method: 'POST', path: '/api/v1/areas/{area}/webhooks/{webhook}/secret', roles: ['administrator'] },
  'webhooks.remove': { method: 'POST', path: '/api/v1/areas/{area}/webhooks/{webhook}/remove', roles: ['administrator'] },
  'webhooks.test': { method: 'POST', path: '/api/v1/areas/{area}/webhooks/{webhook}/test', roles: ['administrator', 'operator'] },
  'webhook_calls.list': { method: 'GET', path: '/api/v1/areas/{area}/webhook-calls', roles: ['administrator', 'operator', 'auditor'] },
  'webhook_calls.send_again': { method: 'POST', path: '/api/v1/areas/{area}/webhook-calls/{call}/again', roles: ['administrator', 'operator'] },
  'telemetry.content': { method: 'GET', path: '/api/v1/areas/{area}/telemetry/content', roles: ['operator', 'auditor', 'administrator'] },
  'telemetry.show_content': { method: 'PUT', path: '/api/v1/areas/{area}/telemetry/content', roles: ['administrator'] },
  'telemetry.hide_content': { method: 'DELETE', path: '/api/v1/areas/{area}/telemetry/content', roles: ['administrator'] },
  'worker.next': { method: 'POST', path: '/api/v1/worker/next', roles: null },
  'worker.alive': { method: 'POST', path: '/api/v1/worker/calls/{ticket}/alive', roles: null },
  'worker.result': { method: 'POST', path: '/api/v1/worker/calls/{ticket}/result', roles: null },
  'workers.list': { method: 'GET', path: '/api/v1/areas/{area}/workers', roles: ['operator', 'administrator', 'auditor', 'builder'] },
  'door.mcp': { method: 'POST', path: '/api/v1/door/mcp', roles: null },
}
