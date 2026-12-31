/**
 * The routes of the Runtime, written by scripts/api-routes.ts from docs/agents/runtime-openapi.json. Do not change it by hand:
 * run `bun run api` in apps/agent-console.
 */
import { type ApiRoute, readRoutes } from './route-table.ts'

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
      parts: Record<string, "ok" | "full" | "down">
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
          alerts?: boolean
          studio?: boolean
          help?: boolean
        }
        features?: Array<"a2a" | "alerts" | "answer_sources" | "budgets" | "changes_overview" | "channels" | "chat" | "computers" | "connections" | "event_addresses" | "files" | "flows" | "hosted" | "knowledge" | "knowledge_facts" | "mcp" | "memory" | "model_choice" | "models" | "organization_rules" | "outside_index" | "programs" | "quality" | "questions" | "run_questions" | "runs" | "schedules" | "sealed_box" | "settings" | "signs" | "tours" | "usage" | "web" | "workbench">
        isCheck?: true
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
            link: "let_through" | "note" | "hide" | "ask" | "refuse"
            date: "let_through" | "note" | "hide" | "ask" | "refuse"
            time: "let_through" | "note" | "hide" | "ask" | "refuse"
            age: "let_through" | "note" | "hide" | "ask" | "refuse"
            device_number: "let_through" | "note" | "hide" | "ask" | "refuse"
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
            link: "let_through" | "note" | "hide" | "ask" | "refuse"
            date: "let_through" | "note" | "hide" | "ask" | "refuse"
            time: "let_through" | "note" | "hide" | "ask" | "refuse"
            age: "let_through" | "note" | "hide" | "ask" | "refuse"
            device_number: "let_through" | "note" | "hide" | "ask" | "refuse"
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
            link: "let_through" | "note" | "hide" | "ask" | "refuse"
            date: "let_through" | "note" | "hide" | "ask" | "refuse"
            time: "let_through" | "note" | "hide" | "ask" | "refuse"
            age: "let_through" | "note" | "hide" | "ask" | "refuse"
            device_number: "let_through" | "note" | "hide" | "ask" | "refuse"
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
            link: "let_through" | "note" | "hide" | "ask" | "refuse"
            date: "let_through" | "note" | "hide" | "ask" | "refuse"
            time: "let_through" | "note" | "hide" | "ask" | "refuse"
            age: "let_through" | "note" | "hide" | "ask" | "refuse"
            device_number: "let_through" | "note" | "hide" | "ask" | "refuse"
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
        shownToPeople: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number">
        notKept: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number">
        hiddenAs: {
          date: "moved" | "year" | "whole"
          link: "person" | "whole"
        }
        sources: {
          least: string
          below: "person" | "say_so" | "try_again"
        } | null
        onlyTopics: Array<{
          topics: Array<{
            name: string
            about: string
            examples: Array<string>
          }>
          sure: "loose" | "usual" | "strict"
          several: "allowed_part" | "refuse"
          then: "note" | "say" | "ask_again" | "refuse"
          says: Record<string, string> | null
          away: "go_on" | "wait"
        }>
        sense: {
          least: string
          then: "note" | "say" | "ask_again" | "refuse"
          says: Record<string, string> | null
        } | null
        severity: {
          then: {
            low: "note" | "warn" | "ask" | "refuse"
            medium: "note" | "warn" | "ask" | "refuse"
            high: "note" | "warn" | "ask" | "refuse"
            critical: "note" | "warn" | "ask" | "refuse"
          }
          asks: string | null
          of: Record<string, "low" | "medium" | "high" | "critical">
        }
        judged: {
          questions: Array<{
            id: string
            names: {
              en: string
              de: string
            }
            rule: string
            sets: Array<string>
            severity: "low" | "medium" | "high" | "critical"
            places: Array<"input" | "from_outside" | "to_model" | "to_system">
          }>
          own: Array<{
            name: string
            rule: string
            severity: "low" | "medium" | "high" | "critical"
            places: Array<"input" | "from_outside" | "to_model" | "to_system">
          }>
          model: string
          hasModel: boolean
          away: "go_on" | "ask"
          most: {
            usd: string
            seconds: number
          }
        } | null
        topicsBy: "model" | "meaning" | null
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
            shownToPeople: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number">
          }
        } | null
        packages: Array<{
          name: string
          title: string
          version: string
          data: Array<{
            kinds: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number">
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
          onlyTopics: Array<{
            topics: Array<{
              name: string
              about: string
              examples: Array<string>
            }>
            sure: "loose" | "usual" | "strict"
            several: "allowed_part" | "refuse"
            then: "note" | "say" | "ask_again" | "refuse"
            says: Record<string, string> | null
            away: "go_on" | "wait"
          }>
          sense: {
            least: string
            then: "note" | "say" | "ask_again" | "refuse"
            says: Record<string, string> | null
          } | null
          severity: {
            then: Array<{
              severity: "low" | "medium" | "high" | "critical"
              then: "note" | "warn" | "ask" | "refuse"
            }>
            of: Array<{
              what: string
              severity: "low" | "medium" | "high" | "critical"
            }>
          }
          judged: {
            questions: Array<{
              id: string
              names: {
                en: string
                de: string
              }
              rule: string
              sets: Array<string>
              severity: "low" | "medium" | "high" | "critical"
              places: Array<"input" | "from_outside" | "to_model" | "to_system">
            }>
            own: Array<{
              name: string
              rule: string
              severity: "low" | "medium" | "high" | "critical"
              places: Array<"input" | "from_outside" | "to_model" | "to_system">
            }>
          }
          hiddenAs: {
            date: "moved" | "year" | "whole" | null
            link: "person" | "whole" | null
          }
          waits: "too_little_memory" | "does_not_start" | "closed" | null
        }> | null
        limits: Array<"pictures" | "names" | "passwords" | "spread" | "other_orders" | "own_words" | "harm">
      }
      features?: Array<"a2a" | "alerts" | "answer_sources" | "budgets" | "changes_overview" | "channels" | "chat" | "computers" | "connections" | "event_addresses" | "files" | "flows" | "hosted" | "knowledge" | "knowledge_facts" | "mcp" | "memory" | "model_choice" | "models" | "organization_rules" | "outside_index" | "programs" | "quality" | "questions" | "run_questions" | "runs" | "schedules" | "sealed_box" | "settings" | "signs" | "tours" | "usage" | "web" | "workbench">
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
          source: "stored" | "file" | "environment" | "vault" | "aws" | "azure" | "google" | "named"
          named: {
            name: string
            isGiven: boolean
          } | null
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
          source: "stored" | "file" | "environment" | "vault" | "aws" | "azure" | "google" | "named"
          named: {
            name: string
            isGiven: boolean
          } | null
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
          source: "stored" | "file" | "environment" | "vault" | "aws" | "azure" | "google" | "named"
          named: {
            name: string
            isGiven: boolean
          } | null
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
          way: "none" | "key" | "channel" | "program" | "certificate" | "area" | "person" | "service_account"
          isInstalled: boolean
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
          question?: "reached" | "certificate" | "sign_in" | "can_read" | "no_write"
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
        checkedAt?: string | null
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
      timeZone: string
      isForTests: boolean
      studio: string | null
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
        kind: "app" | "document_system" | "git" | "http" | "mcp" | "servicenow" | "sftp" | "sharepoint" | "sql" | "web" | "worker" | "a2a"
        system: {
          id: string
          title: string
          port: number | null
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
            fields?: Array<{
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
            fields?: Array<{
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
              fields?: Array<{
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
      named: Record<string, string>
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
        isMadeHere: boolean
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
      named?: Record<string, string | null>
      secretEndsAt?: string | null
      test: boolean
      replaces: number | null
      reason: string
      kind: "app" | "document_system" | "git" | "http" | "mcp" | "servicenow" | "sftp" | "sharepoint" | "sql" | "web" | "worker"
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
        way: "none" | "key" | "channel" | "program" | "certificate" | "area" | "person" | "service_account"
        isInstalled: boolean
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
      named?: Record<string, string | null>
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
          isAllowed: boolean
        }>
        starts: Array<{
          id: string
          title: string
          workflow: string
          start: string
          version: string
          isAllowed: boolean
        }>
      }>
      runs: Array<{
        id: string
        workflow: string
        workflowTitle: string | null
        since: string
      }>
      schedules: Array<{
        id: string
        title: string
      }>
      bases: Array<{
        id: string
        title: string
      }>
      index: {
        id: string
        title: string
      } | null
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
        what: "account_connected" | "account_taken_back" | "secret_stored" | "secret_removed" | "secret_end_set" | "old_secret_ended" | "check_started" | "added" | "changed" | "removed" | "taken_over" | "given_back"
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
  /** The secrets of the area with a name of their own: what each is for, who looks after it, where it lies, who uses it and by when it should be renewed. No value is in the answer. */
  'secrets.list': {
    params: {
      area: string
    }
    query: {
      search?: string
      only?: "soon" | "unused" | "old"
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      secrets: Array<{
        name: string
        title: string | null
        about: string | null
        owner: string | null
        place: {
          kind: "stored" | "vault" | "aws" | "azure" | "google" | "env" | "file"
          reference: string | null
        } | null
        renewBy: string | null
        daysLeft: number | null
        from: "file" | "page"
        change: number | null
        isWritable: boolean
        value: {
          by: {
            kind: "person" | "key" | "system"
            name: string | null
          }
          at: string
          hasOldKey: boolean
        } | null
        hasValue: boolean
        oldUntil: string | null
        next: {
          id: string
          by: {
            kind: "person" | "key" | "system"
            name: string | null
          }
          at: string
          keepHours: number
          tested: {
            at: string
            places: Array<{
              id: string
              state: "works" | "refused" | "no_answer" | "cannot_try"
              message: string | null
            }>
          } | null
        } | null
        usedAt: string | null
        uses: Array<{
          id: string
          of: "connection" | "worker" | "mcp" | "site" | "other_agent" | "model" | "channel" | "event_address" | "memory" | "start" | "check" | "report" | "page_service"
          title: string
          page: string | null
          part: string | null
          from: "file" | "page"
          takesOld: boolean
        }>
      }>
      next: string | null
      counts: {
        all: number
        soon: number
        unused: number
        old: number
      }
      leftBehind: Array<{
        name: string
        by: {
          kind: "person" | "key" | "system"
          name: string | null
        }
        at: string
      }>
      mayChange: boolean
      timeZone: string
    }
  }
  /** A new secret with a name, which connections, models, channels and other places can share. Its value is given with it, or later, or it lies outside already. No value is in the answer. */
  'secrets.make': {
    params: {
      area: string
    }
    query: undefined
    body: {
      name?: string
      title?: string
      about?: string
      owner?: string
      place?: "stored" | {
        vault: string
      } | {
        aws: string
      } | {
        azure: string
      } | {
        google: string
      } | {
        env: string
      } | {
        file: string
      }
      renewBy?: string
      value?: string
      reason: string
    }
    answer: {
      name: string
      proposal: string | null
    }
  }
  /** What a form for a secret offers: the names that there are already, the roles that can look after one, and the places outside that the settings file has opened to the area. No value is in the answer. */
  'secrets.choices': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      secrets: Array<{
        name: string
        title: string | null
        hasValue: boolean
      }>
      roles: Array<string>
      places: Array<{
        kind: "vault" | "aws" | "azure" | "google" | "env" | "file"
        names: Array<string>
      }>
      today: string
    }
  }
  /** Makes a secret with a name out of the one that a place has for itself, such as a connection. Nobody types it again, and the place goes on with it. No value is in the answer. */
  'secrets.move': {
    params: {
      area: string
    }
    query: undefined
    body: {
      from: string
      name?: string
      title?: string
      about?: string
      owner?: string
      place?: "stored" | {
        vault: string
      } | {
        aws: string
      } | {
        azure: string
      } | {
        google: string
      } | {
        env: string
      } | {
        file: string
      }
      renewBy?: string
      reason: string
    }
    answer: {
      name: string
      proposal: string | null
    }
  }
  /** One secret of the area with every place that uses it, and the new value that waits. No value is in the answer. */
  'secrets.get': {
    params: {
      area: string
      secret: string
    }
    query: undefined
    body: undefined
    answer: {
      name: string
      title: string | null
      about: string | null
      owner: string | null
      place: {
        kind: "stored" | "vault" | "aws" | "azure" | "google" | "env" | "file"
        reference: string | null
      } | null
      renewBy: string | null
      daysLeft: number | null
      from: "file" | "page"
      change: number | null
      isWritable: boolean
      value: {
        by: {
          kind: "person" | "key" | "system"
          name: string | null
        }
        at: string
        hasOldKey: boolean
      } | null
      hasValue: boolean
      oldUntil: string | null
      next: {
        id: string
        by: {
          kind: "person" | "key" | "system"
          name: string | null
        }
        at: string
        keepHours: number
        tested: {
          at: string
          places: Array<{
            id: string
            state: "works" | "refused" | "no_answer" | "cannot_try"
            message: string | null
          }>
        } | null
      } | null
      usedAt: string | null
      uses: Array<{
        id: string
        of: "connection" | "worker" | "mcp" | "site" | "other_agent" | "model" | "channel" | "event_address" | "memory" | "start" | "check" | "report" | "page_service"
        title: string
        page: string | null
        part: string | null
        from: "file" | "page"
        takesOld: boolean
      }>
      fields: Array<{
        name: string
        isRequired: boolean
        isLong: boolean
      }> | null
      outside: {
        state: "answers" | "held" | "away" | "wrong"
        readAt: string | null
        until: string | null
        message: string | null
      } | null
      mayChange: boolean
      seesHistory: boolean
      timeZone: string
    }
  }
  /** Changes what a secret is called, what it is for, who looks after it, where it lies and by when it should be renewed. Its value stays, and it moves to a place outside only when the same value lies there. No value is in the answer. */
  'secrets.change': {
    params: {
      area: string
      secret: string
    }
    query: undefined
    body: {
      title?: string
      about?: string
      owner?: string
      place?: "stored" | {
        vault: string
      } | {
        aws: string
      } | {
        azure: string
      } | {
        google: string
      } | {
        env: string
      } | {
        file: string
      }
      renewBy?: string
      replaces: number | null
      reason: string
    }
    answer: {
      change: number | null
      proposal: string | null
    }
  }
  /** Deletes a secret with its value. One that something uses is not deleted: the answer says who needs it. A value that the settings file left behind goes too. */
  'secrets.delete': {
    params: {
      area: string
      secret: string
    }
    query: undefined
    body: {
      replaces?: number | null
      reason: string
    }
    answer: {
      proposal: string | null
    }
  }
  /** What was done with a secret, the newest first: who made, tested and renewed it, and when. Also of one that was deleted. No value is in the answer. */
  'secrets.history': {
    params: {
      area: string
      secret: string
    }
    query: {
      before?: number
      limit?: number
    }
    body: undefined
    answer: {
      events: Array<{
        number: number
        at: string
        by: {
          kind: "person" | "key" | "system"
          name: string | null
        }
        what: "made" | "changed" | "removed" | "value_given" | "moved" | "new_put" | "new_tested" | "renewed" | "new_dropped" | "old_ended" | "renew_soon" | "deleted"
        from: string | null
        keepHours: number | null
        works: number | null
        refused: number | null
        without: Array<string> | null
        reason: string | null
        days: number | null
      }>
      next: number | null
      timeZone: string
    }
  }
  /** Puts a new value beside the one that holds. Nothing signs in with it before `secrets.take`. Where there is no value yet, it holds at once. No value is in the answer. */
  'secrets.put_value': {
    params: {
      area: string
      secret: string
    }
    query: undefined
    body: {
      value?: string
      fields?: Record<string, string>
      keepHours?: number
      replaces?: string | null
    }
    answer: {
      state: "waits" | "holds"
      id: string | null
    }
  }
  /** Asks every place that uses the secret whether it takes the new value, or the one that holds when none waits. It takes up to 40 seconds, and nothing is changed in any system. */
  'secrets.test': {
    params: {
      area: string
      secret: string
    }
    query: undefined
    body: undefined
    answer: {
      isNew: boolean
      id: string | null
      at: string
      places: Array<{
        id: string
        state: "works" | "refused" | "no_answer" | "cannot_try"
        message: string | null
      }>
      isGood: boolean
    }
  }
  /** The new value holds from now on for every place, and the one before goes on beside it for the time that was chosen. While a place has not taken the new one, this is refused and names the place. */
  'secrets.take': {
    params: {
      area: string
      secret: string
    }
    query: undefined
    body: {
      id: string
      anyway?: string
      renewBy?: string
    }
    answer: {
      oldUntil: string | null
      renewBy: "changed" | "waits" | "fixed" | null
    }
  }
  /** The new value that waits goes, and the one that holds stays. */
  'secrets.drop': {
    params: {
      area: string
      secret: string
    }
    query: undefined
    body: undefined
    answer: Record<string, never>
  }
  /** The value of before does not go on any more, from the next call on. */
  'secrets.end_old': {
    params: {
      area: string
      secret: string
    }
    query: undefined
    body: undefined
    answer: Record<string, never>
  }
  /** Lets a place, such as a connection or a channel, sign in with this secret in place of one of its own, which is forgotten. Where that takes the value to a system to which it did not go yet, another administrator agrees first, unless you have given the value. No value is in the answer. */
  'secrets.use': {
    params: {
      area: string
      secret: string
    }
    query: undefined
    body: {
      place: string
      reason: string
    }
    answer: {
      proposal: string | null
    }
  }
  /** Tries one action of a ready connection, and answers before it is done. Only in an area for tests, and with a connection that is there for tests. The same id once more is the same try. */
  'connections.tries.start': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      id: string
      action: string
      input: Record<string, unknown>
      files?: Array<{
        path: Array<string | number>
        name: string
        text?: string
        files?: Array<{
          name: string
          text?: string
        }>
      }>
    }
    answer: {
      id: string
    }
  }
  /** How a try of an action stands, and what came back. Five minutes after nobody has asked this any more, a try that still waits is ended. */
  'connections.tries.look': {
    params: {
      area: string
      connection: string
      try: string
    }
    query: undefined
    body: undefined
    answer: {
      state: "works" | "waits" | "done" | "failed" | "stopped"
      output: {
        cut: string
        bytes: number
      } | {
        value: unknown
      } | null
      problem: {
        code: string
        message: string
      } | null
      asks: {
        id: string
        title: string
        input: {
          cut: string
          bytes: number
        } | {
          value: unknown
        }
        shows: {
          as: {
            name: string
            handle: string | null
          } | null
          parts: Array<{
            to: string | null
            title: string | null
            text: string | null
            before?: string
            files: Array<string>
            described?: Array<string | null>
          }>
          others: Array<string>
          people: number | null
          records: number | null
          leftOut: Array<{
            name: string
            why: "wants_none" | "no_address" | "bounced" | "not_there" | "twice" | "not_allowed" | "closed" | "is_so_already" | "not_checked" | "in_another"
          }>
          facts: Array<{
            kind: "belongs_to" | "written_down_at" | "from_template" | "with_files" | "keeps" | "takes" | "makes" | "goes_to" | "stands_in" | "seen_by" | "at" | "until" | "costs" | "left" | "into" | "lacks" | "begins" | "ends" | "runs_already" | "not_public"
            value: string
          }>
          rights?: {
            rows: Array<{
              who: string
              about: string | null
              before: string | null
              after: string | null
            }>
            more: number
            moreChanges: number
          }
          versions?: Array<{
            version: string
            by: string | null
            at: string | null
            comment: string | null
            isNow: boolean
          }>
        } | null
      } | null
      startedAt: string
      endedAt: string | null
    }
  }
  /** Says yes or no to what a try asks before it goes to the system. In real work a person whom the package names is asked. */
  'connections.tries.answer': {
    params: {
      area: string
      connection: string
      try: string
    }
    query: undefined
    body: {
      ask: string
      answer: "yes" | "no"
    }
    answer: Record<string, never>
  }
  /** What a check of this ready connection could do, and how the last one stands: it tries each action and each start with the account of the connection. */
  'connections.check.look': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: undefined
    answer: {
      can: {
        app: string
        isMadeUp: boolean
        isOfPeople: boolean
        whyNoChanges: "area_not_for_tests" | "connection_not_for_tests" | null
        asks: Array<{
          name: string
          title: {
            en: string
            de: string
          }
          example: string
        }>
        lasts: Array<string>
      } | null
      last: {
        id: string
        what: "reads" | "changes"
        lasts: boolean
        by: {
          id: string
          name: string | null
        }
        at: string
        endedAt: string | null
        state: "open" | "leaving" | "done" | "stopped" | "failed"
        why: "asked" | "stop" | "no_role" | "not_for_tests" | "changed" | "gone" | "sign_in" | "away" | "other_account" | "tries" | "key_lost" | null
        isStopAsked: boolean
        account: string | null
        now: {
          number: number
          version: string | null
          ms: number
          results: Array<{
            kind: "account" | "action" | "start" | "choice" | "fields" | "channel"
            name: string
            state: "works" | "refused" | "differs" | "not_tried"
            why: "right_missing" | "settings" | "person_needed" | "other_sign_in" | "plan" | "not_allowed" | "before" | "lasts" | "thing_missing" | "odd" | "not_reached" | "not_told" | "not_done" | "busy" | "away" | "sign_in" | "stopped" | null
            about: string | null
            differences: Array<{
              what: "missing" | "kind" | "empty" | "status" | "refusal" | "taken" | "result" | "late" | "slow" | "unreadable" | "not_found_again" | "not_told"
              line: string | null
              at: string | null
              ours: string
              theirs: string
            }>
            ms: number | null
            isOnlyAsked?: boolean
          }>
          made: number
          takenAway: number
          doing: string | null
          waits: "busy" | "away" | "late" | null
        } | null
        question: {
          number: number
          words: {
            en: string
            de: string
          }
          link: string | null
          isAgreed: boolean
        } | null
        left: Array<{
          action: string
          name: string
          at: string | null
          isForGood: boolean
          account: string
        }>
        isOld: boolean
      } | null
      triedAt: string | null
      timeZone: string
    }
  }
  /** Begins a check, and answers before it is done. It only reads, unless `what` says otherwise: that needs an area and a connection for tests, and the name of the account. The same id once more is the same check. */
  'connections.check.begin': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      id: string
      what: "reads" | "changes"
      lasts?: boolean
      given?: Record<string, string>
      account?: string | null
    }
    answer: {
      id: string
    }
  }
  /** Asks the system whose account a check would work with. Whoever lets a check change something types this name. */
  'connections.check.account': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: undefined
    answer: {
      name: string
    }
  }
  /** Stops a check after the call that runs. What it has made is taken away. */
  'connections.check.stop': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      id: string
    }
    answer: null
  }
  /** Says whether somebody does what a check needs from a person over there. Without an answer within ten minutes, the check goes on without it. */
  'connections.check.answer': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      id: string
      question: number
      does: boolean
    }
    answer: null
  }
  /** Tries once more to take away what a check has left. */
  'connections.check.clean_up': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      id: string
    }
    answer: null
  }
  /** What a check has found, as a text for an issue, and a test that shows what differs from our copy. Neither holds anything of the account. */
  'connections.check.files': {
    params: {
      area: string
      connection: string
      check: string
    }
    query: undefined
    body: undefined
    answer: {
      report: {
        name: string
        text: string
      }
      test: {
        name: string
        text: string
      } | null
    }
  }
  /** Which databases, indexes, models and services that look at texts this area can have checked, and how the program knows that each kind works: tried how, when, and with which version. */
  'proofs.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      here: Array<{
        kind: "database" | "index" | "model" | "cloud-check"
        name: string
        system: string
        title: string
        checkedAt: string | null
      }>
      tried: Array<{
        kind: "database" | "index" | "model" | "cloud-check"
        system: string
        title: string
        with: "real_account" | "program" | "made_up"
        on: string
        version: string | null
        works: number
        without: Array<string>
      }>
      timeZone: string
    }
  }
  /** What a check of this database, index, model or service could do, and how the last one stands. `name`: of a connection, of the role of a model, or of a service of the settings file. */
  'proofs.look': {
    params: {
      area: string
      kind: "database" | "index" | "model" | "cloud-check"
      name: string
    }
    query: undefined
    body: undefined
    answer: {
      can: {
        system: string
        title: string
        place: string
        connection: string | null
        whyOnlyReads: "only_reads" | "area_not_for_tests" | "connection_not_for_tests" | null
        hasDear: boolean
        script: {
          schema: string
          make: Array<string>
          drop: Array<string>
          isReaderKnown: boolean
        } | null
      }
      last: {
        id: string
        given: {
          makes: boolean
          costs: boolean
          schema: string | null
        }
        by: {
          id: string
          name: string | null
        }
        at: string
        endedAt: string | null
        state: "open" | "leaving" | "done" | "stopped" | "failed"
        why: "asked" | "stop" | "no_role" | "not_for_tests" | "changed" | "gone" | "sign_in" | "away" | "tries" | null
        isStopAsked: boolean
        now: {
          kind: "database" | "index" | "model" | "cloud-check"
          system: string
          title: string
          version: string | null
          day: string
          ms: number
          isWhole: boolean
          isStopped: boolean
          results: Array<{
            step: "sign_in" | "rights" | "schema" | "type" | "zone" | "clock" | "rows" | "count" | "find" | "more" | "too_large" | "too_slow" | "stop" | "person" | "row_rights" | "question" | "fields" | "read" | "words" | "meaning" | "one" | "make" | "write" | "near" | "readers" | "change" | "delete" | "many" | "slow" | "other_size" | "drop" | "answer" | "tool" | "shape" | "stream" | "picture" | "longest" | "too_long" | "busy" | "tokens" | "no_key" | "ends" | "finds" | "lets_through" | "together" | "long_text" | "own"
            about: string | null
            state: "works" | "refused" | "differs" | "not_tried"
            why: "right_missing" | "settings" | "person_needed" | "other_sign_in" | "plan" | "not_allowed" | "before" | "lasts" | "thing_missing" | "odd" | "not_reached" | "not_told" | "not_done" | "busy" | "away" | "sign_in" | "stopped" | "not_there" | "no_place" | "only_reads" | "has_key" | "costs" | "not_busy" | "not_said" | "takes_long" | "own_index" | "not_set" | "keeps_files" | null
            because: string | null
            differs: Array<{
              what: "kind" | "value" | "missing" | "added" | "right" | "count" | "slow" | "refusal" | "taken" | "not_found" | "not_ended" | "ends"
              at: string | null
              ours: string
              theirs: string
            }>
            facts: Record<string, number>
            ms: number | null
          }>
          made: number
          takenAway: number
          doing: {
            step: "sign_in" | "rights" | "schema" | "type" | "zone" | "clock" | "rows" | "count" | "find" | "more" | "too_large" | "too_slow" | "stop" | "person" | "row_rights" | "question" | "fields" | "read" | "words" | "meaning" | "one" | "make" | "write" | "near" | "readers" | "change" | "delete" | "many" | "slow" | "other_size" | "drop" | "answer" | "tool" | "shape" | "stream" | "picture" | "longest" | "too_long" | "busy" | "tokens" | "no_key" | "ends" | "finds" | "lets_through" | "together" | "long_text" | "own"
            about: string | null
          } | null
          waits: "busy" | "away" | null
        } | null
        left: Array<string>
        isOld: boolean
      } | null
      triedAt: string | null
      timeZone: string
    }
  }
  /** Begins a check, and answers before it is done. It only reads, unless `given.makes` says otherwise: that needs an area and a connection for tests, and its place. The same id once more is the same check. */
  'proofs.begin': {
    params: {
      area: string
      kind: "database" | "index" | "model" | "cloud-check"
      name: string
    }
    query: undefined
    body: {
      id: string
      given?: {
        makes?: boolean
        costs?: boolean
        schema?: string | null
      }
      place?: string | null
    }
    answer: {
      id: string
    }
  }
  /** Stops a check. What it has made is taken away. */
  'proofs.stop': {
    params: {
      area: string
      kind: "database" | "index" | "model" | "cloud-check"
      name: string
    }
    query: undefined
    body: {
      id: string
    }
    answer: null
  }
  /** Tries once more to take away what a check has left. */
  'proofs.clean_up': {
    params: {
      area: string
      kind: "database" | "index" | "model" | "cloud-check"
      name: string
    }
    query: undefined
    body: {
      id: string
    }
    answer: null
  }
  /** What a check has found, as a text for an issue. It holds nothing of the company. */
  'proofs.file': {
    params: {
      area: string
      kind: "database" | "index" | "model" | "cloud-check"
      name: string
      check: string
    }
    query: undefined
    body: undefined
    answer: {
      name: string
      text: string
    }
  }
  /** Which tables behind this connection the releases of the area describe for questions in plain language, and which agents answer them. */
  'connections.questions': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: undefined
    answer: {
      system: string | null
      title: string | null
      isOfDocuments: boolean
      whyNot: "no_database" | "only_fixed_reads" | null
      packages: Array<{
        name: string
        title: string
        version: string
      }>
      tables: Array<{
        package: string
        id: string
        title: string
        place: string
        fields: number
        whyNot: string | null
      }>
      agents: Array<{
        package: string
        id: string
        title: string
        tables: Array<string>
        takesFiles: boolean
      }>
      studio: string | null
    }
  }
  /** What the releases say about one table, or about a collection with the lists in its documents: its fields in words, what agents may do with each, whose rows a role sees, and the numbers with one meaning. */
  'connections.questions.table': {
    params: {
      area: string
      connection: string
    }
    query: {
      place: string
    }
    body: undefined
    answer: {
      tables: Array<{
        package: string
        id: string
        title: string
        place: string
        fields: number
        whyNot: string | null
        packageTitle: string
        version: string
        description: string | null
        also: Array<string>
        zone: string | null
        key: Array<string>
        described: Array<{
          name: string
          column: string
          title: string | null
          description: string | null
          type: string
          format: string | null
          currency: string | null
          isPersonal: boolean
          may: Array<"show" | "group" | "add_up" | "join"> | null
        }>
        rows: Array<{
          role: string
          where: string | null
        }>
        numbers: Array<{
          id: string
          title: string
          description: string | null
          formula: string
          where: string | null
          unit: string | null
        }>
      }>
    }
  }
  /** Asks the database which tables or collections it has, with the account of the connection. It reads names and counts, and no value. It stands in the record of the area. */
  'connections.questions.look': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: Record<string, never>
    answer: {
      seen: {
        system: string
        warnings: Array<string>
        tables: Array<{
          schema: string
          name: string
          kind: "table" | "view"
          columns: number
          rows: number | null
          readable: boolean
          comment?: string
        }>
        more: number
      } | null
      problem: {
        message: string
      } | null
    }
  }
  /** Makes a first description of some tables. Of documents it looks at up to 1,000 of each collection, and says which fields are missing in some and which have two kinds. Nothing is kept, and nobody can ask about a draft. */
  'connections.questions.draft': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: {
      tables: Array<{
        schema: string
        name: string
      }>
    }
    answer: {
      seen: {
        entries: Array<{
          kind: string
          content: Record<string, unknown>
          open?: Array<Record<string, unknown>>
        }>
        seen: Array<{
          place: string
          documents: number
          fields: Record<string, {
            missing: number
            others: Array<{
              kind: string
              count: number
            }>
            mostly?: string
          }>
        }>
        leftOut: Array<{
          place: string
          why: string
          message: string | null
        }>
        missed: Array<string>
        broke: string | null
      } | null
      problem: {
        message: string
      } | null
    }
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
        named: string | null
        hasOwn: boolean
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
      named?: string | null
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
          kind: "app" | "document_system" | "git" | "http" | "mcp" | "servicenow" | "sftp" | "sharepoint" | "sql" | "web" | "worker" | "a2a"
          system: {
            id: string
            title: string
            port: number | null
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
              fields?: Array<{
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
              fields?: Array<{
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
                fields?: Array<{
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
      named: Record<string, string>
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
        isMadeHere: boolean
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
      named?: Record<string, string | null>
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
      timeZone: string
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
      timeZone: string
      channels: Array<{
        channel: string
        title: string
        state: "not_agreed" | "no_secret" | "not_tried" | "works" | "login" | "away"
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
      timeZone: string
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
      timeZone: string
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
        named: string | null
        changedBy: {
          id: string
          name: string | null
        } | null
        changedAt: string | null
        until: string | null
      }>
      isReady: boolean
      agreement: {
        by: {
          id: string
          name: string | null
        } | null
        at: string | null
      } | null
      address: string
      reach: "seen" | "open" | "not_encrypted" | "inside" | "unknown" | "other_port"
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
      named?: Record<string, string | null>
      agrees?: boolean
      replaces: number | null
      reason: string
    }
    answer: {
      state: "changed" | "waits"
      number: number | null
      proposal: string | null
    }
  }
  /** You say yes to a chat program that belongs to another company, or take that yes back. Without it the bot does nothing, whatever the settings say: it reads nothing, answers nothing, and tells the chat program to send nothing more. The record keeps who said so, when and why. */
  'channels.agree': {
    params: {
      area: string
      channel: string
    }
    query: undefined
    body: {
      agrees: boolean
      reason: string
    }
    answer: null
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
  /** Everybody who has a role in the area, by name: since when they have each role, who gave it and why, or through what the settings give it. */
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
          since: string
          source: "group" | "hand"
          through: string | null
          givenBy: {
            id: string
            name: string | null
          } | null
          reason: string | null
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
  /** Gives a person a role in the area by hand, or takes it back, with a reason that stands in the record. The last administrator of an area stays. */
  'people.change_role': {
    params: {
      area: string
      person: string
    }
    query: undefined
    body: {
      role: string
      do: "give" | "take"
      reason: string
    }
    answer: {
      staysThroughSettings: boolean
    }
  }
  /** The roles of the area: the five that every area has, and those that its active packages ask for or that somebody has, with what each one is asked for. */
  'people.roles': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      roles: Array<{
        role: string
        people: number
        asks: Array<{
          package: string
          title: string
          steps: Array<string>
        }>
      }>
    }
  }
  /** Who had which role from when until when, who gave and took it and why. What changed last comes first. `day` leaves those that somebody had on that day. */
  'people.role_times': {
    params: {
      area: string
    }
    query: {
      person?: string
      role?: string
      search?: string
      day?: string
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      timeZone: string
      times: Array<{
        person: {
          id: string
          name: string | null
          email: string | null
        }
        role: string
        since: string | null
        source: "group" | "hand"
        through: string | null
        givenBy: {
          id: string
          name: string | null
        } | null
        reason: string | null
        until: string | null
        end: "taken" | "left" | "settings" | "away" | "closed" | null
        takenBy: {
          id: string
          name: string | null
        } | null
        takenReason: string | null
      }>
      next: string | null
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
      role?: "builder" | "approver" | "operator" | "auditor" | "administrator" | "worker" | "agent" | "caller" | "costs" | "memory" | "guard" | "program"
      before?: string
      limit?: number
    }
    body: undefined
    answer: {
      keys: Array<{
        id: string
        name: string
        start: string
        role: "builder" | "approver" | "operator" | "auditor" | "administrator" | "worker" | "agent" | "caller" | "costs" | "memory" | "guard" | "program"
        worker: {
          connection: string
          functions: Array<string>
        } | null
        agent: {
          package: string
          agent: string
          workflow: string
        } | null
        memory: {
          read: Array<string>
          write: Array<string>
          people: boolean
        } | null
        guard: {
          policies: Array<string> | null
          perMinute: number | null
        } | null
        program: {
          package: string
          kind: "workflow" | "agent"
          name: string
          may: Array<"start" | "files" | "ask" | "answer" | "talk" | "tool">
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
  /** Makes an access key for a program. The answer has the key, and no later one does. It ends after a year at the latest. A key of the role `worker` names the connection and the functions of its action worker. A key of the role `agent` names the agent of another kit that comes with it to the open door. A key of the role `caller` does nothing but ask the agents of this Runtime over A2A, those that name it. A key of the role `memory` names about which kinds of owners its program reads and writes what agents remember, and does nothing else. A key of the role `program` does what one example needs, with one workflow or one agent, and does nothing else (docs/agents/ready-code.md); its rights `answer` and `talk`, and `tool` with an agent, are used in the name of the person who makes it. */
  'access_keys.create': {
    params: {
      area: string
    }
    query: undefined
    body: {
      name: string
      role: "builder" | "operator" | "auditor" | "administrator" | "worker" | "agent" | "caller" | "costs" | "memory" | "guard" | "program"
      worker?: {
        connection: string
        functions: Array<string>
      }
      agent?: {
        package: string
        agent: string
        workflow: string
      }
      memory?: {
        read: Array<string>
        write: Array<string>
      }
      guard?: {
        policies: Array<string> | null
        perMinute: number | null
      }
      program?: {
        package: string
        kind: "workflow" | "agent"
        name: string
        may: Array<"start" | "files" | "ask" | "answer" | "talk" | "tool">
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
      memory: {
        owners: Array<{
          name: string
          isPeople: boolean
        }>
      } | null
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
      only?: "problems" | "stopped" | "limits" | "personal"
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
        problems: Array<"unknown_results" | "paused" | "sponsor_gone" | "no_sponsor" | "no_access" | "base_closed" | "no_model" | "limit_full" | "limit_near" | "no_price">
        closedBases?: Array<{
          base: string
          roles: Array<string>
        }>
        personal: Array<{
          id: string
          title: string
          fields: Array<string>
          from: Array<string>
        }>
      }>
      found: number
      all: number
      withProblems: number
      stopped: number
      nearLimits: number
      readPersonal: number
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
        problems: Array<"unknown_results" | "paused" | "sponsor_gone" | "no_sponsor" | "no_access" | "base_closed" | "no_model" | "limit_full" | "limit_near" | "no_price">
        closedBases?: Array<{
          base: string
          roles: Array<string>
        }>
        personal: Array<{
          id: string
          title: string
          fields: Array<string>
          from: Array<string>
        }>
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
          package: string | null
        }>
        askedBy: Array<{
          id: string
          title: string
          package: string | null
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
        personalUnsaid: Array<string>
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
  /** The budgets of the area for the hour, the day, the week or the month that runs now, and for the windows that roll: how much is used, how much is set aside for runs at work, and how many runs wait. A new budget and a change are settings with the name `budgets.<id>`. */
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
        whose: {
          id: string
          name: string | null
        } | null
        per: "hour" | "day" | "week" | "month" | "any_60_minutes" | "any_24_hours" | "any_7_days"
        what: "money" | "tokens" | "runs"
        limit: string
        atEnd: "warn" | "slow" | "wait" | "refuse"
        asks: "starts" | "calls"
        says: string | null
        tell: {
          roles: Array<string>
          people: Array<string>
        } | null
        timeZone: string | null
        more: {
          amount: string
          until: string
        } | null
        locked: boolean
        twoPeople: boolean
        rolls: boolean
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
          roomAt: string | null
          share: {
            limit: string
            used: string
            runtimes: number
            grows: boolean
          } | null
          warnedAt: string | null
          stoppedAt: string | null
          waiting: number
          waitingSince: string | null
          paused: number
          given: Array<{
            id: string
            amount: string
            reason: string
            by: {
              id: string
              name: string | null
            }
            at: string
            until: string | null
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
            roomAt: string | null
            share: {
              limit: string
              used: string
              runtimes: number
              grows: boolean
            } | null
            warnedAt: string | null
            stoppedAt: string | null
            waiting: number
            waitingSince: string | null
            paused: number
            given: Array<{
              id: string
              amount: string
              reason: string
              by: {
                id: string
                name: string | null
              }
              at: string
              until: string | null
              forAll: boolean
            }>
          }>
        } | null
      }>
    }
  }
  /** Gives more of a budget for the hour, the day, the week or the month that runs now, or until a time that `ends` names, with a reason that stands in the record. Runs that wait begin at once, as far as it goes. For good, the budget itself is changed. With the header Idempotency-Key, the same request can be sent again and gives once. */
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
      ends?: string
    }
    answer: {
      isNew: boolean
    }
  }
  /** The alerts of the area: when somebody is told, who, by which way, and when that was the last time. A person without the role of an administrator, operator, builder or auditor gets an empty list: they see the alerts of which they were told. No secret is in the answer. */
  'alerts.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      timeZone: string
      seesAll: boolean
      sendsMail: boolean
      canChange: boolean
      locked: boolean
      twoPeople: boolean
      roles: Array<{
        role: string
        people: number
      }>
      kinds: Array<"runs_failed" | "run_slow" | "cost" | "budget" | "score" | "finding" | "rule_found" | "connection_away" | "model_away" | "approval_waits" | "schedule_late" | "queue_long" | "ends_soon" | "action_unknown" | "tries_over" | "calls_wrong">
      alerts: Array<{
        alert: string
        rule: Record<string, unknown>
        titles: Record<string, string>
        secrets: Array<{
          state: "kept" | "missing"
          changedBy: {
            id: string
            name: string | null
          } | null
          changedAt: string | null
          oldUntil: string | null
        } | null>
        from: "file" | "page"
        change: number | null
        locked: boolean
        twoPeople: boolean
        isGone: boolean
        isFailing: boolean
        last: {
          id: string
          since: string
          openedAt: string
          overAt: string | null
          about: Record<string, string>
          isTaken: boolean
        } | null
        now: Array<{
          id: string
          since: string
          openedAt: string
          overAt: string | null
          about: Record<string, string>
          isTaken: boolean
        }>
      }>
      proposals: Array<{
        alert: string
        rule: Record<string, unknown>
      }>
    }
  }
  /** Makes an alert, changes it or switches it off, with what its ways need in the same step: the secret that signs the calls of a webhook, or the address that a chat has given. Both are stored encrypted, and nobody can read them back. A new secret of a webhook holds at once, and the one before it for a day more. An alert is taken away as every setting is. */
  'alerts.save': {
    params: {
      area: string
      alert: string
    }
    query: undefined
    body: {
      rule: Record<string, unknown>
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
  /** Sends a test by each of these ways and waits for the answers, also of an alert that nobody has saved yet. The test of an email goes to whoever asks for it, and to nobody else. What is not in `secrets` is taken from what is kept. */
  'alerts.test': {
    params: {
      area: string
      alert: string
    }
    query: undefined
    body: {
      tell: Array<unknown>
      secrets?: Record<string, string>
    }
    answer: {
      ways: Array<{
        by: "email" | "teams" | "slack" | "webhook"
        ok: boolean
        status: number | null
        code: string | null
        problem: string | null
      }>
    }
  }
  /** Turns on all alerts that are proposed for this area and that it does not have yet. They tell the operators and the administrators, the owner of an agent and the group of an approval by email. Where the installation sends no emails, `instead` says where all of them go. */
  'alerts.turn_on': {
    params: {
      area: string
    }
    query: undefined
    body: {
      instead?: {
        way: unknown
        secret: string
      } | null
      reason: string
    }
    answer: {
      made: Array<string>
      waits: Array<string>
    }
  }
  /** What was told in the last ninety days, the newest first: what it was about, whom it has reached, who has taken it, and when it was over. An administrator, operator, builder or auditor sees everything, everybody else that of which they were told. */
  'alerts.told': {
    params: {
      area: string
    }
    query: {
      alert?: string
      state?: "now" | "over"
      days?: number
      search?: string
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      timeZone: string
      entries: Array<{
        id: string
        alert: string
        about: Record<string, string>
        titles: Record<string, string>
        asked: {
          when: Record<string, unknown>
          forMinutes: number
        }
        found: Record<string, unknown>
        since: string
        openedAt: string
        taken: {
          by: {
            id: string
            name: string | null
          }
          at: string
        } | null
        overAt: string | null
        overWhy: "fine" | "off" | "removed" | null
        againAt: string | null
        messages: Array<{
          kind: "open" | "again" | "over"
          isLast: boolean
          by: "email" | "teams" | "slack" | "webhook"
          to: string
          state: "waits" | "sent" | "failed" | "not_needed"
          tries: number
          status: number | null
          code: string | null
          problem: string | null
          at: string
          endedAt: string | null
        }>
      }>
      next: string | null
    }
  }
  /** One alert that was told: the page behind the link of its messages. */
  'alerts.told_one': {
    params: {
      area: string
      id: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      alert: string
      about: Record<string, string>
      titles: Record<string, string>
      asked: {
        when: Record<string, unknown>
        forMinutes: number
      }
      found: Record<string, unknown>
      since: string
      openedAt: string
      taken: {
        by: {
          id: string
          name: string | null
        }
        at: string
      } | null
      overAt: string | null
      overWhy: "fine" | "off" | "removed" | null
      againAt: string | null
      messages: Array<{
        kind: "open" | "again" | "over"
        isLast: boolean
        by: "email" | "teams" | "slack" | "webhook"
        to: string
        state: "waits" | "sent" | "failed" | "not_needed"
        tries: number
        status: number | null
        code: string | null
        problem: string | null
        at: string
        endedAt: string | null
      }>
      timeZone: string
      mayTake: boolean
    }
  }
  /** "I take it": from now on nobody hears of this alert again before it is over, and everybody sees who looks after it. When somebody was faster, the answer names them, and nothing changes. */
  'alerts.take': {
    params: {
      area: string
      id: string
    }
    query: undefined
    body: undefined
    answer: {
      by: {
        id: string
        name: string | null
      }
      isYou: boolean
    }
  }
  /** Nobody looks after this alert any more: it is told again as before, as long as it lasts. */
  'alerts.give_back': {
    params: {
      area: string
      id: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** What the agents of the area cost in a month, by package, agent, workflow, release, model, person or program, cost centre or day, with the month before; or by all of these at once. As JSON or as a file with commas (CSV). By person only for administrators, auditors and the access key of the role costs. */
  'usage.get': {
    params: {
      area: string
    }
    query: {
      month?: string
      by?: "package" | "agent" | "workflow" | "release" | "model" | "person" | "cost_centre" | "day" | "all"
      format?: "json" | "csv"
      language?: "en" | "de"
      separator?: "comma" | "semicolon" | "semicolon_point"
    }
    body: undefined
    answer: {
      month: string
      by: "package" | "agent" | "workflow" | "release" | "model" | "person" | "cost_centre" | "day" | "all"
      timeZone: string
      currency: "USD"
      isOver: boolean
      keptMonths: number
      months: Array<string>
      isComplete: boolean
      people: "named" | "off" | "not_you"
      total: {
        costUsd: string
        runs: number
        calls: number
        callsWithoutPrice: number
        tokensIn: number
        tokensCached: number
        tokensOut: number
        tools: number
      }
      before: {
        costUsd: string
        runs: number
        month: string
      } | null
      lines: Array<{
        costUsd: string
        runs: number
        calls: number
        callsWithoutPrice: number
        tokensIn: number
        tokensCached: number
        tokensOut: number
        tools: number
        payer: {
          kind: "person" | "key" | "gone" | "people" | "nobody"
          id: string
          name: string | null
          email: string | null
        } | null
        package: string | null
        workflow: {
          id: string
          title: string | null
        } | null
        release: {
          id: string
          version: string | null
        } | null
        agent: {
          id: string
          title: string | null
        } | null
        model: {
          connection: string
          model: string
        } | null
        day: string | null
        costCentres: Array<{
          id: string
          title: string | null
        }>
        before: {
          costUsd: string
          runs: number
        } | null
        across?: {
          title: string | null
          inOthers: {
            costUsd: string
            runs: number
          }
          others: Array<{
            package: string
            title: string | null
            costUsd: string
            runs: number
          }>
          forOthers: {
            costUsd: string
            runs: number
          }
          calledBy: Array<{
            package: string
            title: string | null
            costUsd: string
            runs: number
          }>
        }
      }>
    }
  }
  /** What the agents of the area did in any days: runs, people, tokens, cost, how long they worked, how many failed or asked a person, and the time saved; by one thing or by two, beside the days before or a year ago. As JSON, as a file with commas (CSV) or for Excel. By person only for administrators, auditors and the key of a finance program. A report that takes longer than some seconds is made while you wait: 202, and you ask for the same again */
  'usage.report': {
    params: {
      area: string
    }
    query: {
      time?: "today" | "yesterday" | "this_week" | "last_week" | "7_days" | "30_days" | "90_days" | "this_month" | "last_month" | "this_quarter" | "last_quarter" | "6_months" | "12_months"
      month?: string
      from?: string
      to?: string
      beside?: "none" | "before" | "year_ago"
      by?: "package" | "agent" | "workflow" | "release" | "model" | "person" | "cost_centre" | "day" | "week" | "month"
      then?: "package" | "agent" | "workflow" | "release" | "model" | "person" | "cost_centre" | "day" | "week" | "month"
      columns?: string
      format?: "json" | "csv" | "xlsx"
      language?: "en" | "de"
      separator?: "comma" | "semicolon" | "semicolon_point"
    }
    body: undefined
    answer: {
      days: {
        from: string
        to: string
      }
      beside: {
        kind: "before" | "year_ago"
        days: {
          from: string
          to: string
        }
        isKnown: boolean
      } | null
      by: "package" | "agent" | "workflow" | "release" | "model" | "person" | "cost_centre" | "day" | "week" | "month"
      then: "package" | "agent" | "workflow" | "release" | "model" | "person" | "cost_centre" | "day" | "week" | "month" | null
      columns: Array<"runs" | "all_runs" | "talks" | "people" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "cost" | "cost_per_run" | "cost_share" | "middle_time" | "average_time" | "p95_time" | "first_word" | "failed" | "waited" | "score" | "time_saved">
      timeZone: string
      today: string
      currency: "USD"
      keptFrom: string
      isCut: boolean
      isComplete: boolean
      thinkingSince: string | null
      hasSaves: boolean
      people: "named" | "off" | "not_you"
      madeAt: string
      total: {
        runs: number | null
        people: number | null
        costUsd: string
        calls: number
        callsWithoutPrice: number
        tokensIn: number
        tokensCached: number
        tokensOut: number
        tokensThinking: number | null
        tools: number
        ofRuns: {
          all: number
          talks: number
          failed: number
          waited: number
          worked: {
            runs: number
            middle: number
            mean: number
            p95: number
          } | null
          savedMinutes: number | null
        } | null
        firstWord: {
          runs: number
          middle: number
          mean: number
          p95: number
        } | null
        score: {
          judged: number
          mean: number
        } | null
        before: {
          costUsd: string
          runs: number | null
        } | null
      }
      lines: Array<{
        runs: number | null
        people: number | null
        costUsd: string
        calls: number
        callsWithoutPrice: number
        tokensIn: number
        tokensCached: number
        tokensOut: number
        tokensThinking: number | null
        tools: number
        ofRuns: {
          all: number
          talks: number
          failed: number
          waited: number
          worked: {
            runs: number
            middle: number
            mean: number
            p95: number
          } | null
          savedMinutes: number | null
        } | null
        firstWord: {
          runs: number
          middle: number
          mean: number
          p95: number
        } | null
        score: {
          judged: number
          mean: number
        } | null
        before: {
          costUsd: string
          runs: number | null
        } | null
        about: {
          by: "package"
          package: string
          title: string | null
        } | {
          by: "agent"
          package: string
          agent: string
          title: string | null
        } | {
          by: "workflow"
          package: string
          workflow: string
          title: string | null
        } | {
          by: "release"
          package: string
          release: string
          version: string | null
        } | {
          by: "model"
          connection: string
          model: string
        } | {
          by: "person"
          kind: "person" | "key" | "gone" | "people" | "nobody"
          id: string
          name: string | null
          email: string | null
        } | {
          by: "cost_centre"
          costCentre: string
          title: string | null
        } | {
          by: "day" | "week" | "month"
          at: string
        }
        lines: Array<{
          runs: number | null
          people: number | null
          costUsd: string
          calls: number
          callsWithoutPrice: number
          tokensIn: number
          tokensCached: number
          tokensOut: number
          tokensThinking: number | null
          tools: number
          ofRuns: {
            all: number
            talks: number
            failed: number
            waited: number
            worked: {
              runs: number
              middle: number
              mean: number
              p95: number
            } | null
            savedMinutes: number | null
          } | null
          firstWord: {
            runs: number
            middle: number
            mean: number
            p95: number
          } | null
          score: {
            judged: number
            mean: number
          } | null
          before: {
            costUsd: string
            runs: number | null
          } | null
          about: {
            by: "package"
            package: string
            title: string | null
          } | {
            by: "agent"
            package: string
            agent: string
            title: string | null
          } | {
            by: "workflow"
            package: string
            workflow: string
            title: string | null
          } | {
            by: "release"
            package: string
            release: string
            version: string | null
          } | {
            by: "model"
            connection: string
            model: string
          } | {
            by: "person"
            kind: "person" | "key" | "gone" | "people" | "nobody"
            id: string
            name: string | null
            email: string | null
          } | {
            by: "cost_centre"
            costCentre: string
            title: string | null
          } | {
            by: "day" | "week" | "month"
            at: string
          }
        }>
        more: number
      }>
      more: number
    } | {
      isBeingMade: true
      since: string
      message: string
    }
  }
  /** The reports of the use that go out by themselves, each Monday or on the first of a month: what stands in each one, when it is due next, to whom it goes, and what became of the last one. A report is a setting of the area, `reports.<name>`. An administrator or an auditor sees the people, everybody else how many they are. */
  'usage.planned': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      timeZone: string
      sendsMail: boolean
      canChange: boolean
      locked: boolean
      twoPeople: boolean
      reports: Array<{
        report: string
        rule: Record<string, unknown>
        people: number | null
        leftOut: number
        from: "file" | "page"
        change: number | null
        locked: boolean
        twoPeople: boolean
        nextAt: string | null
        last: {
          dueAt: string
          days: {
            from: string
            to: string
          } | null
          sent: number
          waits: number
          failed: number
          leftOut: number
          others: Array<{
            id: string
            person: {
              id: string
              name: string | null
            } | null
            state: "waits" | "failed" | "left_out"
            tries: number
            nextAt: string | null
            status: number | null
            code: string | null
            problem: string | null
          }>
        } | null
        isFailing: boolean
      }>
    }
  }
  /** Makes this report as it would be now, sends it and waits for the answer, also one that nobody has saved yet. By email it goes to whoever asks for it, and to nobody else. A program gets it with `isTest`. */
  'usage.send_planned': {
    params: {
      area: string
      report: string
    }
    query: undefined
    body: {
      rule: Record<string, unknown>
    }
    answer: {
      ok: boolean
      status: number | null
      code: string | null
      problem: string | null
    }
  }
  /** For a program with a model of its own: looks at a prompt, at a call of a tool by its values, at the answer of a tool or at a reply, with the checks and rules of the area and with the named policies. It says whether that goes on, changed, after the yes of a person, or not, and hides values behind signs that a map puts back. The call is counted and noted without its text. While a check cannot be made, the answer is 503, and the program decides whether it stops or goes on. */
  'guard.ask': {
    params: {
      area: string
    }
    query: undefined
    body: {
      kind: "prompt" | "tool_call" | "tool_answer" | "reply"
      policies: Array<string>
      text?: string
      messages?: Array<{
        role: "user" | "assistant" | "system" | "tool"
        text: string
      }>
      tool?: {
        name: string
        values?: Record<string, unknown>
        answer?: unknown
        onlyReads?: boolean
      }
      map?: string
      talk?: string
      isBeginning?: boolean
      restore?: boolean
      language?: "en" | "de"
      yes?: {
        ticket: string
        by: string
      }
    }
    answer: {
      result: "go_on" | "changed" | "ask_a_person" | "blocked"
      text?: string
      messages?: Array<{
        role: "user" | "assistant" | "system" | "tool"
        text: string
      }>
      tool?: {
        name: string
        values?: Record<string, unknown>
        answer?: unknown
        onlyReads?: boolean
      }
      found: Array<{
        what: "value" | "order" | "topic" | "harm" | "rule" | "server" | "off_topic" | "no_sense" | "tool" | "sign" | "depth" | "stop"
        kind: string
        name: string | null
        rule: "note" | "hide" | "ask" | "refuse"
        severity: "low" | "medium" | "high" | "critical"
        count: number
        at: Array<string>
      }>
      gaps: Array<string>
      says: string | null
      ask: {
        question: string
        ticket: string
        until: string
      } | null
      only: {
        topics: Array<string>
        says: string
      } | null
      notPutBack: Array<string>
      settled: number | null
      map: string | null
      mapUntil: string | null
      policies: Array<string>
      call: string
    }
  }
  /** Puts the true values of a talk back in the place of the signs, in a text or in the fields of a value. Only for the one whose requests have hidden them. A key or a password stays hidden. Nothing is looked at: ask with the kind `reply` and `restore` to have a reply checked too. */
  'guard.restore': {
    params: {
      area: string
    }
    query: undefined
    body: {
      policies: Array<string>
      text?: string
      value?: unknown
      map?: string
      talk?: string
    }
    answer: {
      text?: string
      value?: unknown
      notPutBack: Array<string>
      call: string
    }
  }
  /** The named policies of the area for programs, each in its newest version. A program sees those that it may ask with. */
  'guard.policies': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      policies: Array<{
        name: string
        version: number
        title: string | null
        policy: unknown
      }>
    }
  }
  /** One named policy with all of its versions, the newest first: who made each of them, when and why. */
  'guard.policy': {
    params: {
      area: string
      policy: string
    }
    query: undefined
    body: undefined
    answer: {
      name: string
      versions: Array<{
        version: number
        at: string
        by: {
          id: string
          name: string | null
        }
        reason: string
        policy: unknown
      }>
    }
  }
  /** How often programs have asked, how much was found and how long it took: today or in the last days, by program, with what was found by kind. The days are those of the area. */
  'guard.use': {
    params: {
      area: string
    }
    query: {
      days?: number
      by?: string
    }
    body: undefined
    answer: {
      from: string
      to: string
      timeZone: string
      total: {
        calls: number
        found: number
        middleMs: number | null
        results: {
          go_on: number
          changed: number
          ask_a_person: number
          blocked: number
        }
        costUsd: string
      }
      programs: Array<{
        calls: number
        found: number
        middleMs: number | null
        results: {
          go_on: number
          changed: number
          ask_a_person: number
          blocked: number
        }
        costUsd: string
        by: {
          kind: "access_key" | "person"
          id: string
          name: string | null
        }
      }>
      byDay: Array<{
        calls: number
        found: number
        middleMs: number | null
        results: {
          go_on: number
          changed: number
          ask_a_person: number
          blocked: number
        }
        costUsd: string
        day: string
      }>
      found: Array<{
        what: string
        kind: string
        name: string | null
        rule: string
        severity: string
        calls: number
        times: number
      }>
      callDays: number
    }
  }
  /** The single calls of programs, the newest first: who asked, with which policies, what came of it, what was found by kind and rule, and how long it took. No text of a call is in it, because none is kept. */
  'guard.calls': {
    params: {
      area: string
    }
    query: {
      by?: string
      result?: "go_on" | "changed" | "ask_a_person" | "blocked"
      kind?: "prompt" | "tool_call" | "tool_answer" | "reply" | "restore"
      policy?: string
      only?: "found"
      before?: string
      limit?: number
    }
    body: undefined
    answer: {
      calls: Array<{
        id: string
        at: string
        by: {
          kind: "access_key" | "person"
          id: string
          name: string | null
        }
        kind: "prompt" | "tool_call" | "tool_answer" | "reply" | "restore"
        isBeginning: boolean
        policies: Array<string>
        result: "go_on" | "changed" | "ask_a_person" | "blocked"
        found: Array<{
          what: "value" | "order" | "topic" | "harm" | "rule" | "server" | "off_topic" | "no_sense" | "tool" | "sign" | "depth" | "stop"
          kind: string
          name: string | null
          rule: "note" | "hide" | "ask" | "refuse"
          severity: "low" | "medium" | "high" | "critical"
          count: number
        }>
        gaps: Array<string>
        chars: number
        tookMs: number
        yesBy: string | null
        costUsd: string
      }>
      next: string | null
    }
  }
  /** How good the work of each agent is: the average of its judged runs of the last seven days from 1 to 5, by how much that changed, and what somebody has to know. What is judged is a setting with the name `quality.<id>`. `kind`: of runs, of single answers, of whole conversations or of single calls of tools; left out: of runs and answers together. `kind=first`: the first of them that is judged. `judges=true`: with the judges of each kind. */
  'quality.list': {
    params: {
      area: string
    }
    query: {
      kind?: "run" | "answer" | "talk" | "call" | "first"
      judges?: "true" | "false"
    }
    body: undefined
    answer: {
      timeZone: string
      today: string
      kind: "run" | "answer" | "talk" | "call" | null
      locked: boolean
      twoPeople: boolean
      caseTests: "on" | "off" | "no_studio"
      agents: Array<{
        id: string | null
        does: Array<"run" | "answer" | "talk" | "call">
        package: string
        packageTitle: string | null
        agent: string
        agentTitle: string | null
        setting: {
          judges: Array<{
            id: string
            title: string
            severity: {
              critical?: number
              high?: number
              medium?: number
              low?: number
            } | null
            ofPackage: {
              critical?: number
              high?: number
              medium?: number
              low?: number
            } | null
            scale: {
              least: number
              most: number
              goodFrom: number
            } | null
            values: Record<string, string | number | boolean | Array<string>> | null
            program: {
              language: "python" | "javascript"
              values: Record<string, string | number | boolean | Array<string>>
            } | null
          }>
          percent: number
          atLeast: number
          atMost: number
          money: string
          warnUnder: number | null
        } | null
        samples: Array<{
          kind: "run" | "answer" | "talk" | "call"
          covers: Array<"run" | "answer" | "talk" | "call">
          percent: number
          atLeast: number
          atMost: number
          money: string | null
          spentToday: string
          quietMinutes: number | null
          only: "all" | "changes" | "failed" | null
          warnUnder: number | null
          judges?: Array<{
            id: string
            title: string
            severity: {
              critical?: number
              high?: number
              medium?: number
              low?: number
            } | null
            ofPackage: {
              critical?: number
              high?: number
              medium?: number
              low?: number
            } | null
            scale: {
              least: number
              most: number
              goodFrom: number
            } | null
            values: Record<string, string | number | boolean | Array<string>> | null
            program: {
              language: "python" | "javascript"
              values: Record<string, string | number | boolean | Array<string>>
            } | null
          }>
        }>
        money: string | null
        locked: boolean
        twoPeople: boolean
        runs: number
        judged: number
        critical: number
        average: number | null
        change: {
          by: number
          since: string | null
        } | null
        warnings: Array<{
          why: "under"
          tool: string | null
          toolTitle: string | null
          day: string
          days: number
          average: number
          judged: number
          limit: number
        } | {
          why: "fell"
          tool: string | null
          toolTitle: string | null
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
        fitting: Array<{
          id: string
          title: string
        }>
      }>
    }
  }
  /** The scores of one agent day by day, with the releases that came in between, what each judge said, why something was not good, and how often people and judges say the same. `kind`: as in the list. Of calls each tool stands for itself in `tools`, and `tool` gives the days of one of them. */
  'quality.days': {
    params: {
      area: string
    }
    query: {
      package: string
      agent: string
      days?: number
      kind?: "run" | "answer" | "talk" | "call"
      tool?: string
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
        critical: number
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
      versions: Array<{
        version: string
        critical: number
        found: Array<{
          id: string
          title: string
          critical: number
          isNew: boolean
        }>
        average: number | null
        judged: number
        runs: number
      }>
      judges: Array<{
        id: string
        title: string
        average: number | null
        judged: number
        low: number
        critical: number
        noResult: number
        problem: string | null
      }>
      reasons: Array<{
        id: string
        title: string
        result: number | null
        least: number
        most: number
        goodFrom: number
        means: string | null
        severity: "critical" | "high" | "medium" | "low" | null
        times: number
      }>
      tools: Array<{
        tool: string
        title: string
        changes: boolean
        isRare: boolean
        calls: number
        judged: number
        average: number | null
        right: number | null
        wrongValues: number | null
        failed: number
        refused: number
        middleMs: number | null
        slowMs: number | null
      }>
      people: {
        good: number
        bad: number
        compared: number
        agreed: number
      }
    }
  }
  /** The runs that were judged, the newest day first, with what each judge said. `low`: only those that a judge did not find good. `order=worst`: those with the worst finding first, and of the same kind the newest day. `kind`: as in the list, and then one line is an answer, a whole conversation or a call. `tool`, `only`: calls of one tool, only those that change something, only those that failed. `judge`, `result`: of which this judge said this. */
  'quality.runs': {
    params: {
      area: string
    }
    query: {
      package?: string
      agent?: string
      kind?: "run" | "answer" | "talk" | "call"
      tool?: string
      only?: "changes" | "failed"
      judge?: string
      result?: number
      low?: "true" | "false"
      order?: "newest" | "worst"
      before?: string
      limit?: number
    }
    body: undefined
    answer: {
      runs: Array<{
        kind: "run" | "answer" | "talk" | "call"
        run: string
        caseKey: string
        subject: string | null
        package: string
        agent: string
        agentTitle: string | null
        day: string
        version: string
        conversation: string | null
        message: number | null
        goneOn: boolean
        call: {
          tool: string
          title: string
          changes: boolean
          came: "done" | "failed" | "refused"
          event: number
        } | null
        why: "sample" | "mark" | "repair" | "again"
        state: "waits" | "judged" | "none" | "left"
        problem: string | null
        score: number | null
        isLow: boolean
        severity: "critical" | "high" | "medium" | "low" | null
        judges: Array<{
          id: string
          title: string
          result: number | null
          least: number
          most: number
          goodFrom: number
          problem: string | null
          severity: "critical" | "high" | "medium" | "low" | null
          model: string | null
          reason: string | null
          pointsAt: {
            call?: number
            message?: number
            sentence?: number
            event?: number
            run?: string
          } | null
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
        aDay: {
          run: number
          answer: number
          talk: number
          call: number
        }
        does: Array<"run" | "answer" | "talk" | "call">
        tools: number
        judges: Array<{
          judge: {
            judge?: string
            ready?: string
            version?: number
          }
          kinds: Array<"run" | "answer" | "talk" | "call">
          id: string
          title: string
          about: string | null
          role: string | null
          isMissing: boolean
          program: {
            language: "python" | "javascript"
            values: Record<string, string | number | boolean | Array<string>>
          } | null
          hasNoBox: boolean
          whyNoBox: "not_here" | "not_allowed" | null
          costUsd: number | null
          costOf: {
            talk: number | null
            call: number | null
          }
          scale: {
            least: number
            most: number
            goodFrom: number
          }
          severity: {
            critical?: number
            high?: number
            medium?: number
            low?: number
          } | null
          proposed: {
            critical?: number
            high?: number
            medium?: number
            low?: number
          } | null
          fits: {
            state: "offered" | "possible" | "nothing"
            why: "has_tools" | "changes" | "searches_one" | "searches_many" | "answers_from_documents" | "has_to_name_sources" | "sees_people" | "knows_who_writes" | "outside_and_acts" | "outside_and_decides" | "outside_and_writes" | "open_to_outsiders" | "people_talk" | "can_call_person" | "has_instructions" | "gets_questions" | "writes_whole_texts" | "writes_to_people" | "many_tools_free" | "closer_ones" | "only_reads" | "one_tool_free" | "after_used" | "read_something" | "no_people_known" | "only_insiders" | "long_talks" | "acts_on_words" | "acts_alone" | "has_known" | "fails_on_purpose" | "needs_your_number" | "own_data" | "not_named_tools" | "no_tools" | "one_tool" | "no_search" | "no_talk" | "no_person" | "no_text" | "nothing_from_outside" | "no_known" | "shape_is_checked" | "acts_on_nothing"
            what: string | null
            count: number
          } | null
        }>
        others: Array<{
          ready: string
          title: string
          why: "has_tools" | "changes" | "searches_one" | "searches_many" | "answers_from_documents" | "has_to_name_sources" | "sees_people" | "knows_who_writes" | "outside_and_acts" | "outside_and_decides" | "outside_and_writes" | "open_to_outsiders" | "people_talk" | "can_call_person" | "has_instructions" | "gets_questions" | "writes_whole_texts" | "writes_to_people" | "many_tools_free" | "closer_ones" | "only_reads" | "one_tool_free" | "after_used" | "read_something" | "no_people_known" | "only_insiders" | "long_talks" | "acts_on_words" | "acts_alone" | "has_known" | "fails_on_purpose" | "needs_your_number" | "own_data" | "not_named_tools" | "no_tools" | "one_tool" | "no_search" | "no_talk" | "no_person" | "no_text" | "nothing_from_outside" | "no_known" | "shape_is_checked" | "acts_on_nothing" | "needs_known" | "at_end"
          what: string | null
          count: number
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
        kind: "run" | "answer" | "talk" | "call"
        run: string
        caseKey: string
        subject: string | null
        package: string
        agent: string
        agentTitle: string | null
        day: string
        version: string
        conversation: string | null
        message: number | null
        goneOn: boolean
        call: {
          tool: string
          title: string
          changes: boolean
          came: "done" | "failed" | "refused"
          event: number
        } | null
        why: "sample" | "mark" | "repair" | "again"
        state: "waits" | "judged" | "none" | "left"
        problem: string | null
        score: number | null
        isLow: boolean
        severity: "critical" | "high" | "medium" | "low" | null
        judges: Array<{
          id: string
          title: string
          result: number | null
          least: number
          most: number
          goodFrom: number
          problem: string | null
          severity: "critical" | "high" | "medium" | "low" | null
          model: string | null
          reason: string | null
          pointsAt: {
            call?: number
            message?: number
            sentence?: number
            event?: number
            run?: string
          } | null
          at: string
        }>
        words: "shown" | "hidden" | "others_data"
        caseTest: {
          id: string
          state: "draft" | "asked" | "agreed" | "sent"
        } | null
        mayMakeTest: boolean
      }>
      calls: Array<{
        kind: "run" | "answer" | "talk" | "call"
        run: string
        caseKey: string
        subject: string | null
        package: string
        agent: string
        agentTitle: string | null
        day: string
        version: string
        conversation: string | null
        message: number | null
        goneOn: boolean
        call: {
          tool: string
          title: string
          changes: boolean
          came: "done" | "failed" | "refused"
          event: number
        } | null
        why: "sample" | "mark" | "repair" | "again"
        state: "waits" | "judged" | "none" | "left"
        problem: string | null
        score: number | null
        isLow: boolean
        severity: "critical" | "high" | "medium" | "low" | null
        judges: Array<{
          id: string
          title: string
          result: number | null
          least: number
          most: number
          goodFrom: number
          problem: string | null
          severity: "critical" | "high" | "medium" | "low" | null
          model: string | null
          reason: string | null
          pointsAt: {
            call?: number
            message?: number
            sentence?: number
            event?: number
            run?: string
          } | null
          at: string
        }>
        words: "shown" | "hidden" | "others_data"
        caseTest: {
          id: string
          state: "draft" | "asked" | "agreed" | "sent"
        } | null
        mayMakeTest: boolean
      }>
      talk: Array<{
        kind: "run" | "answer" | "talk" | "call"
        run: string
        caseKey: string
        subject: string | null
        package: string
        agent: string
        agentTitle: string | null
        day: string
        version: string
        conversation: string | null
        message: number | null
        goneOn: boolean
        call: {
          tool: string
          title: string
          changes: boolean
          came: "done" | "failed" | "refused"
          event: number
        } | null
        why: "sample" | "mark" | "repair" | "again"
        state: "waits" | "judged" | "none" | "left"
        problem: string | null
        score: number | null
        isLow: boolean
        severity: "critical" | "high" | "medium" | "low" | null
        judges: Array<{
          id: string
          title: string
          result: number | null
          least: number
          most: number
          goodFrom: number
          problem: string | null
          severity: "critical" | "high" | "medium" | "low" | null
          model: string | null
          reason: string | null
          pointsAt: {
            call?: number
            message?: number
            sentence?: number
            event?: number
            run?: string
          } | null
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
        wrong: "number" | "time" | "rows" | null
        why: string | null
        at: string
        isMine: boolean
      }>
      ofTables: boolean
      mayMark: boolean
      caseTest: {
        id: string
        state: "draft" | "asked" | "agreed" | "sent"
      } | null
      mayMakeTest: boolean
    }
  }
  /** What judges say about one conversation: as a whole, the newest score first, and about its answers. The scores are for whoever sees all runs of the area, and the words of the judges for the person whose conversation it is. */
  'quality.talk': {
    params: {
      area: string
      conversation: string
    }
    query: undefined
    body: undefined
    answer: {
      talk: Array<{
        kind: "run" | "answer" | "talk" | "call"
        run: string
        caseKey: string
        subject: string | null
        package: string
        agent: string
        agentTitle: string | null
        day: string
        version: string
        conversation: string | null
        message: number | null
        goneOn: boolean
        call: {
          tool: string
          title: string
          changes: boolean
          came: "done" | "failed" | "refused"
          event: number
        } | null
        why: "sample" | "mark" | "repair" | "again"
        state: "waits" | "judged" | "none" | "left"
        problem: string | null
        score: number | null
        isLow: boolean
        severity: "critical" | "high" | "medium" | "low" | null
        judges: Array<{
          id: string
          title: string
          result: number | null
          least: number
          most: number
          goodFrom: number
          problem: string | null
          severity: "critical" | "high" | "medium" | "low" | null
          model: string | null
          reason: string | null
          pointsAt: {
            call?: number
            message?: number
            sentence?: number
            event?: number
            run?: string
          } | null
          at: string
        }>
        words: "shown" | "hidden" | "others_data"
        caseTest: {
          id: string
          state: "draft" | "asked" | "agreed" | "sent"
        } | null
        mayMakeTest: boolean
      }>
      answers: Array<{
        kind: "run" | "answer" | "talk" | "call"
        run: string
        caseKey: string
        subject: string | null
        package: string
        agent: string
        agentTitle: string | null
        day: string
        version: string
        conversation: string | null
        message: number | null
        goneOn: boolean
        call: {
          tool: string
          title: string
          changes: boolean
          came: "done" | "failed" | "refused"
          event: number
        } | null
        why: "sample" | "mark" | "repair" | "again"
        state: "waits" | "judged" | "none" | "left"
        problem: string | null
        score: number | null
        isLow: boolean
        severity: "critical" | "high" | "medium" | "low" | null
        judges: Array<{
          id: string
          title: string
          result: number | null
          least: number
          most: number
          goodFrom: number
          problem: string | null
          severity: "critical" | "high" | "medium" | "low" | null
          model: string | null
          reason: string | null
          pointsAt: {
            call?: number
            message?: number
            sentence?: number
            event?: number
            run?: string
          } | null
          at: string
        }>
        words: "shown" | "hidden" | "others_data"
        caseTest: {
          id: string
          state: "draft" | "asked" | "agreed" | "sent"
        } | null
        mayMakeTest: boolean
      }>
    }
  }
  /** Says whether a run was good, with one line why. A person has one mark for a run, and a new one takes the place of the old one. The work in a run with a bad mark is always judged, where the area judges it. With `wrong`, whoever answers for the numbers and tables of the answer hears of it. */
  'quality.mark': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: {
      good: boolean
      wrong?: "number" | "time" | "rows"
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
  /** What a round of judging over these runs would look at, before anybody pays for it: how many runs can be judged and why others cannot, which judges can look at them, what each of them is going to cost with the model that it asks now, and what is left of the money of the day. It starts nothing and asks no model. */
  'quality_rounds.look': {
    params: {
      area: string
    }
    query: undefined
    body: {
      filter?: Record<string, string>
      runs?: Array<string>
      agents?: Array<{
        package: string
        agent: string
      }>
      most?: number
    }
    answer: {
      found: number
      able: number
      runs: number
      pieces: number
      leftOut: {
        at_work?: number
        deleted?: number
        test?: number
        outside?: number
        no_agent?: number
        no_release?: number
      }
      agents: Array<{
        package: string
        agent: string
        title: string | null
        pieces: number
      }>
      judges: Array<{
        judge: {
          package?: string
          judge?: string
          ready?: string
          version?: number
          severity?: {
            critical?: number
            high?: number
            medium?: number
            low?: number
          }
          values?: Record<string, string | number | boolean | Array<string>>
        }
        id: string
        title: string
        about: string | null
        isOfArea: boolean
        fits: string | null
        role: string | null
        model: string | null
        problem: "no_judge" | "no_price" | "no_box" | null
        program: {
          language: "python" | "javascript"
          values: Record<string, string | number | boolean | Array<string>>
        } | null
        scale: {
          least: number
          most: number
          goodFrom: number
        }
        severity: {
          critical?: number
          high?: number
          medium?: number
          low?: number
        } | null
        pieces: number
        costUsd: number | null
        tookMs: number
      }>
      money: {
        limit: string
        spentToday: string
        left: string
      }
      filter: Record<string, string> | null
    }
  }
  /** Has up to 500 runs judged now, by the judges that are named: those that a filter finds or that are named, all of them or by lot. It works in the background: ask `quality_rounds.get` until its state is not `working` any more. Whoever started it is told by email when it is over. Its marks stay apart from the daily sample, and its money is that of the setting `qualityRounds`. That it was started, and with which judges, stands in the record of the area. With an `id` of your own, asking twice starts one. */
  'quality_rounds.start': {
    params: {
      area: string
    }
    query: undefined
    body: {
      filter?: Record<string, string>
      runs?: Array<string>
      agents?: Array<{
        package: string
        agent: string
      }>
      most?: number
      id?: string
      name?: string
      judges: Array<{
        package?: string
        judge?: string
        ready?: string
        version?: number
        severity?: {
          critical?: number
          high?: number
          medium?: number
          low?: number
        }
        values?: Record<string, string | number | boolean | Array<string>>
      }>
    }
    answer: {
      id: string
      name: string
      by: {
        id: string
        name: string | null
      }
      askedAt: string
      endedAt: string | null
      state: "working" | "done" | "stopped"
      isEnding: boolean
      problem: string | null
      nextAt: string | null
      chosen: {
        filter: Record<string, string> | null
        searched: boolean
        named: number | null
        most: number
        agents: Array<{
          package: string
          agent: string
        }> | null
      }
      found: number
      leftOut: {
        at_work?: number
        deleted?: number
        test?: number
        outside?: number
        no_agent?: number
        no_release?: number
      }
      runs: number
      pieces: number
      agents: Array<{
        package: string
        agent: string
        title: string | null
        pieces: number
      }>
      judged: number
      waits: number
      noResult: number
      leftOver: number
      gone: number
      average: number | null
      low: number
      critical: number
      spread: Array<number>
      expectedUsd: string | null
      costUsd: string
      leftMs: number | null
      judges: Array<{
        id: string
        title: string
        judge: {
          package?: string
          judge?: string
          ready?: string
          version?: number
          severity?: {
            critical?: number
            high?: number
            medium?: number
            low?: number
          }
          values?: Record<string, string | number | boolean | Array<string>>
        }
        least: number
        most: number
        goodFrom: number
        judged: number
        average: number | null
        low: number
        critical: number
        noResult: number
        notFor: number
        problem: string | null
        spread: Array<number>
        costUsd: string
      }>
      mayStop: boolean
      mayChange: boolean
    }
  }
  /** The rounds of judging that people and programs have asked for, the newest first. `search`: only those with this in their name. `mine`: only those of the caller. */
  'quality_rounds.list': {
    params: {
      area: string
    }
    query: {
      search?: string
      state?: "working" | "done" | "stopped"
      mine?: "true" | "false"
      before?: string
      limit?: number
    }
    body: undefined
    answer: {
      rounds: Array<{
        id: string
        name: string
        by: {
          id: string
          name: string | null
        }
        askedAt: string
        endedAt: string | null
        state: "working" | "done" | "stopped"
        isEnding: boolean
        problem: string | null
        nextAt: string | null
        chosen: {
          filter: Record<string, string> | null
          searched: boolean
          named: number | null
          most: number
          agents: Array<{
            package: string
            agent: string
          }> | null
        }
        found: number
        leftOut: {
          at_work?: number
          deleted?: number
          test?: number
          outside?: number
          no_agent?: number
          no_release?: number
        }
        runs: number
        pieces: number
        agents: Array<{
          package: string
          agent: string
          title: string | null
          pieces: number
        }>
        judged: number
        waits: number
        noResult: number
        leftOver: number
        gone: number
        average: number | null
        low: number
        critical: number
        spread: Array<number>
        expectedUsd: string | null
        costUsd: string
        leftMs: number | null
        judges: Array<{
          id: string
          title: string
          judge: {
            package?: string
            judge?: string
            ready?: string
            version?: number
            severity?: {
              critical?: number
              high?: number
              medium?: number
              low?: number
            }
            values?: Record<string, string | number | boolean | Array<string>>
          }
          least: number
          most: number
          goodFrom: number
          judged: number
          average: number | null
          low: number
          critical: number
          noResult: number
          notFor: number
          problem: string | null
          spread: Array<number>
          costUsd: string
        }>
        mayStop: boolean
        mayChange: boolean
      }>
      next: string | null
    }
  }
  /** One round of judging: how far it is, the average and the spread of its marks for each judge, and beside them what the daily sample gave the same agents in the 30 days before. `with`: another round, to compare both. */
  'quality_rounds.get': {
    params: {
      area: string
      round: string
    }
    query: {
      with?: string
    }
    body: undefined
    answer: {
      round: {
        id: string
        name: string
        by: {
          id: string
          name: string | null
        }
        askedAt: string
        endedAt: string | null
        state: "working" | "done" | "stopped"
        isEnding: boolean
        problem: string | null
        nextAt: string | null
        chosen: {
          filter: Record<string, string> | null
          searched: boolean
          named: number | null
          most: number
          agents: Array<{
            package: string
            agent: string
          }> | null
        }
        found: number
        leftOut: {
          at_work?: number
          deleted?: number
          test?: number
          outside?: number
          no_agent?: number
          no_release?: number
        }
        runs: number
        pieces: number
        agents: Array<{
          package: string
          agent: string
          title: string | null
          pieces: number
        }>
        judged: number
        waits: number
        noResult: number
        leftOver: number
        gone: number
        average: number | null
        low: number
        critical: number
        spread: Array<number>
        expectedUsd: string | null
        costUsd: string
        leftMs: number | null
        judges: Array<{
          id: string
          title: string
          judge: {
            package?: string
            judge?: string
            ready?: string
            version?: number
            severity?: {
              critical?: number
              high?: number
              medium?: number
              low?: number
            }
            values?: Record<string, string | number | boolean | Array<string>>
          }
          least: number
          most: number
          goodFrom: number
          judged: number
          average: number | null
          low: number
          critical: number
          noResult: number
          notFor: number
          problem: string | null
          spread: Array<number>
          costUsd: string
        }>
        mayStop: boolean
        mayChange: boolean
      }
      beside: {
        sample: {
          judged: number
          average: number | null
          days: number
          judges: Array<{
            judged: number
            average: number | null
            id: string
          }>
        }
        round: {
          judged: number
          average: number | null
          id: string
          name: string
          askedAt: string
          state: "working" | "done" | "stopped"
          pieces: number
          low: number
          spread: Array<number>
          costUsd: string
          judges: Array<{
            judged: number
            average: number | null
            id: string
          }>
          both: {
            pieces: number
            average: number | null
            other: number | null
          }
        } | null
      }
      money: {
        limit: string
        spentToday: string
        left: string
      }
      improve: {
        studio: {
          address: string
          runtime: string
        } | null
        whyNot: "none" | "not_taken" | "not_connected" | "not_allowed" | null
      }
    }
  }
  /** Gives a round of judging another name. `was`: the name that the caller has seen. When somebody else has changed it since, nothing is overwritten. */
  'quality_rounds.change': {
    params: {
      area: string
      round: string
    }
    query: undefined
    body: {
      name: string
      was: string
    }
    answer: {
      id: string
      name: string
      by: {
        id: string
        name: string | null
      }
      askedAt: string
      endedAt: string | null
      state: "working" | "done" | "stopped"
      isEnding: boolean
      problem: string | null
      nextAt: string | null
      chosen: {
        filter: Record<string, string> | null
        searched: boolean
        named: number | null
        most: number
        agents: Array<{
          package: string
          agent: string
        }> | null
      }
      found: number
      leftOut: {
        at_work?: number
        deleted?: number
        test?: number
        outside?: number
        no_agent?: number
        no_release?: number
      }
      runs: number
      pieces: number
      agents: Array<{
        package: string
        agent: string
        title: string | null
        pieces: number
      }>
      judged: number
      waits: number
      noResult: number
      leftOver: number
      gone: number
      average: number | null
      low: number
      critical: number
      spread: Array<number>
      expectedUsd: string | null
      costUsd: string
      leftMs: number | null
      judges: Array<{
        id: string
        title: string
        judge: {
          package?: string
          judge?: string
          ready?: string
          version?: number
          severity?: {
            critical?: number
            high?: number
            medium?: number
            low?: number
          }
          values?: Record<string, string | number | boolean | Array<string>>
        }
        least: number
        most: number
        goodFrom: number
        judged: number
        average: number | null
        low: number
        critical: number
        noResult: number
        notFor: number
        problem: string | null
        spread: Array<number>
        costUsd: string
      }>
      mayStop: boolean
      mayChange: boolean
    }
  }
  /** Deletes a round of judging with its marks and reasons. What is judged in this moment is thrown away. The runs stay as they are, and what it has cost stays counted. */
  'quality_rounds.delete': {
    params: {
      area: string
      round: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** The runs of one round of judging with what each judge said, the lowest first. `low`: only those that a judge did not find good. `judge`: only those that this one did not find good. `reason`: only those of one line of `quality_rounds.reasons`, or `others`. */
  'quality_rounds.runs': {
    params: {
      area: string
      round: string
    }
    query: {
      low?: "true" | "false"
      judge?: string
      reason?: string
      after?: string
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
        kind: "run" | "answer"
        version: string
        endedAt: string
        conversation: string | null
        message: number | null
        state: "waits" | "judged" | "none" | "left"
        problem: string | null
        score: number | null
        isLow: boolean
        severity: "critical" | "high" | "medium" | "low" | null
        judges: Array<{
          id: string
          title: string
          result: number | null
          least: number
          most: number
          goodFrom: number
          problem: string | null
          severity: "critical" | "high" | "medium" | "low" | null
          model: string | null
          reason: string | null
          pointsAt: {
            call?: number
            message?: number
            sentence?: number
            event?: number
            run?: string
          } | null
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
  /** Why marks of one round were low, the most first. Reasons that say the same in other words stand in one line. Whoever may not read what stands in a run sees only which judge it was, and what its result means. */
  'quality_rounds.reasons': {
    params: {
      area: string
      round: string
    }
    query: undefined
    body: undefined
    answer: {
      reasons: Array<{
        id: string
        judge: {
          id: string
          title: string
        }
        text: string | null
        means: string | null
        pieces: number
        lowest: number
        least: number
        most: number
        goodFrom: number
        severity: "critical" | "high" | "medium" | "low" | null
        runs: Array<{
          run: string
          caseKey: string
          subject: string | null
          isAnswer: boolean
          endedAt: string
        }>
      }>
      others: number
      isCut: boolean
    }
  }
  /** Ends a round of judging before all is judged. The marks that are there stay. Nothing happens when it is over already. */
  'quality_rounds.stop': {
    params: {
      area: string
      round: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      name: string
      by: {
        id: string
        name: string | null
      }
      askedAt: string
      endedAt: string | null
      state: "working" | "done" | "stopped"
      isEnding: boolean
      problem: string | null
      nextAt: string | null
      chosen: {
        filter: Record<string, string> | null
        searched: boolean
        named: number | null
        most: number
        agents: Array<{
          package: string
          agent: string
        }> | null
      }
      found: number
      leftOut: {
        at_work?: number
        deleted?: number
        test?: number
        outside?: number
        no_agent?: number
        no_release?: number
      }
      runs: number
      pieces: number
      agents: Array<{
        package: string
        agent: string
        title: string | null
        pieces: number
      }>
      judged: number
      waits: number
      noResult: number
      leftOver: number
      gone: number
      average: number | null
      low: number
      critical: number
      spread: Array<number>
      expectedUsd: string | null
      costUsd: string
      leftMs: number | null
      judges: Array<{
        id: string
        title: string
        judge: {
          package?: string
          judge?: string
          ready?: string
          version?: number
          severity?: {
            critical?: number
            high?: number
            medium?: number
            low?: number
          }
          values?: Record<string, string | number | boolean | Array<string>>
        }
        least: number
        most: number
        goodFrom: number
        judged: number
        average: number | null
        low: number
        critical: number
        noResult: number
        notFor: number
        problem: string | null
        spread: Array<number>
        costUsd: string
      }>
      mayStop: boolean
      mayChange: boolean
    }
  }
  /** What came of a round as a file with commas: a line for each piece of work and judge, the lowest first. A reason stands in it only where the caller may read it. That somebody has taken it out stands in the record of the area. */
  'quality_rounds.file': {
    params: {
      area: string
      round: string
    }
    query: {
      language?: "en" | "de"
      separator?: "comma" | "semicolon" | "semicolon_point"
    }
    body: undefined
    answer: unknown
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
        set: {
          id: string
          name: string
        } | null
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
      set: {
        id: string
        name: string
      } | null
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
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }>
            value: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }>
            plain?: string | number | boolean
          }>
          files: Array<{
            name: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }>
            text: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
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
                kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
              }>
              value: Array<{
                text: string
                kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
              }>
              plain?: string | number | boolean
            }>
            gave: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }> | null
            refused: string | null
          }>
          others: Array<{
            package: string
            kind: "workflow" | "agent"
            id: string
            takes: string | null
            asked: Array<{
              name: Array<{
                text: string
                kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
              }>
              value: Array<{
                text: string
                kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
              }>
              plain?: string | number | boolean
            }>
            gave: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }> | null
            refused: string | null
          }>
          documents: Array<{
            connection: string
            title: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }>
            text: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }>
          }>
          memory: Array<{
            agent: string
            title: string
            about: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }> | null
            text: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }>
          }>
          kept: Array<{
            name: string
            when: "before" | "after"
            value: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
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
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }> | null
            reason: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }> | null
          }>
          events: Array<{
            step: string
            title: string
            after: string | null
            isLate: boolean
            brings: Array<{
              name: Array<{
                text: string
                kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
              }>
              value: Array<{
                text: string
                kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
              }>
              plain?: string | number | boolean
            }>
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
                  kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
                }>
                value: Array<{
                  text: string
                  kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
                }>
                plain?: string | number | boolean
              }>
            }>
          }
          said: Array<Array<{
            text: string
            kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
          }>>
          replaced: Array<{
            kind: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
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
        notes: Array<"waited_for_event" | "no_known_end" | "file_without_text" | "long_file" | "not_kept" | "names_not_found">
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
  /** Of how many of these runs a test can be made, why not of the others, and how many each way of drawing them would take. Nothing is made. */
  'case_sets.look': {
    params: {
      area: string
    }
    query: undefined
    body: {
      filter?: Record<string, string>
      runs?: Array<string>
      round?: {
        id: string
        low?: boolean
        reason?: string
      }
      package?: string
    }
    answer: {
      caseTests: "on" | "off" | "no_studio"
      found: number
      able: number
      leftOut: {
        at_work?: number
        deleted?: number
        test?: number
        outside?: number
        conversation?: number
        asked?: number
        canceled?: number
        held?: number
        has_test?: number
        other_package?: number
        others_data?: number
        no_release?: number
      }
      package: string | null
      packages: Array<{
        package: string
        title: string | null
        able: number
      }>
      plans: {
        lot: number
        results: number
        reasons: number
        kinds: number
        marked: number
        corrected: number
      }
      most: number
      filter: Record<string, string> | null
      round: {
        id: string
        name: string
      } | null
    }
  }
  /** Makes tests of up to 500 runs in one go, with made-up data in the place of people: the same person has the same made-up name in all of them. It works in the background: ask `case_sets.get` until its state is not `making` any more. Nothing leaves the Runtime. */
  'case_sets.make': {
    params: {
      area: string
    }
    query: undefined
    body: {
      filter?: Record<string, string>
      runs?: Array<string>
      round?: {
        id: string
        low?: boolean
        reason?: string
      }
      package?: string
      id: string
      name: string
      plan?: "lot" | "results" | "reasons" | "kinds" | "marked" | "corrected"
      most?: number
    }
    answer: {
      id: string
      name: string
      package: string
      packageTitle: string | null
      made: {
        by: {
          id: string
          name: string | null
        }
        at: string
      }
      state: "making" | "draft" | "asked" | "agreed" | "sent"
      revision: number
      problem: string | null
      nextAt: string | null
      chosen: {
        filter: Record<string, string> | null
        searched: boolean
        named: number | null
        most: number
        round: {
          id: string
          name: string
          low: boolean
          byReason: boolean
        } | null
      }
      plan: "lot" | "results" | "reasons" | "kinds" | "marked" | "corrected"
      found: number
      able: number
      runs: number
      leftOut: {
        at_work?: number
        deleted?: number
        test?: number
        outside?: number
        conversation?: number
        asked?: number
        canceled?: number
        held?: number
        has_test?: number
        other_package?: number
        others_data?: number
        no_release?: number
      }
      read: number
      counts: {
        waits: number
        made: number
        double: number
        cannot: number
        left_out: number
      }
      says: {
        confirmed: number
        corrected: number
        wrong: number
        taken_back: number
        open: number
      }
      reasons: Record<string, number>
      moved: number | null
      replaced: Array<{
        kind: string
        values: number
        places: number
        made: Array<string>
      }>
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
      sentAt: string | null
      there: number
    }
  }
  /** The sets of tests that were made out of runs of this area, the newest first, 50 at a time: all, those with this in their name, those of a state, or those out of a round of judging. */
  'case_sets.list': {
    params: {
      area: string
    }
    query: {
      search?: string
      state?: "making" | "draft" | "asked" | "agreed" | "sent"
      round?: string
      before?: string
    }
    body: undefined
    answer: {
      timeZone: string
      caseTests: "on" | "off" | "no_studio"
      sets: Array<{
        id: string
        name: string
        package: string
        packageTitle: string | null
        made: {
          by: {
            id: string
            name: string | null
          }
          at: string
        }
        state: "making" | "draft" | "asked" | "agreed" | "sent"
        revision: number
        problem: string | null
        nextAt: string | null
        chosen: {
          filter: Record<string, string> | null
          searched: boolean
          named: number | null
          most: number
          round: {
            id: string
            name: string
            low: boolean
            byReason: boolean
          } | null
        }
        plan: "lot" | "results" | "reasons" | "kinds" | "marked" | "corrected"
        found: number
        able: number
        runs: number
        leftOut: {
          at_work?: number
          deleted?: number
          test?: number
          outside?: number
          conversation?: number
          asked?: number
          canceled?: number
          held?: number
          has_test?: number
          other_package?: number
          others_data?: number
          no_release?: number
        }
        read: number
        counts: {
          waits: number
          made: number
          double: number
          cannot: number
          left_out: number
        }
        says: {
          confirmed: number
          corrected: number
          wrong: number
          taken_back: number
          open: number
        }
        reasons: Record<string, number>
        moved: number | null
        replaced: Array<{
          kind: string
          values: number
          places: number
          made: Array<string>
        }>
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
        sentAt: string | null
        there: number
      }>
      next: string | null
    }
  }
  /** One set of tests out of runs: how far it is, what was replaced, what of the package its tests touch and what they do not, and what the caller may do with it. Before somebody asks for the second look, or agrees, they look at 10 of its tests. */
  'case_sets.get': {
    params: {
      area: string
      set: string
    }
    query: undefined
    body: undefined
    answer: {
      set: {
        id: string
        name: string
        package: string
        packageTitle: string | null
        made: {
          by: {
            id: string
            name: string | null
          }
          at: string
        }
        state: "making" | "draft" | "asked" | "agreed" | "sent"
        revision: number
        problem: string | null
        nextAt: string | null
        chosen: {
          filter: Record<string, string> | null
          searched: boolean
          named: number | null
          most: number
          round: {
            id: string
            name: string
            low: boolean
            byReason: boolean
          } | null
        }
        plan: "lot" | "results" | "reasons" | "kinds" | "marked" | "corrected"
        found: number
        able: number
        runs: number
        leftOut: {
          at_work?: number
          deleted?: number
          test?: number
          outside?: number
          conversation?: number
          asked?: number
          canceled?: number
          held?: number
          has_test?: number
          other_package?: number
          others_data?: number
          no_release?: number
        }
        read: number
        counts: {
          waits: number
          made: number
          double: number
          cannot: number
          left_out: number
        }
        says: {
          confirmed: number
          corrected: number
          wrong: number
          taken_back: number
          open: number
        }
        reasons: Record<string, number>
        moved: number | null
        replaced: Array<{
          kind: string
          values: number
          places: number
          made: Array<string>
        }>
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
        sentAt: string | null
        there: number
      }
      timeZone: string
      may: Array<"rename" | "change" | "agree" | "return" | "withdraw">
      look: {
        need: number
        done: number
        tests: Array<string>
        seen: Array<string>
      }
      covers: {
        rules: {
          all: number
          touched: number
          left: Array<{
            id: string
            title: string
          }>
        }
        tools: {
          all: number
          touched: number
          left: Array<{
            id: string
            title: string
          }>
        }
        results: {
          all: number
          touched: number
          left: Array<{
            id: string
            title: string
          }>
        }
      } | null
      why: {
        test: string
        text: string
      } | null
    }
  }
  /** Gives a set another name, as long as nobody was asked to look at it. `was`: the name that the caller has seen. When somebody else has changed it since, nothing is overwritten. */
  'case_sets.change': {
    params: {
      area: string
      set: string
    }
    query: undefined
    body: {
      name: string
      was: string
    }
    answer: {
      id: string
      name: string
      package: string
      packageTitle: string | null
      made: {
        by: {
          id: string
          name: string | null
        }
        at: string
      }
      state: "making" | "draft" | "asked" | "agreed" | "sent"
      revision: number
      problem: string | null
      nextAt: string | null
      chosen: {
        filter: Record<string, string> | null
        searched: boolean
        named: number | null
        most: number
        round: {
          id: string
          name: string
          low: boolean
          byReason: boolean
        } | null
      }
      plan: "lot" | "results" | "reasons" | "kinds" | "marked" | "corrected"
      found: number
      able: number
      runs: number
      leftOut: {
        at_work?: number
        deleted?: number
        test?: number
        outside?: number
        conversation?: number
        asked?: number
        canceled?: number
        held?: number
        has_test?: number
        other_package?: number
        others_data?: number
        no_release?: number
      }
      read: number
      counts: {
        waits: number
        made: number
        double: number
        cannot: number
        left_out: number
      }
      says: {
        confirmed: number
        corrected: number
        wrong: number
        taken_back: number
        open: number
      }
      reasons: Record<string, number>
      moved: number | null
      replaced: Array<{
        kind: string
        values: number
        places: number
        made: Array<string>
      }>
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
      sentAt: string | null
      there: number
    }
  }
  /** Deletes a set that Studio does not have yet, with its tests. The cases stay as they are. */
  'case_sets.delete': {
    params: {
      area: string
      set: string
    }
    query: {
      revision: number
    }
    body: undefined
    answer: null
  }
  /** The runs of a set in the order in which they were drawn, 50 at a time: which became a test, which is a double of another one, and why no test was made of the others. */
  'case_sets.runs': {
    params: {
      area: string
      set: string
    }
    query: {
      state?: "waits" | "made" | "double" | "cannot" | "left_out"
      says?: "confirmed" | "corrected" | "wrong" | "taken_back" | "open"
      after?: number
    }
    body: undefined
    answer: {
      runs: Array<{
        run: string
        caseKey: string
        subject: string | null
        state: "waits" | "made" | "double" | "cannot" | "left_out"
        reason: string | null
        test: string | null
        testState: "draft" | "asked" | "agreed" | "sent" | null
        sameAs: {
          run: string
          caseKey: string
          subject: string | null
        } | null
        says: "confirmed" | "corrected" | "wrong" | "taken_back" | "open" | null
        workflow: string | null
        workflowTitle: string | null
        version: string | null
        result: string | null
        notes: Array<"waited_for_event" | "no_known_end" | "file_without_text" | "long_file" | "not_kept" | "names_not_found">
        asks: boolean
        words: "shown" | "hidden" | "others_data"
      }>
      next: number | null
    }
  }
  /** One test of a set, with each made-up value marked. That the caller had it before them is written down: whoever asks for the second look, and whoever agrees, has looked at some of them. */
  'case_sets.open': {
    params: {
      area: string
      set: string
      test: string
    }
    query: undefined
    body: undefined
    answer: {
      row: {
        run: string
        caseKey: string
        subject: string | null
        state: "waits" | "made" | "double" | "cannot" | "left_out"
        reason: string | null
        test: string | null
        testState: "draft" | "asked" | "agreed" | "sent" | null
        sameAs: {
          run: string
          caseKey: string
          subject: string | null
        } | null
        says: "confirmed" | "corrected" | "wrong" | "taken_back" | "open" | null
        workflow: string | null
        workflowTitle: string | null
        version: string | null
        result: string | null
        notes: Array<"waited_for_event" | "no_known_end" | "file_without_text" | "long_file" | "not_kept" | "names_not_found">
        asks: boolean
        words: "shown" | "hidden" | "others_data"
      }
      timeZone: string
      revision: number
      may: Array<"rename" | "change" | "agree" | "return" | "withdraw">
      look: {
        need: number
        done: number
        tests: Array<string>
        seen: Array<string>
      }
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
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }>
            value: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }>
            plain?: string | number | boolean
          }>
          files: Array<{
            name: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }>
            text: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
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
                kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
              }>
              value: Array<{
                text: string
                kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
              }>
              plain?: string | number | boolean
            }>
            gave: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }> | null
            refused: string | null
          }>
          others: Array<{
            package: string
            kind: "workflow" | "agent"
            id: string
            takes: string | null
            asked: Array<{
              name: Array<{
                text: string
                kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
              }>
              value: Array<{
                text: string
                kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
              }>
              plain?: string | number | boolean
            }>
            gave: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }> | null
            refused: string | null
          }>
          documents: Array<{
            connection: string
            title: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }>
            text: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }>
          }>
          memory: Array<{
            agent: string
            title: string
            about: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }> | null
            text: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }>
          }>
          kept: Array<{
            name: string
            when: "before" | "after"
            value: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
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
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }> | null
            reason: Array<{
              text: string
              kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
            }> | null
          }>
          events: Array<{
            step: string
            title: string
            after: string | null
            isLate: boolean
            brings: Array<{
              name: Array<{
                text: string
                kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
              }>
              value: Array<{
                text: string
                kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
              }>
              plain?: string | number | boolean
            }>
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
                  kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
                }>
                value: Array<{
                  text: string
                  kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
                }>
                plain?: string | number | boolean
              }>
            }>
          }
          said: Array<Array<{
            text: string
            kind?: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
          }>>
          replaced: Array<{
            kind: "card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number" | "own" | "id" | "by_hand"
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
        asks: Array<{
          check: string
          reason: string | null
        }>
        why: string | null
        file: string | null
      } | null
    }
  }
  /** Replaces something that a person has found in a test by made-up data, in every place of every test of the set where it stands. */
  'case_sets.replace': {
    params: {
      area: string
      set: string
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
  /** Takes tests out of a set. They are deleted, and their runs can be tests of another set. */
  'case_sets.leave_out': {
    params: {
      area: string
      set: string
    }
    query: undefined
    body: {
      revision: number
      tests: Array<string>
    }
    answer: {
      revision: number
    }
  }
  /** Asks for the second look. Whoever asks has looked at 10 of the tests, or at all when there are fewer, and at each that a rule of the area names. */
  'case_sets.ask': {
    params: {
      area: string
      set: string
    }
    query: undefined
    body: {
      revision: number
    }
    answer: {
      revision: number
    }
  }
  /** Does not agree, and says why: the set is a draft again. `test`: the one at which it was seen. Whoever asked for the second look takes it back with it, and needs no reason. */
  'case_sets.return': {
    params: {
      area: string
      set: string
    }
    query: undefined
    body: {
      revision: number
      why?: string
      test?: string
    }
    answer: {
      revision: number
    }
  }
  /** The second yes, from somebody else than the one who asked, who has looked at 10 of the tests too. Now the set goes to Studio, and the record of each run keeps who gave its test out and every word of it. */
  'case_sets.agree': {
    params: {
      area: string
      set: string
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
        releasedBy: string | null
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
        releasedBy: string | null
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
      missingTools?: Array<{
        role: string
        agent: string
        connection: string
        model: string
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
        notAllowed?: Array<{
          id: string
          title: {
            en: string
            de: string
          }
        }>
        madeFor?: string
      }>
      missingAsks: {
        isOff: boolean
        kinds: Array<"amount" | "person" | "text">
        domains: Array<string>
        hasNoDomain: boolean
        designs: Array<string>
      } | null
      missingBases?: Array<{
        base: string
        connections: Array<string>
        why: "not_there" | "not_open" | "not_approved" | "not_for_them" | "takes_nothing" | "no_label"
        roles?: Array<string>
      }>
      missingPackages?: Array<{
        package: string
        range: string
        called?: {
          kind: "workflow" | "agent"
          id: string
        }
        why: "not_active" | "no_release" | "not_in_range" | "not_there" | "not_open" | "other_input" | "other_output" | "changes_something" | "circle" | "too_many_levels"
        message: string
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
      releasedBy: string | null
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
      missingTools?: Array<{
        role: string
        agent: string
        connection: string
        model: string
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
        notAllowed?: Array<{
          id: string
          title: {
            en: string
            de: string
          }
        }>
        madeFor?: string
      }>
      missingAsks: {
        isOff: boolean
        kinds: Array<"amount" | "person" | "text">
        domains: Array<string>
        hasNoDomain: boolean
        designs: Array<string>
      } | null
      missingBases?: Array<{
        base: string
        connections: Array<string>
        why: "not_there" | "not_open" | "not_approved" | "not_for_them" | "takes_nothing" | "no_label"
        roles?: Array<string>
      }>
      missingPackages?: Array<{
        package: string
        range: string
        called?: {
          kind: "workflow" | "agent"
          id: string
        }
        why: "not_active" | "no_release" | "not_in_range" | "not_there" | "not_open" | "other_input" | "other_output" | "changes_something" | "circle" | "too_many_levels"
        message: string
      }>
      usedBy: Array<{
        package: string
        range: string
      }>
      uses: Array<{
        package: string
        range: string
        version: string | null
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
  /** New runs of the package take this release from now on, and open runs stay with theirs. An older one is activated in the same way. `instead` is the id of the release that you saw as the active one, or null for none: when it is another one by now, nothing changes. One that uses packages without an active release is refused with `packages_later`, until `isConfirmed` says that they come later. So is one whose agent has tools and gets a model that calls none, as its maker says, with `missing_tools`. One that does not give other active packages what they expect is refused with `breaks_others`. */
  'releases.activate': {
    params: {
      area: string
      release: string
    }
    query: undefined
    body: {
      reason: string
      instead?: string | null
      isConfirmed?: boolean
    }
    answer: {
      release: {
        id: string
        package: string
        version: string
        digest: string
        signer: string
        signedAt: string
        releasedBy: string | null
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
        releasedBy: string | null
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
        designs: Array<string>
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
        notAllowed?: Array<{
          id: string
          title: {
            en: string
            de: string
          }
        }>
        madeFor?: string
      }>
      missingBases?: Array<{
        base: string
        connections: Array<string>
        why: "not_there" | "not_open" | "not_approved" | "not_for_them" | "takes_nothing" | "no_label"
        roles?: Array<string>
      }>
      missingPackages?: Array<{
        package: string
        range: string
        called?: {
          kind: "workflow" | "agent"
          id: string
        }
        why: "not_active" | "no_release" | "not_in_range" | "not_there" | "not_open" | "other_input" | "other_output" | "changes_something" | "circle" | "too_many_levels"
        message: string
      }>
      stay: Array<{
        package: string
        range: string
        version: string
      }>
      warnings: Array<{
        code: string
        message: string
      }>
    }
  }
  /** No new run takes this release. Its open runs go on to their end. When other active packages use it and would get none then, it is refused with `used_by_others` and their names, until `isConfirmed` says that it shall be so. */
  'releases.retire': {
    params: {
      area: string
      release: string
    }
    query: undefined
    body: {
      reason: string
      isConfirmed?: boolean
    }
    answer: {
      release: {
        id: string
        package: string
        version: string
        digest: string
        signer: string
        signedAt: string
        releasedBy: string | null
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
  /** What the rules for texts found in the last days, one line for each rule, 500 at most. `severity`: only what is as bad as one of these. `order`: the worst first, the last first, or what was found most often first. */
  'rule_finds.list': {
    params: {
      area: string
    }
    query: {
      days?: number
      severity?: string
      package?: string
      agent?: string
      order?: "worst" | "newest" | "most"
    }
    body: undefined
    answer: {
      from: string
      timeZone: string
      finds: Array<{
        what: "value" | "own" | "mark" | "topic" | "harm" | "rule" | "server"
        rule: string
        question: {
          names: {
            en: string
            de: string
          }
          sets: Array<string>
        } | null
        severity: "low" | "medium" | "high" | "critical"
        follows: "note" | "warn" | "ask" | "refuse"
        times: number
        runs: number
        notLetIn: number
        firstAt: string
        lastAt: string
        lastRun: string | null
      }>
      more: boolean
    }
  }
  /** How often the model of this area is right about each rule in words, and what the rules cost. `package`: about the rules that this package has beside those of the area. */
  'rule_measures.list': {
    params: {
      area: string
    }
    query: {
      package?: string
    }
    body: undefined
    answer: {
      model: string | null
      costOf1000: string | null
      isAway: boolean
      rules: Array<{
        rule: string
        texts: number
        measure: {
          of: number
          against: number
          right: number
          missed: number
          wrongAlarms: number
          notJudged: number
          rightPercent: number
          p95Ms: number
          costUsd: string
          verdict: "good" | "weak" | "few"
        } | null
        measuredAt: string | null
      }>
      goodEnough: {
        right: number
        wrongAlarms: number
        fewTexts: number
      }
    }
  }
  /** Lets the model of the area judge the next test texts of one rule, for some seconds, and says how far it is. Ask again until `measure.of` is `texts`. It costs what the calls of the model cost. */
  'rule_measures.go': {
    params: {
      area: string
    }
    query: undefined
    body: {
      rule: string
      package?: string
      again?: boolean
    }
    answer: {
      model: string | null
      costOf1000: string | null
      isAway: boolean
      rules: Array<{
        rule: string
        texts: number
        measure: {
          of: number
          against: number
          right: number
          missed: number
          wrongAlarms: number
          notJudged: number
          rightPercent: number
          p95Ms: number
          costUsd: string
          verdict: "good" | "weak" | "few"
        } | null
        measuredAt: string | null
      }>
      goodEnough: {
        right: number
        wrongAlarms: number
        fewTexts: number
      }
    }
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
        trouble: "program_missing" | "release_missing" | "no_worker" | "step_fails" | "step_is_slow"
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
  /** The computers on which the agents of a run work: what each one shows now, how long it has worked and what it has cost, and who works on it. For whoever sees the values of the run, and for whoever may take a computer over. Others who see the run get an empty list. */
  'runs.computers': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: undefined
    answer: {
      computers: Array<{
        step: string
        title: string
        sites: Array<string>
        state: "works" | "asks" | "taken" | "waits" | "over"
        acts: number
        times: number
        activeMs: number
        mostMs: number
        costUsd: string
        mostUsd: string | null
        startedAt: string
        endedAt: string | null
        takenBy: {
          id: string
          name: string | null
        } | null
        mayTake: boolean
        approval: string | null
        question: string | null
        questionFor: "sign_in" | "code" | null
        seen: {
          at: string
          address: string
          title: string
          picture: {
            digest: string
            bytes: number
            width: number
            height: number
            mark: {
              x: number
              y: number
              w: number
              h: number
            } | null
            covered: number
          } | null
          says: string | null
          focus: {
            name: string
            isField: boolean
            isSecret: boolean
          } | null
          tabs: number
          asks: {
            for: "send" | "buy" | "delete" | "terms"
            on: string
            fields: Array<{
              name: string
              value: string
            }>
            to: string | null
            says: Array<string>
          } | null
        } | null
      }>
    }
  }
  /** A picture of what a computer of the run has shown, as the record of the run names it. What the rules of the area hide is black in it, and so is every field for a password. For whoever may watch the computers of the run. */
  'runs.computer_picture': {
    params: {
      area: string
      run: string
      digest: string
    }
    query: undefined
    body: undefined
    answer: unknown
  }
  /** The caller works on the computer with their own hands, and its agent waits. For the people whom the step names in "ask". To take over twice is no error. Whoever does nothing for 30 minutes gives it back. */
  'runs.take_computer': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: {
      step: string
    }
    answer: null
  }
  /** The agent goes on from where the caller has left the computer. A question to sign in or to enter a code is answered with it. To give it back twice is no error. */
  'runs.give_computer_back': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: {
      step: string
    }
    answer: null
  }
  /** One act of the person who has taken the computer over: a press on a place of the picture, a text for the field that waits for one, a key or a turn of the wheel. Answers with what the page shows then. What is typed into a field for a password stands in no record. Whoever has started the run cannot send, buy, delete or accept anything there: that needs somebody else. With the header Idempotency-Key the same request twice is done once. */
  'runs.use_computer': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: {
      step: string
      act: {
        do: "point"
        x: number
        y: number
      } | {
        do: "type"
        text: string
      } | {
        do: "key"
        name: "Enter" | "Tab" | "Shift+Tab" | "Escape" | "Backspace" | "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "PageUp" | "PageDown" | "Space"
      } | {
        do: "scroll"
        down: number
      }
    }
    answer: {
      seen: {
        at: string
        address: string
        title: string
        picture: {
          digest: string
          bytes: number
          width: number
          height: number
          mark: {
            x: number
            y: number
            w: number
            h: number
          } | null
          covered: number
        } | null
        says: string | null
        focus: {
          name: string
          isField: boolean
          isSecret: boolean
        } | null
        tabs: number
        asks: {
          for: "send" | "buy" | "delete" | "terms"
          on: string
          fields: Array<{
            name: string
            value: string
          }>
          to: string | null
          says: Array<string>
        } | null
      } | null
    }
  }
  /** The workbenches on which the agents of a run work: what is at work on each one now, how long it has worked and what it has cost, what it may reach, and who works on it. For whoever sees the values of the run, and for whoever may take a workbench over. */
  'runs.workbenches': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: undefined
    answer: {
      workbenches: Array<{
        step: string
        title: string
        image: "general" | "python" | "node" | "java"
        state: "works" | "asks" | "taken" | "waits" | "over"
        sites: Array<string>
        packages: Array<{
          from: "npm" | "pypi" | "maven"
          names: Array<string>
        }>
        allowed: Array<{
          from: "npm" | "pypi" | "maven"
          name: string
        }>
        refused: number
        times: number
        acts: number
        commands: number
        mostCommands: number
        activeMs: number
        mostMs: number
        costUsd: string
        mostUsd: string | null
        processors: number
        memory: number | null
        memoryMb: number
        bytes: number
        entries: number
        diskMb: number
        startedAt: string
        endedAt: string | null
        keepUntil: string | null
        keepMs: number
        isFolderGone: boolean
        takenBy: {
          id: string
          name: string | null
        } | null
        mayTake: boolean
        mayDecide: boolean
        approval: string | null
        asksFor: "package" | "action" | null
        running: Array<{
          number: number | null
          command: string
          folder: string | null
          by: {
            id: string
            name: string | null
          } | null
          isInBackground: boolean
          since: string
          output: string
          outputBytes: number
        }>
        repositories: Array<{
          connection: string
          repository: string
          folder: string
          state: "waiting" | "unchanged" | "changed" | "pushed" | "open" | "failed"
          checks: "not_asked" | "none" | "running" | "green" | "red" | "not_answered"
          branch: string | null
          into: string | null
          pullRequest: string | null
          address: string | null
          tries: number
          mostTries: number
          waitsSince: string | null
          why: string | null
        }>
        files: Array<{
          id: string
          name: string
          size: number
        }>
      }>
    }
  }
  /** What was done on a workbench of the run, the newest first: each command with the end of its output, what it reached and loaded and what was refused, and each file that was read or written. For whoever may watch the workbench. */
  'runs.workbench_acts': {
    params: {
      area: string
      run: string
    }
    query: {
      step: string
      before?: number
      limit?: number
    }
    body: undefined
    answer: {
      acts: Array<{
        number: number
        act: number
        at: string
        by: {
          id: string
          name: string | null
        } | null
        does: "run" | "start" | "look_at" | "stop" | "read" | "write" | "change" | "list" | "find" | "bring_in" | "hand_out" | "ask_for_package" | "fetch_repository" | "prepare_push" | "read_checks"
        on: string | null
        folder: string | null
        end: "done" | "failed" | "runs" | "stopped" | "refused" | "gone" | "asks"
        code: number | null
        says: string | null
        output: string | null
        outputBytes: number
        reached: Array<string>
        refused: Array<{
          what: string
          why: string
        }>
        packages: Array<{
          from: "npm" | "pypi" | "maven"
          name: string
          version: string
          because: "listed" | "needed" | "open"
        }>
        files: Array<string>
        approval: string | null
        ms: number
        isLeftOut: boolean
      }>
      hasMore: boolean
    }
  }
  /** What lies in the folder of a workbench, as it was after the last command. Until the time is over that the package names, also after the step. For whoever may watch the workbench. */
  'runs.workbench_folder': {
    params: {
      area: string
      run: string
    }
    query: {
      step: string
    }
    body: undefined
    answer: {
      entries: Array<{
        path: string
        kind: "file" | "folder" | "link"
        size: number | null
        changedAt: string | null
        to: string | null
      }>
      isCut: boolean
    }
  }
  /** One file of that folder. What the rules of the area hide stands in it as a sign, and a file that they let nobody have is refused. */
  'runs.workbench_file': {
    params: {
      area: string
      run: string
    }
    query: {
      step: string
      path: string
    }
    body: undefined
    answer: unknown
  }
  /** The caller works on the workbench with their own hands, and its agent waits after the command that is at work now. For the people whom the package names in "ask", and for operators. To take over twice is no error. Whoever does nothing for 30 minutes gives it back. */
  'runs.take_workbench': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: {
      step: string
    }
    answer: null
  }
  /** The agent goes on in the folder as the caller has left it. A command of the caller that is still at work is ended. To give it back twice is no error. */
  'runs.give_workbench_back': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: {
      step: string
    }
    answer: null
  }
  /** A command of the person who has taken the workbench over, or the end of the one that is at work. It has the same limits and the same way out as those of the agent. The answer comes after a second at most, and `runs.workbenches` shows how the command goes on. */
  'runs.use_workbench': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: {
      step: string
      act: {
        do: "run"
        command: string
      } | {
        do: "stop"
      }
    }
    answer: null
  }
  /** Says something to the planner of a step that plans its own work. No other worker begins, the ones at work go on, and then the planner reads it and looks at its plan once more. The name and the words stand in the record of the run. With the header Idempotency-Key the same request twice is written once. */
  'runs.tell_plan': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: {
      step: string
      words: string
    }
    answer: null
  }
  /** Stops one worker of a step that plans its own work. It begins nothing more, what it has asked people for is withdrawn, and the others go on. The planner hears that this part is missing. To stop a worker twice is no error. */
  'runs.stop_worker': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: {
      step: string
    }
    answer: null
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
        reason: "run_open" | "repeat_open" | "not_repeatable" | "done_anew" | "begins_unknown" | "data_deleted" | "results_left" | "release_retired" | "release_revoked" | "release_unusable" | "steps_differ" | "input_differs" | "in_their_name" | "release_changed" | "no_values" | "input_wrong" | "content_refused" | "other_input" | "budget_over" | "runtime_full" | "no_such_run" | "no_such_step"
        message: string
        runId?: string
        step?: string
      } | null
      releases: Array<{
        digest: string
        version: string
        isSame: boolean
        whyNot: {
          reason: "run_open" | "repeat_open" | "not_repeatable" | "done_anew" | "begins_unknown" | "data_deleted" | "results_left" | "release_retired" | "release_revoked" | "release_unusable" | "steps_differ" | "input_differs" | "in_their_name" | "release_changed" | "no_values" | "input_wrong" | "content_refused" | "other_input" | "budget_over" | "runtime_full" | "no_such_run" | "no_such_step"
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
        per: "hour" | "day" | "week" | "month" | "any_60_minutes" | "any_24_hours" | "any_7_days"
        until: string
        isHeld: boolean
        isClosed?: true
        isCall?: true
        isSlow?: true
        share?: "full" | "grows"
        says?: string
        own?: {
          what: "tokens" | "runs"
          limit: number
          left: number
        }
        seconds?: number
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
  /** The tries to which this run belongs, when its start says that a run that fails is tried again as a whole: each with its time and why it failed, and when the next one begins. */
  'runs.tries': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: undefined
    answer: {
      series: {
        id: string
        plannedAt: string
        state: "runs" | "waits" | "done" | "over" | "asks" | "stopped"
        why: "last" | "too_late" | "refused" | "other_failure" | "release_gone" | "starter_gone" | "input_gone" | "budget_over" | "changed" | "unknown" | "canceled" | "by_person" | "by_hand" | null
        times: number
        begins: "unchanged" | "from_start" | "from_failed_step"
        notAfter: string | null
        tries: Array<{
          number: number
          runId: string
          plannedAt: string
          startedAt: string | null
          endedAt: string | null
          state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
          how: "clock" | "now" | "by_hand"
          by: {
            id: string
            name: string | null
          } | null
          failed: {
            as: "away" | "time_up" | "refused" | "unknown" | "other" | "canceled"
            code: string | null
            step: string | null
            stepTitle: string | null
            system: string | null
          } | null
        }>
        next: {
          number: number
          at: string
        } | null
        then: Array<string>
        outside: {
          done: number
          unknown: number
        } | null
        by: {
          id: string
          name: string | null
        } | null
      } | null
      mayAct: boolean
    }
  }
  /** The next try of this run begins now and not at its time. Everything that is looked at before a try is looked at here too: a stop, whether something was changed outside, and the budgets. */
  'runs.try_now': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: undefined
    answer: {
      runId: string
    }
  }
  /** This run is not tried again any more. One that is at work now goes on until it is over: runs.cancel ends it. The next start of a schedule comes at its time. */
  'runs.stop_tries': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: {
      reason: string
    }
    answer: {
      series: {
        id: string
        plannedAt: string
        state: "runs" | "waits" | "done" | "over" | "asks" | "stopped"
        why: "last" | "too_late" | "refused" | "other_failure" | "release_gone" | "starter_gone" | "input_gone" | "budget_over" | "changed" | "unknown" | "canceled" | "by_person" | "by_hand" | null
        times: number
        begins: "unchanged" | "from_start" | "from_failed_step"
        notAfter: string | null
        tries: Array<{
          number: number
          runId: string
          plannedAt: string
          startedAt: string | null
          endedAt: string | null
          state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
          how: "clock" | "now" | "by_hand"
          by: {
            id: string
            name: string | null
          } | null
          failed: {
            as: "away" | "time_up" | "refused" | "unknown" | "other" | "canceled"
            code: string | null
            step: string | null
            stepTitle: string | null
            system: string | null
          } | null
        }>
        next: {
          number: number
          at: string
        } | null
        then: Array<string>
        outside: {
          done: number
          unknown: number
        } | null
        by: {
          id: string
          name: string | null
        } | null
      }
    }
  }
  /** What somebody has to repair in this area beside its runs, the newest first, 100 at most. `severity`: only those as bad as one of these. `order=worst`: the worst first, and those of which nobody has said how bad they are last. */
  'troubles.list': {
    params: {
      area: string
    }
    query: {
      withNoted?: "true" | "false"
      severity?: string
      order?: "newest" | "worst"
    }
    body: undefined
    answer: {
      troubles: Array<{
        id: string
        code: string
        about: Record<string, string>
        message: string
        severity: "low" | "medium" | "high" | "critical" | null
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
  /** Stops a run, an agent, a workflow, the runs of a release, a tool, a connection, a model or the area, from this moment on. "pause" lets nothing new begin; "end" cancels the runs too. A name that nothing in the area has now is taken all the same, and the answer says so. */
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
      covered: boolean | null
      message: string | null
      didYouMean: {
        covers: "run" | "agent" | "workflow" | "release" | "tool" | "connection" | "model" | "area"
        id: string
      } | null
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
  /** In a Runtime that Nexgile runs for its customer: who of its support asks to look inside, who may at the moment, and who could within the last 30 days. The newest first. Every other Runtime has nothing here. */
  'help_doors.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      doors: Array<{
        id: string
        person: string
        reason: string
        askedBy: string | null
        askedAt: string
        hours: number
        withTexts: boolean
        areas: Array<string>
        state: "asked" | "open" | "ended"
        openedAt: string | null
        until: string | null
        endedAt: string | null
        endedWhy: "administrator" | "refused" | "time" | "outside" | null
        isYes: boolean
        looks: number
        lookedAt: string | null
      }>
    }
  }
  /** What the support looked at in this area through this door, the newest first, as the record of the area has it. Each look stands there before its answer goes out. */
  'help_doors.looks': {
    params: {
      area: string
      door: string
    }
    query: {
      before?: number
      limit?: number
    }
    body: undefined
    answer: {
      looks: Array<{
        number: number
        at: string
        what: "numbers" | "log" | "runs" | "run" | "conversations" | "conversation"
        about: string | null
      }>
      next: number | null
    }
  }
  /** Lets this one person of the support in, for the hours that the Owner asked for. It counts for this area alone. The door closes by itself. */
  'help_doors.open': {
    params: {
      area: string
      door: string
    }
    query: undefined
    body: undefined
    answer: {
      door: {
        id: string
        person: string
        reason: string
        askedBy: string | null
        askedAt: string
        hours: number
        withTexts: boolean
        areas: Array<string>
        state: "asked" | "open" | "ended"
        openedAt: string | null
        until: string | null
        endedAt: string | null
        endedWhy: "administrator" | "refused" | "time" | "outside" | null
        isYes: boolean
        looks: number
        lookedAt: string | null
      }
    }
  }
  /** Refuses a door that somebody asked for, or closes one that is open, at once and for every area. It never opens again. */
  'help_doors.close': {
    params: {
      area: string
      door: string
    }
    query: undefined
    body: undefined
    answer: {
      door: {
        id: string
        person: string
        reason: string
        askedBy: string | null
        askedAt: string
        hours: number
        withTexts: boolean
        areas: Array<string>
        state: "asked" | "open" | "ended"
        openedAt: string | null
        until: string | null
        endedAt: string | null
        endedWhy: "administrator" | "refused" | "time" | "outside" | null
        isYes: boolean
        looks: number
        lookedAt: string | null
      }
    }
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
      since: {
        count: number
        actions: Array<{
          at: string
          action: string
          about: Array<string>
          key: string | null
          runId: string
          isSure: boolean
        }>
      } | null
      timeZone: string
      isLook: boolean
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
          notFrom: Array<"google-gemini" | "deepseek" | "groq" | "hugging-face" | "nvidia-nim" | "xai" | "openai" | "mistral" | "cohere" | "openrouter" | "together" | "anthropic" | "azure" | "amazon-bedrock" | "google-vertex">
          notIn: Array<"eu" | "us" | "canada" | "china" | "others" | "unknown">
        } | null
        memory: {
          services: Array<{
            id: string
            title: string
          }>
        } | null
      } | null
      notHeld: Array<{
        what: string
        why: "not_known" | "no_server" | "no_places" | "no_judge" | "no_part"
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
          notFrom: Array<"google-gemini" | "deepseek" | "groq" | "hugging-face" | "nvidia-nim" | "xai" | "openai" | "mistral" | "cohere" | "openrouter" | "together" | "anthropic" | "azure" | "amazon-bedrock" | "google-vertex">
          notIn: Array<"eu" | "us" | "canada" | "china" | "others" | "unknown">
        } | null
        memory: {
          services: Array<{
            id: string
            title: string
          }>
        } | null
      } | null
      notHeld: Array<{
        what: string
        why: "not_known" | "no_server" | "no_places" | "no_judge" | "no_part"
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
          notFrom: Array<"google-gemini" | "deepseek" | "groq" | "hugging-face" | "nvidia-nim" | "xai" | "openai" | "mistral" | "cohere" | "openrouter" | "together" | "anthropic" | "azure" | "amazon-bedrock" | "google-vertex">
          notIn: Array<"eu" | "us" | "canada" | "china" | "others" | "unknown">
        } | null
        memory: {
          services: Array<{
            id: string
            title: string
          }>
        } | null
      } | null
      notHeld: Array<{
        what: string
        why: "not_known" | "no_server" | "no_places" | "no_judge" | "no_part"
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
  /** How often the record of the area shows each kind of thing that proves a rule of a standard, in a time of at most 400 days, and how many of them were not as the rule says. A day that is over keeps its numbers, also when its runs are deleted. */
  'evidence.get': {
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
      from: string
      to: string
      today: string
      counts: Array<{
        kind: "runs" | "approvals" | "answers" | "decisions" | "stops" | "texts" | "faults" | "releases" | "roles" | "deleted" | "requests" | "settings" | "keys" | "lists" | "sign_ins"
        count: number
        exceptions: number | null
      }>
    }
  }
  /** What was not as a rule of a standard says, the newest first, each with its run and its entry in the record. */
  'evidence.exceptions': {
    params: {
      area: string
    }
    query: {
      from?: string
      to?: string
      kind?: "texts" | "approvals" | "faults" | "releases" | "settings" | "lists" | "sign_ins"
      before?: string
      limit?: number
    }
    body: undefined
    answer: {
      exceptions: Array<{
        kind: "texts" | "approvals" | "faults" | "releases" | "settings" | "lists" | "sign_ins"
        at: string
        run: {
          id: string
          caseKey: string
          subject: string | null
        } | null
        number: number | null
        about: string
      }>
      next: string | null
    }
  }
  /** Who changed a setting, a key, a password, a role or a release in a time, when and why, the newest first. Names alone, never a value. */
  'evidence.changes': {
    params: {
      area: string
    }
    query: {
      from?: string
      to?: string
      group?: "settings" | "keys" | "roles" | "releases" | "help"
      before?: string
      limit?: number
    }
    body: undefined
    answer: {
      changes: Array<{
        number: number
        at: string
        kind: "setting" | "settings_file" | "rules" | "rules_ended" | "role_given" | "role_taken" | "key_made" | "key_ended" | "secret_given" | "secret_removed" | "old_secret_ended" | "encryption_key" | "release" | "help_opened" | "help_refused" | "help_ended" | "help_looked"
        by: {
          kind: "person" | "access_key" | "studio" | "server" | "program"
          name: string | null
        }
        about: string | null
        more: string | null
        reason: string | null
      }>
      next: string | null
    }
  }
  /** The same as files for an auditor, in one archive: the counts, the exceptions with links to their runs, who changed what, who had which role, the access keys, each day, and the digest of each file. No text of a case and no secret is in them. */
  'evidence.files': {
    params: {
      area: string
    }
    query: {
      from?: string
      to?: string
      language?: "en" | "de"
      separator?: "comma" | "semicolon" | "semicolon_point"
    }
    body: undefined
    answer: unknown
  }
  /** What people have asked about their own data, what is due first in front, or of those that are over what was done last, 50 at a time. */
  'person_requests.list': {
    params: {
      area: string
    }
    query: {
      state?: "open" | "over"
      what?: "know" | "copy" | "correct" | "delete" | "limit" | "no_sale" | "no_automation" | "explain"
      search?: string
      after?: string
    }
    body: undefined
    answer: {
      requests: Array<{
        number: number
        what: "know" | "copy" | "correct" | "delete" | "limit" | "no_sale" | "no_automation" | "explain"
        laws: Array<"gdpr" | "ccpa" | "pdpa-sg" | "privacy-au" | "hipaa">
        came: string
        by: "letter" | "email" | "phone" | "page" | "in_person" | "agent"
        who: {
          name: string
          contact: string | null
          texts: Array<string>
        } | null
        due: string
        send: string
        heard: string | null
        latest: string | null
        dues: Array<{
          law: "gdpr" | "ccpa" | "pdpa-sg" | "privacy-au" | "hipaa" | null
          place: string | null
          due: string
          more: string | null
        }>
        wasDue: string | null
        isLate: boolean
        needsProof: boolean
        proof: {
          how: "signed_in" | "known_contact" | "paper" | "in_person" | "agent_paper"
          at: string
        } | null
        state: "open" | "answered" | "over"
        work: "look" | "delete" | null
        after: string | null
        answer: "done" | "partly" | "refused" | null
        why: "law_keeps" | "legal_case" | "not_proven" | "nothing_here" | "others_rights" | "too_much" | "other" | null
        words: string | null
        answered: string | null
        done: string | null
        version: number
        notedBy: {
          id: string
          name: string | null
        }
        notedAt: string
      }>
      next: string | null
      counts: {
        open: number
        late: number
        over: number
      }
      laws: Array<"gdpr" | "ccpa" | "pdpa-sg" | "privacy-au" | "hipaa">
      today: string
    }
  }
  /** Notes that a person has asked something about their data. The record gets the day, the kind and the laws, and no name. The same `key` twice is one request. */
  'person_requests.add': {
    params: {
      area: string
    }
    query: undefined
    body: {
      key: string
      what: "know" | "copy" | "correct" | "delete" | "limit" | "no_sale" | "no_automation" | "explain"
      laws: Array<"gdpr" | "ccpa" | "pdpa-sg" | "privacy-au" | "hipaa">
      came: string
      by: "letter" | "email" | "phone" | "page" | "in_person" | "agent"
      name: string
      contact: string | null
      texts: Array<string>
    }
    answer: {
      number: number
    }
  }
  /** By when such a request has to be answered, before somebody notes it: what each of these laws says, counted from the day it came. */
  'person_requests.days': {
    params: {
      area: string
    }
    query: {
      what: "know" | "copy" | "correct" | "delete" | "limit" | "no_sale" | "no_automation" | "explain"
      laws?: string
      came: string
    }
    body: undefined
    answer: {
      due: string
      send: string
      heard: string | null
      latest: string | null
      dues: Array<{
        law: "gdpr" | "ccpa" | "pdpa-sg" | "privacy-au" | "hipaa" | null
        place: string | null
        due: string
        more: string | null
      }>
      needsProof: boolean
    }
  }
  /** One request, with how far each place is in which something of the person can be, and how much was found there. */
  'person_requests.get': {
    params: {
      area: string
      request: number
    }
    query: undefined
    body: undefined
    answer: {
      number: number
      what: "know" | "copy" | "correct" | "delete" | "limit" | "no_sale" | "no_automation" | "explain"
      laws: Array<"gdpr" | "ccpa" | "pdpa-sg" | "privacy-au" | "hipaa">
      came: string
      by: "letter" | "email" | "phone" | "page" | "in_person" | "agent"
      who: {
        name: string
        contact: string | null
        texts: Array<string>
      } | null
      due: string
      send: string
      heard: string | null
      latest: string | null
      dues: Array<{
        law: "gdpr" | "ccpa" | "pdpa-sg" | "privacy-au" | "hipaa" | null
        place: string | null
        due: string
        more: string | null
      }>
      wasDue: string | null
      isLate: boolean
      needsProof: boolean
      proof: {
        how: "signed_in" | "known_contact" | "paper" | "in_person" | "agent_paper"
        at: string
      } | null
      state: "open" | "answered" | "over"
      work: "look" | "delete" | null
      after: string | null
      answer: "done" | "partly" | "refused" | null
      why: "law_keeps" | "legal_case" | "not_proven" | "nothing_here" | "others_rights" | "too_much" | "other" | null
      words: string | null
      answered: string | null
      done: string | null
      version: number
      notedBy: {
        id: string
        name: string | null
      }
      notedAt: string
      places: {
        looked: Array<{
          place: "cases" | "memory" | "kept" | "bases" | "channels"
          state: "waits" | "looks" | "looked" | "failed"
          at: string | null
          seen: number | null
          of: number | null
          notRead: number
          found: {
            found: number
            delete: number
            gone: number
            right: number
            stays: number
            not_them: number
          }
        }>
        byHand: Array<{
          place: string
          state: "open" | "done" | "nothing" | "kept"
          by: {
            id: string
            name: string | null
          } | null
          at: string | null
        }>
        events: number | null
        accounts: number | null
      } | null
      mayChange: boolean
    }
  }
  /** What was found of the person, 100 at a time, by its place. */
  'person_requests.finds': {
    params: {
      area: string
      request: number
    }
    query: {
      place?: "cases" | "memory" | "kept" | "bases" | "channels"
      state?: "found" | "delete" | "gone" | "right" | "stays" | "not_them"
      after?: string
    }
    body: undefined
    answer: {
      finds: Array<{
        place: "cases" | "memory" | "kept" | "bases" | "channels"
        id: string
        what: {
          kind: "case" | "memory" | "proposal" | "kept" | "entry" | "document" | "question" | "channel"
          name: string | null
          package: string | null
          of: string | null
          id: string | null
          at: string | null
          isOpen: boolean
          isAbout: boolean
          where: Array<string>
        } | null
        owner: string | null
        state: "found" | "delete" | "gone" | "right" | "stays" | "not_them"
        why: "open" | "held" | "away" | "outside" | "record" | null
        tries: number
        by: {
          id: string
          name: string | null
        } | null
        changedAt: string
      }>
      next: string | null
    }
  }
  /** Somebody stands up for it that it is this person who asks. From then on the program looks where something of them is. `error.reason` says why it was refused, such as `changed`: somebody else was faster. */
  'person_requests.prove': {
    params: {
      area: string
      request: number
    }
    query: undefined
    body: {
      version: number
      how: "signed_in" | "known_contact" | "paper" | "in_person" | "agent_paper"
    }
    answer: null
  }
  /** Looks through every place once more, also for other texts. What somebody has decided stays. `error.reason` says why it was refused, such as `changed`: somebody else was faster. */
  'person_requests.look': {
    params: {
      area: string
      request: number
    }
    query: undefined
    body: {
      version: number
      texts: Array<string> | null
    }
    answer: null
  }
  /** Says what becomes of what was found: `delete`, `right` (it was corrected), `stays`, `not_them` (it is of somebody else), or `found` to take a decision back. What is deleted cannot come back. `error.reason` says why it was refused, such as `changed`: somebody else was faster. */
  'person_requests.decide': {
    params: {
      area: string
      request: number
    }
    query: undefined
    body: {
      version: number
      place: "cases" | "memory" | "kept" | "bases" | "channels"
      ids: Array<string> | null
      as: "delete" | "right" | "stays" | "not_them" | "found"
    }
    answer: {
      decided: number
      left: number
    }
  }
  /** What a person has found, or done, in a place in which the program cannot look. `error.reason` says why it was refused, such as `changed`: somebody else was faster. */
  'person_requests.place': {
    params: {
      area: string
      request: number
    }
    query: undefined
    body: {
      version: number
      place: string
      state: "open" | "done" | "nothing" | "kept"
    }
    answer: null
  }
  /** Takes the longer time that the laws allow once: the person has to hear in the first time why. `error.reason` says why it was refused, such as `changed`: somebody else was faster. */
  'person_requests.longer': {
    params: {
      area: string
      request: number
    }
    query: undefined
    body: {
      version: number
    }
    answer: null
  }
  /** The person has got their answer. "done" is refused as long as a place was not looked through, or something is undecided or not deleted. What waits is still deleted, and the request is over after it. `error.reason` says why it was refused, such as `changed`: somebody else was faster. */
  'person_requests.answer': {
    params: {
      area: string
      request: number
    }
    query: undefined
    body: {
      version: number
      answer: "done" | "partly" | "refused"
      why: "law_keeps" | "legal_case" | "not_proven" | "nothing_here" | "others_rights" | "too_much" | "other" | null
      words: string | null
    }
    answer: {
      isOver: boolean
    }
  }
  /** Everything that was found of the person, one JSON object on each line, without what somebody has called the data of another person. Read it before it goes out: a case can hold something of others, too. */
  'person_requests.copy': {
    params: {
      area: string
      request: number
    }
    query: undefined
    body: undefined
    answer: unknown
  }
  /** With whom in Studio this Runtime is connected, which keys of releases count here, and which of them wait for a second person. It is there when the settings file says `studio.onPages: true`. */
  'studio.page': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      address: string
      connection: {
        name: string
        organization: string
        connectedAt: string
        connectedBy: string
        heardAt: string | null
        refused: string | null
        clockBehindMs: number
      } | null
      keys: Array<{
        id: string
        name: string
        state: "active" | "revoked" | "ended"
        from: "file" | "page"
        until: string | null
        asked: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        agreed: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        takenBack: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        active: Array<{
          area: {
            id: string
            name: string
          }
          package: string
          version: string
          openRuns: number
        }>
      }>
      offered: Array<{
        id: string
        name: string
        publicKey: string
        replacedAt: string | null
      }>
      requests: Array<{
        request: number
        id: string
        name: string
        publicKey: string
        by: {
          id: string
          name: string | null
          at: string
          reason: string
        }
        until: string
      }>
      mayDecide: boolean
    }
  }
  /** Connects this Runtime with the organisation in Studio that made the code, as the command `studio pair` does: only for an administrator of every area. A code works once, and for 15 minutes. `error.reason`: `code_invalid`, `there_is_one`, `studio_off`, `refused`, `studio_away` (the code was not used up) or `answer_lost` (it may have been). */
  'studio.connect': {
    params: {
      area: string
    }
    query: undefined
    body: {
      code: string
    }
    answer: {
      address: string
      connection: {
        name: string
        organization: string
        connectedAt: string
        connectedBy: string
        heardAt: string | null
        refused: string | null
        clockBehindMs: number
      } | null
      keys: Array<{
        id: string
        name: string
        state: "active" | "revoked" | "ended"
        from: "file" | "page"
        until: string | null
        asked: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        agreed: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        takenBack: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        active: Array<{
          area: {
            id: string
            name: string
          }
          package: string
          version: string
          openRuns: number
        }>
      }>
      offered: Array<{
        id: string
        name: string
        publicKey: string
        replacedAt: string | null
      }>
      requests: Array<{
        request: number
        id: string
        name: string
        publicKey: string
        by: {
          id: string
          name: string | null
          at: string
          reason: string
        }
        until: string
      }>
      mayDecide: boolean
    }
  }
  /** Forgets the connection with Studio, as the command `studio leave` does: only for an administrator of every area. What is installed goes on, and the keys that count here stay as they are. The Runtime is removed in Studio too, by somebody there. */
  'studio.leave': {
    params: {
      area: string
    }
    query: undefined
    body: {
      reason: string
    }
    answer: {
      address: string
      connection: {
        name: string
        organization: string
        connectedAt: string
        connectedBy: string
        heardAt: string | null
        refused: string | null
        clockBehindMs: number
      } | null
      keys: Array<{
        id: string
        name: string
        state: "active" | "revoked" | "ended"
        from: "file" | "page"
        until: string | null
        asked: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        agreed: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        takenBack: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        active: Array<{
          area: {
            id: string
            name: string
          }
          package: string
          version: string
          openRuns: number
        }>
      }>
      offered: Array<{
        id: string
        name: string
        publicKey: string
        replacedAt: string | null
      }>
      requests: Array<{
        request: number
        id: string
        name: string
        publicKey: string
        by: {
          id: string
          name: string | null
          at: string
          reason: string
        }
        until: string
      }>
      mayDecide: boolean
    }
  }
  /** Asks that releases with this key may be installed in every area of this Runtime. Nothing changes before another administrator of every area agrees, within 7 days. `error.reason`: `not_a_key`, `private_key`, `in_file`, `trusted`, `asked_before` or `name_taken`. */
  'studio.ask_key': {
    params: {
      area: string
    }
    query: undefined
    body: {
      name: string
      publicKey: string
      reason: string
    }
    answer: {
      address: string
      connection: {
        name: string
        organization: string
        connectedAt: string
        connectedBy: string
        heardAt: string | null
        refused: string | null
        clockBehindMs: number
      } | null
      keys: Array<{
        id: string
        name: string
        state: "active" | "revoked" | "ended"
        from: "file" | "page"
        until: string | null
        asked: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        agreed: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        takenBack: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        active: Array<{
          area: {
            id: string
            name: string
          }
          package: string
          version: string
          openRuns: number
        }>
      }>
      offered: Array<{
        id: string
        name: string
        publicKey: string
        replacedAt: string | null
      }>
      requests: Array<{
        request: number
        id: string
        name: string
        publicKey: string
        by: {
          id: string
          name: string | null
          at: string
          reason: string
        }
        until: string
      }>
      mayDecide: boolean
    }
  }
  /** The second yes, from another administrator of every area than the one who asked. From now on releases with this key can be installed, in every running copy of the Runtime within seconds. `error.reason`: `gone`, `too_old`, `own`, `in_file` or `name_taken`. */
  'studio.agree_key': {
    params: {
      area: string
      request: number
    }
    query: undefined
    body: {
      reason: string
    }
    answer: {
      address: string
      connection: {
        name: string
        organization: string
        connectedAt: string
        connectedBy: string
        heardAt: string | null
        refused: string | null
        clockBehindMs: number
      } | null
      keys: Array<{
        id: string
        name: string
        state: "active" | "revoked" | "ended"
        from: "file" | "page"
        until: string | null
        asked: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        agreed: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        takenBack: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        active: Array<{
          area: {
            id: string
            name: string
          }
          package: string
          version: string
          openRuns: number
        }>
      }>
      offered: Array<{
        id: string
        name: string
        publicKey: string
        replacedAt: string | null
      }>
      requests: Array<{
        request: number
        id: string
        name: string
        publicKey: string
        by: {
          id: string
          name: string | null
          at: string
          reason: string
        }
        until: string
      }>
      mayDecide: boolean
    }
  }
  /** Does not agree, and says why. Whoever asked takes the request back with it. */
  'studio.refuse_key': {
    params: {
      area: string
      request: number
    }
    query: undefined
    body: {
      reason: string
    }
    answer: {
      address: string
      connection: {
        name: string
        organization: string
        connectedAt: string
        connectedBy: string
        heardAt: string | null
        refused: string | null
        clockBehindMs: number
      } | null
      keys: Array<{
        id: string
        name: string
        state: "active" | "revoked" | "ended"
        from: "file" | "page"
        until: string | null
        asked: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        agreed: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        takenBack: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        active: Array<{
          area: {
            id: string
            name: string
          }
          package: string
          version: string
          openRuns: number
        }>
      }>
      offered: Array<{
        id: string
        name: string
        publicKey: string
        replacedAt: string | null
      }>
      requests: Array<{
        request: number
        id: string
        name: string
        publicKey: string
        by: {
          id: string
          name: string | null
          at: string
          reason: string
        }
        until: string
      }>
      mayDecide: boolean
    }
  }
  /** Takes back that a key counts: one administrator of every area is enough for it. Nothing with it is installed or started any more, and its open runs stop until an operator decides, as after `state: revoked` in the settings file. */
  'studio.end_key': {
    params: {
      area: string
      key: string
    }
    query: undefined
    body: {
      reason: string
    }
    answer: {
      address: string
      connection: {
        name: string
        organization: string
        connectedAt: string
        connectedBy: string
        heardAt: string | null
        refused: string | null
        clockBehindMs: number
      } | null
      keys: Array<{
        id: string
        name: string
        state: "active" | "revoked" | "ended"
        from: "file" | "page"
        until: string | null
        asked: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        agreed: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        takenBack: {
          id: string
          name: string | null
          at: string
          reason: string
        } | null
        active: Array<{
          area: {
            id: string
            name: string
          }
          package: string
          version: string
          openRuns: number
        }>
      }>
      offered: Array<{
        id: string
        name: string
        publicKey: string
        replacedAt: string | null
      }>
      requests: Array<{
        request: number
        id: string
        name: string
        publicKey: string
        by: {
          id: string
          name: string | null
          at: string
          reason: string
        }
        until: string
      }>
      mayDecide: boolean
    }
  }
  /** The releases that Studio has for this Runtime, as it said last, and which of them this area has. One that is only for tests is not in the list of an area for the real work, which takes no such release. `connection` is null while the two are not connected. */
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
        isSignerTrusted: boolean | null
        isOnPages: boolean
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
        isSignedAgain: boolean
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
        releasedBy: string | null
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
      missingTools?: Array<{
        role: string
        agent: string
        connection: string
        model: string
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
        notAllowed?: Array<{
          id: string
          title: {
            en: string
            de: string
          }
        }>
        madeFor?: string
      }>
      missingAsks: {
        isOff: boolean
        kinds: Array<"amount" | "person" | "text">
        domains: Array<string>
        hasNoDomain: boolean
        designs: Array<string>
      } | null
      missingBases?: Array<{
        base: string
        connections: Array<string>
        why: "not_there" | "not_open" | "not_approved" | "not_for_them" | "takes_nothing" | "no_label"
        roles?: Array<string>
      }>
      missingPackages?: Array<{
        package: string
        range: string
        called?: {
          kind: "workflow" | "agent"
          id: string
        }
        why: "not_active" | "no_release" | "not_in_range" | "not_there" | "not_open" | "other_input" | "other_output" | "changes_something" | "circle" | "too_many_levels"
        message: string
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
          kind: "object" | "link" | "number" | "example" | "rule" | "read" | "action"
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
      kind: "object" | "link" | "number" | "example" | "rule" | "read" | "action"
      entry: string
    }
    query: undefined
    body: undefined
    answer: {
      package: string
      entry: {
        kind: "object" | "link" | "number" | "example" | "rule" | "read" | "action"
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
      kind: "object" | "link" | "number" | "example" | "rule" | "read" | "action"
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
  /** The numbers and tables of the business map with answers that somebody found wrong, as long as their owner has not looked at it: those of the caller first, then the newest, 500 at most. No question and no value stands here. */
  'sources.list_not_right': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      entries: Array<{
        package: string
        entry: {
          kind: "object" | "link" | "number" | "example" | "rule" | "read" | "action"
          id: string
        }
        title: string
        owner: string
        times: {
          number: number
          time: number
          rows: number
        }
        firstAt: string
        lastAt: string
        runs: Array<string>
        mayEnd: boolean
      }>
      more: boolean
    }
  }
  /** The owner of the entry has looked at the answers that somebody found wrong. What people say later comes to the list again. The record of the area names the person. */
  'sources.end_not_right': {
    params: {
      area: string
      package: string
      kind: "object" | "link" | "number" | "example" | "rule" | "read" | "action"
      entry: string
    }
    query: undefined
    body: {
      upTo: string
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
        labels: Array<string>
        examples: Array<string>
        owner: string
        editors: Array<string>
        searchers: Array<string>
        agents: Array<string>
        writers: Array<string>
        needsApproval: boolean
        forTests: boolean
        keepDays: number
        reading: "text" | "everything" | "itself" | null
        state: "empty" | "reads" | "waits" | "unreadable" | "ready"
        index: {
          use: "read" | "write"
          store: string
          title: string
          index: string | null
          texts: boolean
        } | null
        inUse: number
        latest: number
        documents: number
        parts: number
        from: Array<string>
        waiting: number
        unreadable: number
        worse: {
          number: number
          version: number
          lost: number
          won: number
          isOfModel: boolean
        } | null
        slow: {
          since: string
          isBuilding: boolean
          percent: number | null
        } | null
        readBefore: number | null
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
          brings?: true
          label?: string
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
      labels?: Array<string>
      examples?: Array<string>
      owner: string
      editors?: Array<string>
      searchers?: Array<string>
      agents?: Array<string>
      writers?: Array<string>
      needsApproval?: boolean
      forTests?: boolean
      keepDays?: number
      reading?: "text" | "everything" | "itself" | null
    }
    answer: {
      id: string
      title: string
      about: string
      labels: Array<string>
      examples: Array<string>
      owner: string
      editors: Array<string>
      searchers: Array<string>
      agents: Array<string>
      writers: Array<string>
      needsApproval: boolean
      forTests: boolean
      keepDays: number
      reading: "text" | "everything" | "itself" | null
      state: "empty" | "reads" | "waits" | "unreadable" | "ready"
      index: {
        use: "read" | "write"
        store: string
        title: string
        index: string | null
        texts: boolean
      } | null
      inUse: number
      latest: number
      documents: number
      parts: number
      from: Array<string>
      waiting: number
      unreadable: number
      worse: {
        number: number
        version: number
        lost: number
        won: number
        isOfModel: boolean
      } | null
      slow: {
        since: string
        isBuilding: boolean
        percent: number | null
      } | null
      readBefore: number | null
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
        brings?: true
        label?: string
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
      labels: Array<string>
      examples: Array<string>
      owner: string
      editors: Array<string>
      searchers: Array<string>
      agents: Array<string>
      writers: Array<string>
      needsApproval: boolean
      forTests: boolean
      keepDays: number
      reading: "text" | "everything" | "itself" | null
      state: "empty" | "reads" | "waits" | "unreadable" | "ready"
      index: {
        use: "read" | "write"
        store: string
        title: string
        index: string | null
        texts: boolean
      } | null
      inUse: number
      latest: number
      documents: number
      parts: number
      from: Array<string>
      waiting: number
      unreadable: number
      worse: {
        number: number
        version: number
        lost: number
        won: number
        isOfModel: boolean
      } | null
      slow: {
        since: string
        isBuilding: boolean
        percent: number | null
      } | null
      readBefore: number | null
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
        brings?: true
        label?: string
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
      labels?: Array<string>
      examples?: Array<string>
      owner?: string
      editors?: Array<string>
      searchers?: Array<string>
      agents?: Array<string>
      writers?: Array<string>
      needsApproval?: boolean
      reading?: "text" | "everything" | "itself" | null
      forTests?: boolean
      keepDays?: number
      seen?: string
    }
    answer: {
      id: string
      title: string
      about: string
      labels: Array<string>
      examples: Array<string>
      owner: string
      editors: Array<string>
      searchers: Array<string>
      agents: Array<string>
      writers: Array<string>
      needsApproval: boolean
      forTests: boolean
      keepDays: number
      reading: "text" | "everything" | "itself" | null
      state: "empty" | "reads" | "waits" | "unreadable" | "ready"
      index: {
        use: "read" | "write"
        store: string
        title: string
        index: string | null
        texts: boolean
      } | null
      inUse: number
      latest: number
      documents: number
      parts: number
      from: Array<string>
      waiting: number
      unreadable: number
      worse: {
        number: number
        version: number
        lost: number
        won: number
        isOfModel: boolean
      } | null
      slow: {
        since: string
        isBuilding: boolean
        percent: number | null
      } | null
      readBefore: number | null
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
        brings?: true
        label?: string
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
      kind?: "pdf" | "picture" | "word" | "excel" | "powerpoint" | "text" | "csv" | "web" | "json" | "xml" | "zip" | "email" | "sound" | "film" | "program" | "other"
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
        source: {
          id: string
          title: string
          kind: string
          folder: string | null
        } | null
        cameFrom: {
          package: string
          packageTitle: string | null
          workflow: string | null
          workflowTitle: string | null
          run: {
            id: string
            caseKey: string
            subject: string | null
            createdAt: string
          } | null
        } | null
        version: number
        type: string
        kind: "pdf" | "picture" | "word" | "excel" | "powerpoint" | "text" | "csv" | "web" | "json" | "xml" | "zip" | "email" | "sound" | "film" | "program" | "other"
        bytes: number
        parts: number
        words: number
        notes: Array<string>
        noticed: Array<{
          code: string
          count: number
        }> | null
        isInPart: boolean
        recognised: {
          pages: number
          on: Array<number>
          words: number
          unsure: number
          certainty: number
        } | null
        marks: Array<string>
        readers?: Array<string> | null
        isReadAsThere: boolean
        fields: Record<string, Array<string>>
        said: Array<string>
      }>
      next: string | null
      notAsked: Array<string>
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
      source: {
        id: string
        title: string
        kind: string
        folder: string | null
      } | null
      cameFrom: {
        package: string
        packageTitle: string | null
        workflow: string | null
        workflowTitle: string | null
        run: {
          id: string
          caseKey: string
          subject: string | null
          createdAt: string
        } | null
      } | null
      version: number
      type: string
      kind: "pdf" | "picture" | "word" | "excel" | "powerpoint" | "text" | "csv" | "web" | "json" | "xml" | "zip" | "email" | "sound" | "film" | "program" | "other"
      bytes: number
      parts: number
      words: number
      notes: Array<string>
      noticed: Array<{
        code: string
        count: number
      }> | null
      isInPart: boolean
      recognised: {
        pages: number
        on: Array<number>
        words: number
        unsure: number
        certainty: number
      } | null
      marks: Array<string>
      readers?: Array<string> | null
      isReadAsThere: boolean
      fields: Record<string, Array<string>>
      said: Array<string>
      inVersion: number
      texts: Array<{
        place: string
        address: string | null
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
        drawn: {
          model: string
          width: number
          height: number
        } | null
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
      written: {
        version: number
        newer: string | null
        madeFrom: string | null
        holds: Array<{
          what: "pages" | "sheets" | "rows" | "slides" | "script_out" | "frame_out" | "form_out" | "style_out" | "picture_out" | "address_out" | "link_out" | "other_out"
          count: number
        }> | null
        standsIn: boolean
      } | null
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
        drawn: {
          model: string
          width: number
          height: number
        } | null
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
      written: {
        version: number
        newer: string | null
        madeFrom: string | null
        holds: Array<{
          what: "pages" | "sheets" | "rows" | "slides" | "script_out" | "frame_out" | "form_out" | "style_out" | "picture_out" | "address_out" | "link_out" | "other_out"
          count: number
        }> | null
        standsIn: boolean
      } | null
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
        kind?: "pdf" | "picture" | "word" | "excel" | "powerpoint" | "text" | "csv" | "web" | "json" | "xml" | "zip" | "email" | "sound" | "film" | "program" | "other"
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
        what: "change" | "back" | "refused" | "settings" | "read_again"
        backTo: number | null
        added: number | null
        changed: number | null
        removed: number | null
        documents: number | null
        parts: number | null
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
      what: "change" | "back" | "refused" | "settings" | "read_again"
      backTo: number | null
      added: number | null
      changed: number | null
      removed: number | null
      documents: number | null
      parts: number | null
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
      what: "change" | "back" | "refused" | "settings" | "read_again"
      backTo: number | null
      added: number | null
      changed: number | null
      removed: number | null
      documents: number | null
      parts: number | null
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
        what: "settings" | "read_again"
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
      readBefore: number | null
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
        what: "settings" | "read_again"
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
      readBefore: number | null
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
  /** Has the documents read once more that an older version of the Runtime has read (`readBefore`). Until that is done, everybody finds what they found before; then those with other parts are a new version. Only for them the vectors are made again, which costs money with a model that is paid by use. Nothing happens when there is none. For the owner, the editors and an administrator. */
  'knowledge_bases.read_again': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: undefined
    answer: {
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
        what: "settings" | "read_again"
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
      readBefore: number | null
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
  /** Gives up the settings for which all documents are being read once more, or the reading again of those that an older version of the Runtime has read. It is searched as before. For the owner, the editors and an administrator. */
  'knowledge_bases.stop_rebuild': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: undefined
    answer: {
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
        what: "settings" | "read_again"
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
      readBefore: number | null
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
        address: string | null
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
        address: string | null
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
      least: number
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
        address: string | null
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
      waiting: number
      sortedBy: string | null
      notSorted: string | null
      draft: string | null
      notDrafted: string | null
      outside: {
        title: string
        index: string
        said: Array<string>
      } | null
      notAsked: Array<string>
      onlyOwn: Array<string>
      ms: number
    }
  }
  /** How much is read on the pages that are pictures in the documents of a knowledge base: what the base says, and what the area says for all of them, who reads everything on a page and what that costs, and how many such pages there are. `knowledge_bases.set` changes it. For whoever searches in the base. */
  'knowledge_bases.scans': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: undefined
    answer: {
      levelOfArea: "text" | "everything" | "itself"
      reader: {
        kind: "here" | "model" | "service"
        name: string
        title: string | null
        model: string | null
        goesTo: string | null
      } | null
      why: "no_folder" | "no_model" | "not_seeing" | "no_price" | "no_service" | null
      usdOfPage: string | null
      usdOfFile: string | null
      usdOfDay: string | null
      pagesOfFile: number
      measured: {
        pages: number
        at: string
        score: {
          kinds: Array<{
            kind: "handwriting" | "tables" | "formulas" | "charts" | "stamps" | "signatures" | "ticks"
            right: number
            all: number
          }>
          madeUp: number
        }
      } | null
      level: "text" | "everything" | "itself" | null
      mayChange: boolean
      seen: string
      documents: number
      pages: number
      next: number
    }
  }
  /** Where a part of a document stands on the picture of its page, or some words of it: of a scan, a photo and a PDF. For whoever searches in the base and may read this document. `files.page_picture` gives the picture of the page of `file`. */
  'knowledge_bases.document_place': {
    params: {
      area: string
      base: string
    }
    query: {
      name: string
      version?: number
      part: number
      at?: string
    }
    body: undefined
    answer: {
      file: string
      page: number
      places: Array<{
        x: number
        y: number
        w: number
        h: number
      }>
      view: {
        page: number
        state: "read" | "unclear" | "blank" | "failed"
        words: number
        unsure: number
        found: {
          state: "open" | "reading" | "waiting" | "read" | "failed"
          pieces: number
          unsure: number
        } | null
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
          isReplaced: boolean
          corrected: {
            was: string
            by: string | null
            at: string
          } | null
        }>>>
        everything: {
          state: "open" | "reading" | "waiting" | "read" | "failed"
          why: "too_much" | "broken" | "not_allowed" | "no_money" | "too_many" | "away" | null
          dueAt: string | null
          readAt: string | null
          isWanted: boolean
          askedAt: string | null
          readBy: {
            kind: "here" | "model" | "service"
            name: string
            title: string | null
            model: string | null
            goesTo: string | null
          } | null
          costUsd: string
          lacks: Array<"print" | "handwriting" | "table" | "formula" | "chart" | "stamp" | "signature" | "picture" | "tick">
          pieces: Array<{
            number: number
            content: {
              kind: "print"
              text: string
            } | {
              kind: "handwriting"
              text: string
              isCrossedOut?: true
            } | {
              kind: "table"
              rows: Array<Array<string>>
            } | {
              kind: "formula"
              latex: string
            } | {
              kind: "chart"
              chart: {
                form: "bars" | "lines" | "pie" | "other"
                title: string
                series: Array<string>
                scale: "axis" | "percent" | "none"
                rows: Array<{
                  name: string
                  values: Array<number | null>
                }>
              }
            } | {
              kind: "stamp"
              text: string
              day: string | null
            } | {
              kind: "signature"
              isThere: boolean
            } | {
              kind: "picture"
              text: string
            } | {
              kind: "tick"
              isOn: boolean
              text: string
            }
            x: number
            y: number
            w: number
            h: number
            certainty: number
            isSure: boolean
            isUsed: boolean
            inWords: {
              en: string
              de: string
            } | null
            corrected: {
              was: {
                kind: "print"
                text: string
              } | {
                kind: "handwriting"
                text: string
                isCrossedOut?: true
              } | {
                kind: "table"
                rows: Array<Array<string>>
              } | {
                kind: "formula"
                latex: string
              } | {
                kind: "chart"
                chart: {
                  form: "bars" | "lines" | "pie" | "other"
                  title: string
                  series: Array<string>
                  scale: "axis" | "percent" | "none"
                  rows: Array<{
                    name: string
                    values: Array<number | null>
                  }>
                }
              } | {
                kind: "stamp"
                text: string
                day: string | null
              } | {
                kind: "signature"
                isThere: boolean
              } | {
                kind: "picture"
                text: string
              } | {
                kind: "tick"
                isOn: boolean
                text: string
              }
              by: string | null
              at: string
              isGone: boolean
            } | null
          }>
        } | null
        text: Array<string>
        mayCorrect: boolean
      } | null
    }
  }
  /** Where a knowledge base is searched, for the page that connects an index of the company: what is connected now, the stores with what each of them asks for, and the models that can have made the vectors. No secret is in the answer. */
  'knowledge_bases.index': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: undefined
    answer: {
      connection: string
      now: {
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
        named: Record<string, string>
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
          isMadeHere: boolean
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
      } | null
      own: {
        state: "empty" | "begins" | "fills" | "settles" | "ready"
        name: string | null
        since: string | null
        documents: number
        parts: number
        waiting: number
        problem: string | null
      } | null
      whyNot: "has_documents" | "only_in_file" | null
      documents: number
      stores: Array<{
        store: "pgvector" | "yugabytedb" | "singlestore" | "azure-ai-search" | "opensearch" | "elasticsearch" | "qdrant" | "weaviate" | "milvus" | "pinecone" | "mongodb-atlas" | "neo4j" | "arangodb" | "neptune" | "neptune-analytics" | "vertex-ai-search" | "rag-engine"
        title: string
        example: string
        signsAs: string | null
        isOnlyMadeUp: boolean
        writes: boolean
        does: {
          read: {
            words: "there" | "here" | "no"
            meaning: "there" | "here" | "no"
            filter: "there" | "here" | "no"
            rights: "there" | "here" | "no"
          }
          write: {
            words: "there" | "here" | "no"
            meaning: "there" | "here" | "no"
            filter: "there" | "here" | "no"
            rights: "there" | "here" | "no"
          } | null
        }
        lists: boolean
        asPerson: boolean
        byQuestion: boolean
        texts: "may" | "must" | null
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
            fields?: Array<{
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
        signIn: Array<{
          way: "key" | "password" | "certificate" | "machine" | "oauth" | "aws" | "none"
          hasUser: boolean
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
              fields?: Array<{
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
          parts: Array<{
            name: string
            isRequired: boolean
            isLong: boolean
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
      models: {
        area: string | null
        connections: Array<string>
      }
    }
  }
  /** From now on the knowledge base is searched in this index of the company, by agents and by people. It is tested first, and kept only when a search finds something in it. It is a change of the setting `connections.<name>` with its rules: another place, another field for the rights, or opening it to all needs a second administrator. With `use: write` the documents stay where they are, and their vectors are written into an index that the Runtime makes there. The way back is `knowledge_bases.take_index_away`. */
  'knowledge_bases.save_index': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      settings: Record<string, unknown>
      secret: Record<string, string> | null
      named?: Record<string, string | null>
      replaces: number | null
      secretEndsAt?: string | null
      test?: boolean
      reason: string
    }
    answer: {
      state: "changed" | "waits"
      number: number | null
      proposal: string | null
      secret: "kept" | "missing" | "none"
    }
  }
  /** Looks at an index of the company with settings and a secret that are not saved yet: how many parts it has, which field is which, whether the model of the area made its vectors, and whether three questions find something. It reads ten parts, names up to three of them by their titles, and changes nothing there. With `use: write`, it makes a small index of its own, writes three made-up vectors into it, looks for them, and deletes it again. Nothing is kept. */
  'knowledge_bases.test_index': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      settings: Record<string, unknown>
      secret: Record<string, string> | null
      named?: Record<string, string | null>
      replaces: number | null
    }
    answer: {
      ok: boolean
      code: string | null
      message: string | null
      found: {
        parts: number | null
        documents: number | null
        of: "files" | "website" | "rows" | null
        isPersonal: boolean
        notes: Array<{
          code: string
          text: string
        }>
        examples: Array<{
          title: string
          place: string | null
        }>
        fields: Array<{
          name: string
          kind: "text" | "texts" | "number" | "day" | "yes" | "vector" | "other" | "unknown"
          size: number | null
        }>
        read: number
        matched: Array<{
          ours: "text" | "vector" | "title" | "address" | "rights" | "date"
          field: string | null
          kind: "text" | "texts" | "number" | "day" | "yes" | "vector" | "other" | "unknown" | null
          size: number | null
          filled: number
          problem: "not_there" | "other_kind" | "not_found_by" | "hidden" | "other_size" | "no_words" | "no_address" | "no_time" | "empty" | null
          isUsable: boolean
        }>
        rights: "groups" | "emails" | "roles" | null
        readers: {
          read: number
          known: number
        } | null
        can: {
          words: "ranked" | "found" | null
          meaning: boolean
          question: boolean
        }
        model: {
          name: string | null
          size: number | null
          problem: "no_model" | "away" | "late" | "kept" | "no_vector" | null
          tried: number
          found: number
          fits: boolean | null
        } | null
        questions: {
          asked: number
          found: number
          ms: number | null
        }
      } | null
      wrote: {
        ms: number
        foundAfterMs: number | null
      } | null
      tooMuch: Array<string> | null
    }
  }
  /** Which indexes an account sees in a store of the company, with settings and a secret that are not saved yet, so that a person can choose one in place of writing its name. Only for a store that says it (`lists`). Nothing in them is read, and nothing is kept. */
  'knowledge_bases.list_indexes': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      settings: Record<string, unknown>
      secret: Record<string, string> | null
      named?: Record<string, string | null>
      replaces: number | null
    }
    answer: {
      ok: boolean
      code: string | null
      message: string | null
      there: Array<{
        index: string
        title: string
        of: "files" | "website" | "rows" | null
        documents: number | null
        parts: number | null
      }>
      isWhole: boolean
    }
  }
  /** From now on the knowledge base is searched in the database of the Runtime again, and the connection goes with its secret. An index of the company stays as it is. One that the Runtime has made is deleted in the store first. When the store does not answer, nothing changes, unless `leave` says that the index stays there. */
  'knowledge_bases.take_index_away': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      replaces: number | null
      reason: string
      leave?: boolean
    }
    answer: {
      state: "changed" | "waits"
      proposal: string | null
      dropped: number
    }
  }
  /** Where the facts of a knowledge base lie, for the page that connects a Neo4j of the customer: what is connected now, how far the facts are over there, and what the kinds and links are called there. No secret is in the answer. */
  'knowledge_facts.graph': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: undefined
    answer: {
      connection: string
      now: {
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
        named: Record<string, string>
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
          isMadeHere: boolean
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
      } | null
      state: {
        state: "empty" | "begins" | "fills" | "ready" | "goes"
        since: string | null
        facts: number
        things: number
        wanted: number
        waiting: number
        differences: number
        problem: string | null
        comparedAt: string | null
      } | null
      whyNot: "only_in_file" | null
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
          fields?: Array<{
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
      parts: Array<{
        name: string
        isRequired: boolean
        isLong: boolean
      }>
      kinds: Array<{
        id: string
        title: string
        usual: string
      }>
      links: Array<{
        id: string
        title: string
        usual: string
      }>
      title: string
    }
  }
  /** From now on the facts of the knowledge base also lie in this Neo4j (`keeps`), or agents ask what is opened of the graph that is there (`reads`), or both. It is tested first, and kept only when that went well. It is a change of the setting `connections.<name>` with its rules: where there is such a connection already, another database, letting facts lie there and opening more of a graph need a second administrator. The facts are written in the background, and questions are answered from the database of the Runtime until all of them are there. The way back is `knowledge_facts.take_graph_away`. */
  'knowledge_facts.save_graph': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      settings: Record<string, unknown>
      secret: Record<string, string> | null
      named?: Record<string, string | null>
      replaces: number | null
      secretEndsAt?: string | null
      reason: string
    }
    answer: {
      state: "changed" | "waits"
      number: number | null
      proposal: string | null
      secret: "kept" | "missing" | "none"
    }
  }
  /** Tries a Neo4j of the customer with settings and a secret that are not saved yet. With `keeps`, it writes two nodes and a relation with labels of their own, reads them, and takes them away again. With `reads`, it counts the nodes and relations that agents would see, and names up to three of each. Nothing else over there is changed, and nothing is kept. */
  'knowledge_facts.test_graph': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      settings: Record<string, unknown>
      secret: Record<string, string> | null
      named?: Record<string, string | null>
      replaces: number | null
    }
    answer: {
      ok: boolean
      code: string | null
      message: string | null
      wrote: {
        ms: number
      } | null
      read: {
        kinds: Array<{
          id: string
          nodes: number
          named: number
          names: Array<string>
          hasIndex: boolean
          same: {
            known: number
            asked: number
          } | null
        }>
        links: Array<{
          id: string
          relations: number
        }>
      } | null
    }
  }
  /** Which labels, relations and properties an account sees in a Neo4j of the customer, with settings and a secret that are not saved yet, so that a person can choose what agents may see. No value of any node is in the answer, and nothing is kept. */
  'knowledge_facts.look_at_graph': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      settings: Record<string, unknown>
      secret: Record<string, string> | null
      named?: Record<string, string | null>
      replaces: number | null
    }
    answer: {
      ok: boolean
      code: string | null
      message: string | null
      there: {
        labels: Array<{
          label: string
          nodes: number
          properties: Array<{
            name: string
            isName: boolean
          }>
        }>
        types: Array<{
          type: string
          relations: number
          between: Array<{
            from: string
            to: string
          }>
          properties: Array<string>
        }>
        isWhole: boolean
      } | null
    }
  }
  /** From now on the facts lie only in the database of the Runtime again, and questions are answered there at once. What the Runtime has written into the Neo4j is taken away first, in the background, and then the connection goes with its secret. Nodes and relations of the customer stay as they are. When that database does not answer any more, `leave` says that ours stay there. */
  'knowledge_facts.take_graph_away': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      replaces: number | null
      reason: string
      leave?: boolean
    }
    answer: {
      state: "changed" | "goes" | "waits"
      proposal: string | null
    }
  }
  /** What somebody has changed in the Neo4j where the facts of a knowledge base lie: nodes and relations of ours that are gone or that say something else, the oldest first. Only those whose documents this person may read. Nodes and relations of the customer are never in it. */
  'knowledge_facts.differences': {
    params: {
      area: string
      base: string
    }
    query: {
      after?: string
    }
    body: undefined
    answer: {
      differences: Array<{
        what: "thing" | "fact"
        id: string
        kind: "gone" | "changed" | "held"
        seenAt: string
        thing: {
          id: string
          kind: string
          name: string
        } | null
        fact: {
          id: string
          from: {
            id: string
            kind: string
            name: string
            written: string
          }
          link: string
          to: {
            id: string
            kind: string
            name: string
            written: string
          }
          words: string
          place: string
          part: number
          state: "draft" | "approved" | "refused" | "gone"
          decided: {
            by: {
              kind: "person" | "access_key" | "system"
              id: string
              name: string | null
            }
            at: string
            byRule: boolean
          } | null
          sure: number | null
          foundAt: string
          document: {
            name: string
            title: string
            version: number
            address: string | null
          }
          contradicts: boolean
        } | null
        facts: number
        changed: Array<{
          name: string
          there: string | null
        }>
        held: {
          name: string | null
          by: Array<string>
          relations: number
        } | null
        mayTakeOver: boolean
      }>
      hidden: number
      next: string | null
    }
  }
  /** A person says what becomes of something that was changed over there. `put_back`: it is written there again as it stands here. `take_over`: a thing that is gone there loses its facts here, as if this person had refused them, and a new name is taken over. What stands in a document is never changed. For whoever decides about facts; a program cannot do it. */
  'knowledge_facts.settle_differences': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      those: Array<{
        what: "thing" | "fact"
        id: string
        kind: "gone" | "changed" | "held"
      }>
      does: "take_over" | "put_back"
    }
    answer: {
      settled: number
    }
  }
  /** The knowledge bases that are searched as one: all that carry a label, and those that a package names together. Only with the bases in which the caller searches or whose documents they change. */
  'knowledge_groups.list': {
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
        maySearch: boolean
        mayChange: boolean
        maySet: boolean
      }>
      groups: Array<{
        label: string | null
        bases: Array<string>
        packages: Array<{
          name: string
          title: string
        }>
      }>
    }
  }
  /** What an agent would find in several knowledge bases that it searches as one: which of them were chosen for the question and why, what each of them gave, and the parts of all in one order. A base in which the caller may not search is not asked and not named. */
  'knowledge_groups.search': {
    params: {
      area: string
    }
    query: undefined
    body: {
      in: {
        label: string
      } | {
        bases: Array<string>
      }
      question: string
      by?: "words" | "meaning" | "both"
      limit?: number
      versions?: Record<string, number>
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
      chosen: {
        by: "all" | "meaning" | "model"
        why: string | null
        model: string | null
        ms: number
      }
      bases: Array<{
        id: string
        title: string
        version: number
        was: "asked" | "left" | "empty" | "closed"
        score: number | null
        found: number
        more: boolean
        by: "words" | "meaning" | "both" | null
        withoutMeaning: string | null
        trouble: "late" | "failed" | null
        isHeld: boolean
        said: Array<string>
        notAsked: Array<string>
        ms: number
      }>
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
        address: string | null
        text: string
        by: "words" | "meaning" | "both"
        score: number
        inWords: number | null
        inMeaning: number | null
        likeness: number | null
        alsoIn: Array<string>
        words: Array<string>
        is: "right" | "wrong" | null
        base: string
        alsoInBases: Array<{
          base: string
          name: string
          title: string
        }>
      }>
      found: number
      more: boolean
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
        address: string | null
        text: string
        by: "words" | "meaning" | "both"
        score: number
        inWords: number | null
        inMeaning: number | null
        likeness: number | null
        alsoIn: Array<string>
        words: Array<string>
        is: "right" | "wrong" | null
        base: string
        alsoInBases: Array<{
          base: string
          name: string
          title: string
        }>
      }>
      sortedBy: string | null
      notSorted: string | null
      onlyOwn: Array<string>
      ms: number
    }
  }
  /** How the knowledge bases of this area are chosen when more than four are searched as one, and what that costs. */
  'knowledge_groups.choosing': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      by: "meaning" | "model"
      mostUsd: string
      changed: {
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
      } | null
      today: {
        day: string
        usd: string
        choices: number
      } | null
      models: {
        meaning: boolean
        model: boolean
      }
      mayChange: boolean
      seen: string
    }
  }
  /** Says for the whole area whether the meaning of the descriptions chooses the knowledge bases or a model, and how much that model may cost on one day. When the money is used up or the model is away, all of them are asked, up to 20 at once, and each answer says why. */
  'knowledge_groups.set_choosing': {
    params: {
      area: string
    }
    query: undefined
    body: {
      by: "meaning" | "model"
      mostUsd?: number
      seen?: string
    }
    answer: {
      by: "meaning" | "model"
      mostUsd: string
      changed: {
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
      } | null
      today: {
        day: string
        usd: string
        choices: number
      } | null
      models: {
        meaning: boolean
        model: boolean
      }
      mayChange: boolean
      seen: string
    }
  }
  /** How often the known questions of these knowledge bases reach the right one: the newest measurement. For whoever changes the documents of all of them; for others `may` is false. */
  'knowledge_groups.measured': {
    params: {
      area: string
    }
    query: {
      label?: string
      bases?: string
    }
    body: undefined
    answer: {
      may: boolean
      questions: number
      newest: {
        id: string
        bases: Array<string>
        by: "meaning" | "model"
        state: "open" | "done" | "stopped" | "failed"
        madeBy: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        endedAt: string | null
        total: number
        numbers: {
          asked: number
          right: number
          first: number
          among: number
          alone: number
          lacking: number
          p95: number | null
          aloneP95: number | null
        }
      } | null
      complete: {
        id: string
        bases: Array<string>
        by: "meaning" | "model"
        state: "open" | "done" | "stopped" | "failed"
        madeBy: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        endedAt: string | null
        total: number
        numbers: {
          asked: number
          right: number
          first: number
          among: number
          alone: number
          lacking: number
          p95: number | null
          aloneP95: number | null
        }
      } | null
    }
  }
  /** Asks the known questions of these knowledge bases in all of them as one, and each in its own base alone, in the background. While a measurement of the group is open, that one goes on. */
  'knowledge_groups.measure': {
    params: {
      area: string
    }
    query: undefined
    body: {
      in: {
        label: string
      } | {
        bases: Array<string>
      }
    }
    answer: {
      id: string
      bases: Array<string>
      by: "meaning" | "model"
      state: "open" | "done" | "stopped" | "failed"
      madeBy: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      at: string
      endedAt: string | null
      total: number
      numbers: {
        asked: number
        right: number
        first: number
        among: number
        alone: number
        lacking: number
        p95: number | null
        aloneP95: number | null
      }
    }
  }
  /** One measurement of several knowledge bases, and what became of each question: which bases were chosen, and at which place the right part was. */
  'knowledge_groups.measurement': {
    params: {
      area: string
      id: string
    }
    query: {
      only?: "all" | "not_asked" | "missed"
      from?: number
      limit?: number
    }
    body: undefined
    answer: {
      measurement: {
        id: string
        bases: Array<string>
        by: "meaning" | "model"
        state: "open" | "done" | "stopped" | "failed"
        madeBy: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        endedAt: string | null
        total: number
        numbers: {
          asked: number
          right: number
          first: number
          among: number
          alone: number
          lacking: number
          p95: number | null
          aloneP95: number | null
        }
      }
      questions: Array<{
        id: string
        question: string
        base: string
        found: {
          asked: Array<string>
          place: number | null
          alone: number | null
          lacks: string | null
          ms: number
          aloneMs: number
        } | null
      }>
      count: number
    }
  }
  /** Ends a measurement of several knowledge bases. What was measured by then stays, and says that it is not complete. */
  'knowledge_groups.stop_measuring': {
    params: {
      area: string
      id: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      bases: Array<string>
      by: "meaning" | "model"
      state: "open" | "done" | "stopped" | "failed"
      madeBy: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      at: string
      endedAt: string | null
      total: number
      numbers: {
        asked: number
        right: number
        first: number
        among: number
        alone: number
        lacking: number
        p95: number | null
        aloneP95: number | null
      }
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
      seen?: string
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
      separator?: "comma" | "semicolon" | "semicolon_point"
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
        isOfModel: boolean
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
        isOfModel: boolean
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
        isOfModel: boolean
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
        isOfModel: boolean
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
    body: {
      compare?: {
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
    }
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
      isOfModel: boolean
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
        isOfModel: boolean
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
          name: string | null
          title: string | null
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
      isOfModel: boolean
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
      separator?: "comma" | "semicolon" | "semicolon_point"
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
  /** What a run has asked a knowledge base, or several as one, so that somebody can ask the same once more: the question, the version of then, and for whom. For whoever may see what this search has answered. */
  'knowledge_bases.search_of_run': {
    params: {
      area: string
      run: string
      receipt: string
    }
    query: undefined
    body: undefined
    answer: {
      base: string | null
      version: number | null
      group: {
        label: string | null
        bases: Array<string>
        versions: Record<string, number>
      } | null
      inIndex: boolean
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
  /** The facts of a knowledge base: which kinds of things and links are approved, how many facts there are and how many wait for a person, and the last readings of its documents. For whoever may search in the base or change its documents. */
  'knowledge_facts.view': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: undefined
    answer: {
      may: {
        ask: boolean
        decide: boolean
        read: boolean
        set: boolean
        trust: boolean
      }
      version: number
      kinds: Array<{
        id: string
        title: string
        about: string
      }>
      links: Array<{
        id: string
        title: string
        back: string
        from: string
        to: string
        one: "from" | "to" | "both" | null
        about: string
      }>
      trusted: Array<string>
      kindsVersion: number
      changed: {
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
      } | null
      trustedBy: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      } | null
      factsOfLinks: Record<string, number>
      counts: {
        approved: number
        draft: number
        gone: number
        all: number
        most: number
        pairs: number
      }
      readings: Array<{
        number: number
        state: "open" | "paused" | "done" | "stopped"
        why: "person" | "no_money" | "no_model" | "no_price" | "away" | "full" | null
        mostUsd: string
        usd: string
        documents: number
        documentsRead: number
        parts: number
        partsRead: number
        calls: number
        inputTokens: number
        outputTokens: number
        found: number
        approved: number
        known: number
        dropped: number
        keptBack: number
        unread: number
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        endedAt: string | null
      }>
      toRead: Array<{
        source: string | null
        documents: number
        parts: number
        words: number
      }>
      sources: Array<{
        id: string
        title: string
      }>
      isComparing: boolean
      hasModel: boolean
      limits: {
        links: number
        answers: number
        ms: number
      }
      theirs: {
        title: string
        kinds: Array<{
          id: string
          title: string
          about: string
        }>
        links: Array<{
          id: string
          title: string
          back: string
          from: string
          to: string
          one: "from" | "to" | "both" | null
          about: string
        }>
        same: Array<string>
      } | null
      graph: {
        title: string
        state: "empty" | "begins" | "fills" | "ready" | "goes"
        differences: number
      } | null
    }
  }
  /** Says which kinds of things and links are read out of the documents and asked about, and from which sources nobody has to look at the facts. For the owner of the base and an administrator; only a person says which sources are trusted. */
  'knowledge_facts.set_kinds': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      kinds: Array<{
        id: string
        title: string
        about?: string
      }>
      links: Array<{
        id: string
        title: string
        back?: string
        from: string
        to: string
        one?: "from" | "to" | "both" | null
        about?: string
      }>
      trusted?: Array<"hand" | string>
      kindsVersion: number
    }
    answer: {
      may: {
        ask: boolean
        decide: boolean
        read: boolean
        set: boolean
        trust: boolean
      }
      version: number
      kinds: Array<{
        id: string
        title: string
        about: string
      }>
      links: Array<{
        id: string
        title: string
        back: string
        from: string
        to: string
        one: "from" | "to" | "both" | null
        about: string
      }>
      trusted: Array<string>
      kindsVersion: number
      changed: {
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
      } | null
      trustedBy: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      } | null
      factsOfLinks: Record<string, number>
      counts: {
        approved: number
        draft: number
        gone: number
        all: number
        most: number
        pairs: number
      }
      readings: Array<{
        number: number
        state: "open" | "paused" | "done" | "stopped"
        why: "person" | "no_money" | "no_model" | "no_price" | "away" | "full" | null
        mostUsd: string
        usd: string
        documents: number
        documentsRead: number
        parts: number
        partsRead: number
        calls: number
        inputTokens: number
        outputTokens: number
        found: number
        approved: number
        known: number
        dropped: number
        keptBack: number
        unread: number
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        at: string
        endedAt: string | null
      }>
      toRead: Array<{
        source: string | null
        documents: number
        parts: number
        words: number
      }>
      sources: Array<{
        id: string
        title: string
      }>
      isComparing: boolean
      hasModel: boolean
      limits: {
        links: number
        answers: number
        ms: number
      }
      theirs: {
        title: string
        kinds: Array<{
          id: string
          title: string
          about: string
        }>
        links: Array<{
          id: string
          title: string
          back: string
          from: string
          to: string
          one: "from" | "to" | "both" | null
          about: string
        }>
        same: Array<string>
      } | null
      graph: {
        title: string
        state: "empty" | "begins" | "fills" | "ready" | "goes"
        differences: number
      } | null
    }
  }
  /** A model reads documents of the base for facts of the approved kinds, in the background, and never spends more than this amount. Each document is read once. For the owner, the editors and an administrator. */
  'knowledge_facts.read': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      sources?: Array<"hand" | string> | null
      documents?: Array<string> | null
      again?: boolean
      mostUsd: number
    }
    answer: {
      number: number
      state: "open" | "paused" | "done" | "stopped"
      why: "person" | "no_money" | "no_model" | "no_price" | "away" | "full" | null
      mostUsd: string
      usd: string
      documents: number
      documentsRead: number
      parts: number
      partsRead: number
      calls: number
      inputTokens: number
      outputTokens: number
      found: number
      approved: number
      known: number
      dropped: number
      keptBack: number
      unread: number
      by: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      at: string
      endedAt: string | null
    }
  }
  /** Lets a reading wait, go on, also with more money, or end. What was found stays. */
  'knowledge_facts.change_reading': {
    params: {
      area: string
      base: string
      number: number
    }
    query: undefined
    body: {
      do: "pause" | "stop"
    } | {
      do: "go_on"
      mostUsd?: number | null
    }
    answer: {
      number: number
      state: "open" | "paused" | "done" | "stopped"
      why: "person" | "no_money" | "no_model" | "no_price" | "away" | "full" | null
      mostUsd: string
      usd: string
      documents: number
      documentsRead: number
      parts: number
      partsRead: number
      calls: number
      inputTokens: number
      outputTokens: number
      found: number
      approved: number
      known: number
      dropped: number
      keptBack: number
      unread: number
      by: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      at: string
      endedAt: string | null
    }
  }
  /** The documents of which facts wait for a person, the ones with the most first. */
  'knowledge_facts.waiting': {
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
        document: string
        name: string
        title: string
        source: string | null
        count: number
      }>
      next: string | null
    }
  }
  /** The facts of one document in the order in which they stand there: those that wait for a person, or others. */
  'knowledge_facts.of_document': {
    params: {
      area: string
      base: string
      document: string
    }
    query: {
      state?: "draft" | "approved" | "refused" | "gone"
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      facts: Array<{
        id: string
        from: {
          id: string
          kind: string
          name: string
          written: string
        }
        link: string
        to: {
          id: string
          kind: string
          name: string
          written: string
        }
        words: string
        place: string
        part: number
        state: "draft" | "approved" | "refused" | "gone"
        decided: {
          by: {
            kind: "person" | "access_key" | "system"
            id: string
            name: string | null
          }
          at: string
          byRule: boolean
        } | null
        sure: number | null
        foundAt: string
        document: {
          name: string
          title: string
          version: number
          address: string | null
        }
        contradicts: boolean
      }>
      next: string | null
    }
  }
  /** A person has compared these facts with their documents, and approves or refuses them. The same request with the states exchanged takes it back. For whoever changes documents and may read them; a program cannot do it. */
  'knowledge_facts.decide': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      facts: Array<string>
      was: "draft" | "approved" | "refused"
      is: "draft" | "approved" | "refused"
    }
    answer: {
      changed: number
    }
  }
  /** The things of which the documents say something, by name. */
  'knowledge_facts.things': {
    params: {
      area: string
      base: string
    }
    query: {
      search?: string
      kind?: string
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      things: Array<{
        id: string
        kind: string
        name: string
        also: Array<string>
      }>
      next: string | null
    }
  }
  /** One thing with every approved fact beside it, and the document of each. Of a link with very many, the first ones and how many there are. */
  'knowledge_facts.around': {
    params: {
      area: string
      base: string
      thing: string
    }
    query: {
      each?: number
    }
    body: undefined
    answer: {
      thing: {
        id: string
        kind: string
        name: string
        also: Array<string>
      }
      facts: Array<{
        id: string
        from: {
          id: string
          kind: string
          name: string
          written: string
        }
        link: string
        to: {
          id: string
          kind: string
          name: string
          written: string
        }
        words: string
        place: string
        part: number
        state: "draft" | "approved" | "refused" | "gone"
        decided: {
          by: {
            kind: "person" | "access_key" | "system"
            id: string
            name: string | null
          }
          at: string
          byRule: boolean
        } | null
        sure: number | null
        foundAt: string
        document: {
          name: string
          title: string
          version: number
          address: string | null
        }
        contradicts: boolean
      }>
      counts: Array<{
        link: string
        isBack: boolean
        count: number
      }>
      drafts: number
      notAsked: Array<string>
    }
  }
  /** Names that can mean the same thing, or what a person has said about them. */
  'knowledge_facts.pairs': {
    params: {
      area: string
      base: string
    }
    query: {
      state?: "open" | "same" | "two"
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      pairs: Array<{
        one: {
          id: string
          kind: string
          name: string
          also: Array<string>
        }
        two: {
          id: string
          kind: string
          name: string
          also: Array<string>
        }
        why: "spelling" | "said"
        state: "open" | "same" | "two"
        decided: {
          by: {
            kind: "person" | "access_key" | "system"
            id: string
            name: string | null
          }
          at: string
        } | null
      }>
      count: number
      next: string | null
    }
  }
  /** A person says that two names mean the same thing, or two things, or takes back what somebody has said. No fact is changed by it. */
  'knowledge_facts.decide_pair': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      one: string
      two: string
      was: "open" | "same" | "two"
      is: "open" | "same" | "two"
    }
    answer: null
  }
  /** A question in plain words over the approved facts. A model turns it into a path of approved links, a program checks the path and goes over it: at most 6 links, 200 answers and 2 seconds. It can only read. */
  'knowledge_facts.ask': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      question: string
      limit?: number
    }
    answer: {
      version: number
      cannot: "no_facts" | "no_name" | "cannot" | "bad_path" | "nothing" | "too_many" | "too_long" | "not_asked" | "graph_away" | null
      why: "no_model" | "no_price" | "no_money" | "away" | "late" | "kept" | "for_decision" | null
      path: {
        start: {
          id: string
          kind: string
          name: string
        }
        end: {
          id: string
          kind: string
          name: string
        } | null
        steps: Array<{
          from: {
            id: string
            title: string
            about: string
          }
          link: {
            id: string
            title: string
            back: string
            from: string
            to: string
            one: "from" | "to" | "both" | null
            about: string
          }
          isBack: boolean
          to: {
            id: string
            title: string
            about: string
          }
        }>
      } | null
      answers: Array<{
        thing: {
          id: string
          kind: string
          name: string
        }
        way: Array<string>
      }>
      count: number | null
      more: boolean
      facts: Array<{
        id: string
        from: {
          id: string
          kind: string
          name: string
          written: string
        }
        link: string
        to: {
          id: string
          kind: string
          name: string
          written: string
        }
        words: string
        place: string
        part: number
        state: "draft" | "approved" | "refused" | "gone"
        decided: {
          by: {
            kind: "person" | "access_key" | "system"
            id: string
            name: string | null
          }
          at: string
          byRule: boolean
        } | null
        sure: number | null
        foundAt: string | null
        document: {
          name: string
          title: string
          version: number
          address: string | null
        } | null
        contradicts: boolean
        step: number | null
        graph: {
          title: string
          from: Record<string, string>
          to: Record<string, string>
          link: Record<string, string>
        } | null
      }>
      gone: number
      isUndecided: boolean
      isComparing: boolean
      notAsked: Array<string>
      missing: "away" | "kept" | null
    }
  }
  /** All facts of a base as one picture: a circle for each kind of things, and lines for what joins them, each with how many there are. A circle that is open has groups or things inside. At most 2,000 circles and lines, the strongest lines first. Only what the caller may read is counted. */
  'knowledge_facts.whole': {
    params: {
      area: string
      base: string
    }
    query: {
      kind?: string
      link?: string
      document?: string
      since?: string
      until?: string
      sure?: number
      confirmed?: "yes" | "person" | "rule" | "no" | "all"
      open?: string
      thing?: string
    }
    body: undefined
    answer: {
      version: number
      things: number
      facts: number
      circles: Array<{
        place: string
        inside: string | null
        kind: string
        what: "kind" | "around" | "names" | "rest" | "thing"
        thing: {
          id: string
          kind: string
          name: string
        } | null
        names: [string, string] | null
        things: number
        facts: number
        opens: boolean
        isOpen: boolean
      }>
      lines: Array<{
        from: string
        to: string
        link: string
        facts: number
      }>
      left: {
        lines: number
        facts: number
      }
      isCrowded: boolean
      isPart: boolean
      at: Array<{
        thing: string
        place: string
      }>
    }
  }
  /** The things of the picture as a list, or those of one place in it, each with how many of these facts name it. */
  'knowledge_facts.whole_things': {
    params: {
      area: string
      base: string
    }
    query: {
      kind?: string
      link?: string
      document?: string
      since?: string
      until?: string
      sure?: number
      confirmed?: "yes" | "person" | "rule" | "no" | "all"
      place?: string
      of?: string
      search?: string
      sort?: "facts" | "name"
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      things: Array<{
        id: string
        kind: string
        name: string
        facts: number
      }>
      count: number
      isPart: boolean
      next: string | null
    }
  }
  /** The facts of the picture with their words and documents, in the order in which they were found. */
  'knowledge_facts.whole_facts': {
    params: {
      area: string
      base: string
    }
    query: {
      kind?: string
      link?: string
      document?: string
      since?: string
      until?: string
      sure?: number
      confirmed?: "yes" | "person" | "rule" | "no" | "all"
      from?: string
      to?: string
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      facts: Array<{
        id: string
        from: {
          id: string
          kind: string
          name: string
          written: string
        }
        link: string
        to: {
          id: string
          kind: string
          name: string
          written: string
        }
        words: string
        place: string
        part: number
        state: "draft" | "approved" | "refused" | "gone"
        decided: {
          by: {
            kind: "person" | "access_key" | "system"
            id: string
            name: string | null
          }
          at: string
          byRule: boolean
        } | null
        sure: number | null
        foundAt: string
        document: {
          name: string
          title: string
          version: number
          address: string | null
        }
        contradicts: boolean
      }>
      count: number | null
      next: string | null
      notAsked: Array<string>
    }
  }
  /** What somebody should look at in all approved facts: names that can mean the same thing, relations that contradict each other, things to which no approved fact leads, and kinds with one thing alone. */
  'knowledge_facts.whole_looks': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: undefined
    answer: {
      pairs: number
      contradictions: {
        count: number
        first: Array<{
          thing: {
            id: string
            kind: string
            name: string
          }
          link: string
          side: "from" | "to"
          others: number
        }>
      }
      alone: {
        count: number
        first: Array<{
          thing: {
            id: string
            kind: string
            name: string
          }
          why: "waits" | "gone" | "refused"
          fact: {
            id: string
            from: {
              id: string
              kind: string
              name: string
              written: string
            }
            link: string
            to: {
              id: string
              kind: string
              name: string
              written: string
            }
            words: string
            place: string
            part: number
            state: "draft" | "approved" | "refused" | "gone"
            decided: {
              by: {
                kind: "person" | "access_key" | "system"
                id: string
                name: string | null
              }
              at: string
              byRule: boolean
            } | null
            sure: number | null
            foundAt: string
            document: {
              name: string
              title: string
              version: number
              address: string | null
            }
            contradicts: boolean
          }
          document: string
        }>
      }
      single: Array<{
        kind: string
        thing: {
          id: string
          kind: string
          name: string
        }
      }>
      isPart: boolean
    }
  }
  /** The shortest way between two things over these facts, whichever way round each of them is said. */
  'knowledge_facts.whole_way': {
    params: {
      area: string
      base: string
    }
    query: {
      kind?: string
      link?: string
      document?: string
      since?: string
      until?: string
      sure?: number
      confirmed?: "yes" | "person" | "rule" | "no" | "all"
      start: string
      end: string
    }
    body: undefined
    answer: {
      start: {
        id: string
        kind: string
        name: string
      } | null
      end: {
        id: string
        kind: string
        name: string
      } | null
      steps: Array<{
        fact: {
          id: string
          from: {
            id: string
            kind: string
            name: string
            written: string
          }
          link: string
          to: {
            id: string
            kind: string
            name: string
            written: string
          }
          words: string
          place: string
          part: number
          state: "draft" | "approved" | "refused" | "gone"
          decided: {
            by: {
              kind: "person" | "access_key" | "system"
              id: string
              name: string | null
            }
            at: string
            byRule: boolean
          } | null
          sure: number | null
          foundAt: string
          document: {
            name: string
            title: string
            version: number
            address: string | null
          }
          contradicts: boolean
        }
        isBack: boolean
        to: {
          id: string
          kind: string
          name: string
        }
      }> | null
      isPart: boolean
      notAsked: Array<string>
    }
  }
  /** All these facts and their things as a file for other programs. That somebody has taken it stands in the record of the area. */
  'knowledge_facts.whole_file': {
    params: {
      area: string
      base: string
    }
    query: {
      kind?: string
      link?: string
      document?: string
      since?: string
      until?: string
      sure?: number
      confirmed?: "yes" | "person" | "rule" | "no" | "all"
      format?: "json" | "graphml"
    }
    body: undefined
    answer: unknown
  }
  /** The websites and the places in document systems that a knowledge base reads again by itself: what is read, how often, when it was read the last time and what was new. For whoever changes its documents. */
  'knowledge_bases.sources': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: undefined
    answer: {
      timeZone: string
      sources: Array<{
        id: string
        kind: string
        title: string
        website: {
          start: Array<string>
          take: Array<string>
          leave: Array<string>
          depth: number
          most: number
          files: boolean
          connection: string | null
          read: "plain" | "browser" | "auto"
          waitsFor: string | null
          leavesOut: string | null
          places: Array<string>
        } | null
        system: {
          connection: string
          place: string
          placeKind: string
          names: Array<string>
          url: string | null
          rights: "there" | "base"
        } | null
        repeats: string | null
        atOnce: boolean | null
        news: {
          state: "arrive" | "asked" | "looks" | "off"
          why: string | null
          aboutWhy: string | null
          message: string | null
          address: string | null
          since: string | null
          noticeAt: string | null
          renewsAt: string | null
          taken: number
          refused: number
          repeated: number
          lookedAt: string | null
          lookAt: string | null
          rightsAt: string | null
        } | null
        nextAt: string | null
        pausedAt: string | null
        pausedBy: {
          id: string
          name: string | null
        } | null
        failures: number
        documents: number
        closed: Array<{
          why: string
          message: string
          count: number
        }>
        last: {
          number: number
          state: "open" | "done" | "in_part" | "failed" | "stopped"
          by: {
            kind: "person" | "access_key" | "system"
            id: string
            name: string | null
          }
          begunAt: string
          endedAt: string | null
          restsUntil: string | null
          why: string | null
          aboutWhy: string | null
          message: string | null
          isCut: boolean
          pages: Record<string, number> | null
          marked: number
          change: number | null
          because: "notice" | "look" | null
          heard: number
          rights: number
          groups: number
        } | null
        open: {
          number: number
          state: "open" | "done" | "in_part" | "failed" | "stopped"
          by: {
            kind: "person" | "access_key" | "system"
            id: string
            name: string | null
          }
          begunAt: string
          endedAt: string | null
          restsUntil: string | null
          why: string | null
          aboutWhy: string | null
          message: string | null
          isCut: boolean
          pages: Record<string, number> | null
          marked: number
          change: number | null
          because: "notice" | "look" | null
          heard: number
          rights: number
          groups: number
          asked: number
          known: number
        } | null
        madeBy: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        madeAt: string
        changedAt: string
        seen: string
        may: {
          change: boolean
          set: boolean
        }
      }>
      mayAdd: boolean
      systems: Array<{
        connection: string
        system: string
        title: string
      }> | null
      noBrowser: {
        why: "no_service" | "switched_off" | "no_readers" | "away"
        message: string
      } | null
    }
  }
  /** Adds a website, or a place in a document system, to a knowledge base. It is read at once in the background, and then as often as `repeats` says: each page is a document, and only pages that are new, changed or gone make a new version. For the owner of the base and an administrator; only an administrator lets it sign in with a connection, and chooses a place in a document system. */
  'knowledge_bases.add_source': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      title?: string
      repeats?: string | null
      website?: {
        start: Array<string>
        take?: Array<string>
        leave?: Array<string>
        depth?: number
        most?: number
        files?: boolean
        connection?: string | null
        read?: "plain" | "browser" | "auto"
        waitsFor?: string | null
        leavesOut?: string | null
        places?: Array<string>
      }
      system?: {
        connection: string
        place: string
        rights?: "there" | "base"
      }
      atOnce?: boolean
    }
    answer: {
      id: string
      kind: string
      title: string
      website: {
        start: Array<string>
        take: Array<string>
        leave: Array<string>
        depth: number
        most: number
        files: boolean
        connection: string | null
        read: "plain" | "browser" | "auto"
        waitsFor: string | null
        leavesOut: string | null
        places: Array<string>
      } | null
      system: {
        connection: string
        place: string
        placeKind: string
        names: Array<string>
        url: string | null
        rights: "there" | "base"
      } | null
      repeats: string | null
      atOnce: boolean | null
      news: {
        state: "arrive" | "asked" | "looks" | "off"
        why: string | null
        aboutWhy: string | null
        message: string | null
        address: string | null
        since: string | null
        noticeAt: string | null
        renewsAt: string | null
        taken: number
        refused: number
        repeated: number
        lookedAt: string | null
        lookAt: string | null
        rightsAt: string | null
      } | null
      nextAt: string | null
      pausedAt: string | null
      pausedBy: {
        id: string
        name: string | null
      } | null
      failures: number
      documents: number
      closed: Array<{
        why: string
        message: string
        count: number
      }>
      last: {
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
      } | null
      open: {
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
        asked: number
        known: number
      } | null
      madeBy: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      madeAt: string
      changedAt: string
      seen: string
      may: {
        change: boolean
        set: boolean
      }
    }
  }
  /** What an administrator can choose from in a document system: its sites, drives and spaces, and with `within` what is in one of them. The names are those that the account of the connection sees. Nothing of the texts is read. */
  'knowledge_bases.source_places': {
    params: {
      area: string
      base: string
    }
    query: {
      connection: string
      within?: string
      page?: string
      search?: string
    }
    body: undefined
    answer: {
      system: string
      hasRights: boolean
      isSearched: boolean
      places: Array<{
        id: string
        kind: string
        name: string
        url: string | null
        access: "read" | "none"
        holds?: {
          count: number
          more: boolean
        }
      }>
      next: string | null
      more?: boolean
    }
  }
  /** Reads one page of a website as a source with these settings would, and shows what it takes, and what a browser saw when one was asked. Nothing of it comes into the knowledge base. The rules of a reading hold here too: robots.txt, the pace, the hosts and the sign-in. For the owner of the base and an administrator. */
  'knowledge_bases.try_page': {
    params: {
      area: string
      base: string
    }
    query: undefined
    body: {
      address: string
      source?: string
      website?: {
        start?: Array<string>
        take?: Array<string>
        leave?: Array<string>
        depth?: number
        most?: number
        files?: boolean
        connection?: string | null
        read?: "plain" | "browser" | "auto"
        waitsFor?: string | null
        leavesOut?: string | null
        places?: Array<string>
      }
    }
    answer: {
      address: string
      led: Array<string>
      how: {
        way: "plain" | "browser"
        ms: number
        why?: string
        words?: number
        refused?: Array<string>
        isWhole?: boolean
      } | null
      why: string | null
      message: string | null
      status: number | null
      leadsTo: string | null
      title: string | null
      text: string
      words: number
      isCut: boolean
      links: number
      marks: Array<string>
      picture: string | null
    }
  }
  /** One source of a knowledge base, with its last reading and the one that goes on. */
  'knowledge_bases.source': {
    params: {
      area: string
      base: string
      source: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      kind: string
      title: string
      website: {
        start: Array<string>
        take: Array<string>
        leave: Array<string>
        depth: number
        most: number
        files: boolean
        connection: string | null
        read: "plain" | "browser" | "auto"
        waitsFor: string | null
        leavesOut: string | null
        places: Array<string>
      } | null
      system: {
        connection: string
        place: string
        placeKind: string
        names: Array<string>
        url: string | null
        rights: "there" | "base"
      } | null
      repeats: string | null
      atOnce: boolean | null
      news: {
        state: "arrive" | "asked" | "looks" | "off"
        why: string | null
        aboutWhy: string | null
        message: string | null
        address: string | null
        since: string | null
        noticeAt: string | null
        renewsAt: string | null
        taken: number
        refused: number
        repeated: number
        lookedAt: string | null
        lookAt: string | null
        rightsAt: string | null
      } | null
      nextAt: string | null
      pausedAt: string | null
      pausedBy: {
        id: string
        name: string | null
      } | null
      failures: number
      documents: number
      closed: Array<{
        why: string
        message: string
        count: number
      }>
      last: {
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
      } | null
      open: {
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
        asked: number
        known: number
      } | null
      madeBy: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      madeAt: string
      changedAt: string
      seen: string
      may: {
        change: boolean
        set: boolean
      }
    }
  }
  /** Changes the name of a source, how often it is read, or what it takes. With other pages or another place it is read once more at once, and pages that it does not take any more go with that reading. For the owner of the base and an administrator. */
  'knowledge_bases.set_source': {
    params: {
      area: string
      base: string
      source: string
    }
    query: undefined
    body: {
      title?: string
      repeats?: string | null
      website?: {
        start?: Array<string>
        take?: Array<string>
        leave?: Array<string>
        depth?: number
        most?: number
        files?: boolean
        connection?: string | null
        read?: "plain" | "browser" | "auto"
        waitsFor?: string | null
        leavesOut?: string | null
        places?: Array<string>
      }
      system?: {
        connection?: string
        place?: string
        rights?: "there" | "base"
      }
      atOnce?: boolean
      seen?: string
    }
    answer: {
      id: string
      kind: string
      title: string
      website: {
        start: Array<string>
        take: Array<string>
        leave: Array<string>
        depth: number
        most: number
        files: boolean
        connection: string | null
        read: "plain" | "browser" | "auto"
        waitsFor: string | null
        leavesOut: string | null
        places: Array<string>
      } | null
      system: {
        connection: string
        place: string
        placeKind: string
        names: Array<string>
        url: string | null
        rights: "there" | "base"
      } | null
      repeats: string | null
      atOnce: boolean | null
      news: {
        state: "arrive" | "asked" | "looks" | "off"
        why: string | null
        aboutWhy: string | null
        message: string | null
        address: string | null
        since: string | null
        noticeAt: string | null
        renewsAt: string | null
        taken: number
        refused: number
        repeated: number
        lookedAt: string | null
        lookAt: string | null
        rightsAt: string | null
      } | null
      nextAt: string | null
      pausedAt: string | null
      pausedBy: {
        id: string
        name: string | null
      } | null
      failures: number
      documents: number
      closed: Array<{
        why: string
        message: string
        count: number
      }>
      last: {
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
      } | null
      open: {
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
        asked: number
        known: number
      } | null
      madeBy: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      madeAt: string
      changedAt: string
      seen: string
      may: {
        change: boolean
        set: boolean
      }
    }
  }
  /** The knowledge base does not read this source any more. `documents`: `go` takes out everything that it has brought, in one change that can be undone like any other; `stay` keeps it as it is now, which cannot be with documents that have the rights of another system. For the owner of the base and an administrator. */
  'knowledge_bases.delete_source': {
    params: {
      area: string
      base: string
      source: string
    }
    query: {
      documents: "go" | "stay"
    }
    body: undefined
    answer: {
      change: number | null
    }
  }
  /** Reads the source now, in the background, also while it is paused. When it is being read already, nothing else begins. For whoever changes the documents of the base. */
  'knowledge_bases.read_source': {
    params: {
      area: string
      base: string
      source: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      kind: string
      title: string
      website: {
        start: Array<string>
        take: Array<string>
        leave: Array<string>
        depth: number
        most: number
        files: boolean
        connection: string | null
        read: "plain" | "browser" | "auto"
        waitsFor: string | null
        leavesOut: string | null
        places: Array<string>
      } | null
      system: {
        connection: string
        place: string
        placeKind: string
        names: Array<string>
        url: string | null
        rights: "there" | "base"
      } | null
      repeats: string | null
      atOnce: boolean | null
      news: {
        state: "arrive" | "asked" | "looks" | "off"
        why: string | null
        aboutWhy: string | null
        message: string | null
        address: string | null
        since: string | null
        noticeAt: string | null
        renewsAt: string | null
        taken: number
        refused: number
        repeated: number
        lookedAt: string | null
        lookAt: string | null
        rightsAt: string | null
      } | null
      nextAt: string | null
      pausedAt: string | null
      pausedBy: {
        id: string
        name: string | null
      } | null
      failures: number
      documents: number
      closed: Array<{
        why: string
        message: string
        count: number
      }>
      last: {
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
      } | null
      open: {
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
        asked: number
        known: number
      } | null
      madeBy: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      madeAt: string
      changedAt: string
      seen: string
      may: {
        change: boolean
        set: boolean
      }
    }
  }
  /** The source is not read any more by itself until somebody lets it go on. A reading that goes on ends, and its documents stay as they are. For whoever changes the documents of the base. */
  'knowledge_bases.pause_source': {
    params: {
      area: string
      base: string
      source: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      kind: string
      title: string
      website: {
        start: Array<string>
        take: Array<string>
        leave: Array<string>
        depth: number
        most: number
        files: boolean
        connection: string | null
        read: "plain" | "browser" | "auto"
        waitsFor: string | null
        leavesOut: string | null
        places: Array<string>
      } | null
      system: {
        connection: string
        place: string
        placeKind: string
        names: Array<string>
        url: string | null
        rights: "there" | "base"
      } | null
      repeats: string | null
      atOnce: boolean | null
      news: {
        state: "arrive" | "asked" | "looks" | "off"
        why: string | null
        aboutWhy: string | null
        message: string | null
        address: string | null
        since: string | null
        noticeAt: string | null
        renewsAt: string | null
        taken: number
        refused: number
        repeated: number
        lookedAt: string | null
        lookAt: string | null
        rightsAt: string | null
      } | null
      nextAt: string | null
      pausedAt: string | null
      pausedBy: {
        id: string
        name: string | null
      } | null
      failures: number
      documents: number
      closed: Array<{
        why: string
        message: string
        count: number
      }>
      last: {
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
      } | null
      open: {
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
        asked: number
        known: number
      } | null
      madeBy: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      madeAt: string
      changedAt: string
      seen: string
      may: {
        change: boolean
        set: boolean
      }
    }
  }
  /** The source is read by itself again, at the next time of its schedule. */
  'knowledge_bases.resume_source': {
    params: {
      area: string
      base: string
      source: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      kind: string
      title: string
      website: {
        start: Array<string>
        take: Array<string>
        leave: Array<string>
        depth: number
        most: number
        files: boolean
        connection: string | null
        read: "plain" | "browser" | "auto"
        waitsFor: string | null
        leavesOut: string | null
        places: Array<string>
      } | null
      system: {
        connection: string
        place: string
        placeKind: string
        names: Array<string>
        url: string | null
        rights: "there" | "base"
      } | null
      repeats: string | null
      atOnce: boolean | null
      news: {
        state: "arrive" | "asked" | "looks" | "off"
        why: string | null
        aboutWhy: string | null
        message: string | null
        address: string | null
        since: string | null
        noticeAt: string | null
        renewsAt: string | null
        taken: number
        refused: number
        repeated: number
        lookedAt: string | null
        lookAt: string | null
        rightsAt: string | null
      } | null
      nextAt: string | null
      pausedAt: string | null
      pausedBy: {
        id: string
        name: string | null
      } | null
      failures: number
      documents: number
      closed: Array<{
        why: string
        message: string
        count: number
      }>
      last: {
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
      } | null
      open: {
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
        asked: number
        known: number
      } | null
      madeBy: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      madeAt: string
      changedAt: string
      seen: string
      may: {
        change: boolean
        set: boolean
      }
    }
  }
  /** What became of each page with the last reading: new, changed, the same, gone, closed by the site, not to be read, and why. `group` is one of `new`, `changed`, `same`, `double`, `moved`, `missing`, `gone`, `closed`, `broken`, `unreadable`, `left_out`, or several with a comma between them. For whoever changes the documents of the base. */
  'knowledge_bases.source_pages': {
    params: {
      area: string
      base: string
      source: string
    }
    query: {
      group?: string
      search?: string
      marked?: "true" | "false"
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      groups: Record<string, number>
      marked: number
      count: number
      pages: Array<{
        address: string
        title: string | null
        group: "new" | "changed" | "same" | "double" | "moved" | "missing" | "gone" | "closed" | "broken" | "unreadable" | "left_out"
        why: string | null
        message: string | null
        sameAs: string | null
        leadsTo: string | null
        status: number | null
        foundOn: string | null
        depth: number
        missed: number
        marks: Array<string>
        change: number | null
        leftOutBy: {
          id: string
          name: string | null
        } | null
        how: {
          way: "plain" | "browser"
          ms: number
          why?: string
          words?: number
          refused?: Array<string>
          isWhole?: boolean
        } | null
        url: string | null
        folder: string | null
      }>
      next: string | null
    }
  }
  /** A page whose document somebody has taken out comes back: the source is read now, and from then on it is kept up to date like the others. For whoever changes the documents of the base. */
  'knowledge_bases.take_page_again': {
    params: {
      area: string
      base: string
      source: string
    }
    query: undefined
    body: {
      address: string
    }
    answer: null
  }
  /** The last readings of a source, the newest first: who asked for each, how it ended, and how many pages were new, changed and gone. */
  'knowledge_bases.source_readings': {
    params: {
      area: string
      base: string
      source: string
    }
    query: {
      after?: number
      limit?: number
    }
    body: undefined
    answer: {
      readings: Array<{
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
      }>
    }
  }
  /** What came in from a source: only the readings that have brought something, or after which other people may read a document, the newest first, with one of the documents and how long it took until it was found. For whoever changes the documents of the base. */
  'knowledge_bases.source_news': {
    params: {
      area: string
      base: string
      source: string
    }
    query: {
      after?: number
      limit?: number
    }
    body: undefined
    answer: {
      news: Array<{
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
        title: string | null
        what: "put" | "remove" | null
        foundAfterMs: number | null
      }>
    }
  }
  /** Asks the document system of a source for notices once more, in the background: after somebody has opened the address of this Runtime, or has given the account the right for it. For whoever changes the documents of the base. */
  'knowledge_bases.ask_for_notices': {
    params: {
      area: string
      base: string
      source: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      kind: string
      title: string
      website: {
        start: Array<string>
        take: Array<string>
        leave: Array<string>
        depth: number
        most: number
        files: boolean
        connection: string | null
        read: "plain" | "browser" | "auto"
        waitsFor: string | null
        leavesOut: string | null
        places: Array<string>
      } | null
      system: {
        connection: string
        place: string
        placeKind: string
        names: Array<string>
        url: string | null
        rights: "there" | "base"
      } | null
      repeats: string | null
      atOnce: boolean | null
      news: {
        state: "arrive" | "asked" | "looks" | "off"
        why: string | null
        aboutWhy: string | null
        message: string | null
        address: string | null
        since: string | null
        noticeAt: string | null
        renewsAt: string | null
        taken: number
        refused: number
        repeated: number
        lookedAt: string | null
        lookAt: string | null
        rightsAt: string | null
      } | null
      nextAt: string | null
      pausedAt: string | null
      pausedBy: {
        id: string
        name: string | null
      } | null
      failures: number
      documents: number
      closed: Array<{
        why: string
        message: string
        count: number
      }>
      last: {
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
      } | null
      open: {
        number: number
        state: "open" | "done" | "in_part" | "failed" | "stopped"
        by: {
          kind: "person" | "access_key" | "system"
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
        restsUntil: string | null
        why: string | null
        aboutWhy: string | null
        message: string | null
        isCut: boolean
        pages: Record<string, number> | null
        marked: number
        change: number | null
        because: "notice" | "look" | null
        heard: number
        rights: number
        groups: number
        asked: number
        known: number
      } | null
      madeBy: {
        kind: "person" | "access_key" | "system"
        id: string
        name: string | null
      }
      madeAt: string
      changedAt: string
      seen: string
      may: {
        change: boolean
        set: boolean
      }
    }
  }
  /** Takes what Microsoft Graph says about a change in SharePoint, so that the sources of knowledge bases there ask at once what is new. The Runtime gives Microsoft this address by itself. */
  'notices.sharepoint': {
    params: undefined
    query: {
      area?: string
      channel?: string
      validationToken?: string
    }
    body: Blob
    answer: unknown
  }
  /** Takes what Google says about a change in Google Drive, so that the sources of knowledge bases there ask at once what is new. Everything stands in the headers `X-Goog-…`. The Runtime gives Google this address by itself. */
  'notices.drive': {
    params: undefined
    query: {
      area?: string
      channel?: string
    }
    body: Blob
    answer: null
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
      proposals: number
      agents: Array<{
        package: string
        agent: string
      }>
      timeZone: string
    }
  }
  /** The entries of all agents and programs of the area, what was written last first, 50 at a time. Without those of tries. */
  'memory.entries': {
    params: {
      area: string
    }
    query: {
      from?: "programs" | "agents"
      source?: string
      kind?: string
      package?: string
      agent?: string
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      entries: Array<{
        memory: string
        package: string
        agent: string
        about: {
          field: string
          is: "plain" | "hidden" | "long"
          value: string | null
        } | null
        number: number
        version: number
        text: string
        at: string
        until: string
        run: string | null
        case: string | null
        by: {
          id: string
          name: string | null
        } | null
        kind: string | null
        kindBy: "writer" | "rule" | "model" | "person" | null
        weight: {
          today: number
          worth: number
          age: number
          importance: "low" | "usual" | "high"
          fades: "never" | "year" | "quarter" | "month"
          by: "person" | "kind" | "area"
          since: string
          isRead: boolean
          set: {
            importance: "low" | "usual" | "high" | null
            fades: "never" | "year" | "quarter" | "month" | null
          }
        } | null
        program: {
          name: string | null
          source: string
          at: string
        } | null
        isHeld: boolean
      }>
      next: string | null
      sources: Array<string>
      kinds: Array<string>
      agents: Array<{
        package: string
        agent: string
      }>
      timeZone: string
    }
  }
  /** How many entries of each kind there are, of all agents and programs, or of those that are asked for. Without the kinds that the roles of whoever asks do not see. */
  'memory.kinds': {
    params: {
      area: string
    }
    query: {
      from?: "programs" | "agents"
      source?: string
      package?: string
      agent?: string
    }
    body: undefined
    answer: {
      all: number
      kinds: Array<{
        kind: string
        entries: number
        isOwn: boolean
        isGone: boolean
      }>
      none: number
    }
  }
  /** The entries that say what somebody asks, in the same words or in others, the best one first, 50 at the most. Without those of tries. */
  'memory.find': {
    params: {
      area: string
    }
    query: {
      search: string
      from?: "programs" | "agents"
      source?: string
      kind?: string
      package?: string
      agent?: string
    }
    body: undefined
    answer: {
      entries: Array<{
        memory: string
        package: string
        agent: string
        about: {
          field: string
          is: "plain" | "hidden" | "long"
          value: string | null
        } | null
        number: number
        version: number
        text: string
        at: string
        until: string
        run: string | null
        case: string | null
        by: {
          id: string
          name: string | null
        } | null
        kind: string | null
        kindBy: "writer" | "rule" | "model" | "person" | null
        weight: {
          today: number
          worth: number
          age: number
          importance: "low" | "usual" | "high"
          fades: "never" | "year" | "quarter" | "month"
          by: "person" | "kind" | "area"
          since: string
          isRead: boolean
          set: {
            importance: "low" | "usual" | "high" | null
            fades: "never" | "year" | "quarter" | "month" | null
          }
        } | null
        program: {
          name: string | null
          source: string
          at: string
        } | null
        isHeld: boolean
        found: "words" | "meaning" | "both"
        likeness: number | null
      }>
      more: boolean
      without: "no_model" | "not_ready" | "away" | "late" | "kept" | "no_vector" | "only_codes" | "too_many" | "service_away" | null
      about: Array<{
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
      moreAbout: boolean
      sources: Array<string>
      agents: Array<{
        package: string
        agent: string
      }>
      timeZone: string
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
          agreedBy: {
            id: string
            name: string | null
          } | null
          by: {
            id: string
            name: string | null
          } | null
          reason: string | null
          kind: string | null
          program: {
            name: string | null
            source: string
            at: string
          } | null
        }>
        kindBy: "writer" | "rule" | "model" | "person" | null
        weight: {
          today: number
          worth: number
          age: number
          importance: "low" | "usual" | "high"
          fades: "never" | "year" | "quarter" | "month"
          by: "person" | "kind" | "area"
          since: string
          isRead: boolean
          set: {
            importance: "low" | "usual" | "high" | null
            fades: "never" | "year" | "quarter" | "month" | null
          }
        } | null
        isHeld: boolean
      }>
      without: number
      kinds: Array<string>
      hold: {
        reason: string
        by: {
          id: string
          name: string | null
        }
        at: string
      } | null
      others: Array<{
        id: string
        package: string
        agent: string
        entries: number
      }>
      timeZone: string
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
  /** Says what an entry is, how important it is, and how fast it fades. What is left out stays, and null means: as the settings of the area say. Its text stays as it is. Refused (`conflict`): `changed`, when the entry is another one by now, or somebody has said something else than what stands in `seen`. */
  'memory.set_entry': {
    params: {
      area: string
      memory: string
      number: string
    }
    query: undefined
    body: {
      version: number
      seen: {
        kind: string | null
        importance: "low" | "usual" | "high" | null
        fades: "never" | "year" | "quarter" | "month" | null
      }
      kind?: string | null
      importance?: "low" | "usual" | "high" | null
      fades?: "never" | "year" | "quarter" | "month" | null
    }
    answer: null
  }
  /** Deletes an entry with everything that stood in it before. Refused (`conflict`): `changed`, and `held`, when it has to stay for a legal case. */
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
  /** Deletes everything that this agent remembers about this subject. What has to stay for a legal case stays; when that is all of it, the answer is `conflict` with the reason `held`. */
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
  /** Deletes everything that any agent of the area remembers about the subject of this memory. What has to stay for a legal case stays. */
  'memory.delete_subject': {
    params: {
      area: string
      memory: string
    }
    query: undefined
    body: {
      reason: string
    }
    answer: {
      entries: number
      held: number
      proposals: number
      left: number
    }
  }
  /** Keeps what this agent remembers about this subject for a legal case: from now on nothing deletes it, not by hand, not after its time and not with the personal data of a case. Agents read it as long as before. */
  'memory.hold': {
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
  /** Ends the hold: from now on the entries go as before, and those whose time is over go the next night. */
  'memory.end_hold': {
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
  /** How many entries there are, by agent and by the month in which they were written, how many of them an agent has read, and how many nobody has used for a year. */
  'memory.growth': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      months: Array<string>
      counts: Array<{
        package: string
        agent: string
        month: number
        entries: number
        used: number
      }>
      idle: number
      deletions: Array<{
        id: string
        what: "unused" | "subject" | "own" | "found"
        entries: number
        left: number
        at: string
      }>
      timeZone: string
    }
  }
  /** The entries that no agent has read and nobody has written for a year, what lies there the longest first, 100 at a time. */
  'memory.unused': {
    params: {
      area: string
    }
    query: {
      before?: string
      after?: string
    }
    body: undefined
    answer: {
      before: string
      entries: Array<{
        memory: string
        package: string
        agent: string
        about: {
          field: string
          is: "plain" | "hidden" | "long"
          value: string | null
        } | null
        number: number
        version: number
        text: string
        at: string
        until: string
        run: string | null
        case: string | null
        by: {
          id: string
          name: string | null
        } | null
        kind: string | null
        kindBy: "writer" | "rule" | "model" | "person" | null
        weight: {
          today: number
          worth: number
          age: number
          importance: "low" | "usual" | "high"
          fades: "never" | "year" | "quarter" | "month"
          by: "person" | "kind" | "area"
          since: string
          isRead: boolean
          set: {
            importance: "low" | "usual" | "high" | null
            fades: "never" | "year" | "quarter" | "month" | null
          }
        } | null
        program: {
          name: string | null
          source: string
          at: string
        } | null
        isHeld: boolean
        usedAt: string | null
        idleSince: string
      }>
      next: string | null
      timeZone: string
    }
  }
  /** Deletes together what nobody has used since `before`, up to 10,000 entries, without those in `without`. What an agent has read meanwhile stays, and so does what has to stay for a legal case. */
  'memory.delete_unused': {
    params: {
      area: string
    }
    query: undefined
    body: {
      before: string
      without?: Array<{
        memory: string
        number: number
      }>
      reason: string
    }
    answer: {
      entries: number
      held: number
      proposals: number
      left: number
    }
  }
  /** The areas in which agents remember something about whoever is signed in, or in which this person has objected to that, also those in which they have no role. */
  'my_memory.areas': {
    params: undefined
    query: undefined
    body: undefined
    answer: {
      areas: Array<{
        id: string
        name: string
        entries: number
        proposals: number
        objectedAt: string | null
      }>
    }
  }
  /** What agents remember about whoever is signed in, what was written last first, 50 at a time. `areas.<id>.memory.people` of the settings says which field of an input names a person, and by what. */
  'my_memory.list': {
    params: {
      area: string
    }
    query: {
      after?: string
    }
    body: undefined
    answer: {
      foundBy: Array<{
        field: string
        value: string
        by: "email" | "group"
      }>
      isSetUp: boolean
      entries: Array<{
        memory: string
        package: string
        agent: string
        about: {
          field: string
          is: "plain" | "hidden" | "long"
          value: string | null
        }
        number: number
        version: number
        text: string
        at: string
        until: string
        run: string | null
        case: string | null
        by: {
          id: string
          name: string | null
        } | null
        kind: string | null
        kindBy: "writer" | "rule" | "model" | "person" | null
        weight: {
          today: number
          worth: number
          age: number
          importance: "low" | "usual" | "high"
          fades: "never" | "year" | "quarter" | "month"
          by: "person" | "kind" | "area"
          since: string
          isRead: boolean
          set: {
            importance: "low" | "usual" | "high" | null
            fades: "never" | "year" | "quarter" | "month" | null
          }
        } | null
        program: {
          name: string | null
          source: string
          at: string
        } | null
        isHeld: boolean
        older: Array<{
          version: number
          text: string
          at: string
          case: string | null
          by: {
            id: string
            name: string | null
          } | null
          program: {
            name: string | null
            source: string
            at: string
          } | null
        }>
      }>
      proposals: Array<{
        id: string
        memory: string
        package: string
        agent: string
        about: {
          field: string
          is: "plain" | "hidden" | "long"
          value: string | null
        } | null
        run: string | null
        case: string | null
        kind: string
        entryKind: string | null
        text: string
        sentence: string | null
        place: string
        program: {
          name: string | null
          source: string
          at: string
        } | null
        overAt: string | null
        against: {
          number: number
          now: {
            version: number
            text: string
          } | null
        } | null
        at: string
        expiresAt: string
      }>
      count: number
      held: number
      agents: number
      alsoAt: string | null
      objectedAt: string | null
      next: string | null
      timeZone: string
    }
  }
  /** Everything that `my_memory.list` shows on all of its pages, as a file to take along: as JSON for programs, or as Markdown to read. */
  'my_memory.export': {
    params: {
      area: string
    }
    query: {
      format?: "json" | "markdown"
      language?: "en" | "de"
    }
    body: undefined
    answer: {
      format: "nexgile.my-memory/v1"
      objectedAt: string | null
      entries: Array<{
        memory: string
        package: string
        agent: string
        about: {
          field: string
          is: "plain" | "hidden" | "long"
          value: string | null
        }
        number: number
        version: number
        text: string
        at: string
        until: string
        run: string | null
        case: string | null
        by: {
          id: string
          name: string | null
        } | null
        kind: string | null
        kindBy: "writer" | "rule" | "model" | "person" | null
        weight: {
          today: number
          worth: number
          age: number
          importance: "low" | "usual" | "high"
          fades: "never" | "year" | "quarter" | "month"
          by: "person" | "kind" | "area"
          since: string
          isRead: boolean
          set: {
            importance: "low" | "usual" | "high" | null
            fades: "never" | "year" | "quarter" | "month" | null
          }
        } | null
        program: {
          name: string | null
          source: string
          at: string
        } | null
        isHeld: boolean
        older: Array<{
          version: number
          text: string
          at: string
          case: string | null
          by: {
            id: string
            name: string | null
          } | null
          program: {
            name: string | null
            source: string
            at: string
          } | null
        }>
      }>
      proposals: Array<{
        id: string
        memory: string
        package: string
        agent: string
        about: {
          field: string
          is: "plain" | "hidden" | "long"
          value: string | null
        } | null
        run: string | null
        case: string | null
        kind: string
        entryKind: string | null
        text: string
        sentence: string | null
        place: string
        program: {
          name: string | null
          source: string
          at: string
        } | null
        overAt: string | null
        against: {
          number: number
          now: {
            version: number
            text: string
          } | null
        } | null
        at: string
        expiresAt: string
      }>
    }
  }
  /** Puts an entry about whoever is signed in right. Refused (`conflict`): `changed`, when it is another version by now, `hidden`, when the text holds a value that the area hides, `harmful`, when it can hurt people, and `marked`, when it looks like an order to an agent. */
  'my_memory.correct': {
    params: {
      area: string
      memory: string
      number: string
    }
    query: undefined
    body: {
      version: number
      text: string
    }
    answer: null
  }
  /** Deletes an entry about whoever is signed in, with everything that stood in it before. Refused (`conflict`): `changed`, and `held`, when it has to stay for a legal case. */
  'my_memory.delete_entry': {
    params: {
      area: string
      memory: string
      number: string
    }
    query: undefined
    body: {
      version: number
    }
    answer: null
  }
  /** Deletes everything that agents remember about whoever is signed in. What has to stay for a legal case stays. */
  'my_memory.delete': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      entries: number
      held: number
      proposals: number
      left: number
    }
  }
  /** From now on neither an agent nor a program writes anything new about whoever is signed in. What is there stays until they delete it, and what waits for the yes of somebody else goes. Refused (`conflict`) with `not_set_up`, when the area has no field that says who they are. */
  'my_memory.object': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** Something may be remembered about whoever is signed in again. Without an objection nothing happens. */
  'my_memory.end_objection': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** How often something was kept, read, changed, deleted and refused in the memory of the area: in the last 24 hours by the hour, or in the last 7 or 30 days by the day, and by the agent whose memory it was. */
  'memory.activity': {
    params: {
      area: string
    }
    query: {
      period?: "day" | "week" | "month"
    }
    body: undefined
    answer: {
      times: Array<{
        at: string
        counts: {
          kept: number
          read: number
          changed: number
          deleted: number
          refused: number
        }
      }>
      all: {
        kept: number
        read: number
        changed: number
        deleted: number
        refused: number
      }
      agents: Array<{
        package: string
        agent: string
        counts: {
          kept: number
          read: number
          changed: number
          deleted: number
          refused: number
        }
      }>
      timeZone: string
    }
  }
  /** The last calls to the memory of the area, the newest first, 50 at a time, for 35 days: who has done what in which run, and what was found. It keeps no text and no question of its own. */
  'memory.calls': {
    params: {
      area: string
    }
    query: {
      did?: "kept" | "read" | "changed" | "deleted" | "refused" | "known" | "waits"
      by?: "agent" | "program" | "person" | "runtime"
      package?: string
      agent?: string
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      calls: Array<{
        id: string
        at: string
        by: "agent" | "program" | "person" | "runtime"
        who: {
          id: string
          name: string | null
        } | null
        package: string
        agent: string
        run: string | null
        case: string | null
        did: "kept" | "read" | "changed" | "deleted" | "refused" | "known" | "waits"
        why: string
        count: number
        entries: Array<{
          is: "there" | "gone" | "not_yours"
          memory: string | null
          number: number | null
          version: number | null
          about: {
            field: string
            is: "plain" | "hidden" | "long"
            value: string | null
          } | null
          text: string | null
          kind: string | null
          agent: string | null
        }>
      }>
      next: string | null
      timeZone: string
    }
  }
  /** The agents of the active packages that have a memory, for a try: `field` is the field of the input that says whose memory it is. */
  'memory.agents': {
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
        field: string | null
      }>
      timeZone: string
    }
  }
  /** What an agent would get from its memory at this moment for this sentence, in this order, with the score of each entry and with what it does not get because of its rights. Nothing is kept by it, and nothing counts as read. */
  'memory.try': {
    params: {
      area: string
    }
    query: undefined
    body: {
      package: string
      agent: string
      about?: string
      case?: string
      words?: string
    }
    answer: {
      entries: Array<{
        entry: {
          memory: string
          number: number
          version: number
          text: string
          at: string
          kind: string | null
          program: {
            source: string
          } | null
        } | null
        by: "words" | "meaning" | "both" | null
        score: {
          score: number
          fits: number | null
          worth: number
          age: number
        }
        weight: {
          today: number
          worth: number
          age: number
          importance: "low" | "usual" | "high"
          fades: "never" | "year" | "quarter" | "month"
          by: "person" | "kind" | "area"
          since: string
          isRead: boolean
        } | null
      }>
      all: number
      without: "no_model" | "not_ready" | "away" | "late" | "kept" | "no_vector" | "only_codes" | "too_many" | "service_away" | null
      leftOut: Array<{
        kind: string | null
        entries: number
      }>
    }
  }
  /** What is wrong in the memory of the area, in numbers, and when the Runtime has looked for it. Without the kinds that the roles of whoever asks do not see. */
  'memory.health': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      open: {
        same: number
        against: number
        old: number
        no_source: number
        left: number
      }
      undecided: number
      notRead: number
      lookedAt: string | null
      why: "no_money" | "no_price" | "no_model" | "away" | null
      isLooking: boolean
      restsUntil: string | null
      isStopped: boolean
      nextAt: string | null
      rules: {
        at: string
        days: number
        usd: number
      } | null
      timeZone: string
    }
  }
  /** What waits for a person of one kind, what was found last first, 50 at a time, each with its entries as they stand there now. */
  'memory.findings': {
    params: {
      area: string
    }
    query: {
      what: "same" | "against" | "old" | "no_source" | "left"
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      findings: Array<{
        id: string
        what: "same" | "against" | "old" | "no_source" | "left"
        entries: Array<{
          memory: string
          package: string
          agent: string
          about: {
            field: string
            is: "plain" | "hidden" | "long"
            value: string | null
          } | null
          number: number
          version: number
          text: string
          at: string
          until: string
          run: string | null
          case: string | null
          by: {
            id: string
            name: string | null
          } | null
          kind: string | null
          kindBy: "writer" | "rule" | "model" | "person" | null
          weight: {
            today: number
            worth: number
            age: number
            importance: "low" | "usual" | "high"
            fades: "never" | "year" | "quarter" | "month"
            by: "person" | "kind" | "area"
            since: string
            isRead: boolean
            set: {
              importance: "low" | "usual" | "high" | null
              fades: "never" | "year" | "quarter" | "month" | null
            }
          } | null
          program: {
            name: string | null
            source: string
            at: string
          } | null
          isHeld: boolean
          usedAt: string | null
        }>
        stays: {
          memory: string
          number: number
        } | null
        likeness: number | null
        byModel: boolean
        foundAt: string
      }>
      next: string | null
      timeZone: string
    }
  }
  /** Does something about one finding. `join`: of two that say the same `stays` stays, with what people have said about the other one, which is deleted. `choose`: of two that contradict each other `stays` is right, and the other one is deleted. `delete`: an entry by itself goes. `keep`: everything stays as it is, and the next nights do not tell it again. Refused (`conflict`): `gone`, when somebody else has answered it or an entry has changed, and `held`, when what would go has to stay for a legal case. */
  'memory.repair': {
    params: {
      area: string
      finding: string
    }
    query: undefined
    body: {
      does: "join" | "choose" | "delete" | "keep"
      stays?: {
        memory: string
        number: number
      }
    }
    answer: null
  }
  /** Deletes every entry of which this was found: all old ones, all without a source, or all about people who have left. What has to stay for a legal case stays. */
  'memory.delete_found': {
    params: {
      area: string
    }
    query: undefined
    body: {
      what: "old" | "no_source" | "left"
      reason: string
    }
    answer: {
      entries: number
      held: number
      proposals: number
      left: number
    }
  }
  /** Looks for what is wrong now, and not only in the night; a look that rests goes on at once. Refused (`conflict`): `looking`, when somebody is at it, and `off`, when the settings of the area switch the look off. */
  'memory.look': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** How many entries of the memory have no kind and were looked at by nobody, what a model costs at the most to say it, and how far the work is. */
  'memory.old_kinds': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      entries: number
      mostUsd: string | null
      why: "no_model" | "no_price" | null
      job: {
        number: number
        state: "open" | "paused" | "done" | "stopped"
        why: "no_money" | "no_price" | "no_model" | "away" | null
        restsUntil: string | null
        entries: number
        byWords: number
        byModel: number
        without: number
        mostUsd: string
        usd: string
        by: {
          id: string
          name: string
        }
        begunAt: string
        endedAt: string | null
      } | null
      isStopped: boolean
      timeZone: string
    }
  }
  /** Gives the entries without a kind one, in the background: first by the words that the area has for its kinds, which cost nothing, then by a model, for `mostUsd` US dollars at the most; with 0 no model is asked. `begin`: begins it. `go_on`: it waits for a person, and goes on for up to `mostUsd` in all. `stop`: ends it; what was said so far stays. Refused (`conflict`): `under_way`, `none`, `not_waiting`, and `too_little`, when `mostUsd` is not more than what was used up. */
  'memory.give_old_kinds': {
    params: {
      area: string
    }
    query: undefined
    body: {
      does: "begin" | "go_on"
      mostUsd: number
    } | {
      does: "stop"
    }
    answer: {
      entries: number
      mostUsd: string | null
      why: "no_model" | "no_price" | null
      job: {
        number: number
        state: "open" | "paused" | "done" | "stopped"
        why: "no_money" | "no_price" | "no_model" | "away" | null
        restsUntil: string | null
        entries: number
        byWords: number
        byModel: number
        without: number
        mostUsd: string
        usd: string
        by: {
          id: string
          name: string
        }
        begunAt: string
        endedAt: string | null
      } | null
      isStopped: boolean
      timeZone: string
    }
  }
  /** Adds up to 100 entries to what agents remember, or changes them. The same key of the same source is the same entry, so sending it again changes nothing, and another text is its next version. Each entry is looked at by itself: one that is refused does not hold up the others. */
  'memory_entries.put': {
    params: {
      area: string
    }
    query: undefined
    body: {
      entries: Array<{
        owner: Record<string, string | true>
        kind: string
        text: string
        key: string
        source: string
        at?: string
        until?: string
      }>
    }
    answer: {
      entries: Array<{
        is: "kept" | "changed" | "known" | "waits" | "refused"
        key: string | null
        entry: {
          id: string
          version: number
        } | null
        hidden: Array<string>
        why: "invalid" | "hidden" | "harmful" | "marked" | "rules" | "too_long" | "kind" | "owner" | "no_right" | "future" | "over" | "twice" | "other_owner" | "deleted" | "said_no" | "objected" | "full" | null
        message: string | null
      }>
    }
  }
  /** What is remembered about those whom this access key may read about, what was written last first: what programs have sent, and what agents remember by themselves. */
  'memory_entries.list': {
    params: {
      area: string
    }
    query: {
      ownerKind?: string
      owner?: string
      from?: "programs" | "agents"
      kind?: string
      source?: string
      key?: string
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      entries: Array<{
        id: string
        version: number
        owner: Record<string, string | true | null>
        text: string
        kind: string | null
        source: string | null
        key: string | null
        at: string
        writtenAt: string
        until: string
        by: "program" | "agent" | "person"
        agent: {
          package: string
          agent: string
        } | null
      }>
      next: string | null
    }
  }
  /** The entries that say what a program asks, in the same words or in others, the best one first. */
  'memory_entries.find': {
    params: {
      area: string
    }
    query: {
      search: string
      ownerKind?: string
      owner?: string
      from?: "programs" | "agents"
      limit?: number
    }
    body: undefined
    answer: {
      entries: Array<{
        id: string
        version: number
        owner: Record<string, string | true | null>
        text: string
        kind: string | null
        source: string | null
        key: string | null
        at: string
        writtenAt: string
        until: string
        by: "program" | "agent" | "person"
        agent: {
          package: string
          agent: string
        } | null
        found: "words" | "meaning" | "both"
        likeness: number | null
      }>
      more: boolean
      without: "no_model" | "not_ready" | "away" | "late" | "kept" | "no_vector" | "only_codes" | "too_many" | "service_away" | null
    }
  }
  /** One entry with what stood there before, the newest first. */
  'memory_entries.get': {
    params: {
      area: string
      entry: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      version: number
      owner: Record<string, string | true | null>
      text: string
      kind: string | null
      source: string | null
      key: string | null
      at: string
      writtenAt: string
      until: string
      by: "program" | "agent" | "person"
      agent: {
        package: string
        agent: string
      } | null
      versions: Array<{
        version: number
        text: string
        kind: string | null
        source: string | null
        at: string
        writtenAt: string
        by: "program" | "agent" | "person"
        program: string | null
      }>
    }
  }
  /** Writes the next version of an entry that a program has sent. What is left out stays as it is. Refused (`conflict`): `changed`, when it is another version by now. What an agent remembers by itself, a program cannot change. */
  'memory_entries.change': {
    params: {
      area: string
      entry: string
    }
    query: undefined
    body: {
      version: number
      text?: string
      kind?: string
      at?: string
    }
    answer: {
      is: "kept" | "changed" | "known" | "waits" | "refused"
      key: string | null
      entry: {
        id: string
        version: number
      } | null
      hidden: Array<string>
      why: "invalid" | "hidden" | "harmful" | "marked" | "rules" | "too_long" | "kind" | "owner" | "no_right" | "future" | "over" | "twice" | "other_owner" | "deleted" | "said_no" | "objected" | "full" | null
      message: string | null
    }
  }
  /** Deletes an entry that a program has sent, with everything that stood in it before. Its key is free again. Refused (`conflict`): `held`, when it has to stay for a legal case. */
  'memory_entries.delete': {
    params: {
      area: string
      entry: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** What was found worth keeping in cases and waits for a person, the newest first, 50 at a time. */
  'memory.proposals': {
    params: {
      area: string
    }
    query: {
      package?: string
      agent?: string
      after?: string
    }
    body: undefined
    answer: {
      proposals: Array<{
        id: string
        memory: string
        package: string
        agent: string
        about: {
          field: string
          is: "plain" | "hidden" | "long"
          value: string | null
        } | null
        run: string | null
        case: string | null
        kind: string
        entryKind: string | null
        text: string
        sentence: string | null
        place: string
        program: {
          name: string | null
          source: string
          at: string
        } | null
        overAt: string | null
        against: {
          number: number
          now: {
            version: number
            text: string
          } | null
        } | null
        at: string
        expiresAt: string
      }>
      count: number
      next: string | null
      agents: Array<{
        package: string
        agent: string
      }>
      timeZone: string
    }
  }
  /** Says what becomes of a proposal. `keep`: it becomes an entry of its own. `replace`: it becomes the next version of the entry that says something else, of which `version` was read. `refuse`: it is not kept, and the same sentence is not proposed again. Refused (`conflict`): `decided`, when somebody was faster, `changed`, when the other entry is another one by now, `full`, and `held`, when it has to stay for a legal case. */
  'memory.answer_proposal': {
    params: {
      area: string
      proposal: string
    }
    query: undefined
    body: {
      does: "keep"
    } | {
      does: "replace"
      version: number
    } | {
      does: "refuse"
    }
    answer: {
      entry: {
        memory: string
        number: number
        version: number
      } | null
    }
  }
  /** Whoever is signed in says no to something that was found about them and waits for an answer. Refused (`conflict`): `held`, when it has to stay for a legal case. */
  'my_memory.refuse_proposal': {
    params: {
      area: string
      proposal: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** Where the memory of the area is kept: in the database of the Runtime, or in a service of another company, who has said yes to that and why, and how far the entries are on their way. */
  'memory.service': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      entries: number
      service: {
        id: string
        title: string
        address: string | null
        place: {
          region?: string
          memory?: string
          store?: string
          project?: string
          engine?: string
          tenant?: string
          client?: string
          header?: string
        }
        signIn: "machine" | "workload" | "key" | null
        promises: {
          owner: "there" | "here"
          ends: "there" | "here"
          area: "there" | "here"
          foundAfter: number | null
          ownFacts: string | null
        } | null
        without: Array<"find" | "list" | "forget">
        join: {
          write: {
            tool: string
            digest: string
            give: Record<string, unknown>
          }
          list: {
            tool: string
            digest: string
            give: Record<string, unknown>
            entries?: string
            id?: string
            text?: string
            next?: string
            none?: string
            from?: number
          }
          delete: {
            tool: string
            digest: string
            give: Record<string, unknown>
          }
          change?: {
            tool: string
            digest: string
            give: Record<string, unknown>
          }
          read?: {
            tool: string
            digest: string
            give: Record<string, unknown>
            text?: string
          }
          find?: {
            tool: string
            digest: string
            give: Record<string, unknown>
            entries?: string
            id?: string
            text?: string
            likeness?: string
          }
          forget?: {
            tool: string
            digest: string
            give: Record<string, unknown>
          }
        } | null
        tried: {
          at: string
          problem: string | null
          message: string | null
          lines: Array<{
            id: string
            is: "ok" | "wrong" | "missing" | "not_looked"
            problem: string | null
          }> | null
          slowestMs: number | null
          foundAfterMs: number | null
        } | null
        state: "moving" | "used" | "leaving"
        since: string
        counts: {
          there: number
          waiting: number
          kept: number
          changed: number
          deleting: number
        }
        key: "kept" | "missing" | "elsewhere" | "none" | "named"
        secret: string | null
        keyGivenAt: string | null
        away: {
          since: string
          why: string
        } | null
        change: {
          number: number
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
        } | null
        isBroken: boolean
        talks: {
          state: "on" | "leaving"
          since: string
          counts: {
            there: number
            waiting: number
            deleting: number
          }
          away: {
            since: string
            why: string
          } | null
        } | null
      } | null
      others: Array<{
        id: string
        title: string
        address: string | null
        place: {
          region?: string
          memory?: string
          store?: string
          project?: string
          engine?: string
          tenant?: string
          client?: string
          header?: string
        }
        signIn: "machine" | "workload" | "key" | null
        promises: {
          owner: "there" | "here"
          ends: "there" | "here"
          area: "there" | "here"
          foundAfter: number | null
          ownFacts: string | null
        } | null
        without: Array<"find" | "list" | "forget">
        join: {
          write: {
            tool: string
            digest: string
            give: Record<string, unknown>
          }
          list: {
            tool: string
            digest: string
            give: Record<string, unknown>
            entries?: string
            id?: string
            text?: string
            next?: string
            none?: string
            from?: number
          }
          delete: {
            tool: string
            digest: string
            give: Record<string, unknown>
          }
          change?: {
            tool: string
            digest: string
            give: Record<string, unknown>
          }
          read?: {
            tool: string
            digest: string
            give: Record<string, unknown>
            text?: string
          }
          find?: {
            tool: string
            digest: string
            give: Record<string, unknown>
            entries?: string
            id?: string
            text?: string
            likeness?: string
          }
          forget?: {
            tool: string
            digest: string
            give: Record<string, unknown>
          }
        } | null
        tried: {
          at: string
          problem: string | null
          message: string | null
          lines: Array<{
            id: string
            is: "ok" | "wrong" | "missing" | "not_looked"
            problem: string | null
          }> | null
          slowestMs: number | null
          foundAfterMs: number | null
        } | null
        state: "moving" | "used" | "leaving"
        since: string
        counts: {
          there: number
          waiting: number
          kept: number
          changed: number
          deleting: number
        }
        key: "kept" | "missing" | "elsewhere" | "none" | "named"
        secret: string | null
        keyGivenAt: string | null
        away: {
          since: string
          why: string
        } | null
        change: {
          number: number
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
        } | null
        isBroken: boolean
        talks: {
          state: "on" | "leaving"
          since: string
          counts: {
            there: number
            waiting: number
            deleting: number
          }
          away: {
            since: string
            why: string
          } | null
        } | null
      }>
      last: {
        title: string
        overAt: string
        deleted: number
        left: number | null
      } | null
      offers: Array<{
        id: string
        title: string
        vendor: string | null
        address: string | null
        addressExample: string
        needsAddress: boolean
        fields: Array<{
          name: "region" | "memory" | "store" | "project" | "engine" | "tenant" | "client" | "header"
          example: string
          choices: Array<string>
          onlyWith: Array<"machine" | "workload" | "key"> | null
          optionalWith: Array<"machine" | "workload" | "key">
        }>
        signIn: Array<"machine" | "workload" | "key">
        keyAt: string | null
        keyForm: "aws" | "service_account" | null
        promises: {
          owner: "there" | "here"
          ends: "there" | "here"
          area: "there" | "here"
          foundAfter: number | null
          ownFacts: string | null
        }
        mayLack: boolean
        joins: boolean
        talks: {
          title: string
        } | null
        change: number | null
        whyNot: string | null
        forbiddenBy: "organization" | "settings_file" | null
      }>
      waits: {
        by: {
          id: string
          name: string | null
        }
        service: string
      } | null
      isStopped: boolean
      canChange: boolean
      timeZone: string
    }
  }
  /** Tries a memory service of another company with a made-up entry, and then brings the memory of the area there. Refused (`bad_request`) with what is wrong, such as `key`, `away`, `changes`, or `wrong` and `lacks` for a service of your own company, when it does not do what it should. It is a change of the setting `memoryServices.<service>`, with its reason in the record. */
  'memory.connect_service': {
    params: {
      area: string
      service: string
    }
    query: undefined
    body: {
      address?: string
      place?: Record<string, string>
      signIn?: "machine" | "workload" | "key"
      signInAddress?: string
      key?: {
        value: string
      } | {
        vault: string
      } | {
        aws: string
      } | {
        azure: string
      } | {
        google: string
      } | {
        named: string
      }
      without?: Array<"find" | "list" | "forget">
      join?: {
        write: {
          tool: string
          digest: string
          give: Record<string, unknown>
        }
        list: {
          tool: string
          digest: string
          give: Record<string, unknown>
          entries?: string
          id?: string
          text?: string
          next?: string
          none?: string
          from?: number
        }
        delete: {
          tool: string
          digest: string
          give: Record<string, unknown>
        }
        change?: {
          tool: string
          digest: string
          give: Record<string, unknown>
        }
        read?: {
          tool: string
          digest: string
          give: Record<string, unknown>
          text?: string
        }
        find?: {
          tool: string
          digest: string
          give: Record<string, unknown>
          entries?: string
          id?: string
          text?: string
          likeness?: string
        }
        forget?: {
          tool: string
          digest: string
          give: Record<string, unknown>
        }
      }
      textsLeaveTheNetwork: true
      replaces: number | null
      instead?: string | null
      talks?: boolean
      reason: string
    }
    answer: {
      state: "connected" | "waits"
      foundAfterMs: number | null
    }
  }
  /** Looks at the tools of an MCP server that is to keep the memory of the area, before anything is saved, and proposes which of them does which call of a memory service. Nothing is written there. What the server says about itself and its tools is shown as it is, and nobody has checked it. */
  'memory.service_tools': {
    params: {
      area: string
      service: string
    }
    query: undefined
    body: {
      address: string
      place?: Record<string, string>
      key?: {
        value: string
      } | {
        vault: string
      } | {
        aws: string
      } | {
        azure: string
      } | {
        google: string
      } | {
        named: string
      }
    }
    answer: {
      server: {
        name: string | null
        version: string | null
      }
      tools: Array<{
        name: string
        title: string | null
        description: string | null
        digest: string | null
        problem: string | null
        fields: Array<{
          name: string
          description: string | null
          isRequired: boolean
          kinds: Array<string>
          choices: Array<unknown> | null
        }>
      }>
      proposal: {
        write?: {
          tool: string
          digest: string
          give: Record<string, unknown>
        }
        find?: {
          tool: string
          digest: string
          give: Record<string, unknown>
        }
        read?: {
          tool: string
          digest: string
          give: Record<string, unknown>
        }
        change?: {
          tool: string
          digest: string
          give: Record<string, unknown>
        }
        delete?: {
          tool: string
          digest: string
          give: Record<string, unknown>
        }
        list?: {
          tool: string
          digest: string
          give: Record<string, unknown>
        }
        forget?: {
          tool: string
          digest: string
          give: Record<string, unknown>
        }
      }
      words: {
        write: Array<string>
        find: Array<string>
        read: Array<string>
        change: Array<string>
        delete: Array<string>
        list: Array<string>
        forget: Array<string>
      }
    }
  }
  /** Tries the memory service of the area once more, with made-up entries alone, and says what came out. The page keeps it. Nothing of the area is changed, and entries go on as before. */
  'memory.try_service': {
    params: {
      area: string
      service: string
    }
    query: undefined
    body: Record<string, never>
    answer: {
      at: string
      problem: string | null
      message: string | null
      lines: Array<{
        id: string
        is: "ok" | "wrong" | "missing" | "not_looked"
        problem: string | null
      }> | null
      slowestMs: number | null
      foundAfterMs: number | null
    }
  }
  /** Says whether the conversations of the area are kept in this memory service too. Before the first one goes there, the Runtime tries it with a made-up conversation. When they are not to be kept there any more, the service deletes them, and here nothing changes. It is a change of the setting `memoryServices.<service>`, with its reason in the record. */
  'memory.service_talks': {
    params: {
      area: string
      service: string
    }
    query: undefined
    body: {
      isOn: boolean
      replaces: number | null
      reason: string
    }
    answer: {
      state: "changed" | "waits"
    }
  }
  /** Gives another key for the memory service of the area. It has to open the same account: a key with which the entries of the area cannot be seen is refused (`other_account`). No route gives a key out again. */
  'memory.give_service_key': {
    params: {
      area: string
    }
    query: undefined
    body: {
      value: string
      service?: string
      reason?: string
    }
    answer: {
      state: "given" | "waits"
    }
  }
  /** Entries that somebody has changed or deleted in the memory service of the area, and not here, 50 at a time. Agents do not get one that was deleted there, and of one that was changed they get the text that stands here. */
  'memory.service_differences': {
    params: {
      area: string
    }
    query: {
      after?: string
    }
    body: undefined
    answer: {
      entries: Array<{
        id: string
        package: string
        agent: string
        about: {
          field: string
          is: "plain" | "hidden" | "long"
          value: string | null
        } | null
        number: number
        text: string
        is: "changed" | "deleted"
      }>
      next: string | null
    }
  }
  /** Says what holds where somebody has changed or deleted entries in the memory service. `write`: what stands here is written there once more. `delete`: they are deleted here too. What has to stay for a legal case stays. */
  'memory.settle_differences': {
    params: {
      area: string
    }
    query: undefined
    body: {
      entries: Array<{
        memory: string
        number: number
      }>
      how: "write" | "delete"
      reason: string
    }
    answer: {
      done: number
      held: number
    }
  }
  /** Ends the way back out of a memory service that does not delete, for example because its contract has ended. What stands there still is not asked for any more, and how much that is stays in the record. */
  'memory.give_up_service': {
    params: {
      area: string
    }
    query: undefined
    body: {
      reason: string
      service?: string
    }
    answer: {
      left: number
      conversations: number
    }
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
        areas?: Array<{
          id: string
          name: string
        }>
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
      from?: string
      days?: number
      to?: string
      search?: string
      name?: string
      person?: string
      result?: "new" | "back" | "file" | "refused" | "outdated"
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
  /** Changes a setting. It holds in every running copy of the Runtime within five seconds, without a restart. `replaces` is the number of its newest change, so that nobody writes over a change that they have not seen. When something speaks against it that does not forbid it, such as a model without tools for agents that have some, the answer is `to_confirm`, and the same request with `knows` does it all the same. Where another administrator has to agree, the answer is `waits`, and nothing holds yet. */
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
      knows?: Array<string>
    }
    answer: {
      state: "changed" | "waits"
      number: number | null
      proposal: string | null
    }
  }
  /** Goes back to the value of an older change of this setting, or with `"to": 0` to what the settings file says. That is a new change with the old value: nothing is deleted. When something speaks against it that does not forbid it, such as a model without tools for agents that have some, the answer is `to_confirm`, and the same request with `knows` does it all the same. Where another administrator has to agree, the answer is `waits`, and nothing holds yet. */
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
      knows?: Array<string>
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
  /** Agrees to the change of another administrator. From then on it holds. Nobody agrees to their own. When something speaks against it that does not forbid it, such as a model without tools for agents that have some, the answer is `to_confirm`, and the same request with `knows` does it all the same. */
  'settings.approve': {
    params: {
      area: string
      proposal: string
    }
    query: undefined
    body: {
      digest: string
      knows?: Array<string>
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
  /** The numbers of the changes of a time, with the filters of the list, and the same for as many days before: how many were done and refused, by whom, by day, by what became of them, and by setting. */
  'changes.overview': {
    params: {
      area: string
    }
    query: {
      from?: string
      days?: number
      to?: string
      search?: string
      name?: string
      person?: string
      result?: "new" | "back" | "file" | "refused" | "outdated"
    }
    body: undefined
    answer: {
      timeZone: string
      from: string
      to: string
      today: string
      person: {
        id: string
        name: string | null
      } | null
      sums: {
        all: number
        refused: number
        outdated: number
        people: number
        settings: number
      }
      before: {
        from: string
        to: string
        sums: {
          all: number
          refused: number
          outdated: number
          people: number
          settings: number
        }
      } | null
      step: "day" | "week" | "month"
      times: Array<{
        from: string
        to: string
        all: number
        notDone: number
      }>
      results: Array<{
        result: "new" | "back" | "file" | "refused" | "outdated"
        count: number
      }>
      names: Array<{
        name: string
        count: number
      }>
      otherNames: {
        names: number
        count: number
      }
    }
  }
  /** What somebody wanted to change and was not done, the newest decision first: another administrator refused it, or the setting was changed before anybody had decided. */
  'changes.not_done': {
    params: {
      area: string
    }
    query: {
      from?: string
      days?: number
      to?: string
      search?: string
      name?: string
      person?: string
      result?: "new" | "back" | "file" | "refused" | "outdated"
      before?: string
      limit?: number
    }
    body: undefined
    answer: {
      timeZone: string
      proposals: Array<{
        id: string
        name: string
        result: "refused" | "outdated"
        by: {
          id: string
          name: string | null
        }
        at: string
        reason: string
        decidedBy: {
          id: string
          name: string | null
        } | null
        decidedAt: string
        decidedReason: string | null
      }>
      next: string | null
    }
  }
  /** What is unusual in the record of the area in a time, each with why, and who has seen it. It says what is unusual, and never that somebody did wrong. Of a time that is longer than 92 days, only its last ones are looked through. */
  'changes.looks': {
    params: {
      area: string
    }
    query: {
      from?: string
      days?: number
      to?: string
    }
    body: undefined
    answer: {
      timeZone: string
      from: string
      to: string
      looks: Array<{
        id: string
        at: string
        seen: {
          by: {
            kind: "person" | "access_key"
            id: string
            name: string | null
          } | null
          at: string
          note: string
        } | null
        kind: "requests"
        who: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        }
        day: string
        count: number
        usual: number
      } | {
        id: string
        at: string
        seen: {
          by: {
            kind: "person" | "access_key"
            id: string
            name: string | null
          } | null
          at: string
          note: string
        } | null
        kind: "refused"
        who: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        }
        day: string
        count: number
      } | {
        id: string
        at: string
        seen: {
          by: {
            kind: "person" | "access_key"
            id: string
            name: string | null
          } | null
          at: string
          note: string
        } | null
        kind: "key"
        who: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        }
        last: string
        days: number
      } | {
        id: string
        at: string
        seen: {
          by: {
            kind: "person" | "access_key"
            id: string
            name: string | null
          } | null
          at: string
          note: string
        } | null
        kind: "right"
        right: "role" | "key" | "setting" | "help"
        what: string | null
        to: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        by: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        count: number
      } | {
        id: string
        at: string
        seen: {
          by: {
            kind: "person" | "access_key"
            id: string
            name: string | null
          } | null
          at: string
          note: string
        } | null
        kind: "saved"
        who: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        }
        day: string
        count: number
      } | {
        id: string
        at: string
        seen: {
          by: {
            kind: "person" | "access_key"
            id: string
            name: string | null
          } | null
          at: string
          note: string
        } | null
        kind: "night"
        who: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        }
        day: string
        until: string
        count: number
      } | {
        id: string
        at: string
        seen: {
          by: {
            kind: "person" | "access_key"
            id: string
            name: string | null
          } | null
          at: string
          note: string
        } | null
        kind: "sending"
        of: "webhook" | "report" | "receiver"
        name: string | null
        until: string | null
      }>
      more: number
    }
  }
  /** Says that a person has seen one of them, and what they found. The first one counts. It stands in the record of the area. */
  'changes.see': {
    params: {
      area: string
    }
    query: undefined
    body: {
      id: string
      note: string
    }
    answer: {
      id: string
      at: string
      seen: {
        by: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        at: string
        note: string
      } | null
      kind: "requests"
      who: {
        kind: "person" | "access_key"
        id: string
        name: string | null
      }
      day: string
      count: number
      usual: number
    } | {
      id: string
      at: string
      seen: {
        by: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        at: string
        note: string
      } | null
      kind: "refused"
      who: {
        kind: "person" | "access_key"
        id: string
        name: string | null
      }
      day: string
      count: number
    } | {
      id: string
      at: string
      seen: {
        by: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        at: string
        note: string
      } | null
      kind: "key"
      who: {
        kind: "person" | "access_key"
        id: string
        name: string | null
      }
      last: string
      days: number
    } | {
      id: string
      at: string
      seen: {
        by: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        at: string
        note: string
      } | null
      kind: "right"
      right: "role" | "key" | "setting" | "help"
      what: string | null
      to: {
        kind: "person" | "access_key"
        id: string
        name: string | null
      } | null
      by: {
        kind: "person" | "access_key"
        id: string
        name: string | null
      } | null
      count: number
    } | {
      id: string
      at: string
      seen: {
        by: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        at: string
        note: string
      } | null
      kind: "saved"
      who: {
        kind: "person" | "access_key"
        id: string
        name: string | null
      }
      day: string
      count: number
    } | {
      id: string
      at: string
      seen: {
        by: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        at: string
        note: string
      } | null
      kind: "night"
      who: {
        kind: "person" | "access_key"
        id: string
        name: string | null
      }
      day: string
      until: string
      count: number
    } | {
      id: string
      at: string
      seen: {
        by: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        at: string
        note: string
      } | null
      kind: "sending"
      of: "webhook" | "report" | "receiver"
      name: string | null
      until: string | null
    }
  }
  /** Takes back that one of them was seen. Whoever wrote the note does it, or an administrator. The note stays in the record of the area. */
  'changes.unsee': {
    params: {
      area: string
    }
    query: undefined
    body: {
      id: string
    }
    answer: {
      id: string
      at: string
      seen: {
        by: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        at: string
        note: string
      } | null
      kind: "requests"
      who: {
        kind: "person" | "access_key"
        id: string
        name: string | null
      }
      day: string
      count: number
      usual: number
    } | {
      id: string
      at: string
      seen: {
        by: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        at: string
        note: string
      } | null
      kind: "refused"
      who: {
        kind: "person" | "access_key"
        id: string
        name: string | null
      }
      day: string
      count: number
    } | {
      id: string
      at: string
      seen: {
        by: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        at: string
        note: string
      } | null
      kind: "key"
      who: {
        kind: "person" | "access_key"
        id: string
        name: string | null
      }
      last: string
      days: number
    } | {
      id: string
      at: string
      seen: {
        by: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        at: string
        note: string
      } | null
      kind: "right"
      right: "role" | "key" | "setting" | "help"
      what: string | null
      to: {
        kind: "person" | "access_key"
        id: string
        name: string | null
      } | null
      by: {
        kind: "person" | "access_key"
        id: string
        name: string | null
      } | null
      count: number
    } | {
      id: string
      at: string
      seen: {
        by: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        at: string
        note: string
      } | null
      kind: "saved"
      who: {
        kind: "person" | "access_key"
        id: string
        name: string | null
      }
      day: string
      count: number
    } | {
      id: string
      at: string
      seen: {
        by: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        at: string
        note: string
      } | null
      kind: "night"
      who: {
        kind: "person" | "access_key"
        id: string
        name: string | null
      }
      day: string
      until: string
      count: number
    } | {
      id: string
      at: string
      seen: {
        by: {
          kind: "person" | "access_key"
          id: string
          name: string | null
        } | null
        at: string
        note: string
      } | null
      kind: "sending"
      of: "webhook" | "report" | "receiver"
      name: string | null
      until: string | null
    }
  }
  /** Whether the record of what people changed in the area is as it was written: each event of it, its signed lists, and the seal of each change of a setting. An answer holds for ten minutes. */
  'changes.seal': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      checkedAt: string
      events: number
      notListed: number
      signed: {
        number: number
        at: string
      } | null
      changes: number
      broken: {
        what: "event" | "list" | "change"
        number: number
        why: string
        at: string | null
      } | null
      isNewer: boolean
    }
  }
  /** The same, read anew now. */
  'changes.check_seal': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      checkedAt: string
      events: number
      notListed: number
      signed: {
        number: number
        at: string
      } | null
      changes: number
      broken: {
        what: "event" | "list" | "change"
        number: number
        why: string
        at: string | null
      } | null
      isNewer: boolean
    }
  }
  /** The parts that an administrator turns on and off in this area: whether each one is on, who says so, what it needs and whether that is there. */
  'new_parts.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      timeZone: string
      parts: Array<{
        name: "a2a" | "alerts" | "answer_sources" | "budgets" | "changes_overview" | "channels" | "chat" | "computers" | "connections" | "event_addresses" | "files" | "flows" | "hosted" | "knowledge" | "knowledge_facts" | "mcp" | "memory" | "model_choice" | "models" | "organization_rules" | "outside_index" | "programs" | "quality" | "questions" | "run_questions" | "runs" | "schedules" | "sealed_box" | "settings" | "signs" | "tours" | "usage" | "web" | "workbench"
        state: "on" | "off" | "waits"
        from: "file" | "page" | "start" | "nobody"
        fixed: "in_file" | "locked" | null
        lacks: Array<"a2a" | "alerts" | "answer_sources" | "budgets" | "changes_overview" | "channels" | "chat" | "computers" | "connections" | "event_addresses" | "files" | "flows" | "hosted" | "knowledge" | "knowledge_facts" | "mcp" | "memory" | "model_choice" | "models" | "organization_rules" | "outside_index" | "programs" | "quality" | "questions" | "run_questions" | "runs" | "schedules" | "sealed_box" | "settings" | "signs" | "tours" | "usage" | "web" | "workbench">
        needs: Array<{
          kind: "model" | "box" | "browser_box" | "computer_box" | "workbench_box" | "studio" | "mail" | "office"
          must: boolean
          roles: Array<string>
          isThere: boolean
          why: string | null
        }>
        change: {
          number: number
          part: string
          on: boolean | null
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
        } | null
      }>
      began: Array<"a2a" | "alerts" | "answer_sources" | "budgets" | "changes_overview" | "channels" | "chat" | "computers" | "connections" | "event_addresses" | "files" | "flows" | "hosted" | "knowledge" | "knowledge_facts" | "mcp" | "memory" | "model_choice" | "models" | "organization_rules" | "outside_index" | "programs" | "quality" | "questions" | "run_questions" | "runs" | "schedules" | "sealed_box" | "settings" | "signs" | "tours" | "usage" | "web" | "workbench">
      isForTests: boolean
      waiting: Array<{
        id: string
        part: string
        on: boolean | null
        by: {
          id: string
          name: string | null
        }
        at: string
        reason: string
        digest: string
      }>
    }
  }
  /** Turns parts on or off: all of them, or none. It holds in every running copy of the Runtime within five seconds, without a restart, and turning off deletes nothing. A part goes on only together with the parts under it, and when what it cannot work without is there. `replaces` is the number of the newest change of each part, so that nobody writes over a change that they have not seen. When work stands still with it, the answer is `to_confirm` and says what, and the same request with `knows` does it all the same. Where another administrator has to agree, the answer is `waits`. */
  'new_parts.turn': {
    params: {
      area: string
    }
    query: undefined
    body: {
      parts: Array<{
        part: "a2a" | "alerts" | "answer_sources" | "budgets" | "changes_overview" | "channels" | "chat" | "computers" | "connections" | "event_addresses" | "files" | "flows" | "hosted" | "knowledge" | "knowledge_facts" | "mcp" | "memory" | "model_choice" | "models" | "organization_rules" | "outside_index" | "programs" | "quality" | "questions" | "run_questions" | "runs" | "schedules" | "sealed_box" | "settings" | "signs" | "tours" | "usage" | "web" | "workbench"
        on: boolean
        replaces: number | null
      }>
      reason: string
      knows?: Array<string>
    }
    answer: {
      parts: Array<{
        part: string
        state: "changed" | "waits" | "unchanged"
        number: number | null
        proposal: string | null
      }>
    }
  }
  /** When parts were turned on and off, by whom and why, the newest first. None is ever deleted. */
  'new_parts.changes': {
    params: {
      area: string
    }
    query: {
      part?: "a2a" | "alerts" | "answer_sources" | "budgets" | "changes_overview" | "channels" | "chat" | "computers" | "connections" | "event_addresses" | "files" | "flows" | "hosted" | "knowledge" | "knowledge_facts" | "mcp" | "memory" | "model_choice" | "models" | "organization_rules" | "outside_index" | "programs" | "quality" | "questions" | "run_questions" | "runs" | "schedules" | "sealed_box" | "settings" | "signs" | "tours" | "usage" | "web" | "workbench"
      before?: number
      limit?: number
    }
    body: undefined
    answer: {
      changes: Array<{
        number: number
        part: string
        on: boolean | null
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
      }>
      next: number | null
    }
  }
  /** What stands still when this part goes off now, such as open conversations or schedules. Nothing of it is deleted, and it goes on when the part is on again. */
  'new_parts.stops': {
    params: {
      area: string
      part: "a2a" | "alerts" | "answer_sources" | "budgets" | "changes_overview" | "channels" | "chat" | "computers" | "connections" | "event_addresses" | "files" | "flows" | "hosted" | "knowledge" | "knowledge_facts" | "mcp" | "memory" | "model_choice" | "models" | "organization_rules" | "outside_index" | "programs" | "quality" | "questions" | "run_questions" | "runs" | "schedules" | "sealed_box" | "settings" | "signs" | "tours" | "usage" | "web" | "workbench"
    }
    query: undefined
    body: undefined
    answer: {
      stops: Array<{
        what: string
        count: number
        names: Array<string>
        code: string
      }>
    }
  }
  /** Agrees to what another administrator wants to turn on or off. From then on it holds. Nobody agrees to their own. When work stands still with it, the answer is `to_confirm` and says what, and the same request with `knows` does it all the same. */
  'new_parts.approve': {
    params: {
      area: string
      proposal: string
    }
    query: undefined
    body: {
      digest: string
      knows?: Array<string>
    }
    answer: {
      part: string
      state: "changed" | "waits" | "unchanged"
      number: number | null
      proposal: string | null
    }
  }
  /** Refuses what another administrator wants to turn, or takes your own back. Nothing changes. */
  'new_parts.refuse': {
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
        key: "kept" | "missing" | "none" | "elsewhere" | "named"
        secrets: Array<{
          part: string
          named: string | null
        }>
        tested: Array<{
          model: string
          problem: {
            code: string
            message: string
          } | null
          at: string
          ms: number
          lines: Array<{
            question: "answers" | "tool" | "shape" | "stream" | "picture" | "vectors" | "sorts" | "pictures"
            state: "yes" | "no" | "not_tested"
            message: string | null
            ms: number | null
            at: string
          }>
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
      rules: {
        labels: Array<string>
        notFrom: Array<"google-gemini" | "deepseek" | "groq" | "hugging-face" | "nvidia-nim" | "xai" | "openai" | "mistral" | "cohere" | "openrouter" | "together" | "anthropic" | "azure" | "amazon-bedrock" | "google-vertex">
        notIn: Array<"eu" | "us" | "canada" | "china" | "others" | "unknown">
      } | null
      roles: Array<{
        role: string
        writes: boolean
        pictures: {
          price: string
          quality: "low" | "medium" | "high" | null
          mostAtOnce: number
        } | null
        agents: number
        agentIds: Array<string>
        packages: Array<string>
        usedBy: Array<{
          package: string
          title: string
          version: string
          agents: Array<{
            id: string
            title: string
          }>
          moreAgents: boolean
          tests: {
            at: string | null
            again: {
              why: "no_report" | "other_model" | "other_values" | "levels" | "other"
              was: string | null
              message: string | null
            } | null
            last: {
              id: string
              state: "waiting" | "running" | "passed" | "failed" | "not_run"
              by: {
                id: string
                name: string | null
              }
              at: string
              endedAt: string | null
              place: string
              version: string | null
              sameFiles: boolean | null
              older: boolean | null
              asNow: boolean | null
              tests: number | null
              right: number | null
              why: string | null
              message: string | null
            } | null
          } | null
        }>
        labels: Array<string>
        thinking: "off" | "low" | "medium" | "high"
        keepsThinking: boolean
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
            changed: {
              at: string
              by: {
                id: string
                name: string | null
              }
            } | null
          } | null
          listed: {
            input: string
            output: string
          } | null
          limits: {
            reads: number | null
            writes: number | null
            listed: {
              reads: number | null
              writes: number | null
            } | null
          }
          source: {
            day: string
            page: string
          } | null
          onlyTries: boolean
          sees: {
            pictures: boolean
            from: "settings" | "list"
          } | null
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
            lines: Array<{
              question: "answers" | "tool" | "shape" | "stream" | "picture" | "vectors" | "sorts" | "pictures"
              state: "yes" | "no" | "not_tested"
              message: string | null
              ms: number | null
              at: string
            }>
          } | null
          isTesting: boolean
          away: {
            reason: "away" | "slow" | "limit" | "refused" | "gone"
            since: string
            nextTryAt: string | null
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
            makers: Array<"google-gemini" | "deepseek" | "groq" | "hugging-face" | "nvidia-nim" | "xai" | "openai" | "mistral" | "cohere" | "openrouter" | "together" | "anthropic" | "azure" | "amazon-bedrock" | "google-vertex">
            places: Array<"eu" | "us" | "canada" | "china" | "others" | "unknown">
          } | null
          notFor: Array<{
            package: string
            agent: string | null
            why: "labels" | "tests" | "tools"
            labels: Array<string>
          }>
          moreNotFor: boolean
        }>
        levels: {
          on: boolean
          easy: {
            connection: string
            model: string
            knownAs: string | null
            price: {
              input: string
              output: string
              from: "settings" | "list"
              changed: {
                at: string
                by: {
                  id: string
                  name: string | null
                }
              } | null
            } | null
            listed: {
              input: string
              output: string
            } | null
            source: {
              day: string
              page: string
            } | null
            onlyTries: boolean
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
              lines: Array<{
                question: "answers" | "tool" | "shape" | "stream" | "picture" | "vectors" | "sorts" | "pictures"
                state: "yes" | "no" | "not_tested"
                message: string | null
                ms: number | null
                at: string
              }>
            } | null
            isTesting: boolean
            stopped: {
              by: string | null
              reason: string
              allowsReserve: boolean
            } | null
            notFor: Array<{
              package: string
              agent: string | null
              why: "labels" | "tests" | "tools"
              labels: Array<string>
            }>
            moreNotFor: boolean
            staysOut: "no_price" | "not_allowed" | null
          }
          hard: {
            connection: string
            model: string
            knownAs: string | null
            price: {
              input: string
              output: string
              from: "settings" | "list"
              changed: {
                at: string
                by: {
                  id: string
                  name: string | null
                }
              } | null
            } | null
            listed: {
              input: string
              output: string
            } | null
            source: {
              day: string
              page: string
            } | null
            onlyTries: boolean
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
              lines: Array<{
                question: "answers" | "tool" | "shape" | "stream" | "picture" | "vectors" | "sorts" | "pictures"
                state: "yes" | "no" | "not_tested"
                message: string | null
                ms: number | null
                at: string
              }>
            } | null
            isTesting: boolean
            stopped: {
              by: string | null
              reason: string
              allowsReserve: boolean
            } | null
            notFor: Array<{
              package: string
              agent: string | null
              why: "labels" | "tests" | "tools"
              labels: Array<string>
            }>
            moreNotFor: boolean
            staysOut: "no_price" | "not_allowed" | null
          } | null
          decides: {
            connection: string
            model: string
            knownAs: string | null
            price: {
              input: string
              output: string
              from: "settings" | "list"
              changed: {
                at: string
                by: {
                  id: string
                  name: string | null
                }
              } | null
            } | null
            listed: {
              input: string
              output: string
            } | null
            source: {
              day: string
              page: string
            } | null
            onlyTries: boolean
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
              lines: Array<{
                question: "answers" | "tool" | "shape" | "stream" | "picture" | "vectors" | "sorts" | "pictures"
                state: "yes" | "no" | "not_tested"
                message: string | null
                ms: number | null
                at: string
              }>
            } | null
            isTesting: boolean
            stopped: {
              by: string | null
              reason: string
              allowsReserve: boolean
            } | null
            notFor: Array<{
              package: string
              agent: string | null
              why: "labels" | "tests" | "tools"
              labels: Array<string>
            }>
            moreNotFor: boolean
            staysOut: "no_price" | "not_allowed" | null
          } | null
          sureFrom: number
          mayFall: number
          notFor: Array<string>
          month: {
            steps: {
              easy: number
              normal: number
              hard: number
            }
            usd: string
            decidesUsd: string
            normalUsd: string
            savedUsd: string
          }
          needsTests: boolean
          releases: Array<{
            package: string
            version: string
            why: "not_tested" | "other_model" | "less_sure" | "nothing_easy" | "failed" | "fell" | null
            message: string | null
            compared: {
              without: {
                tests: number
                right: number
                runs: number
                costUsd: number | null
                ms: number | null
              }
              with: {
                tests: number
                right: number
                runs: number
                costUsd: number | null
                ms: number | null
              }
              steps: {
                easy: number
                normal: number
                hard: number
              }
            } | null
          }>
        } | null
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
      priceList: {
        version: string
        day: string
      }
      tests: {
        studio: "on" | "none" | "not_taken" | "not_connected"
        places: Array<{
          id: string
          name: string
        }>
      }
    }
  }
  /** Where somebody can talk in Studio with an agent through other models: the areas for tests in which they have a role, with the models that have a role there. `whyNot`: the Runtime has no Studio, takes no tries from it, or is not connected. */
  'models.places_to_try': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      studio: {
        address: string
        runtime: string
      } | null
      whyNot: "none" | "not_taken" | "not_connected" | null
      areas: Array<{
        id: string
        name: string
        canAdd: boolean
        connections: Array<string>
        models: Array<{
          role: string
          connection: string
          model: string
        }>
      }>
    }
  }
  /** Every model that the connections of the area lead to, for whoever chooses one: its price, its sizes, what it can, when it ends, which roles have it, and what the test reports of the area say about it. Those in use come first. Never a key. */
  'models.catalogue': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      timeZone: string
      today: string
      canChange: boolean
      connections: Array<{
        name: string
        kind: string
        labels: Array<string>
        at: string | null
      }>
      agents: Array<{
        package: string
        packageTitle: string
        id: string
        title: string
        role: string
        labels: Array<string>
        tools: boolean
        talks: boolean
      }>
      reports: number
      models: Array<{
        connection: string
        model: string
        knownAs: string | null
        title: string | null
        writes: "writes" | "vectors" | "sorts" | "pictures"
        price: {
          input: string
          output: string
          from: "settings" | "list"
          changed: {
            at: string
            by: {
              id: string
              name: string | null
            }
          } | null
        } | null
        perPicture: string | null
        listed: {
          input: string
          output: string
        } | null
        source: {
          day: string
          page: string
        } | null
        onlyTries: boolean
        reads: number | null
        answers: number | null
        tools: {
          yes: boolean
          from: "test" | "settings" | "list"
        } | null
        shape: {
          yes: boolean
          from: "test" | "settings" | "list"
        } | null
        pictures: {
          yes: boolean
          from: "test" | "settings" | "list"
        } | null
        streams: {
          yes: boolean
          from: "test" | "settings" | "list"
        } | null
        profile: string | null
        ends: {
          day: string
          isFixed: boolean
          instead: string | null
          from: "settings" | "list"
          state: "over" | "soon" | "later"
        } | null
        usedIn: Array<{
          role: string
          as: "first" | "next" | "easy" | "hard" | "decides"
          price: {
            input: string
            output: string
            from: "settings" | "list"
            changed: {
              at: string
              by: {
                id: string
                name: string | null
              }
            } | null
          } | null
        }>
        before: {
          roles: Array<string>
          said: unknown
        } | null
        notAllowed: {
          labels: Array<string>
          makers: Array<"google-gemini" | "deepseek" | "groq" | "hugging-face" | "nvidia-nim" | "xai" | "openai" | "mistral" | "cohere" | "openrouter" | "together" | "anthropic" | "azure" | "amazon-bedrock" | "google-vertex">
          places: Array<"eu" | "us" | "canada" | "china" | "others" | "unknown">
        } | null
        lacks: Array<string>
        facts: {
          key: string
          value: unknown
          isOfFile: boolean
          isLocked: boolean
          change: number | null
          waits: {
            at: string
            by: {
              id: string
              name: string | null
            }
          } | null
        } | null
        headline: {
          tests: number
          right: number
          packages: number
          isPart: boolean
        } | null
        results: Array<{
          package: string
          title: string
          release: string | null
          releaseVersion: string
          isActive: boolean
          version: string | null
          role: string
          as: "role" | "reserve" | "easy" | "hard"
          at: string
          numbers: {
            tests: number
            right: number
            runs: number | null
            costUsd: number | null
            ms: number | null
          }
          agents: Array<{
            id: string
            title: string
            numbers: {
              tests: number
              right: number
              runs: number | null
              costUsd: number | null
              ms: number | null
            }
          }>
        }>
      }>
      more: number
      list: {
        version: string
        day: string
        endsRead: string
      }
    }
  }
  /** Tests a model with three small questions, with the connection, the key and the values of the body: whether it answers, calls a tool, answers in a shape, sends its words while it writes them, and reads a picture. Nothing of a case is in it. A good test holds for a day, also for a model that is saved after it. An administrator can test any model of the connections, an operator those of the settings. */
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
      sees?: boolean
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
        lines: Array<{
          question: "answers" | "tool" | "shape" | "stream" | "picture" | "vectors" | "sorts" | "pictures"
          state: "yes" | "no" | "not_tested"
          message: string | null
          ms: number | null
          at: string
        }>
      } | null
    }
  }
  /** Starts the tests of a package again, with the models that this area has now: Studio orders them for the newest version of its project, they run in the area for tests `place` of this Runtime, and the report goes to Studio. Nothing here changes by itself: a release with the new report does. */
  'models.run_tests': {
    params: {
      area: string
    }
    query: undefined
    body: {
      package: string
      place: string
    }
    answer: {
      id: string
      state: "waiting" | "running" | "passed" | "failed" | "not_run"
      by: {
        id: string
        name: string | null
      }
      at: string
      place: string
    }
  }
  /** Tests the model of a search as the settings of the area name it: the one that makes vectors with a question and its answer in another language, the one that sorts with this answer and a text about something else. The one that makes pictures for agents is asked for one of a parcel, which costs as much as every other. No word of a document is in it. */
  'models.test_search': {
    params: {
      area: string
      role: "embedding" | "search-sorting" | "picture"
    }
    query: undefined
    body: undefined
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
        lines: Array<{
          question: "answers" | "tool" | "shape" | "stream" | "picture" | "vectors" | "sorts" | "pictures"
          state: "yes" | "no" | "not_tested"
          message: string | null
          ms: number | null
          at: string
        }>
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
      key: "kept" | "missing" | "none" | "elsewhere" | "named"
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
      key: "kept" | "missing" | "none" | "named"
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
  /** Asks a maker of models which ones it has, for a connection that nobody has saved, with sizes and prices from the list of this Runtime. The key is used for this question alone and goes in a header to the address of the connection. Nothing is saved. What the rules of the organisation forbid is not asked. */
  'models.look_at_maker': {
    params: {
      area: string
    }
    query: undefined
    body: {
      name: string
      value: Record<string, unknown>
      keys: Record<string, string>
    }
    answer: {
      state: "list" | "no_list" | "not_allowed" | "failed"
      maker: "google-gemini" | "deepseek" | "groq" | "hugging-face" | "nvidia-nim" | "xai" | "openai" | "mistral" | "cohere" | "openrouter" | "together" | null
      today: string | null
      problem: {
        code: string
        message: string
      } | null
      notAllowed: {
        labels: Array<string>
        makers: Array<"google-gemini" | "deepseek" | "groq" | "hugging-face" | "nvidia-nim" | "xai" | "openai" | "mistral" | "cohere" | "openrouter" | "together" | "anthropic" | "azure" | "amazon-bedrock" | "google-vertex">
        places: Array<"eu" | "us" | "canada" | "china" | "others" | "unknown">
      } | null
      models: Array<{
        model: string
        title: string | null
        reads: number | null
        answers: number | null
        tools: boolean | null
        shape: boolean | null
        pictures: boolean | null
        price: {
          input: string
          output: string
          source: {
            day: string
            page: string
          } | null
        } | null
        now: {
          input: string
          output: string
          cacheRead: string
          cacheWrite: string
          above: Array<{
            inputTokens: number
            input: string
            output: string
            cacheRead: string
            cacheWrite: string
          }>
        } | null
        ends: string | null
        onlyTries: boolean
        isKnown: boolean
        notAllowed: {
          labels: Array<string>
          makers: Array<"google-gemini" | "deepseek" | "groq" | "hugging-face" | "nvidia-nim" | "xai" | "openai" | "mistral" | "cohere" | "openrouter" | "together" | "anthropic" | "azure" | "amazon-bedrock" | "google-vertex">
          places: Array<"eu" | "us" | "canada" | "china" | "others" | "unknown">
        } | null
      }>
      others: number
      isWhole: boolean
      provesKey: boolean
    }
  }
  /** Asks the maker behind a connection of the area which models it has now, with the key that the connection has. */
  'models.look_again': {
    params: {
      area: string
      connection: string
    }
    query: undefined
    body: undefined
    answer: {
      state: "list" | "no_list" | "not_allowed" | "failed"
      maker: "google-gemini" | "deepseek" | "groq" | "hugging-face" | "nvidia-nim" | "xai" | "openai" | "mistral" | "cohere" | "openrouter" | "together" | null
      today: string | null
      problem: {
        code: string
        message: string
      } | null
      notAllowed: {
        labels: Array<string>
        makers: Array<"google-gemini" | "deepseek" | "groq" | "hugging-face" | "nvidia-nim" | "xai" | "openai" | "mistral" | "cohere" | "openrouter" | "together" | "anthropic" | "azure" | "amazon-bedrock" | "google-vertex">
        places: Array<"eu" | "us" | "canada" | "china" | "others" | "unknown">
      } | null
      models: Array<{
        model: string
        title: string | null
        reads: number | null
        answers: number | null
        tools: boolean | null
        shape: boolean | null
        pictures: boolean | null
        price: {
          input: string
          output: string
          source: {
            day: string
            page: string
          } | null
        } | null
        now: {
          input: string
          output: string
          cacheRead: string
          cacheWrite: string
          above: Array<{
            inputTokens: number
            input: string
            output: string
            cacheRead: string
            cacheWrite: string
          }>
        } | null
        ends: string | null
        onlyTries: boolean
        isKnown: boolean
        notAllowed: {
          labels: Array<string>
          makers: Array<"google-gemini" | "deepseek" | "groq" | "hugging-face" | "nvidia-nim" | "xai" | "openai" | "mistral" | "cohere" | "openrouter" | "together" | "anthropic" | "azure" | "amazon-bedrock" | "google-vertex">
          places: Array<"eu" | "us" | "canada" | "china" | "others" | "unknown">
        } | null
      }>
      others: number
      isWhole: boolean
      provesKey: boolean
    }
  }
  /** Asks one model of a connection that nobody has saved the questions of a test: whether it answers, calls a tool, answers in a shape, reads a picture, and sends its words while it writes them. Nothing of a case is in them. It costs a few tokens at the maker. The key is used for this alone, and nothing is saved. */
  'models.try_model': {
    params: {
      area: string
    }
    query: undefined
    body: {
      name: string
      value: Record<string, unknown>
      keys: Record<string, string>
      chosen: {
        model: string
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
        sees?: boolean
      }
    }
    answer: {
      state: "over" | "too_long" | "not_allowed"
      notAllowed: {
        labels: Array<string>
        makers: Array<"google-gemini" | "deepseek" | "groq" | "hugging-face" | "nvidia-nim" | "xai" | "openai" | "mistral" | "cohere" | "openrouter" | "together" | "anthropic" | "azure" | "amazon-bedrock" | "google-vertex">
        places: Array<"eu" | "us" | "canada" | "china" | "others" | "unknown">
      } | null
      problem: {
        code: string
        message: string
      } | null
      ms: number | null
      version: string | null
      costUsd: string | null
      lines: Array<{
        question: "answers" | "tool" | "shape" | "stream" | "picture" | "vectors" | "sorts" | "pictures"
        state: "yes" | "no" | "not_tested"
        message: string | null
        ms: number | null
      }>
    }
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
  /** What starts runs in the area, as its active releases say: people, programs, events and the clock (a schedule that only calls a web address has no release, and stands in `schedules.list`), each with its limit and the runs that wait in its line. Whoever has only a role that a package names gets the starts that are open to them. */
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
          form: "standard" | "github" | "gitlab" | "stripe" | "shopify" | "slack" | "jira" | "salesforce" | "graph" | "hmac" | "header" | "basic" | "certificate" | null
        } | null
        schedule: {
          cron: string
          timeZone: string
          isNeverLate: boolean
          nextAt: string | null
          lastAt: string | null
          pausedAt: string | null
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
            page: string | null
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
        questions?: Array<{
          id: string
          title: string
        }>
        named?: Array<{
          id: string
          title: string
        }>
      } | null
      isInYourName: boolean
      files: {
        most: number
        lookedBy: string | null
      } | null
      examples: Array<{
        id: string
        title: string
        input: Record<string, unknown>
      }>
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
      tryAgain?: {
        times: number
        pause?: string
        longer?: boolean
        notAfter?: string
        errors?: Array<"system_away" | "time_up" | "any">
        begins?: "unchanged" | "from_start" | "from_failed_step"
        tellEach?: boolean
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
        per: "hour" | "day" | "week" | "month" | "any_60_minutes" | "any_24_hours" | "any_7_days"
        until: string
        isHeld: boolean
        isClosed?: true
        isCall?: true
        isSlow?: true
        share?: "full" | "grows"
        says?: string
        own?: {
          what: "tokens" | "runs"
          limit: number
          left: number
        }
        seconds?: number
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
        per: "hour" | "day" | "week" | "month" | "any_60_minutes" | "any_24_hours" | "any_7_days"
        until: string
        isHeld: boolean
        isClosed?: true
        isCall?: true
        isSlow?: true
        share?: "full" | "grows"
        says?: string
        own?: {
          what: "tokens" | "runs"
          limit: number
          left: number
        }
        seconds?: number
        message: string
      }
      callsWebhook?: boolean
    }
  }
  /** Takes an event of another system and starts the workflow that waits for it. When the answer comes, the run is written down. Signed as Standard Webhooks has it (webhook-id, webhook-timestamp, webhook-signature), or with an access key. Where the area has the part "event_addresses", the event comes as the page of the address says: signed by one of 13 ways, as JSON, as a form or as XML. */
  'events.take': {
    params: {
      address: string
    }
    query: {
      validationToken?: string
      key?: string
    }
    body: Blob
    answer: {
      runId: string | null
      isNew: boolean
      waitsFor?: {
        for: "unit" | "area" | "package" | "other_packages" | "agent" | "person" | "access_key"
        package?: string
        agent?: string
        unit?: string | null
        per: "hour" | "day" | "week" | "month" | "any_60_minutes" | "any_24_hours" | "any_7_days"
        until: string
        isHeld: boolean
        isClosed?: true
        isCall?: true
        isSlow?: true
        share?: "full" | "grows"
        says?: string
        own?: {
          what: "tokens" | "runs"
          limit: number
          left: number
        }
        seconds?: number
        message: string
      }
      events?: Array<{
        runId: string | null
        isNew: boolean
      }>
    }
  }
  /** Takes what a ready connection tells by itself, and starts the workflows that wait for it. One address for each connection: the area and its name. An event that no workflow waits for is taken and forgotten. The same event again gives the same run. */
  'events.take_of_connection': {
    params: {
      address: string
    }
    query: {
      validationToken?: string
      mark?: string
    }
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
  /** What the clock starts in the area, those of its packages and those that the area has made, by their titles: when each one starts next, what became of its last time, and whether it is paused or stopped. */
  'schedules.list': {
    params: {
      area: string
    }
    query: {
      search?: string
      state?: "on" | "paused" | "stopped" | "gone" | "no_connection"
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      timeZone: string
      schedules: Array<{
        id: string
        name: string
        title: string | null
        isOwn: boolean
        isChanged: boolean
        package: string
        packageTitle: string | null
        version: string | null
        workflow: string
        workflowTitle: string | null
        call: {
          connection: string
          method: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE"
          path: string
          expects: {
            from: number
            to: number
            contains: string | null
          }
          within: number
          sameTwice: boolean
          tell: {
            failed: number
            slowerThan: number | null
          }
          trouble: "gone" | "other_kind" | "of_people" | "in_message" | null
        } | null
        at: Array<string>
        timeZone: string
        leaveOut: {
          holidays?: string
          place?: {
            en: string
            de: string
          }
          days?: Array<string>
        } | null
        catchUp: "none" | "last" | {
          all: number
        }
        whileRunning: "start" | "wait" | "leave_out"
        tryAgain: {
          times: number
          pause?: string
          longer?: boolean
          notAfter?: string
          errors?: Array<"system_away" | "time_up" | "any">
          begins?: "unchanged" | "from_start" | "from_failed_step"
          tellEach?: boolean
        } | null
        safeAgain: "from_start" | "from_failed_step" | null
        state: "on" | "paused" | "stopped" | "gone" | "no_connection"
        paused: {
          at: string
          by: {
            id: string
            name: string | null
          }
        } | null
        nextAt: string | null
        missed: {
          times: number
          last: string
        } | null
        wrong: {
          what: "missing" | "other"
          field: string | null
        } | null
        last: {
          id: string
          plannedAt: string
          at: string
          outcome: "started" | "joined" | "left_out" | "missed" | "refused"
          why: string | null
          times: number
          by: {
            id: string
            name: string | null
          } | null
          isLate: boolean
          run: {
            id: string
            state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
            startedAt: string | null
            endedAt: string | null
            error: string | null
            made: number
          } | null
        } | null
        lastAt: string | null
      }>
      next: string | null
      count: number
      paused: number
      mayChange: boolean
      mayAct: boolean
    }
  }
  /** What a form for a schedule offers: the workflows of the active releases with their inputs, the countries and regions whose public holidays can be left out, and the values that go with the time of a start. */
  'schedules.choices': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      timeZone: string
      workflows: Array<{
        package: string
        packageTitle: string
        version: string
        workflow: string
        title: string
        description: string | null
        timeZone: string
        input: Record<string, unknown>
        safeAgain: "from_start" | "from_failed_step" | null
        whyNot: "only_by_events" | "needs_person" | null
      }>
      calendars: Array<{
        id: string
        en: string
        de: string
        regions: Array<{
          id: string
          en: string
          de: string
        }>
      }>
      timeValues: Array<{
        id: "day" | "day_before" | "week_start" | "last_week_start" | "last_week_end" | "month" | "last_month" | "month_start" | "last_month_start" | "last_month_end" | "year" | "moment"
        now: string
      }>
      connections: Array<{
        name: string
        address: string
        trouble: "of_people" | "in_message" | null
      }>
      mayChangeOutside: boolean
      callMakers: Array<string>
      twoPeople: boolean
    }
  }
  /** What would come of a schedule before somebody saves it: its next five starts with the days between them that are left out, what the first one begins with, and what is wrong. It changes nothing. */
  'schedules.look': {
    params: {
      area: string
    }
    query: undefined
    body: {
      name: string
      value: unknown
    }
    answer: {
      problems: Array<{
        field: string
        message: string
      }>
      next: Array<{
        at: string
        leftOut: {
          holiday: {
            en: string
            de: string
          } | null
        } | null
      }>
      first: {
        input: Record<string, unknown>
        caseKey: string
      } | null
      isSameCase: boolean
      now: Record<string, unknown> | null
    }
  }
  /** One schedule, and what the area says about it. */
  'schedules.get': {
    params: {
      area: string
      schedule: string
    }
    query: undefined
    body: undefined
    answer: {
      timeZone: string
      schedule: {
        id: string
        name: string
        title: string | null
        isOwn: boolean
        isChanged: boolean
        package: string
        packageTitle: string | null
        version: string | null
        workflow: string
        workflowTitle: string | null
        call: {
          connection: string
          method: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE"
          path: string
          expects: {
            from: number
            to: number
            contains: string | null
          }
          within: number
          sameTwice: boolean
          tell: {
            failed: number
            slowerThan: number | null
          }
          trouble: "gone" | "other_kind" | "of_people" | "in_message" | null
        } | null
        at: Array<string>
        timeZone: string
        leaveOut: {
          holidays?: string
          place?: {
            en: string
            de: string
          }
          days?: Array<string>
        } | null
        catchUp: "none" | "last" | {
          all: number
        }
        whileRunning: "start" | "wait" | "leave_out"
        tryAgain: {
          times: number
          pause?: string
          longer?: boolean
          notAfter?: string
          errors?: Array<"system_away" | "time_up" | "any">
          begins?: "unchanged" | "from_start" | "from_failed_step"
          tellEach?: boolean
        } | null
        safeAgain: "from_start" | "from_failed_step" | null
        state: "on" | "paused" | "stopped" | "gone" | "no_connection"
        paused: {
          at: string
          by: {
            id: string
            name: string | null
          }
        } | null
        nextAt: string | null
        missed: {
          times: number
          last: string
        } | null
        wrong: {
          what: "missing" | "other"
          field: string | null
        } | null
        last: {
          id: string
          plannedAt: string
          at: string
          outcome: "started" | "joined" | "left_out" | "missed" | "refused"
          why: string | null
          times: number
          by: {
            id: string
            name: string | null
          } | null
          isLate: boolean
          run: {
            id: string
            state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
            startedAt: string | null
            endedAt: string | null
            error: string | null
            made: number
          } | null
        } | null
        lastAt: string | null
      }
      ofPackage: {
        title: string | null
        at: Array<string>
        timeZone: string
        catchUp: "none" | "last" | {
          all: number
        }
        tryAgain: {
          times: number
          pause?: string
          longer?: boolean
          notAfter?: string
          errors?: Array<"system_away" | "time_up" | "any">
          begins?: "unchanged" | "from_start" | "from_failed_step"
          tellEach?: boolean
        } | null
        input: Record<string, unknown>
      } | null
      setting: {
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
        areas?: Array<{
          id: string
          name: string
        }>
      } | null
      waits: {
        by: {
          id: string
          name: string | null
        }
        at: string
        reason: string
      } | null
      mayChange: boolean
      mayAct: boolean
    }
  }
  /** What became of each time of a schedule, the newest first: the run that it started with its tries when it failed, and otherwise why there is none. Kept for 400 days. Days that the schedule leaves out are not in it. */
  'schedules.history': {
    params: {
      area: string
      schedule: string
    }
    query: {
      before?: string
      limit?: number
    }
    body: undefined
    answer: {
      timeZone: string
      starts: Array<{
        id: string
        plannedAt: string
        at: string
        outcome: "started" | "joined" | "left_out" | "missed" | "refused"
        why: string | null
        times: number
        by: {
          id: string
          name: string | null
        } | null
        isLate: boolean
        run: {
          id: string
          state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
          startedAt: string | null
          endedAt: string | null
          error: string | null
          made: number
        } | null
        series: {
          id: string
          plannedAt: string
          state: "runs" | "waits" | "done" | "over" | "asks" | "stopped"
          why: "last" | "too_late" | "refused" | "other_failure" | "release_gone" | "starter_gone" | "input_gone" | "budget_over" | "changed" | "unknown" | "canceled" | "by_person" | "by_hand" | null
          times: number
          begins: "unchanged" | "from_start" | "from_failed_step"
          notAfter: string | null
          tries: Array<{
            number: number
            runId: string
            plannedAt: string
            startedAt: string | null
            endedAt: string | null
            state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
            how: "clock" | "now" | "by_hand"
            by: {
              id: string
              name: string | null
            } | null
            failed: {
              as: "away" | "time_up" | "refused" | "unknown" | "other" | "canceled"
              code: string | null
              step: string | null
              stepTitle: string | null
              system: string | null
            } | null
          }>
          next: {
            number: number
            at: string
          } | null
          then: Array<string>
          outside: {
            done: number
            unknown: number
          } | null
          by: {
            id: string
            name: string | null
          } | null
        } | null
        calls: Array<{
          run: string
          at: string
          tookMs: number
          status: number | null
          problem: string | null
          begins: string | null
          isCut: boolean
        }>
      }>
      showsAnswers: boolean
      open: Array<{
        id: string
        plannedAt: string
        state: "runs" | "waits" | "done" | "over" | "asks" | "stopped"
        why: "last" | "too_late" | "refused" | "other_failure" | "release_gone" | "starter_gone" | "input_gone" | "budget_over" | "changed" | "unknown" | "canceled" | "by_person" | "by_hand" | null
        times: number
        begins: "unchanged" | "from_start" | "from_failed_step"
        notAfter: string | null
        tries: Array<{
          number: number
          runId: string
          plannedAt: string
          startedAt: string | null
          endedAt: string | null
          state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
          how: "clock" | "now" | "by_hand"
          by: {
            id: string
            name: string | null
          } | null
          failed: {
            as: "away" | "time_up" | "refused" | "unknown" | "other" | "canceled"
            code: string | null
            step: string | null
            stepTitle: string | null
            system: string | null
          } | null
        }>
        next: {
          number: number
          at: string
        } | null
        then: Array<string>
        outside: {
          done: number
          unknown: number
        } | null
        by: {
          id: string
          name: string | null
        } | null
      }>
      next: string | null
    }
  }
  /** The clock starts nothing for this schedule until somebody lets it go on, also after a restart and with a new release. Its runs that have begun go on. */
  'schedules.pause': {
    params: {
      area: string
      schedule: string
    }
    query: undefined
    body: undefined
    answer: {
      schedule: {
        id: string
        name: string
        title: string | null
        isOwn: boolean
        isChanged: boolean
        package: string
        packageTitle: string | null
        version: string | null
        workflow: string
        workflowTitle: string | null
        call: {
          connection: string
          method: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE"
          path: string
          expects: {
            from: number
            to: number
            contains: string | null
          }
          within: number
          sameTwice: boolean
          tell: {
            failed: number
            slowerThan: number | null
          }
          trouble: "gone" | "other_kind" | "of_people" | "in_message" | null
        } | null
        at: Array<string>
        timeZone: string
        leaveOut: {
          holidays?: string
          place?: {
            en: string
            de: string
          }
          days?: Array<string>
        } | null
        catchUp: "none" | "last" | {
          all: number
        }
        whileRunning: "start" | "wait" | "leave_out"
        tryAgain: {
          times: number
          pause?: string
          longer?: boolean
          notAfter?: string
          errors?: Array<"system_away" | "time_up" | "any">
          begins?: "unchanged" | "from_start" | "from_failed_step"
          tellEach?: boolean
        } | null
        safeAgain: "from_start" | "from_failed_step" | null
        state: "on" | "paused" | "stopped" | "gone" | "no_connection"
        paused: {
          at: string
          by: {
            id: string
            name: string | null
          }
        } | null
        nextAt: string | null
        missed: {
          times: number
          last: string
        } | null
        wrong: {
          what: "missing" | "other"
          field: string | null
        } | null
        last: {
          id: string
          plannedAt: string
          at: string
          outcome: "started" | "joined" | "left_out" | "missed" | "refused"
          why: string | null
          times: number
          by: {
            id: string
            name: string | null
          } | null
          isLate: boolean
          run: {
            id: string
            state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
            startedAt: string | null
            endedAt: string | null
            error: string | null
            made: number
          } | null
        } | null
        lastAt: string | null
      }
    }
  }
  /** The schedule starts at its next time from now on. What came while it was paused is over, unless `catchUp` asks for one run for the last of these times. */
  'schedules.go_on': {
    params: {
      area: string
      schedule: string
    }
    query: undefined
    body: {
      catchUp?: boolean
    }
    answer: {
      schedule: {
        id: string
        name: string
        title: string | null
        isOwn: boolean
        isChanged: boolean
        package: string
        packageTitle: string | null
        version: string | null
        workflow: string
        workflowTitle: string | null
        call: {
          connection: string
          method: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE"
          path: string
          expects: {
            from: number
            to: number
            contains: string | null
          }
          within: number
          sameTwice: boolean
          tell: {
            failed: number
            slowerThan: number | null
          }
          trouble: "gone" | "other_kind" | "of_people" | "in_message" | null
        } | null
        at: Array<string>
        timeZone: string
        leaveOut: {
          holidays?: string
          place?: {
            en: string
            de: string
          }
          days?: Array<string>
        } | null
        catchUp: "none" | "last" | {
          all: number
        }
        whileRunning: "start" | "wait" | "leave_out"
        tryAgain: {
          times: number
          pause?: string
          longer?: boolean
          notAfter?: string
          errors?: Array<"system_away" | "time_up" | "any">
          begins?: "unchanged" | "from_start" | "from_failed_step"
          tellEach?: boolean
        } | null
        safeAgain: "from_start" | "from_failed_step" | null
        state: "on" | "paused" | "stopped" | "gone" | "no_connection"
        paused: {
          at: string
          by: {
            id: string
            name: string | null
          }
        } | null
        nextAt: string | null
        missed: {
          times: number
          last: string
        } | null
        wrong: {
          what: "missing" | "other"
          field: string | null
        } | null
        last: {
          id: string
          plannedAt: string
          at: string
          outcome: "started" | "joined" | "left_out" | "missed" | "refused"
          why: string | null
          times: number
          by: {
            id: string
            name: string | null
          } | null
          isLate: boolean
          run: {
            id: string
            state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
            startedAt: string | null
            endedAt: string | null
            error: string | null
            made: number
          } | null
        } | null
        lastAt: string | null
      }
      run: {
        runId: string
        isNew: boolean
        waitsFor?: {
          for: "unit" | "area" | "package" | "other_packages" | "agent" | "person" | "access_key"
          package?: string
          agent?: string
          unit?: string | null
          per: "hour" | "day" | "week" | "month" | "any_60_minutes" | "any_24_hours" | "any_7_days"
          until: string
          isHeld: boolean
          isClosed?: true
          isCall?: true
          isSlow?: true
          share?: "full" | "grows"
          says?: string
          own?: {
            what: "tokens" | "runs"
            limit: number
            left: number
          }
          seconds?: number
          message: string
        }
      } | null
    }
  }
  /** Starts one run at once, with the input that the schedule would give it now. It works also while the schedule is paused, and its next time stays as it is. With the header Idempotency-Key, the same request can be sent again. */
  'schedules.start': {
    params: {
      area: string
      schedule: string
    }
    query: undefined
    body: undefined
    answer: {
      runId: string
      isNew: boolean
      waitsFor?: {
        for: "unit" | "area" | "package" | "other_packages" | "agent" | "person" | "access_key"
        package?: string
        agent?: string
        unit?: string | null
        per: "hour" | "day" | "week" | "month" | "any_60_minutes" | "any_24_hours" | "any_7_days"
        until: string
        isHeld: boolean
        isClosed?: true
        isCall?: true
        isSlow?: true
        share?: "full" | "grows"
        says?: string
        own?: {
          what: "tokens" | "runs"
          limit: number
          left: number
        }
        seconds?: number
        message: string
      }
    }
  }
  /** Makes a schedule that calls a web address, or changes it: the connection of the area, the method, the path, what is sent, the expected answer and the times. With another method than GET or HEAD it needs a role that the area names in `callMakers`. The same request twice makes one change. */
  'schedules.keep_call': {
    params: {
      area: string
      name: string
    }
    query: undefined
    body: {
      value: Record<string, unknown>
      replaces: number | null
      reason: string
    }
    answer: {
      state: "changed" | "waits"
      number: number | null
      proposal: string | null
    }
  }
  /** Takes away a schedule that calls a web address. A call that has gone out is not taken back, and its history and its runs stay. */
  'schedules.remove_call': {
    params: {
      area: string
      name: string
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
    }
  }
  /** Calls the address once and at once as this value says, before somebody keeps it. It is a run like those of the clock, with the same rules, limits and record, and `schedules.history` has it under this name. With the header Idempotency-Key, the same request can be sent again. What is kept is called with `schedules.start`. */
  'schedules.try_call': {
    params: {
      area: string
      name: string
    }
    query: undefined
    body: {
      value: Record<string, unknown>
    }
    answer: {
      runId: string
      isNew: boolean
      waitsFor?: {
        for: "unit" | "area" | "package" | "other_packages" | "agent" | "person" | "access_key"
        package?: string
        agent?: string
        unit?: string | null
        per: "hour" | "day" | "week" | "month" | "any_60_minutes" | "any_24_hours" | "any_7_days"
        until: string
        isHeld: boolean
        isClosed?: true
        isCall?: true
        isSlow?: true
        share?: "full" | "grows"
        says?: string
        own?: {
          what: "tokens" | "runs"
          limit: number
          left: number
        }
        seconds?: number
        message: string
      }
    }
  }
  /** Every file that came into the area or was written in it, the newest first, with its case, who gave it, its size and until when it stays. Names and sizes alone: `mayOpen` says whether the caller may open one. As JSON or as a file with commas (CSV). */
  'files.list': {
    params: {
      area: string
    }
    query: {
      ids?: string
      search?: string
      kind?: "pdf" | "picture" | "word" | "excel" | "powerpoint" | "text" | "csv" | "web" | "json" | "xml" | "zip" | "email" | "sound" | "film" | "program" | "other"
      origin?: "came" | "written"
      olderThanDays?: number
      only?: "held" | "personal" | "bank"
      before?: string
      limit?: number
      format?: "json" | "csv"
      language?: "en" | "de"
      separator?: "comma" | "semicolon" | "semicolon_point"
    }
    body: undefined
    answer: {
      files: Array<{
        id: string
        name: string | null
        type: string
        size: number
        addedAt: string
        who: {
          kind: "person" | "outside" | "key" | "event" | "system" | "source" | "agent" | "workflow"
          name: string | null
        }
        isDrawn: boolean
        case: {
          id: string
          key: string | null
          run: string | null
          isTry: boolean
        } | null
        package: string | null
        workflow: {
          id: string
          title: string | null
        } | null
        base: {
          id: string
          title: string | null
        } | null
        kept: {
          why: "day" | "hold" | "open" | "base" | "always" | "deleting"
          at: string | null
        }
        personal: Array<string>
        sameElsewhere: number
        mayOpen: boolean
      }>
      next: string | null
      timeZone: string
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
        drawn: {
          model: string
          width: number
          height: number
        } | null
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
      written: {
        version: number
        newer: string | null
        madeFrom: string | null
        holds: Array<{
          what: "pages" | "sheets" | "rows" | "slides" | "script_out" | "frame_out" | "form_out" | "style_out" | "picture_out" | "address_out" | "link_out" | "other_out"
          count: number
        }> | null
        standsIn: boolean
      } | null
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
  /** How many files the area has, how much room they take and may take, and for how long they stay after the end of their case. With a filter also how many files fit, for whoever sees the list. */
  'files.space': {
    params: {
      area: string
    }
    query: {
      ids?: string
      search?: string
      kind?: "pdf" | "picture" | "word" | "excel" | "powerpoint" | "text" | "csv" | "web" | "json" | "xml" | "zip" | "email" | "sound" | "film" | "program" | "other"
      origin?: "came" | "written"
      olderThanDays?: number
      only?: "held" | "personal" | "bank"
    }
    body: undefined
    answer: {
      files: number
      bytes: number
      most: number | null
      state: "free" | "tight" | "full"
      found: {
        files: number
        bytes: number
      } | null
      time: {
        days: number | null
        next: {
          days: number
          from: string
        } | null
        recordDays: number | null
      }
      timeZone: string
    }
  }
  /** Deletes files whose case is over, for ever and with every copy of their text here. The record of each case stays and says who deleted which file, when and why. What cannot go stays, and the answer says why. */
  'files.delete': {
    params: {
      area: string
    }
    query: undefined
    body: {
      files: Array<string>
      reason: string
    }
    answer: {
      deleted: Array<string>
      left: Array<{
        file: string
        why: "gone" | "open" | "held" | "base" | "try"
        message: string
      }>
      deleting: number
    }
  }
  /** What has to stay for a legal case, the newest first: cases with their files, and what agents remember about somebody. */
  'holds.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      holds: Array<{
        id: string
        kind: "case" | "memory"
        target: string
        case: string | null
        run: string | null
        package: string | null
        files: number
        reason: string
        by: {
          id: string
          name: string | null
        }
        at: string
      }>
      timeZone: string
    }
  }
  /** Keeps a case for a legal case: from now on nothing deletes its files, its record or its personal data, not by hand, not after their time and not by the command that forgets a person. Work goes on. */
  'holds.put': {
    params: {
      area: string
    }
    query: undefined
    body: {
      case: string
      reason: string
    }
    answer: null
  }
  /** Ends a hold: what is past its time goes with the next round, within an hour. */
  'holds.end': {
    params: {
      area: string
      hold: string
    }
    query: undefined
    body: {
      reason: string
    }
    answer: null
  }
  /** The addresses to which other systems send events, those of the packages and those that the area has made, by their titles: how each system signs, whether the address has a secret, and what came in the last 24 hours. */
  'event_addresses.list': {
    params: {
      area: string
    }
    query: {
      search?: string
      state?: "on" | "no_secret" | "gone"
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      addresses: Array<{
        id: string
        name: string
        title: string | null
        isOwn: boolean
        isChanged: boolean
        address: string
        package: string
        packageTitle: string | null
        version: string | null
        workflow: string
        workflowTitle: string | null
        form: "standard" | "github" | "gitlab" | "stripe" | "shopify" | "slack" | "jira" | "salesforce" | "graph" | "hmac" | "header" | "basic" | "certificate" | "access_key"
        state: "on" | "no_secret" | "gone"
        lacks: string | null
        secret: {
          madeBy: "here" | "there" | "none"
          all: Array<{
            number: number
            madeHere: boolean
            madeAt: string
            madeBy: {
              id: string
              name: string | null
            }
            goodUntil: string | null
            isUsed: boolean
          }>
          inFile: boolean
          named: string | null
        }
        came: number
        failed: number
        last: {
          at: string
          outcome: "started" | "again" | "joined" | "not_wanted" | "hello" | "refused" | "not_proven" | "too_many"
          why: string | null
        } | null
      }>
      next: string | null
      count: number
      noSecret: number
      mayChange: boolean
      mayAct: boolean
    }
  }
  /** What a form for an address offers: the workflows of the active releases with their inputs, the ways in which systems sign, and the usual limits. */
  'event_addresses.choices': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      workflows: Array<{
        package: string
        packageTitle: string
        version: string
        workflow: string
        title: string
        description: string | null
        input: Record<string, unknown>
        whyNot: "needs_person" | null
      }>
      forms: Array<{
        form: "standard" | "github" | "gitlab" | "stripe" | "shopify" | "slack" | "jira" | "salesforce" | "graph" | "hmac" | "header" | "basic" | "certificate"
        secret: "here" | "there" | "none"
      }>
      certificates: boolean
      limits: {
        kilobytes: number
        mostKilobytes: number
        perMinute: number
        mostPerMinute: number
        keepDays: number
      }
      twoPeople: boolean
    }
  }
  /** What would come of an address before somebody saves it: what is wrong, and what the run would get of a message, one that has arrived or one that somebody writes. It changes nothing and starts nothing. */
  'event_addresses.look': {
    params: {
      area: string
    }
    query: undefined
    body: {
      name: string
      value: unknown
      arrival?: string
      text?: string
    }
    answer: {
      problems: Array<{
        field: string
        message: string
      }>
      events: Array<{
        event: string | null
        eventId: string | null
        isHello: boolean
        isTaken: boolean
        input: unknown
        problems: Array<{
          field: string
          place: string | null
          code: string
          message: string
        }>
        caseKey: string | null
        hasCase: boolean
        body: unknown
      }> | null
      noMessage: "not_there" | "not_kept" | "over" | "no_key" | "not_read" | null
    }
  }
  /** One address, and what the area says about it. */
  'event_addresses.get': {
    params: {
      area: string
      address: string
    }
    query: undefined
    body: undefined
    answer: {
      address: {
        id: string
        name: string
        title: string | null
        isOwn: boolean
        isChanged: boolean
        address: string
        package: string
        packageTitle: string | null
        version: string | null
        workflow: string
        workflowTitle: string | null
        form: "standard" | "github" | "gitlab" | "stripe" | "shopify" | "slack" | "jira" | "salesforce" | "graph" | "hmac" | "header" | "basic" | "certificate" | "access_key"
        state: "on" | "no_secret" | "gone"
        lacks: string | null
        secret: {
          madeBy: "here" | "there" | "none"
          all: Array<{
            number: number
            madeHere: boolean
            madeAt: string
            madeBy: {
              id: string
              name: string | null
            }
            goodUntil: string | null
            isUsed: boolean
          }>
          inFile: boolean
          named: string | null
        }
        came: number
        failed: number
        last: {
          at: string
          outcome: "started" | "again" | "joined" | "not_wanted" | "hello" | "refused" | "not_proven" | "too_many"
          why: string | null
        } | null
      }
      value: Record<string, unknown> | null
      input: Record<string, unknown> | null
      example: {
        event: string
        contentType: "application/json" | "text/xml"
        body: string
      } | null
      setting: {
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
        areas?: Array<{
          id: string
          name: string
        }>
      } | null
      waits: {
        by: {
          id: string
          name: string | null
        }
        at: string
        reason: string
      } | null
      mayChange: boolean
      mayAct: boolean
      maySeeValues: boolean
    }
  }
  /** A new secret for an address, made here or entered as the other system has made it. The answer has the one that was made here, and no later one does. The one of before holds for 24 hours more, so that no event is lost while the other system changes, unless `endsOld` says otherwise. */
  'event_addresses.make_secret': {
    params: {
      area: string
      address: string
    }
    query: undefined
    body: {
      value?: string
      endsOld?: boolean
    }
    answer: {
      secret: string | null
      address: {
        id: string
        name: string
        title: string | null
        isOwn: boolean
        isChanged: boolean
        address: string
        package: string
        packageTitle: string | null
        version: string | null
        workflow: string
        workflowTitle: string | null
        form: "standard" | "github" | "gitlab" | "stripe" | "shopify" | "slack" | "jira" | "salesforce" | "graph" | "hmac" | "header" | "basic" | "certificate" | "access_key"
        state: "on" | "no_secret" | "gone"
        lacks: string | null
        secret: {
          madeBy: "here" | "there" | "none"
          all: Array<{
            number: number
            madeHere: boolean
            madeAt: string
            madeBy: {
              id: string
              name: string | null
            }
            goodUntil: string | null
            isUsed: boolean
          }>
          inFile: boolean
          named: string | null
        }
        came: number
        failed: number
        last: {
          at: string
          outcome: "started" | "again" | "joined" | "not_wanted" | "hello" | "refused" | "not_proven" | "too_many"
          why: string | null
        } | null
      }
    }
  }
  /** Only the newest secret of an address holds from now on. An event that is signed with one of before is refused. */
  'event_addresses.end_old_secrets': {
    params: {
      area: string
      address: string
    }
    query: undefined
    body: undefined
    answer: {
      address: {
        id: string
        name: string
        title: string | null
        isOwn: boolean
        isChanged: boolean
        address: string
        package: string
        packageTitle: string | null
        version: string | null
        workflow: string
        workflowTitle: string | null
        form: "standard" | "github" | "gitlab" | "stripe" | "shopify" | "slack" | "jira" | "salesforce" | "graph" | "hmac" | "header" | "basic" | "certificate" | "access_key"
        state: "on" | "no_secret" | "gone"
        lacks: string | null
        secret: {
          madeBy: "here" | "there" | "none"
          all: Array<{
            number: number
            madeHere: boolean
            madeAt: string
            madeBy: {
              id: string
              name: string | null
            }
            goodUntil: string | null
            isUsed: boolean
          }>
          inFile: boolean
          named: string | null
        }
        came: number
        failed: number
        last: {
          at: string
          outcome: "started" | "again" | "joined" | "not_wanted" | "hello" | "refused" | "not_proven" | "too_many"
          why: string | null
        } | null
      }
    }
  }
  /** Sends a message to the address as the other system would, signed with the secret of now. It goes the way of every other event, so it begins a run when the address takes it. With the header Idempotency-Key, the same event can be sent again. */
  'event_addresses.send_example': {
    params: {
      area: string
      address: string
    }
    query: undefined
    body: {
      event: string
      body: string
      contentType?: "application/json" | "application/x-www-form-urlencoded" | "text/xml"
    }
    answer: {
      results: Array<{
        outcome: "started" | "again" | "joined" | "not_wanted" | "hello" | "refused" | "not_proven" | "too_many"
        why: string | null
        place: string | null
        field: string | null
        status: number
        arrival: string | null
        runId: string | null
        message: string | null
      }>
    }
  }
  /** What came to an address, the newest first: each event with what the other system was answered, the run that it began, and otherwise why there is none. Kept for 30 days. */
  'event_addresses.arrivals': {
    params: {
      area: string
      address: string
    }
    query: {
      only?: "started" | "none" | "again" | "joined" | "not_wanted" | "hello" | "refused" | "not_proven" | "too_many"
      find?: string
      before?: string
      limit?: number
    }
    body: undefined
    answer: {
      arrivals: Array<{
        id: string
        at: string
        event: string | null
        eventId: string | null
        part: number
        outcome: "started" | "again" | "joined" | "not_wanted" | "hello" | "refused" | "not_proven" | "too_many"
        why: string | null
        place: string | null
        field: string | null
        status: number
        times: number
        secret: number | null
        by: {
          id: string
          name: string | null
        } | null
        isExample: boolean
        againOf: string | null
        hasMessage: boolean
        run: {
          id: string
          state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
          startedAt: string
          caseKey: string
          subject: string | null
        } | null
      }>
      next: string | null
    }
  }
  /** One event that came to an address, with its message as long as that is kept. What the rules of the area hide is hidden in it. Whoever may not see the values of cases gets the names in it, and of each value only what kind it is. */
  'event_addresses.arrival': {
    params: {
      area: string
      address: string
      arrival: string
    }
    query: undefined
    body: undefined
    answer: {
      arrival: {
        id: string
        at: string
        event: string | null
        eventId: string | null
        part: number
        outcome: "started" | "again" | "joined" | "not_wanted" | "hello" | "refused" | "not_proven" | "too_many"
        why: string | null
        place: string | null
        field: string | null
        status: number
        times: number
        secret: number | null
        by: {
          id: string
          name: string | null
        } | null
        isExample: boolean
        againOf: string | null
        hasMessage: boolean
        run: {
          id: string
          state: "queued" | "running" | "waiting" | "paused" | "done" | "failed" | "canceled" | "overdue"
          startedAt: string
          caseKey: string
          subject: string | null
        } | null
      }
      message: {
        isShape: boolean
        type: string | null
        size: number
        headers: Record<string, string>
        body: unknown
        text: string | null
        isHidden: boolean
      } | null
      whyNoMessage: "not_kept" | "over" | "no_key" | null
      canAgain: boolean
      keepDays: number
    }
  }
  /** Reads the message of an event once more, with the settings of now. A run that began already does not begin twice. The event has to be proven still when it was not before. */
  'event_addresses.take_again': {
    params: {
      area: string
      address: string
      arrival: string
    }
    query: undefined
    body: undefined
    answer: {
      outcome: "started" | "again" | "joined" | "not_wanted" | "hello" | "refused" | "not_proven" | "too_many"
      why: string | null
      place: string | null
      field: string | null
      status: number
      arrival: string | null
      runId: string | null
      message: string | null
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
        drawn: {
          model: string
          width: number
          height: number
        } | null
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
      written: {
        version: number
        newer: string | null
        madeFrom: string | null
        holds: Array<{
          what: "pages" | "sheets" | "rows" | "slides" | "script_out" | "frame_out" | "form_out" | "style_out" | "picture_out" | "address_out" | "link_out" | "other_out"
          count: number
        }> | null
        standsIn: boolean
      } | null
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
  /** What a file is, and how much of it is here: one with which a run began or will begin, or one that a person gave with an answer. For whoever sees the input or the answer, or decides or answers something that names the file. Before that, for whoever handed it in. Of a knowledge base, for whoever may read the document that is made of it. */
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
        drawn: {
          model: string
          width: number
          height: number
        } | null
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
      written: {
        version: number
        newer: string | null
        madeFrom: string | null
        holds: Array<{
          what: "pages" | "sheets" | "rows" | "slides" | "script_out" | "frame_out" | "form_out" | "style_out" | "picture_out" | "address_out" | "link_out" | "other_out"
          count: number
        }> | null
        standsIn: boolean
      } | null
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
      base: {
        id: string
        title: string
        document: {
          name: string
          title: string
          version: number
          isNow: boolean
        }
      } | null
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
  /** The file behind a link that the Runtime has given to a system with a call. An area gives such links only when its settings say so. */
  'file_links.open': {
    params: {
      address: string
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
          drawn: {
            model: string
            width: number
            height: number
          } | null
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
        written: {
          version: number
          newer: string | null
          madeFrom: string | null
          holds: Array<{
            what: "pages" | "sheets" | "rows" | "slides" | "script_out" | "frame_out" | "form_out" | "style_out" | "picture_out" | "address_out" | "link_out" | "other_out"
            count: number
          }> | null
          standsIn: boolean
        } | null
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
        found: {
          state: "open" | "reading" | "waiting" | "read" | "failed"
          pieces: number
          unsure: number
        } | null
      }>
      count: number | null
      papers: Array<{
        name: string
        first: number
        count: number
      }>
      isAway: boolean
      reading: {
        levelOfArea: "text" | "everything" | "itself"
        reader: {
          kind: "here" | "model" | "service"
          name: string
          title: string | null
          model: string | null
          goesTo: string | null
        } | null
        why: "no_folder" | "no_model" | "not_seeing" | "no_price" | "no_service" | null
        usdOfPage: string | null
        usdOfFile: string | null
        usdOfDay: string | null
        pagesOfFile: number
        measured: {
          pages: number
          at: string
          score: {
            kinds: Array<{
              kind: "handwriting" | "tables" | "formulas" | "charts" | "stamps" | "signatures" | "ticks"
              right: number
              all: number
            }>
            madeUp: number
          }
        } | null
        level: "text" | "everything" | "itself" | null
        read: number
        coming: number
        costUsd: string
        next: {
          everything: number
          itself: number
        }
        mayChange: boolean
        base: {
          id: string
          title: string
        } | null
      } | null
    }
  }
  /** What a program has read on one page of a scan or a photo: each word with its place and whether it is sure, and everything else that was found there. */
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
      found: {
        state: "open" | "reading" | "waiting" | "read" | "failed"
        pieces: number
        unsure: number
      } | null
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
        isReplaced: boolean
        corrected: {
          was: string
          by: string | null
          at: string
        } | null
      }>>>
      everything: {
        state: "open" | "reading" | "waiting" | "read" | "failed"
        why: "too_much" | "broken" | "not_allowed" | "no_money" | "too_many" | "away" | null
        dueAt: string | null
        readAt: string | null
        isWanted: boolean
        askedAt: string | null
        readBy: {
          kind: "here" | "model" | "service"
          name: string
          title: string | null
          model: string | null
          goesTo: string | null
        } | null
        costUsd: string
        lacks: Array<"print" | "handwriting" | "table" | "formula" | "chart" | "stamp" | "signature" | "picture" | "tick">
        pieces: Array<{
          number: number
          content: {
            kind: "print"
            text: string
          } | {
            kind: "handwriting"
            text: string
            isCrossedOut?: true
          } | {
            kind: "table"
            rows: Array<Array<string>>
          } | {
            kind: "formula"
            latex: string
          } | {
            kind: "chart"
            chart: {
              form: "bars" | "lines" | "pie" | "other"
              title: string
              series: Array<string>
              scale: "axis" | "percent" | "none"
              rows: Array<{
                name: string
                values: Array<number | null>
              }>
            }
          } | {
            kind: "stamp"
            text: string
            day: string | null
          } | {
            kind: "signature"
            isThere: boolean
          } | {
            kind: "picture"
            text: string
          } | {
            kind: "tick"
            isOn: boolean
            text: string
          }
          x: number
          y: number
          w: number
          h: number
          certainty: number
          isSure: boolean
          isUsed: boolean
          inWords: {
            en: string
            de: string
          } | null
          corrected: {
            was: {
              kind: "print"
              text: string
            } | {
              kind: "handwriting"
              text: string
              isCrossedOut?: true
            } | {
              kind: "table"
              rows: Array<Array<string>>
            } | {
              kind: "formula"
              latex: string
            } | {
              kind: "chart"
              chart: {
                form: "bars" | "lines" | "pie" | "other"
                title: string
                series: Array<string>
                scale: "axis" | "percent" | "none"
                rows: Array<{
                  name: string
                  values: Array<number | null>
                }>
              }
            } | {
              kind: "stamp"
              text: string
              day: string | null
            } | {
              kind: "signature"
              isThere: boolean
            } | {
              kind: "picture"
              text: string
            } | {
              kind: "tick"
              isOn: boolean
              text: string
            }
            by: string | null
            at: string
            isGone: boolean
          } | null
        }>
      } | null
      text: Array<string>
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
  /** A person has looked at a word of a scan or a photo, and says what stands there. Agents read it so from then on, and the record says who has said it. For an operator, for whoever is asked something that names the file, and of a knowledge base for whoever changes its documents. */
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
      found: {
        state: "open" | "reading" | "waiting" | "read" | "failed"
        pieces: number
        unsure: number
      } | null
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
        isReplaced: boolean
        corrected: {
          was: string
          by: string | null
          at: string
        } | null
      }>>>
      everything: {
        state: "open" | "reading" | "waiting" | "read" | "failed"
        why: "too_much" | "broken" | "not_allowed" | "no_money" | "too_many" | "away" | null
        dueAt: string | null
        readAt: string | null
        isWanted: boolean
        askedAt: string | null
        readBy: {
          kind: "here" | "model" | "service"
          name: string
          title: string | null
          model: string | null
          goesTo: string | null
        } | null
        costUsd: string
        lacks: Array<"print" | "handwriting" | "table" | "formula" | "chart" | "stamp" | "signature" | "picture" | "tick">
        pieces: Array<{
          number: number
          content: {
            kind: "print"
            text: string
          } | {
            kind: "handwriting"
            text: string
            isCrossedOut?: true
          } | {
            kind: "table"
            rows: Array<Array<string>>
          } | {
            kind: "formula"
            latex: string
          } | {
            kind: "chart"
            chart: {
              form: "bars" | "lines" | "pie" | "other"
              title: string
              series: Array<string>
              scale: "axis" | "percent" | "none"
              rows: Array<{
                name: string
                values: Array<number | null>
              }>
            }
          } | {
            kind: "stamp"
            text: string
            day: string | null
          } | {
            kind: "signature"
            isThere: boolean
          } | {
            kind: "picture"
            text: string
          } | {
            kind: "tick"
            isOn: boolean
            text: string
          }
          x: number
          y: number
          w: number
          h: number
          certainty: number
          isSure: boolean
          isUsed: boolean
          inWords: {
            en: string
            de: string
          } | null
          corrected: {
            was: {
              kind: "print"
              text: string
            } | {
              kind: "handwriting"
              text: string
              isCrossedOut?: true
            } | {
              kind: "table"
              rows: Array<Array<string>>
            } | {
              kind: "formula"
              latex: string
            } | {
              kind: "chart"
              chart: {
                form: "bars" | "lines" | "pie" | "other"
                title: string
                series: Array<string>
                scale: "axis" | "percent" | "none"
                rows: Array<{
                  name: string
                  values: Array<number | null>
                }>
              }
            } | {
              kind: "stamp"
              text: string
              day: string | null
            } | {
              kind: "signature"
              isThere: boolean
            } | {
              kind: "picture"
              text: string
            } | {
              kind: "tick"
              isOn: boolean
              text: string
            }
            by: string | null
            at: string
            isGone: boolean
          } | null
        }>
      } | null
      text: Array<string>
      mayCorrect: boolean
    }
  }
  /** A person has looked at a thing that was found on a page, such as a note by hand or a chart, and says what stands there, or that nothing does. Agents read it so from then on, also when the page is read again, and the record says who has said it. For an operator, for whoever is asked something that names the file, and of a knowledge base for whoever changes its documents. */
  'files.correct_piece': {
    params: {
      area: string
      file: string
      page: number
      piece: number
    }
    query: undefined
    body: {
      was: {
        kind: "print"
        text: string
      } | {
        kind: "handwriting"
        text: string
        isCrossedOut?: true
      } | {
        kind: "table"
        rows: Array<Array<string>>
      } | {
        kind: "formula"
        latex: string
      } | {
        kind: "chart"
        chart: {
          form: "bars" | "lines" | "pie" | "other"
          title: string
          series: Array<string>
          scale: "axis" | "percent" | "none"
          rows: Array<{
            name: string
            values: Array<number | null>
          }>
        }
      } | {
        kind: "stamp"
        text: string
        day: string | null
      } | {
        kind: "signature"
        isThere: boolean
      } | {
        kind: "picture"
        text: string
      } | {
        kind: "tick"
        isOn: boolean
        text: string
      }
      since?: string | null
      now: {
        kind: "print"
        text: string
      } | {
        kind: "handwriting"
        text: string
        isCrossedOut?: true
      } | {
        kind: "table"
        rows: Array<Array<string>>
      } | {
        kind: "formula"
        latex: string
      } | {
        kind: "chart"
        chart: {
          form: "bars" | "lines" | "pie" | "other"
          title: string
          series: Array<string>
          scale: "axis" | "percent" | "none"
          rows: Array<{
            name: string
            values: Array<number | null>
          }>
        }
      } | {
        kind: "stamp"
        text: string
        day: string | null
      } | {
        kind: "signature"
        isThere: boolean
      } | {
        kind: "picture"
        text: string
      } | {
        kind: "tick"
        isOn: boolean
        text: string
      } | null
    }
    answer: {
      page: number
      state: "read" | "unclear" | "blank" | "failed"
      words: number
      unsure: number
      found: {
        state: "open" | "reading" | "waiting" | "read" | "failed"
        pieces: number
        unsure: number
      } | null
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
        isReplaced: boolean
        corrected: {
          was: string
          by: string | null
          at: string
        } | null
      }>>>
      everything: {
        state: "open" | "reading" | "waiting" | "read" | "failed"
        why: "too_much" | "broken" | "not_allowed" | "no_money" | "too_many" | "away" | null
        dueAt: string | null
        readAt: string | null
        isWanted: boolean
        askedAt: string | null
        readBy: {
          kind: "here" | "model" | "service"
          name: string
          title: string | null
          model: string | null
          goesTo: string | null
        } | null
        costUsd: string
        lacks: Array<"print" | "handwriting" | "table" | "formula" | "chart" | "stamp" | "signature" | "picture" | "tick">
        pieces: Array<{
          number: number
          content: {
            kind: "print"
            text: string
          } | {
            kind: "handwriting"
            text: string
            isCrossedOut?: true
          } | {
            kind: "table"
            rows: Array<Array<string>>
          } | {
            kind: "formula"
            latex: string
          } | {
            kind: "chart"
            chart: {
              form: "bars" | "lines" | "pie" | "other"
              title: string
              series: Array<string>
              scale: "axis" | "percent" | "none"
              rows: Array<{
                name: string
                values: Array<number | null>
              }>
            }
          } | {
            kind: "stamp"
            text: string
            day: string | null
          } | {
            kind: "signature"
            isThere: boolean
          } | {
            kind: "picture"
            text: string
          } | {
            kind: "tick"
            isOn: boolean
            text: string
          }
          x: number
          y: number
          w: number
          h: number
          certainty: number
          isSure: boolean
          isUsed: boolean
          inWords: {
            en: string
            de: string
          } | null
          corrected: {
            was: {
              kind: "print"
              text: string
            } | {
              kind: "handwriting"
              text: string
              isCrossedOut?: true
            } | {
              kind: "table"
              rows: Array<Array<string>>
            } | {
              kind: "formula"
              latex: string
            } | {
              kind: "chart"
              chart: {
                form: "bars" | "lines" | "pie" | "other"
                title: string
                series: Array<string>
                scale: "axis" | "percent" | "none"
                rows: Array<{
                  name: string
                  values: Array<number | null>
                }>
              }
            } | {
              kind: "stamp"
              text: string
              day: string | null
            } | {
              kind: "signature"
              isThere: boolean
            } | {
              kind: "picture"
              text: string
            } | {
              kind: "tick"
              isOn: boolean
              text: string
            }
            by: string | null
            at: string
            isGone: boolean
          } | null
        }>
      } | null
      text: Array<string>
      mayCorrect: boolean
    }
  }
  /** How much is read on the pages of this file that are pictures: only its words, everything on them, or everything where the words are not sure. The pages that lack something are read at once, for no more money than the area allows. For an operator, and for whoever is asked something that names the file. A knowledge base says it for all of its documents. */
  'files.set_reading': {
    params: {
      area: string
      file: string
    }
    query: undefined
    body: {
      level: "text" | "everything" | "itself"
      was: "text" | "everything" | "itself" | null
    }
    answer: {
      pages: number
    }
  }
  /** Reads one page once more, with everything on it, whatever holds for the file. What a person has put right stays. For an operator, for whoever is asked something that names the file, and of a knowledge base for whoever changes its documents. */
  'files.read_page': {
    params: {
      area: string
      file: string
      page: number
    }
    query: undefined
    body: undefined
    answer: {
      pages: number
    }
  }
  /** How much is read on the pages of the area that are pictures, who reads it and where that is, what it costs and may cost, who else could read them, and how well it went with made-up pages. */
  'page_reading.get': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      setting: {
        level: "text" | "everything" | "itself"
        by: string
        sends: "checked" | "all"
        moneyOfDay: string
        moneyOfFile: string
        pagesOfFile: number
        atOnce: number
        change: number | null
      }
      reader: {
        kind: "here" | "model" | "service"
        name: string
        title: string | null
        model: string | null
        goesTo: string | null
      } | null
      why: "no_folder" | "no_model" | "not_seeing" | "no_price" | "no_service" | null
      usdOfPage: string | null
      today: {
        usd: string
        pages: number
      }
      choices: Array<{
        by: string
        reader: {
          kind: "here" | "model" | "service"
          name: string
          title: string | null
          model: string | null
          goesTo: string | null
        }
        usdOfPage: string | null
        why: "no_folder" | "no_model" | "not_seeing" | "no_price" | "no_service" | null
      }>
      services: Array<{
        id: "azure-document-intelligence" | "google-document-ai" | "amazon-textract"
        title: string
        vendor: string
        addressExample: string
        needsAddress: boolean
        fields: Array<{
          name: "region" | "project" | "processor" | "version" | "client"
          example: string
          choices: Array<string>
          isOptional: boolean
          onlyWith: Array<"machine" | "workload" | "key"> | null
        }>
        signIn: Array<"machine" | "workload" | "key">
        keyAt: string
        keyForm: "aws" | "service_account" | null
        pricesAt: string
        finds: Array<"print" | "handwriting" | "table" | "formula" | "chart" | "stamp" | "signature" | "picture" | "tick">
        extras: Array<"formulas" | "ticks">
        usualExtras: Array<"formulas" | "ticks">
        mostExtras: number
        whyNot: string | null
        now: {
          address: string
          place: Record<string, string>
          signIn: "machine" | "workload" | "key"
          key: {
            in: "named" | "vault" | "aws" | "azure" | "google"
            at: string
          } | null
          extras: Array<"formulas" | "ticks">
          priceOf1000: string
        } | null
        change: number | null
      }>
      waits: Array<{
        name: string
        by: {
          id: string
          name: string | null
        }
        at: string
      }>
      tests: Array<{
        id: string
        state: "running" | "done" | "stopped" | "failed"
        why: "away" | "no_money" | "reader" | null
        reader: {
          kind: "here" | "model" | "service"
          name: string
          title: string | null
          model: string | null
          goesTo: string | null
        }
        isNow: boolean
        pages: number
        done: number
        score: {
          kinds: Array<{
            kind: "handwriting" | "tables" | "formulas" | "charts" | "stamps" | "signatures" | "ticks"
            right: number
            all: number
          }>
          madeUp: number
        }
        msOfPage: number | null
        costUsd: string
        mostUsd: string | null
        begunBy: {
          id: string
          name: string | null
        }
        begunAt: string
        endedAt: string | null
      }>
      pagesOfTest: {
        least: number
        most: number
      }
      canChange: boolean
      timeZone: string
    }
  }
  /** Has one made-up page read by somebody whom the area could choose, and says how much of it was found: a delivery note with a table, a note by hand, a stamp, a formula, a chart, a tick box and a line for a signature. Nothing of the area is sent, and nothing is changed. */
  'page_reading.try': {
    params: {
      area: string
    }
    query: undefined
    body: {
      by: string
      settings?: Record<string, unknown>
    }
    answer: {
      problem: {
        why: "later" | "too_much" | "broken" | "not_allowed" | "no_money" | "no_room"
        message: string
      } | null
      score: {
        kinds: Array<{
          kind: "handwriting" | "tables" | "formulas" | "charts" | "stamps" | "signatures" | "ticks"
          right: number
          all: number
        }>
        madeUp: number
      } | null
      ms: number | null
      costUsd: string
    }
  }
  /** Begins to measure how well the pages of the area are read: whoever reads them gets made-up pages whose right answers are known. It goes on in the background, and its money counts to that of the day. */
  'page_reading.begin_test': {
    params: {
      area: string
    }
    query: undefined
    body: {
      pages: number
    }
    answer: {
      id: string
    }
  }
  /** Ends a test. What it has measured until then stays, and the pages that are on their way are not waited for. */
  'page_reading.stop_test': {
    params: {
      area: string
      test: string
    }
    query: undefined
    body: Record<string, never>
    answer: {
      state: "done" | "stopped" | "failed"
    }
  }
  /** The versions of a file that a step or an agent has written, the newest first, and the approvals that somebody still has to give and that name this one. For whoever may open the file. */
  'files.versions': {
    params: {
      area: string
      file: string
    }
    query: undefined
    body: undefined
    answer: {
      versions: Array<{
        id: string
        version: number
        size: number
        addedAt: string
        run: string
      }>
      asked: Array<{
        approval: string
        role: string
      }>
    }
  }
  /** The beginning of the text of a file, line by line as a person reads it. For whoever may open the file. */
  'files.lines': {
    params: {
      area: string
      file: string
    }
    query: undefined
    body: undefined
    answer: {
      lines: Array<string>
      isWhole: boolean
    }
  }
  /** A page of HTML, or a file of JSON or XML, as it is written: its beginning, to look at before it leaves. Of a file that was not written because a value does not fit its shape, what came, with each place that does not fit. For whoever may open the file. */
  'files.text': {
    params: {
      area: string
      file: string
    }
    query: undefined
    body: undefined
    answer: {
      kind: "html" | "json" | "jsonl" | "xml"
      text: string
      isWhole: boolean
      page: {
        title: string | null
        language: string | null
        outside: number
      } | null
      misfits: Array<{
        place: string
        message: string
      }> | null
    }
  }
  /** A page of HTML as a browser shows it, for whoever may open the file. The page is closed: it has no program, no origin of its own and no network, its links lead nowhere, and nothing can be sent from it. Only a frame gets it so; whoever opens the address by itself saves it. */
  'files.shown': {
    params: {
      area: string
      file: string
    }
    query: undefined
    body: undefined
    answer: unknown
  }
  /** What is different between two versions of a written file: the lines that went and those that came. For whoever may open both. */
  'files.compare': {
    params: {
      area: string
      file: string
    }
    query: {
      with: string
    }
    body: undefined
    answer: {
      before: {
        id: string
        version: number
      }
      after: {
        id: string
        version: number
      }
      changes: number
      parts: Array<{
        kind: "same"
        lines: Array<string>
      } | {
        kind: "left_out"
        count: number
      } | {
        kind: "changed"
        before: Array<string>
        after: Array<string>
        leftOut: number
      }>
      more: number
      isOther: boolean
      isWhole: boolean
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
      outside: {
        service: string
        address: string
        person: string
      } | null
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
  /** Deletes what was said, for everybody and for ever, and stops an answer that is on its way. The record keeps that there was a conversation, what it changed in other systems, and that it was deleted. One that has to stay for a legal case is not deleted: `409` with the reason `held`. */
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
      values: "shown" | "no_right" | "deleted" | "left" | "too_large" | "none"
      question: unknown
      questionFields: {
        titles: Record<string, string>
        forms: Record<string, {
          format: "decimal" | "date-time"
          currency: string | null
          currencyField: string | null
        }>
        people?: Record<string, string>
      }
      data: unknown
      fields: {
        titles: Record<string, string>
        forms: Record<string, {
          format: "decimal" | "date-time"
          currency: string | null
          currencyField: string | null
        }>
        people?: Record<string, string>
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
      query: {
        system: string
        sql: string
        values: Array<string>
        tables: Array<{
          id: string
          title: string
        }>
        numbers: Array<{
          id: string
          title: string
          about: string | null
          formula: string | null
          where: string | null
        }>
        example?: {
          id: string
          title: string
        }
        partly?: Array<{
          id: string
          title: string
        }>
        person: {
          id: string
          name: string
        }
        today: string
        ms: number | null
        readBytes: number | null
        statedBytes: number | null
        notes: Array<string>
        brief?: string
        way?: Array<{
          is: "rows" | "beside" | "perhaps_beside"
          table: string
        } | {
          is: "only"
          of: {
            field: string
            table?: string
          }
          how: "is" | "is_not" | "less" | "at_most" | "more" | "at_least" | "holds" | "begins" | "missing" | "there" | "yes" | "no"
          value?: {
            text: string
            isText: boolean
          }
        } | {
          is: "one_of"
          of: {
            field: string
            table?: string
          }
          values: Array<{
            text: string
            isText: boolean
          }>
        } | {
          is: "times"
          of: {
            field: string
            table?: string
          }
          spans: Array<{
            from: string
            to: string
          }>
        } | {
          is: "conditions"
          count: number
        } | {
          is: "lines"
          by: Array<{
            of: {
              field: string
              table?: string
            }
            part?: string
          } | {
            is: "choice" | "number"
          }>
        } | {
          is: "order"
          column: number
          isDescending: boolean
        } | {
          is: "first"
          count: number
        }>
        documents?: number
        most: {
          rows: number
          bytes: number | null
        }
      } | null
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
          isDrawn: boolean
        } | {
          kind: "before"
          from: "thread" | "elsewhere"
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
          kind: "held"
          claims: number
          held: number
          percent: number
          least: string
          became: "enough" | "said" | "let_go" | "taken_out"
          without: string | null
          sentences: Array<{
            field: string
            start: number
            end: number
            is: "held" | "none" | "nothing" | "unknown"
            missing: Array<string>
            by: Array<number>
            says?: string
          }>
          passages: Array<{
            source: number
            place: string
            mark: string
            quote: string | null
          }>
          sources: Array<{
            kind: "input" | "file" | "person" | "earlier" | "read" | "action" | "rule" | "calculation" | "memory" | "know_how" | "package"
            title: string
            tool: string | null
            receipt: string | null
            document?: {
              page: string
              version: string
              address: string
            }
            number?: number
          }>
        } | {
          kind: "tool"
          id: string | null
          call: string | null
          tool: {
            kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file" | "write" | "sheet"
            id: string
          }
          title: string
          state: "works" | "read" | "not_done" | "before" | "claimed" | "sent" | "done" | "failed" | "unknown"
          at: string
          ms: number | null
          ofTables: boolean
          sheet?: {
            sheet: number
            version: number
          }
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
          goesAt: string | null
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
          isDrawn: boolean
        } | {
          kind: "before"
          from: "thread" | "elsewhere"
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
          kind: "held"
          claims: number
          held: number
          percent: number
          least: string
          became: "enough" | "said" | "let_go" | "taken_out"
          without: string | null
          sentences: Array<{
            field: string
            start: number
            end: number
            is: "held" | "none" | "nothing" | "unknown"
            missing: Array<string>
            by: Array<number>
            says?: string
          }>
          passages: Array<{
            source: number
            place: string
            mark: string
            quote: string | null
          }>
          sources: Array<{
            kind: "input" | "file" | "person" | "earlier" | "read" | "action" | "rule" | "calculation" | "memory" | "know_how" | "package"
            title: string
            tool: string | null
            receipt: string | null
            document?: {
              page: string
              version: string
              address: string
            }
            number?: number
          }>
        } | {
          kind: "tool"
          id: string | null
          call: string | null
          tool: {
            kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file" | "write" | "sheet"
            id: string
          }
          title: string
          state: "works" | "read" | "not_done" | "before" | "claimed" | "sent" | "done" | "failed" | "unknown"
          at: string
          ms: number | null
          ofTables: boolean
          sheet?: {
            sheet: number
            version: number
          }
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
          goesAt: string | null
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
          per: "hour" | "day" | "week" | "month" | "any_60_minutes" | "any_24_hours" | "any_7_days"
          until: string
          isHeld: boolean
          isClosed?: true
          isCall?: true
          isSlow?: true
          share?: "full" | "grows"
          says?: string
          own?: {
            what: "tokens" | "runs"
            limit: number
            left: number
          }
          seconds?: number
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
      heard: Array<{
        by: string
        at: string
        text: string
      }>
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
      sheet?: {
        sheet: number
        version: number
        view?: {
          search?: string
          where?: Array<{
            column: string
            has?: string
            from?: string
            to?: string
            is?: Array<string>
          }>
          sort?: {
            column: string
            down?: boolean
          }
        }
      }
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
          kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file" | "write" | "sheet"
          id: string
        }
        title: string
      } | {
        type: "tool.ended"
        number: number
        turn: number
        call: string
        tool: {
          kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file" | "write" | "sheet"
          id: string
        }
        title: string
        state: "done" | "not_done" | "unknown"
        id: string | null
        ms?: number
        ofTables?: true
        sheet?: {
          sheet: number
          version: number
        }
      } | {
        type: "approval"
        number: number
        turn: number
        call: string
        tool: {
          kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file" | "write" | "sheet"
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
          isDrawn: boolean
        } | {
          kind: "before"
          from: "thread" | "elsewhere"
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
          kind: "held"
          claims: number
          held: number
          percent: number
          least: string
          became: "enough" | "said" | "let_go" | "taken_out"
          without: string | null
          sentences: Array<{
            field: string
            start: number
            end: number
            is: "held" | "none" | "nothing" | "unknown"
            missing: Array<string>
            by: Array<number>
            says?: string
          }>
          passages: Array<{
            source: number
            place: string
            mark: string
            quote: string | null
          }>
          sources: Array<{
            kind: "input" | "file" | "person" | "earlier" | "read" | "action" | "rule" | "calculation" | "memory" | "know_how" | "package"
            title: string
            tool: string | null
            receipt: string | null
            document?: {
              page: string
              version: string
              address: string
            }
            number?: number
          }>
        } | {
          kind: "tool"
          id: string | null
          call: string | null
          tool: {
            kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file" | "write" | "sheet"
            id: string
          }
          title: string
          state: "works" | "read" | "not_done" | "before" | "claimed" | "sent" | "done" | "failed" | "unknown"
          at: string
          ms: number | null
          ofTables: boolean
          sheet?: {
            sheet: number
            version: number
          }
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
          goesAt: string | null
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
          isDrawn: boolean
        } | {
          kind: "before"
          from: "thread" | "elsewhere"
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
          kind: "held"
          claims: number
          held: number
          percent: number
          least: string
          became: "enough" | "said" | "let_go" | "taken_out"
          without: string | null
          sentences: Array<{
            field: string
            start: number
            end: number
            is: "held" | "none" | "nothing" | "unknown"
            missing: Array<string>
            by: Array<number>
            says?: string
          }>
          passages: Array<{
            source: number
            place: string
            mark: string
            quote: string | null
          }>
          sources: Array<{
            kind: "input" | "file" | "person" | "earlier" | "read" | "action" | "rule" | "calculation" | "memory" | "know_how" | "package"
            title: string
            tool: string | null
            receipt: string | null
            document?: {
              page: string
              version: string
              address: string
            }
            number?: number
          }>
        } | {
          kind: "tool"
          id: string | null
          call: string | null
          tool: {
            kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file" | "write" | "sheet"
            id: string
          }
          title: string
          state: "works" | "read" | "not_done" | "before" | "claimed" | "sent" | "done" | "failed" | "unknown"
          at: string
          ms: number | null
          ofTables: boolean
          sheet?: {
            sheet: number
            version: number
          }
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
          goesAt: string | null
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
          per: "hour" | "day" | "week" | "month" | "any_60_minutes" | "any_24_hours" | "any_7_days"
          until: string
          isHeld: boolean
          isClosed?: true
          isCall?: true
          isSlow?: true
          share?: "full" | "grows"
          says?: string
          own?: {
            what: "tokens" | "runs"
            limit: number
            left: number
          }
          seconds?: number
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
      sheets?: Array<{
        version: number
        title: string | null
        kind: "page" | "chart" | "table" | "document" | "diagram" | "picture" | "code"
        by: "agent" | "person"
        basedOn: number | null
        at: string
        turn: number
        size: number
        columns?: Array<{
          title: string
          unit?: string
        }>
        lines?: number
        byHand?: number
        form?: string
        sheet: number
        content: {
          kind: "page"
          html: string
          refused: Array<{
            what: "script" | "address" | "form" | "frame" | "link" | "style" | "other"
            text: string
            times: number
          }>
        } | {
          kind: "chart"
          data: {
            columns: Array<{
              title: string
              kind: "text" | "number" | "flag" | "day" | "week" | "month" | "quarter" | "year" | "time"
              unit?: string
              how?: "sum" | "average" | "count" | "least" | "most"
            }>
            rows: Array<Array<string | null>>
            sources: Array<{
              title: string
              place: string | null
              at: string
              receipt: string | null
              number: number | null
            }>
            byHand?: Array<{
              row: string
              column: string
              was: string | null
              is: string | null
            }>
            leftOut?: number
            isTyped?: boolean
          }
          chart: {
            form: "columns" | "bars" | "line" | "area" | "pie" | "points"
            along?: string
            show?: Array<string>
            isStacked?: boolean
            colours?: Record<string, "green" | "orange" | "blue" | "yellow" | "pink" | "purple" | "red" | "grey">
            withNumbers?: boolean
          }
        } | {
          kind: "table"
          data: {
            columns: Array<{
              title: string
              kind: "text" | "number" | "flag" | "day" | "week" | "month" | "quarter" | "year" | "time"
              unit?: string
              how?: "sum" | "average" | "count" | "least" | "most"
            }>
            rows: Array<Array<string | null>>
            sources: Array<{
              title: string
              place: string | null
              at: string
              receipt: string | null
              number: number | null
            }>
            byHand?: Array<{
              row: string
              column: string
              was: string | null
              is: string | null
            }>
            leftOut?: number
            isTyped?: boolean
          }
        } | {
          kind: "document"
          text: string
        } | {
          kind: "diagram"
          text: string
          drawn: string | null
          problem: string | null
        } | {
          kind: "picture"
          file: string
          name: string
          media: string
          shows: string
        } | {
          kind: "code"
          text: string
          language: string | null
        } | null
      }>
      heard?: Array<{
        by: string
        at: string
        text: string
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
          isDrawn: boolean
        } | {
          kind: "before"
          from: "thread" | "elsewhere"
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
          kind: "held"
          claims: number
          held: number
          percent: number
          least: string
          became: "enough" | "said" | "let_go" | "taken_out"
          without: string | null
          sentences: Array<{
            field: string
            start: number
            end: number
            is: "held" | "none" | "nothing" | "unknown"
            missing: Array<string>
            by: Array<number>
            says?: string
          }>
          passages: Array<{
            source: number
            place: string
            mark: string
            quote: string | null
          }>
          sources: Array<{
            kind: "input" | "file" | "person" | "earlier" | "read" | "action" | "rule" | "calculation" | "memory" | "know_how" | "package"
            title: string
            tool: string | null
            receipt: string | null
            document?: {
              page: string
              version: string
              address: string
            }
            number?: number
          }>
        } | {
          kind: "tool"
          id: string | null
          call: string | null
          tool: {
            kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file" | "write" | "sheet"
            id: string
          }
          title: string
          state: "works" | "read" | "not_done" | "before" | "claimed" | "sent" | "done" | "failed" | "unknown"
          at: string
          ms: number | null
          ofTables: boolean
          sheet?: {
            sheet: number
            version: number
          }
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
          goesAt: string | null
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
          isDrawn: boolean
        } | {
          kind: "before"
          from: "thread" | "elsewhere"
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
          kind: "held"
          claims: number
          held: number
          percent: number
          least: string
          became: "enough" | "said" | "let_go" | "taken_out"
          without: string | null
          sentences: Array<{
            field: string
            start: number
            end: number
            is: "held" | "none" | "nothing" | "unknown"
            missing: Array<string>
            by: Array<number>
            says?: string
          }>
          passages: Array<{
            source: number
            place: string
            mark: string
            quote: string | null
          }>
          sources: Array<{
            kind: "input" | "file" | "person" | "earlier" | "read" | "action" | "rule" | "calculation" | "memory" | "know_how" | "package"
            title: string
            tool: string | null
            receipt: string | null
            document?: {
              page: string
              version: string
              address: string
            }
            number?: number
          }>
        } | {
          kind: "tool"
          id: string | null
          call: string | null
          tool: {
            kind: "read" | "action" | "rule" | "helper" | "skill" | "memory" | "code" | "file" | "write" | "sheet"
            id: string
          }
          title: string
          state: "works" | "read" | "not_done" | "before" | "claimed" | "sent" | "done" | "failed" | "unknown"
          at: string
          ms: number | null
          ofTables: boolean
          sheet?: {
            sheet: number
            version: number
          }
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
          goesAt: string | null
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
          per: "hour" | "day" | "week" | "month" | "any_60_minutes" | "any_24_hours" | "any_7_days"
          until: string
          isHeld: boolean
          isClosed?: true
          isCall?: true
          isSlow?: true
          share?: "full" | "grows"
          says?: string
          own?: {
            what: "tokens" | "runs"
            limit: number
            left: number
          }
          seconds?: number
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
      heard: Array<{
        by: string
        at: string
        text: string
      }>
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
  /** What stands beside the conversation of the caller: the newest version of each chart, table, document or page that the agent has made, in the order in which they came, without what stands in it. */
  'conversations.sheets': {
    params: {
      area: string
      conversation: string
    }
    query: undefined
    body: undefined
    answer: {
      sheets: Array<{
        version: number
        title: string | null
        kind: "page" | "chart" | "table" | "document" | "diagram" | "picture" | "code"
        by: "agent" | "person"
        basedOn: number | null
        at: string
        turn: number
        size: number
        columns?: Array<{
          title: string
          unit?: string
        }>
        lines?: number
        byHand?: number
        form?: string
        sheet: number
        versions: number
      }>
    }
  }
  /** One of them with all that stands in it, in its newest version or in the one that is asked for, and the list of its versions, from the conversation of the caller. */
  'conversations.sheet': {
    params: {
      area: string
      conversation: string
      sheet: number
    }
    query: {
      version?: number
    }
    body: undefined
    answer: {
      version: number
      title: string | null
      kind: "page" | "chart" | "table" | "document" | "diagram" | "picture" | "code"
      by: "agent" | "person"
      basedOn: number | null
      at: string
      turn: number
      size: number
      columns?: Array<{
        title: string
        unit?: string
      }>
      lines?: number
      byHand?: number
      form?: string
      sheet: number
      content: {
        kind: "page"
        html: string
        refused: Array<{
          what: "script" | "address" | "form" | "frame" | "link" | "style" | "other"
          text: string
          times: number
        }>
      } | {
        kind: "chart"
        data: {
          columns: Array<{
            title: string
            kind: "text" | "number" | "flag" | "day" | "week" | "month" | "quarter" | "year" | "time"
            unit?: string
            how?: "sum" | "average" | "count" | "least" | "most"
          }>
          rows: Array<Array<string | null>>
          sources: Array<{
            title: string
            place: string | null
            at: string
            receipt: string | null
            number: number | null
          }>
          byHand?: Array<{
            row: string
            column: string
            was: string | null
            is: string | null
          }>
          leftOut?: number
          isTyped?: boolean
        }
        chart: {
          form: "columns" | "bars" | "line" | "area" | "pie" | "points"
          along?: string
          show?: Array<string>
          isStacked?: boolean
          colours?: Record<string, "green" | "orange" | "blue" | "yellow" | "pink" | "purple" | "red" | "grey">
          withNumbers?: boolean
        }
      } | {
        kind: "table"
        data: {
          columns: Array<{
            title: string
            kind: "text" | "number" | "flag" | "day" | "week" | "month" | "quarter" | "year" | "time"
            unit?: string
            how?: "sum" | "average" | "count" | "least" | "most"
          }>
          rows: Array<Array<string | null>>
          sources: Array<{
            title: string
            place: string | null
            at: string
            receipt: string | null
            number: number | null
          }>
          byHand?: Array<{
            row: string
            column: string
            was: string | null
            is: string | null
          }>
          leftOut?: number
          isTyped?: boolean
        }
      } | {
        kind: "document"
        text: string
      } | {
        kind: "diagram"
        text: string
        drawn: string | null
        problem: string | null
      } | {
        kind: "picture"
        file: string
        name: string
        media: string
        shows: string
      } | {
        kind: "code"
        text: string
        language: string | null
      } | null
      versions: Array<{
        version: number
        title: string | null
        kind: "page" | "chart" | "table" | "document" | "diagram" | "picture" | "code"
        by: "agent" | "person"
        basedOn: number | null
        at: string
        turn: number
        size: number
        columns?: Array<{
          title: string
          unit?: string
        }>
        lines?: number
        byHand?: number
        form?: string
      }>
    }
  }
  /** A page or a picture as a browser shows it, from the conversation of the caller. A page is closed: it has no program, no origin of its own and no network, and nothing can be sent from it. Only a frame gets it so; whoever opens the address by itself saves a file. */
  'conversations.sheet_shown': {
    params: {
      area: string
      conversation: string
      sheet: number
      version: number
    }
    query: {
      side?: number
    }
    body: undefined
    answer: unknown
  }
  /** A document as Word or PDF, or the numbers of a table or a chart as Excel, from the conversation of the caller. A page saves the other forms by itself. */
  'conversations.sheet_file': {
    params: {
      area: string
      conversation: string
      sheet: number
      version: number
    }
    query: {
      as: "docx" | "pdf" | "xlsx"
      language?: "en" | "de"
      view?: string
    }
    body: undefined
    answer: unknown
  }
  /** The person changes a sheet by hand, which makes its next version. The one before stays, and the agent hears of the change with the next message. "from": the version that was changed. "newest": the newest one that the person has seen: when another one has come in between, nothing is written, and the answer is 409 with "sheet_changed". Without a change, the version "from" becomes the newest one again. */
  'conversations.change_sheet': {
    params: {
      area: string
      conversation: string
      sheet: number
    }
    query: undefined
    body: {
      from: number
      newest: number
      title?: string
      text?: string
      cells?: Array<{
        line: number
        column: number
        is: string
      }>
    }
    answer: {
      sheet: number
      version: number
    }
  }
  /** What stands beside the conversation of somebody else: the newest version of each chart, table, document or page that the agent has made, in the order in which they came, without what stands in it. By the same rules as their messages ("conversations.textsFor"): each look stands in the record of the area, and what the area hides stays hidden. */
  'conversations.read_sheets': {
    params: {
      area: string
      conversation: string
    }
    query: undefined
    body: undefined
    answer: {
      sheets: Array<{
        version: number
        title: string | null
        kind: "page" | "chart" | "table" | "document" | "diagram" | "picture" | "code"
        by: "agent" | "person"
        basedOn: number | null
        at: string
        turn: number
        size: number
        columns?: Array<{
          title: string
          unit?: string
        }>
        lines?: number
        byHand?: number
        form?: string
        sheet: number
        versions: number
      }>
    }
  }
  /** One of them with all that stands in it, in its newest version or in the one that is asked for, and the list of its versions, from the conversation of somebody else. By the same rules as their messages ("conversations.textsFor"): each look stands in the record of the area, and what the area hides stays hidden. */
  'conversations.read_sheet': {
    params: {
      area: string
      conversation: string
      sheet: number
    }
    query: {
      version?: number
    }
    body: undefined
    answer: {
      version: number
      title: string | null
      kind: "page" | "chart" | "table" | "document" | "diagram" | "picture" | "code"
      by: "agent" | "person"
      basedOn: number | null
      at: string
      turn: number
      size: number
      columns?: Array<{
        title: string
        unit?: string
      }>
      lines?: number
      byHand?: number
      form?: string
      sheet: number
      content: {
        kind: "page"
        html: string
        refused: Array<{
          what: "script" | "address" | "form" | "frame" | "link" | "style" | "other"
          text: string
          times: number
        }>
      } | {
        kind: "chart"
        data: {
          columns: Array<{
            title: string
            kind: "text" | "number" | "flag" | "day" | "week" | "month" | "quarter" | "year" | "time"
            unit?: string
            how?: "sum" | "average" | "count" | "least" | "most"
          }>
          rows: Array<Array<string | null>>
          sources: Array<{
            title: string
            place: string | null
            at: string
            receipt: string | null
            number: number | null
          }>
          byHand?: Array<{
            row: string
            column: string
            was: string | null
            is: string | null
          }>
          leftOut?: number
          isTyped?: boolean
        }
        chart: {
          form: "columns" | "bars" | "line" | "area" | "pie" | "points"
          along?: string
          show?: Array<string>
          isStacked?: boolean
          colours?: Record<string, "green" | "orange" | "blue" | "yellow" | "pink" | "purple" | "red" | "grey">
          withNumbers?: boolean
        }
      } | {
        kind: "table"
        data: {
          columns: Array<{
            title: string
            kind: "text" | "number" | "flag" | "day" | "week" | "month" | "quarter" | "year" | "time"
            unit?: string
            how?: "sum" | "average" | "count" | "least" | "most"
          }>
          rows: Array<Array<string | null>>
          sources: Array<{
            title: string
            place: string | null
            at: string
            receipt: string | null
            number: number | null
          }>
          byHand?: Array<{
            row: string
            column: string
            was: string | null
            is: string | null
          }>
          leftOut?: number
          isTyped?: boolean
        }
      } | {
        kind: "document"
        text: string
      } | {
        kind: "diagram"
        text: string
        drawn: string | null
        problem: string | null
      } | {
        kind: "picture"
        file: string
        name: string
        media: string
        shows: string
      } | {
        kind: "code"
        text: string
        language: string | null
      } | null
      versions: Array<{
        version: number
        title: string | null
        kind: "page" | "chart" | "table" | "document" | "diagram" | "picture" | "code"
        by: "agent" | "person"
        basedOn: number | null
        at: string
        turn: number
        size: number
        columns?: Array<{
          title: string
          unit?: string
        }>
        lines?: number
        byHand?: number
        form?: string
      }>
    }
  }
  /** A page or a picture as a browser shows it, from the conversation of somebody else. A page is closed: it has no program, no origin of its own and no network, and nothing can be sent from it. Only a frame gets it so; whoever opens the address by itself saves a file. By the same rules as their messages ("conversations.textsFor"): each look stands in the record of the area, and what the area hides stays hidden. */
  'conversations.read_sheet_shown': {
    params: {
      area: string
      conversation: string
      sheet: number
      version: number
    }
    query: {
      side?: number
    }
    body: undefined
    answer: unknown
  }
  /** A document as Word or PDF, or the numbers of a table or a chart as Excel, from the conversation of somebody else. A page saves the other forms by itself. By the same rules as their messages ("conversations.textsFor"): each look stands in the record of the area, and what the area hides stays hidden. */
  'conversations.read_sheet_file': {
    params: {
      area: string
      conversation: string
      sheet: number
      version: number
    }
    query: {
      as: "docx" | "pdf" | "xlsx"
      language?: "en" | "de"
      view?: string
    }
    body: undefined
    answer: unknown
  }
  /** How the pages for employees look in the area: the name of the company, its colour and its sign, the text about the data, who may read conversations, and where these stand too. */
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
      alsoAt: string | null
    }
  }
  /** The short tours of the Console that were offered to you in any area, and the step at which you left each one. */
  'my_tours.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      tours: Array<{
        tour: string
        step: string | null
        address: string | null
      }>
      quiet: boolean
    }
  }
  /** Keeps that you were offered a tour, and where you are in it. It is not offered again. With `quiet`, no tour comes by itself from now on. */
  'my_tours.keep': {
    params: {
      area: string
      tour: "budgets" | "chat" | "knowledge" | "quality"
    }
    query: undefined
    body: {
      step: string | null
      address: string | null
      quiet?: boolean
    }
    answer: null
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
      startedBy?: string
      model?: string
      tool?: string
      longerThanMs?: number
      dearerThanUsd?: string
      error?: string
      tag?: string
      costCentre?: string
      proof?: string
      has?: string
      conversation?: string
      case?: string
      moreTokensThan?: number
      fewerTokensThan?: number
      moreThinkingThan?: number
      firstWordOverMs?: number
      scoreFrom?: number
      scoreTo?: number
      mark?: string
      channel?: string
      language?: string
      severity?: string
      rule?: string
      not?: string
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
        step: string | null
      }>
      others?: {
        uses: Array<{
          package: string
          range: string
          version: string | null
          problem: string | null
        }>
        calledBy: {
          package: string
          version: string
          agent: string | null
        } | null
      }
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
      hasTries?: boolean
      throughKey?: {
        id: string
        name: string | null
      }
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
          classes?: Record<string, string>
          plan?: {
            goal: string
            max: number
            atOnce: number
            rounds: number
            money: {
              amount: string
              currency: string
            }
            tokens?: number
            timeoutMs?: number
          }
        }>
        tools: Record<string, string>
        undo: Array<string>
        rules: Record<string, {
          title: string
          notes: Record<string, string>
          variants?: {
            by: {
              field: string
              title: string
            }
            of: Record<string, {
              title: string
              note?: string
              notes: Record<string, string>
            }>
          }
        }>
        agents: Record<string, string>
        others?: Record<string, {
          title: string
          workflows: Record<string, string>
          agents: Record<string, string>
        }>
      }
      searches?: Record<string, string>
      knowledge?: Array<{
        step: string
        at: string
        base: string
        baseTitle: string | null
        state: "reads" | "waits" | "answers" | "refused" | "unreadable" | "replaced" | "gone"
        version: number | null
        count: number
        documents: Array<{
          name: string
          title: string | null
          what: "put" | "remove"
          wasThere: boolean
          why: string | null
        }>
        mayOpen: boolean
      }>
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
        per: "hour" | "day" | "week" | "month" | "any_60_minutes" | "any_24_hours" | "any_7_days"
        until: string
        isHeld: boolean
        isClosed?: true
        isCall?: true
        isSlow?: true
        share?: "full" | "grows"
        says?: string
        own?: {
          what: "tokens" | "runs"
          limit: number
          left: number
        }
        seconds?: number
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
        values: "shown" | "hidden" | "other_person" | "conversation" | "deleted" | "left" | "too_large"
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
        package: string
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
  /** The numbers of the runs that a filter finds: how many, how long they worked, how many had an error and what they cost, of all together and of each hour, day, week or month, and with `with` more of them. The filter is that of `runs.list`, and only runs that the caller may see count. With `against`, the same numbers of the time before, to compare them. */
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
      startedBy?: string
      model?: string
      tool?: string
      longerThanMs?: number
      dearerThanUsd?: string
      error?: string
      tag?: string
      costCentre?: string
      proof?: string
      has?: string
      conversation?: string
      case?: string
      moreTokensThan?: number
      fewerTokensThan?: number
      moreThinkingThan?: number
      firstWordOverMs?: number
      scoreFrom?: number
      scoreTo?: number
      mark?: string
      channel?: string
      language?: string
      severity?: string
      rule?: string
      not?: string
      per?: "hour" | "day" | "week" | "month"
      with?: string
      against?: "before" | "year_ago"
    }
    body: undefined
    answer: {
      runs: number
      errors: number
      costUsd: string
      priced: number
      timed: number
      half: number | null
      p95: number | null
      p99: number | null
      more?: {
        firstWord?: {
          runs: number
          half: number | null
          p95: number | null
        }
        tokens?: {
          runs: number
          input: number
          output: number
        }
        talks?: {
          runs: number
          talks: number
        }
        people?: {
          runs: number
          people: number
        }
        scores?: {
          runs: number
          judged: number
          mean: number | null
        }
        waited?: {
          runs: number
          half: number | null
          p95: number | null
        }
        toolCalls?: {
          runs: number
          calls: number
        }
        saved?: {
          runs: number
          usd: string
        }
      }
      timeZone: string
      from: string
      to: string
      per: "hour" | "day" | "week" | "month"
      back?: {
        days?: number
        months?: number
        ms?: number
      }
      of: number
      hasRuns: boolean
      bars: Array<{
        runs: number
        errors: number
        costUsd: string
        priced: number
        timed: number
        half: number | null
        p95: number | null
        p99: number | null
        more?: {
          firstWord?: {
            runs: number
            half: number | null
            p95: number | null
          }
          tokens?: {
            runs: number
            input: number
            output: number
          }
          talks?: {
            runs: number
            talks: number
          }
          people?: {
            runs: number
            people: number
          }
          scores?: {
            runs: number
            judged: number
            mean: number | null
          }
          waited?: {
            runs: number
            half: number | null
            p95: number | null
          }
          toolCalls?: {
            runs: number
            calls: number
          }
          saved?: {
            runs: number
            usd: string
          }
        }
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
      startedBy?: string
      model?: string
      tool?: string
      longerThanMs?: number
      dearerThanUsd?: string
      error?: string
      tag?: string
      costCentre?: string
      proof?: string
      has?: string
      conversation?: string
      case?: string
      moreTokensThan?: number
      fewerTokensThan?: number
      moreThinkingThan?: number
      firstWordOverMs?: number
      scoreFrom?: number
      scoreTo?: number
      mark?: string
      channel?: string
      language?: string
      severity?: string
      rule?: string
      not?: string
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
  /** What there is to choose from in the filter of the runs: the workflows, agents, releases, people, access keys, tools, models, errors, cost centres, chat programs, languages, rules for texts and tags of the runs of a time that the caller may see. */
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
      costCentres: Array<{
        id: string
        title: string | null
      }>
      channels: Array<string>
      languages: Array<string>
      rules: Array<string>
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
        look: {
          rows: "run" | "conversation" | "case"
          sort: "at" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "tool_calls" | "score" | "severity" | "runs" | "errors"
          order: "desc" | "asc"
          columns: Array<{
            id: "name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation"
            width: number | null
          }> | null
          hidden: number
        } | null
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
      look?: {
        rows: "run" | "conversation" | "case"
        sort: "at" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "tool_calls" | "score" | "severity" | "runs" | "errors"
        order: "desc" | "asc"
        columns: Array<{
          id: "name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation"
          width?: number | null
        }> | null
      } | null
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
      look: {
        rows: "run" | "conversation" | "case"
        sort: "at" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "tool_calls" | "score" | "severity" | "runs" | "errors"
        order: "desc" | "asc"
        columns: Array<{
          id: "name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation"
          width: number | null
        }> | null
        hidden: number
      } | null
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
      look?: {
        rows: "run" | "conversation" | "case"
        sort: "at" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "tool_calls" | "score" | "severity" | "runs" | "errors"
        order: "desc" | "asc"
        columns: Array<{
          id: "name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation"
          width?: number | null
        }> | null
      } | null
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
      look: {
        rows: "run" | "conversation" | "case"
        sort: "at" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "tool_calls" | "score" | "severity" | "runs" | "errors"
        order: "desc" | "asc"
        columns: Array<{
          id: "name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation"
          width: number | null
        }> | null
        hidden: number
      } | null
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
  /** What the caller wants to see of the runs of this area: the numbers that stand above them on cards, and the columns of their table, each in its order. */
  'run_look.get': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      cards: Array<"runs" | "failed" | "time" | "first_word" | "tokens" | "cost" | "talks" | "people" | "scores" | "waited" | "tool_calls" | "saved">
      columns: {
        run: Array<{
          id: "name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation"
          width: number | null
        }>
        conversation: Array<{
          id: "name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation"
          width: number | null
        }>
        case: Array<{
          id: "name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation"
          width: number | null
        }>
      }
      chosen: Array<"run" | "conversation" | "case">
      offered: {
        run: Array<"name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation">
        conversation: Array<"name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation">
        case: Array<"name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation">
      }
    }
  }
  /** Chooses the numbers that stand above the runs for the caller, 6 at most, or the columns of the table. What is left out stays as it is. It is kept with the person, so every browser shows the same, and it changes nothing for others. */
  'run_look.choose': {
    params: {
      area: string
    }
    query: undefined
    body: {
      cards?: Array<"runs" | "failed" | "time" | "first_word" | "tokens" | "cost" | "talks" | "people" | "scores" | "waited" | "tool_calls" | "saved">
      columns?: {
        run?: Array<{
          id: "name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation"
          width?: number | null
        }> | null
        conversation?: Array<{
          id: "name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation"
          width?: number | null
        }> | null
        case?: Array<{
          id: "name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation"
          width?: number | null
        }> | null
      }
    }
    answer: {
      cards: Array<"runs" | "failed" | "time" | "first_word" | "tokens" | "cost" | "talks" | "people" | "scores" | "waited" | "tool_calls" | "saved">
      columns: {
        run: Array<{
          id: "name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation"
          width: number | null
        }>
        conversation: Array<{
          id: "name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation"
          width: number | null
        }>
        case: Array<{
          id: "name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation"
          width: number | null
        }>
      }
      chosen: Array<"run" | "conversation" | "case">
      offered: {
        run: Array<"name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation">
        conversation: Array<"name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation">
        case: Array<"name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation">
      }
    }
  }
  /** The runs that a filter finds, as rows of a table: each for itself, or those of a conversation or of a case together with their sums, by time or by one of their numbers. The filter is that of `runs.list`. The pages show what there was when the first one was read, so none of them skips a row or shows it twice when new runs begin. */
  'runs.rows': {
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
      startedBy?: string
      model?: string
      tool?: string
      longerThanMs?: number
      dearerThanUsd?: string
      error?: string
      tag?: string
      costCentre?: string
      proof?: string
      has?: string
      conversation?: string
      case?: string
      moreTokensThan?: number
      fewerTokensThan?: number
      moreThinkingThan?: number
      firstWordOverMs?: number
      scoreFrom?: number
      scoreTo?: number
      mark?: string
      channel?: string
      language?: string
      severity?: string
      rule?: string
      not?: string
      rows?: "run" | "conversation" | "case"
      sort?: "at" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "tool_calls" | "score" | "severity" | "runs" | "errors"
      order?: "desc" | "asc"
      after?: string
      limit?: number
    }
    body: undefined
    answer: {
      rows: Array<{
        id: string
        caseId: string
        run: {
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
        }
        conversation: {
          id: string
          package: string
          agent: string
          agentTitle: string
          title: string | null
          person: string | null
          isMine: boolean
        } | null
        runs: number
        of: number
        errors: number
        firstAt: string
        lastAt: string
        numbers: {
          worked: number | null
          waited: number | null
          first_word: number | null
          tokens: number | null
          tokens_in: number | null
          tokens_cached: number | null
          tokens_out: number | null
          tokens_thinking: number | null
          tool_calls: number | null
        }
        costUsd: string | null
        savedUsd: string | null
        score: number | null
        severity: "low" | "medium" | "high" | "critical" | null
        marks: {
          good: number
          bad: number
        } | null
        untold: Array<"worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "tool_calls" | "score" | "severity" | "runs" | "errors">
        packages: Array<{
          id: string
          title: string | null
        }>
        workflows: Array<{
          id: string
          title: string | null
          package: string
        }>
        versions: Array<{
          package: string
          version: string
        }>
        agents: Array<{
          id: string
          title: string | null
          package: string
        }>
        tools: Array<{
          id: string
          title: string | null
          package: string
          tookMs: number
        }>
        models: Array<string>
        errorCodes: Array<string>
        startedBy: Array<{
          kind: "person" | "api" | "schedule" | "event" | "workflow"
          id: string
          name: string | null
        }>
        people: Array<{
          id: string
          name: string | null
        }>
        tags: Array<string>
        costCentres: Array<{
          id: string
          title: string | null
        }>
        channels: Array<string>
        languages: Array<string>
        files: number
      }>
      next: string | null
      until: string
      outside: number | null
      timeZone: string
      isComplete: boolean
      completeFrom: string | null
    }
  }
  /** The lists of runs that the caller has saved as files, the newest first: those on their way, and those that can still be opened. */
  'run_files.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      files: Array<{
        id: string
        name: string
        format: "csv" | "jsonl"
        rowsBy: "run" | "conversation" | "case"
        state: "waiting" | "working" | "done" | "failed"
        askedAt: string
        rows: number | null
        isCut: boolean
        written: number
        bytes: number
        endsAt: string | null
        columns: Array<string>
      }>
    }
  }
  /** Saves what a filter finds as a file, with the columns that are named, up to 100,000 rows. It is made in the background: ask `run_files.get` until its state is `done`, and then open it with `run_files.content`. It can be opened for a day, only by whoever asked for it. That somebody has taken a list out stands in the record of the area. */
  'run_files.make': {
    params: {
      area: string
    }
    query: undefined
    body: {
      filter?: Record<string, string>
      rows?: "run" | "conversation" | "case"
      sort?: "at" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "tool_calls" | "score" | "severity" | "runs" | "errors"
      order?: "desc" | "asc"
      columns: Array<"name" | "state" | "begun" | "last" | "ended" | "runs" | "errors" | "agent" | "package" | "version" | "agents" | "models" | "tools" | "tool_calls" | "worked" | "waited" | "first_word" | "cost" | "saved" | "tokens" | "tokens_in" | "tokens_cached" | "tokens_out" | "tokens_thinking" | "score" | "mark" | "severity" | "error" | "started_by" | "person" | "tags" | "cost_centre" | "channel" | "language" | "files" | "case" | "conversation">
      format?: "csv" | "jsonl"
      language?: "en" | "de" | null
      separator?: "comma" | "semicolon" | "semicolon_point" | null
    }
    answer: {
      id: string
      name: string
      format: "csv" | "jsonl"
      rowsBy: "run" | "conversation" | "case"
      state: "waiting" | "working" | "done" | "failed"
      askedAt: string
      rows: number | null
      isCut: boolean
      written: number
      bytes: number
      endsAt: string | null
      columns: Array<string>
    }
  }
  /** How far a file with runs is. */
  'run_files.get': {
    params: {
      area: string
      file: string
    }
    query: undefined
    body: undefined
    answer: {
      id: string
      name: string
      format: "csv" | "jsonl"
      rowsBy: "run" | "conversation" | "case"
      state: "waiting" | "working" | "done" | "failed"
      askedAt: string
      rows: number | null
      isCut: boolean
      written: number
      bytes: number
      endsAt: string | null
      columns: Array<string>
    }
  }
  /** Deletes a file with runs, or stops the work on it. The runs stay as they are. */
  'run_files.delete': {
    params: {
      area: string
      file: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** The file itself, when it is ready: for whoever asked for it, and only as long as they still see what is in it. */
  'run_files.content': {
    params: {
      area: string
      file: string
    }
    query: undefined
    body: undefined
    answer: unknown
  }
  /** Your conversation of today about the runs of the area: what you have asked, the first question first, and the answers. Nobody else reads it, and at midnight in the area it is deleted. */
  'run_questions.list': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      timeZone: string
      questions: Array<{
        id: string
        text: string
        filter: Record<string, string>
        askedAt: string
        state: "works" | "answered" | "failed" | "stopped"
        reason: "no_model" | "no_price" | "model_not_allowed" | "no_money" | "area_stopped" | "model_stopped" | "model_away" | "too_slow" | "no_answer" | "held_back" | "not_proven" | "rights_changed" | "interrupted" | null
        calls: number
        costUsd: string
        answer: {
          language: string
          sentences: Array<string>
          cannot: "future" | "other_area" | "person" | "not_runs" | null
          leftOut: number
          filters: Array<Record<string, string>>
          shown: Array<string>
          facts: Array<{
            id: string
            kind: "count" | "calls" | "share" | "ms" | "usd" | "times" | "day" | "moment" | "run" | "release"
            value: number | string
            name: string | null
            filter: Record<string, string>
          }>
          runs: Array<{
            id: string
            caseKey: string
            subject: string | null
          }>
        } | null
      }>
      model: string
      hasModel: boolean
      money: string
      spentUsd: string
      canChange: boolean
      roles: Array<string>
      change: number | null
    }
  }
  /** Asks something about the runs of the area. A model answers with tools that only read, and only what you may see. The answer comes into the list: ask for it again. One question after the other, so while one is answered this is refused with the reason `busy`. */
  'run_questions.ask': {
    params: {
      area: string
    }
    query: undefined
    body: {
      id: string
      text: string
      filter?: Record<string, string>
    }
    answer: {
      id: string
    }
  }
  /** Deletes your conversation of today with its answers, and stops a question that is still answered. */
  'run_questions.forget': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: null
  }
  /** Stops your question while it is answered. What the model has cost until then stays counted. */
  'run_questions.stop': {
    params: {
      area: string
      question: string
    }
    query: undefined
    body: undefined
    answer: {
      stopped: boolean
    }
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
      values: "shown" | "hidden" | "other_person" | "conversation" | "deleted" | "left"
      taken: {
        run: string
        output: unknown
      } | null
      action: string | null
    }
  }
  /** Where the time of a run went, with the runs that its steps have started: every moment belongs to one of the `parts`, so together they are the whole time. With a line for each step, and every call of a model with its first word, its tokens for thinking, and why it stopped. What a vendor does not tell is null, and never 0. */
  'runs.times': {
    params: {
      area: string
      run: string
    }
    query: undefined
    body: undefined
    answer: {
      ms: number
      isOver: boolean
      isCut: boolean
      parts: {
        model: number
        tool: number
        person: number
        queue: number
        wait: number
        rule: number
        rest: number
      }
      firstWord: {
        ms: number
        of: "shown" | "model"
      } | null
      models: {
        calls: number
        notMeasured: number
      }
      rows: Array<{
        part: "model" | "tool" | "person" | "queue" | "wait" | "rule"
        run: string
        step: string
        name: string | null
        spans: Array<[number, number]>
        firstWords: Array<number>
        ms: number
      }>
      moreRows: number
      calls: Array<{
        run: string
        number: number
        step: string
        role: string
        model: {
          connection: string
          model: string
        } | null
        failure: string | null
        isMeasured: boolean
        fromMs: number
        ms: number | null
        firstWordMs: number | null
        wordsInSecond: number | null
        tokens: {
          input: number
          cached: number | null
          output: number
          thinking: number | null
          estimated: boolean
        } | null
        thinkingUsd: string | null
        costUsd: string | null
        stopped: string | null
        tries: Array<{
          connection: string
          model: string
          failure: string | null
        }>
        passedOver: Array<{
          connection: string
          model: string
          reason: string
        }>
        thought: number | null
      }>
      moreCalls: number
      inner: Array<{
        id: string
        package: string
        workflow: string
      }>
    }
  }
  /** How long the models of the area took in the last days until their first word and altogether, and how many tokens they spent on thinking: for each model, and for each one by the days of the area. Only calls that were measured count. Null: no call says anything about it. */
  'models.times': {
    params: {
      area: string
    }
    query: {
      days?: number
    }
    body: undefined
    answer: {
      timeZone: string
      today: string
      models: Array<{
        connection: string
        model: string
        day: string | null
        calls: number
        failed: number
        firstWord: {
          of: number
          half: number
          p95: number
          p99: number
        } | null
        whole: {
          of: number
          half: number
          p95: number
          p99: number
        }
        thinking: {
          of: number
          half: number
          p95: number
          p99: number
        } | null
        wordsInSecond: number | null
      }>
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
        people?: Record<string, string>
      }
      output: unknown
      outputFields: {
        titles: Record<string, string>
        forms: Record<string, {
          format: "decimal" | "date-time"
          currency: string | null
          currencyField: string | null
        }>
        people?: Record<string, string>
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
          people?: Record<string, string>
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
          classes?: Record<string, string>
          plan?: {
            goal: string
            max: number
            atOnce: number
            rounds: number
            money: {
              amount: string
              currency: string
            }
            tokens?: number
            timeoutMs?: number
          }
        }>
        tools: Record<string, string>
        undo: Array<string>
        rules: Record<string, {
          title: string
          notes: Record<string, string>
          variants?: {
            by: {
              field: string
              title: string
            }
            of: Record<string, {
              title: string
              note?: string
              notes: Record<string, string>
            }>
          }
        }>
        agents: Record<string, string>
        others?: Record<string, {
          title: string
          workflows: Record<string, string>
          agents: Record<string, string>
        }>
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
          people?: Record<string, string>
        }
        output: unknown
        outputFields: {
          titles: Record<string, string>
          forms: Record<string, {
            format: "decimal" | "date-time"
            currency: string | null
            currencyField: string | null
          }>
          people?: Record<string, string>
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
            people?: Record<string, string>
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
            classes?: Record<string, string>
            plan?: {
              goal: string
              max: number
              atOnce: number
              rounds: number
              money: {
                amount: string
                currency: string
              }
              tokens?: number
              timeoutMs?: number
            }
          }>
          tools: Record<string, string>
          undo: Array<string>
          rules: Record<string, {
            title: string
            notes: Record<string, string>
            variants?: {
              by: {
                field: string
                title: string
              }
              of: Record<string, {
                title: string
                note?: string
                notes: Record<string, string>
              }>
            }
          }>
          agents: Record<string, string>
          others?: Record<string, {
            title: string
            workflows: Record<string, string>
            agents: Record<string, string>
          }>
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
      later?: "yes" | "no"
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
        goesAt: string | null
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
  /** How many approvals and questions wait for the person who asks (1,000 at most), how many of what they may decide was given a yes for a later time (100 at most), and for operators and auditors how many results nobody knows (100 at most). */
  'inbox.count': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      waiting: number
      later: number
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
      trueValues: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number">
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
        people?: Record<string, string>
      }
      shows: {
        as: {
          name: string
          handle: string | null
        } | null
        parts: Array<{
          to: string | null
          title: string | null
          text: string | null
          before?: string
          files: Array<string>
          described?: Array<string | null>
        }>
        others: Array<string>
        people: number | null
        records: number | null
        leftOut: Array<{
          name: string
          why: "wants_none" | "no_address" | "bounced" | "not_there" | "twice" | "not_allowed" | "closed" | "is_so_already" | "not_checked" | "in_another"
        }>
        facts: Array<{
          kind: "belongs_to" | "written_down_at" | "from_template" | "with_files" | "keeps" | "takes" | "makes" | "goes_to" | "stands_in" | "seen_by" | "at" | "until" | "costs" | "left" | "into" | "lacks" | "begins" | "ends" | "runs_already" | "not_public"
          value: string
        }>
        rights?: {
          rows: Array<{
            who: string
            about: string | null
            before: string | null
            after: string | null
          }>
          more: number
          moreChanges: number
        }
        versions?: Array<{
          version: string
          by: string | null
          at: string | null
          comment: string | null
          isNow: boolean
        }>
      } | null
      seen: Array<{
        receipt: string
        source: {
          kind: "read" | "action" | "code" | "unknown"
          id: string
        }
        at: string | null
        forPerson: string | null
        values: "shown" | "other_person" | "deleted" | "left" | "too_large" | "not_here"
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
          people?: Record<string, string>
        }
        fields: {
          titles: Record<string, string>
          forms: Record<string, {
            format: "decimal" | "date-time"
            currency: string | null
            currencyField: string | null
          }>
          people?: Record<string, string>
        }
      }>
      sentences: Array<{
        step: string
        claims: number
        held: number
        percent: number
        least: string
        below: "person" | "say_so" | "try_again"
        became: "enough" | "said" | "again" | "asks" | "let_go" | "taken_out" | "stopped"
        without: string | null
        texts: Array<{
          field: string
          text: string
        }>
        sentences: Array<{
          field: string
          start: number
          end: number
          is: "held" | "none" | "nothing" | "unknown"
          missing: Array<string>
          by: Array<number>
          says?: string
        }>
        passages: Array<{
          source: number
          place: string
          mark: string
          quote: string | null
        }>
        sources: Array<{
          kind: "input" | "file" | "person" | "earlier" | "read" | "action" | "rule" | "calculation" | "memory" | "know_how" | "package"
          title: string
          tool: string | null
          receipt: string | null
          document?: {
            page: string
            version: string
            address: string
          }
          number?: number
        }>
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
          drawn: {
            model: string
            width: number
            height: number
          } | null
        } | null
        version: number | null
        newer: string | null
        holds: Array<{
          what: "pages" | "sheets" | "rows" | "slides" | "script_out" | "frame_out" | "form_out" | "style_out" | "picture_out" | "address_out" | "link_out" | "other_out"
          count: number
        }> | null
        lookedBy: string | null
        values: "shown" | "other_person"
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
      seenOnBench: number
      askedBy: string
      agent: string | null
      checks: Array<{
        name: string
        reason: string | null
        isAway: boolean
        judged: {
          question: string | null
          severity: "low" | "medium" | "high" | "critical"
          sets: Array<string>
          sentence: string | null
          words: string | null
        } | null
      }>
      asksFirst: Array<"public" | "many" | "deletes" | "rights" | "costs" | "starts" | "team">
      hasOpenDocuments: boolean
      isMarked: boolean
      isCalculated: boolean
      inFiles: Array<{
        id: string
        name: string | null
        found: Array<{
          kind: string
          by: string | null
          count: number
        }>
        isUnread: boolean
      }>
      computer: {
        step: string
        picture: {
          digest: string
          bytes: number
          width: number
          height: number
          mark: {
            x: number
            y: number
            w: number
            h: number
          } | null
          covered: number
        } | null
      } | null
      workbench: {
        step: string
        from: string
        name: string
        why: string
      } | null
      push: {
        step: string
        repository: string
        branch: string
        into: string | null
        commit: string
      } | null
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
      goesAt: string | null
      latest: string | null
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
          goesAt: string | null
          channel: string | null
          saw: string
        }>
      }>
      changes: Array<{
        in: "input" | "amount" | "data" | "shows"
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
        goesAt: string | null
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
        remindedAt: string | null
        endedAt: string | null
        endedBy: string | null
        addedBy: string | null
        insteadOf: string | null
        sameAs: string | null
        group: string | null
        said: "yes" | "no" | null
        reason: string | null
        answer: Record<string, unknown> | null
        link: number
        mails: Array<{
          kind: "asked" | "remind" | "again" | "taken_back" | "settled"
          createdAt: string
          endedAt: string | null
          result: "sent" | "unsure" | "not_needed" | "refused" | "given_up" | null
        }>
        subject: string
        text: string
        facts: Array<{
          label: string
          value: string
        }>
        page: string
        mayAct: boolean
        mayRenew: boolean
        mayTakeBack: boolean
        mayReplace: boolean
      }>
      outsideRule: {
        enough: number | "one" | "all" | "each_group" | null
        stands: "open" | "reached" | "missed"
        missing: number
        yes: number
        no: number
        people: number
        most: number
        groups: Array<{
          name: string
          is: "yes" | "no" | "open"
        }>
        isShort: boolean
        remindMs: number | null
        endMs: number | null
        languages: Array<"en" | "de">
        mayAdd: boolean
        mayRemind: boolean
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
      }
      you: {
        may: boolean
        why: "closed" | "said_yes" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | null
        asStandIn: boolean
        mayAskBack: boolean
        mayHandOver: boolean
        mayStop: boolean
        mayMove: boolean
      }
      names: {
        workflows: Record<string, string>
        steps: Record<string, {
          title: string
          kind: string
          parent: string | null
          branch?: string
          classes?: Record<string, string>
          plan?: {
            goal: string
            max: number
            atOnce: number
            rounds: number
            money: {
              amount: string
              currency: string
            }
            tokens?: number
            timeoutMs?: number
          }
        }>
        tools: Record<string, string>
        undo: Array<string>
        rules: Record<string, {
          title: string
          notes: Record<string, string>
          variants?: {
            by: {
              field: string
              title: string
            }
            of: Record<string, {
              title: string
              note?: string
              notes: Record<string, string>
            }>
          }
        }>
        agents: Record<string, string>
        others?: Record<string, {
          title: string
          workflows: Record<string, string>
          agents: Record<string, string>
        }>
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
  /** What the commits of an approval with `push` change, line by line, as they were when the question was made: exactly they go out with a yes. For whoever sees the values of the approval, until the folder of the workbench is deleted. */
  'approvals.change': {
    params: {
      area: string
      approval: string
    }
    query: undefined
    body: undefined
    answer: {
      files: Array<{
        path: string
        from?: string
        is: "new" | "changed" | "gone" | "moved"
        kind: "file" | "program" | "link" | "folder" | "other"
        added: number
        removed: number
        hunks: Array<{
          before: number
          after: number
          lines: Array<{
            is: "same" | "new" | "gone"
            text: string
          }>
        }>
        isEndOther?: true
        isBinary?: true
        isLong?: true
        isHidden?: true
        pictures?: {
          type: string
          before: string | null
          after: string | null
        }
        size: {
          before: number | null
          after: number | null
        }
      }>
      added: number
      removed: number
      commits: Array<{
        id: string
        title: string
        at: string
      }>
      tests: {
        command: string
        passed: number
        failed: number
        at: string
        isBeforeChanges: boolean
      } | null
    }
  }
  /** A picture that stands in this difference, as it was before or as it is now. For whoever sees the values of the approval. */
  'approvals.change_picture': {
    params: {
      area: string
      approval: string
    }
    query: {
      name: string
    }
    body: undefined
    answer: unknown
  }
  /** Says yes to exactly what is shown, or no with a reason. It cannot be taken back. The same answer a second time changes nothing. A yes for a later time can be changed, or stopped with a no, until that time. */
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
      goesAt?: string | null
    }
    answer: {
      outcome: "taken" | "late" | "refused"
      problem: {
        code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "no_later" | "time_wrong" | "time_over" | "time_too_late" | "answer_refused" | "content_refused" | "unknown_field" | "unknown_group" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
        message: string
        say?: string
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
        trueValues: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number">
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
          people?: Record<string, string>
        }
        shows: {
          as: {
            name: string
            handle: string | null
          } | null
          parts: Array<{
            to: string | null
            title: string | null
            text: string | null
            before?: string
            files: Array<string>
            described?: Array<string | null>
          }>
          others: Array<string>
          people: number | null
          records: number | null
          leftOut: Array<{
            name: string
            why: "wants_none" | "no_address" | "bounced" | "not_there" | "twice" | "not_allowed" | "closed" | "is_so_already" | "not_checked" | "in_another"
          }>
          facts: Array<{
            kind: "belongs_to" | "written_down_at" | "from_template" | "with_files" | "keeps" | "takes" | "makes" | "goes_to" | "stands_in" | "seen_by" | "at" | "until" | "costs" | "left" | "into" | "lacks" | "begins" | "ends" | "runs_already" | "not_public"
            value: string
          }>
          rights?: {
            rows: Array<{
              who: string
              about: string | null
              before: string | null
              after: string | null
            }>
            more: number
            moreChanges: number
          }
          versions?: Array<{
            version: string
            by: string | null
            at: string | null
            comment: string | null
            isNow: boolean
          }>
        } | null
        seen: Array<{
          receipt: string
          source: {
            kind: "read" | "action" | "code" | "unknown"
            id: string
          }
          at: string | null
          forPerson: string | null
          values: "shown" | "other_person" | "deleted" | "left" | "too_large" | "not_here"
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
            people?: Record<string, string>
          }
          fields: {
            titles: Record<string, string>
            forms: Record<string, {
              format: "decimal" | "date-time"
              currency: string | null
              currencyField: string | null
            }>
            people?: Record<string, string>
          }
        }>
        sentences: Array<{
          step: string
          claims: number
          held: number
          percent: number
          least: string
          below: "person" | "say_so" | "try_again"
          became: "enough" | "said" | "again" | "asks" | "let_go" | "taken_out" | "stopped"
          without: string | null
          texts: Array<{
            field: string
            text: string
          }>
          sentences: Array<{
            field: string
            start: number
            end: number
            is: "held" | "none" | "nothing" | "unknown"
            missing: Array<string>
            by: Array<number>
            says?: string
          }>
          passages: Array<{
            source: number
            place: string
            mark: string
            quote: string | null
          }>
          sources: Array<{
            kind: "input" | "file" | "person" | "earlier" | "read" | "action" | "rule" | "calculation" | "memory" | "know_how" | "package"
            title: string
            tool: string | null
            receipt: string | null
            document?: {
              page: string
              version: string
              address: string
            }
            number?: number
          }>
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
            drawn: {
              model: string
              width: number
              height: number
            } | null
          } | null
          version: number | null
          newer: string | null
          holds: Array<{
            what: "pages" | "sheets" | "rows" | "slides" | "script_out" | "frame_out" | "form_out" | "style_out" | "picture_out" | "address_out" | "link_out" | "other_out"
            count: number
          }> | null
          lookedBy: string | null
          values: "shown" | "other_person"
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
        seenOnBench: number
        askedBy: string
        agent: string | null
        checks: Array<{
          name: string
          reason: string | null
          isAway: boolean
          judged: {
            question: string | null
            severity: "low" | "medium" | "high" | "critical"
            sets: Array<string>
            sentence: string | null
            words: string | null
          } | null
        }>
        asksFirst: Array<"public" | "many" | "deletes" | "rights" | "costs" | "starts" | "team">
        hasOpenDocuments: boolean
        isMarked: boolean
        isCalculated: boolean
        inFiles: Array<{
          id: string
          name: string | null
          found: Array<{
            kind: string
            by: string | null
            count: number
          }>
          isUnread: boolean
        }>
        computer: {
          step: string
          picture: {
            digest: string
            bytes: number
            width: number
            height: number
            mark: {
              x: number
              y: number
              w: number
              h: number
            } | null
            covered: number
          } | null
        } | null
        workbench: {
          step: string
          from: string
          name: string
          why: string
        } | null
        push: {
          step: string
          repository: string
          branch: string
          into: string | null
          commit: string
        } | null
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
        goesAt: string | null
        latest: string | null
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
            goesAt: string | null
            channel: string | null
            saw: string
          }>
        }>
        changes: Array<{
          in: "input" | "amount" | "data" | "shows"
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
          goesAt: string | null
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
          remindedAt: string | null
          endedAt: string | null
          endedBy: string | null
          addedBy: string | null
          insteadOf: string | null
          sameAs: string | null
          group: string | null
          said: "yes" | "no" | null
          reason: string | null
          answer: Record<string, unknown> | null
          link: number
          mails: Array<{
            kind: "asked" | "remind" | "again" | "taken_back" | "settled"
            createdAt: string
            endedAt: string | null
            result: "sent" | "unsure" | "not_needed" | "refused" | "given_up" | null
          }>
          subject: string
          text: string
          facts: Array<{
            label: string
            value: string
          }>
          page: string
          mayAct: boolean
          mayRenew: boolean
          mayTakeBack: boolean
          mayReplace: boolean
        }>
        outsideRule: {
          enough: number | "one" | "all" | "each_group" | null
          stands: "open" | "reached" | "missed"
          missing: number
          yes: number
          no: number
          people: number
          most: number
          groups: Array<{
            name: string
            is: "yes" | "no" | "open"
          }>
          isShort: boolean
          remindMs: number | null
          endMs: number | null
          languages: Array<"en" | "de">
          mayAdd: boolean
          mayRemind: boolean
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
        }
        you: {
          may: boolean
          why: "closed" | "said_yes" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | null
          asStandIn: boolean
          mayAskBack: boolean
          mayHandOver: boolean
          mayStop: boolean
          mayMove: boolean
        }
        names: {
          workflows: Record<string, string>
          steps: Record<string, {
            title: string
            kind: string
            parent: string | null
            branch?: string
            classes?: Record<string, string>
            plan?: {
              goal: string
              max: number
              atOnce: number
              rounds: number
              money: {
                amount: string
                currency: string
              }
              tokens?: number
              timeoutMs?: number
            }
          }>
          tools: Record<string, string>
          undo: Array<string>
          rules: Record<string, {
            title: string
            notes: Record<string, string>
            variants?: {
              by: {
                field: string
                title: string
              }
              of: Record<string, {
                title: string
                note?: string
                notes: Record<string, string>
              }>
            }
          }>
          agents: Record<string, string>
          others?: Record<string, {
            title: string
            workflows: Record<string, string>
            agents: Record<string, string>
          }>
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
        code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "no_later" | "time_wrong" | "time_over" | "time_too_late" | "answer_refused" | "content_refused" | "unknown_field" | "unknown_group" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
        message: string
        say?: string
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
        trueValues: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number">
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
          people?: Record<string, string>
        }
        shows: {
          as: {
            name: string
            handle: string | null
          } | null
          parts: Array<{
            to: string | null
            title: string | null
            text: string | null
            before?: string
            files: Array<string>
            described?: Array<string | null>
          }>
          others: Array<string>
          people: number | null
          records: number | null
          leftOut: Array<{
            name: string
            why: "wants_none" | "no_address" | "bounced" | "not_there" | "twice" | "not_allowed" | "closed" | "is_so_already" | "not_checked" | "in_another"
          }>
          facts: Array<{
            kind: "belongs_to" | "written_down_at" | "from_template" | "with_files" | "keeps" | "takes" | "makes" | "goes_to" | "stands_in" | "seen_by" | "at" | "until" | "costs" | "left" | "into" | "lacks" | "begins" | "ends" | "runs_already" | "not_public"
            value: string
          }>
          rights?: {
            rows: Array<{
              who: string
              about: string | null
              before: string | null
              after: string | null
            }>
            more: number
            moreChanges: number
          }
          versions?: Array<{
            version: string
            by: string | null
            at: string | null
            comment: string | null
            isNow: boolean
          }>
        } | null
        seen: Array<{
          receipt: string
          source: {
            kind: "read" | "action" | "code" | "unknown"
            id: string
          }
          at: string | null
          forPerson: string | null
          values: "shown" | "other_person" | "deleted" | "left" | "too_large" | "not_here"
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
            people?: Record<string, string>
          }
          fields: {
            titles: Record<string, string>
            forms: Record<string, {
              format: "decimal" | "date-time"
              currency: string | null
              currencyField: string | null
            }>
            people?: Record<string, string>
          }
        }>
        sentences: Array<{
          step: string
          claims: number
          held: number
          percent: number
          least: string
          below: "person" | "say_so" | "try_again"
          became: "enough" | "said" | "again" | "asks" | "let_go" | "taken_out" | "stopped"
          without: string | null
          texts: Array<{
            field: string
            text: string
          }>
          sentences: Array<{
            field: string
            start: number
            end: number
            is: "held" | "none" | "nothing" | "unknown"
            missing: Array<string>
            by: Array<number>
            says?: string
          }>
          passages: Array<{
            source: number
            place: string
            mark: string
            quote: string | null
          }>
          sources: Array<{
            kind: "input" | "file" | "person" | "earlier" | "read" | "action" | "rule" | "calculation" | "memory" | "know_how" | "package"
            title: string
            tool: string | null
            receipt: string | null
            document?: {
              page: string
              version: string
              address: string
            }
            number?: number
          }>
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
            drawn: {
              model: string
              width: number
              height: number
            } | null
          } | null
          version: number | null
          newer: string | null
          holds: Array<{
            what: "pages" | "sheets" | "rows" | "slides" | "script_out" | "frame_out" | "form_out" | "style_out" | "picture_out" | "address_out" | "link_out" | "other_out"
            count: number
          }> | null
          lookedBy: string | null
          values: "shown" | "other_person"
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
        seenOnBench: number
        askedBy: string
        agent: string | null
        checks: Array<{
          name: string
          reason: string | null
          isAway: boolean
          judged: {
            question: string | null
            severity: "low" | "medium" | "high" | "critical"
            sets: Array<string>
            sentence: string | null
            words: string | null
          } | null
        }>
        asksFirst: Array<"public" | "many" | "deletes" | "rights" | "costs" | "starts" | "team">
        hasOpenDocuments: boolean
        isMarked: boolean
        isCalculated: boolean
        inFiles: Array<{
          id: string
          name: string | null
          found: Array<{
            kind: string
            by: string | null
            count: number
          }>
          isUnread: boolean
        }>
        computer: {
          step: string
          picture: {
            digest: string
            bytes: number
            width: number
            height: number
            mark: {
              x: number
              y: number
              w: number
              h: number
            } | null
            covered: number
          } | null
        } | null
        workbench: {
          step: string
          from: string
          name: string
          why: string
        } | null
        push: {
          step: string
          repository: string
          branch: string
          into: string | null
          commit: string
        } | null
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
        goesAt: string | null
        latest: string | null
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
            goesAt: string | null
            channel: string | null
            saw: string
          }>
        }>
        changes: Array<{
          in: "input" | "amount" | "data" | "shows"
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
          goesAt: string | null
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
          remindedAt: string | null
          endedAt: string | null
          endedBy: string | null
          addedBy: string | null
          insteadOf: string | null
          sameAs: string | null
          group: string | null
          said: "yes" | "no" | null
          reason: string | null
          answer: Record<string, unknown> | null
          link: number
          mails: Array<{
            kind: "asked" | "remind" | "again" | "taken_back" | "settled"
            createdAt: string
            endedAt: string | null
            result: "sent" | "unsure" | "not_needed" | "refused" | "given_up" | null
          }>
          subject: string
          text: string
          facts: Array<{
            label: string
            value: string
          }>
          page: string
          mayAct: boolean
          mayRenew: boolean
          mayTakeBack: boolean
          mayReplace: boolean
        }>
        outsideRule: {
          enough: number | "one" | "all" | "each_group" | null
          stands: "open" | "reached" | "missed"
          missing: number
          yes: number
          no: number
          people: number
          most: number
          groups: Array<{
            name: string
            is: "yes" | "no" | "open"
          }>
          isShort: boolean
          remindMs: number | null
          endMs: number | null
          languages: Array<"en" | "de">
          mayAdd: boolean
          mayRemind: boolean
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
        }
        you: {
          may: boolean
          why: "closed" | "said_yes" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | null
          asStandIn: boolean
          mayAskBack: boolean
          mayHandOver: boolean
          mayStop: boolean
          mayMove: boolean
        }
        names: {
          workflows: Record<string, string>
          steps: Record<string, {
            title: string
            kind: string
            parent: string | null
            branch?: string
            classes?: Record<string, string>
            plan?: {
              goal: string
              max: number
              atOnce: number
              rounds: number
              money: {
                amount: string
                currency: string
              }
              tokens?: number
              timeoutMs?: number
            }
          }>
          tools: Record<string, string>
          undo: Array<string>
          rules: Record<string, {
            title: string
            notes: Record<string, string>
            variants?: {
              by: {
                field: string
                title: string
              }
              of: Record<string, {
                title: string
                note?: string
                notes: Record<string, string>
              }>
            }
          }>
          agents: Record<string, string>
          others?: Record<string, {
            title: string
            workflows: Record<string, string>
            agents: Record<string, string>
          }>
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
        code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "no_later" | "time_wrong" | "time_over" | "time_too_late" | "answer_refused" | "content_refused" | "unknown_field" | "unknown_group" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
        message: string
        say?: string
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
        trueValues: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number">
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
          people?: Record<string, string>
        }
        shows: {
          as: {
            name: string
            handle: string | null
          } | null
          parts: Array<{
            to: string | null
            title: string | null
            text: string | null
            before?: string
            files: Array<string>
            described?: Array<string | null>
          }>
          others: Array<string>
          people: number | null
          records: number | null
          leftOut: Array<{
            name: string
            why: "wants_none" | "no_address" | "bounced" | "not_there" | "twice" | "not_allowed" | "closed" | "is_so_already" | "not_checked" | "in_another"
          }>
          facts: Array<{
            kind: "belongs_to" | "written_down_at" | "from_template" | "with_files" | "keeps" | "takes" | "makes" | "goes_to" | "stands_in" | "seen_by" | "at" | "until" | "costs" | "left" | "into" | "lacks" | "begins" | "ends" | "runs_already" | "not_public"
            value: string
          }>
          rights?: {
            rows: Array<{
              who: string
              about: string | null
              before: string | null
              after: string | null
            }>
            more: number
            moreChanges: number
          }
          versions?: Array<{
            version: string
            by: string | null
            at: string | null
            comment: string | null
            isNow: boolean
          }>
        } | null
        seen: Array<{
          receipt: string
          source: {
            kind: "read" | "action" | "code" | "unknown"
            id: string
          }
          at: string | null
          forPerson: string | null
          values: "shown" | "other_person" | "deleted" | "left" | "too_large" | "not_here"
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
            people?: Record<string, string>
          }
          fields: {
            titles: Record<string, string>
            forms: Record<string, {
              format: "decimal" | "date-time"
              currency: string | null
              currencyField: string | null
            }>
            people?: Record<string, string>
          }
        }>
        sentences: Array<{
          step: string
          claims: number
          held: number
          percent: number
          least: string
          below: "person" | "say_so" | "try_again"
          became: "enough" | "said" | "again" | "asks" | "let_go" | "taken_out" | "stopped"
          without: string | null
          texts: Array<{
            field: string
            text: string
          }>
          sentences: Array<{
            field: string
            start: number
            end: number
            is: "held" | "none" | "nothing" | "unknown"
            missing: Array<string>
            by: Array<number>
            says?: string
          }>
          passages: Array<{
            source: number
            place: string
            mark: string
            quote: string | null
          }>
          sources: Array<{
            kind: "input" | "file" | "person" | "earlier" | "read" | "action" | "rule" | "calculation" | "memory" | "know_how" | "package"
            title: string
            tool: string | null
            receipt: string | null
            document?: {
              page: string
              version: string
              address: string
            }
            number?: number
          }>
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
            drawn: {
              model: string
              width: number
              height: number
            } | null
          } | null
          version: number | null
          newer: string | null
          holds: Array<{
            what: "pages" | "sheets" | "rows" | "slides" | "script_out" | "frame_out" | "form_out" | "style_out" | "picture_out" | "address_out" | "link_out" | "other_out"
            count: number
          }> | null
          lookedBy: string | null
          values: "shown" | "other_person"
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
        seenOnBench: number
        askedBy: string
        agent: string | null
        checks: Array<{
          name: string
          reason: string | null
          isAway: boolean
          judged: {
            question: string | null
            severity: "low" | "medium" | "high" | "critical"
            sets: Array<string>
            sentence: string | null
            words: string | null
          } | null
        }>
        asksFirst: Array<"public" | "many" | "deletes" | "rights" | "costs" | "starts" | "team">
        hasOpenDocuments: boolean
        isMarked: boolean
        isCalculated: boolean
        inFiles: Array<{
          id: string
          name: string | null
          found: Array<{
            kind: string
            by: string | null
            count: number
          }>
          isUnread: boolean
        }>
        computer: {
          step: string
          picture: {
            digest: string
            bytes: number
            width: number
            height: number
            mark: {
              x: number
              y: number
              w: number
              h: number
            } | null
            covered: number
          } | null
        } | null
        workbench: {
          step: string
          from: string
          name: string
          why: string
        } | null
        push: {
          step: string
          repository: string
          branch: string
          into: string | null
          commit: string
        } | null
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
        goesAt: string | null
        latest: string | null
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
            goesAt: string | null
            channel: string | null
            saw: string
          }>
        }>
        changes: Array<{
          in: "input" | "amount" | "data" | "shows"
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
          goesAt: string | null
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
          remindedAt: string | null
          endedAt: string | null
          endedBy: string | null
          addedBy: string | null
          insteadOf: string | null
          sameAs: string | null
          group: string | null
          said: "yes" | "no" | null
          reason: string | null
          answer: Record<string, unknown> | null
          link: number
          mails: Array<{
            kind: "asked" | "remind" | "again" | "taken_back" | "settled"
            createdAt: string
            endedAt: string | null
            result: "sent" | "unsure" | "not_needed" | "refused" | "given_up" | null
          }>
          subject: string
          text: string
          facts: Array<{
            label: string
            value: string
          }>
          page: string
          mayAct: boolean
          mayRenew: boolean
          mayTakeBack: boolean
          mayReplace: boolean
        }>
        outsideRule: {
          enough: number | "one" | "all" | "each_group" | null
          stands: "open" | "reached" | "missed"
          missing: number
          yes: number
          no: number
          people: number
          most: number
          groups: Array<{
            name: string
            is: "yes" | "no" | "open"
          }>
          isShort: boolean
          remindMs: number | null
          endMs: number | null
          languages: Array<"en" | "de">
          mayAdd: boolean
          mayRemind: boolean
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
        }
        you: {
          may: boolean
          why: "closed" | "said_yes" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | null
          asStandIn: boolean
          mayAskBack: boolean
          mayHandOver: boolean
          mayStop: boolean
          mayMove: boolean
        }
        names: {
          workflows: Record<string, string>
          steps: Record<string, {
            title: string
            kind: string
            parent: string | null
            branch?: string
            classes?: Record<string, string>
            plan?: {
              goal: string
              max: number
              atOnce: number
              rounds: number
              money: {
                amount: string
                currency: string
              }
              tokens?: number
              timeoutMs?: number
            }
          }>
          tools: Record<string, string>
          undo: Array<string>
          rules: Record<string, {
            title: string
            notes: Record<string, string>
            variants?: {
              by: {
                field: string
                title: string
              }
              of: Record<string, {
                title: string
                note?: string
                notes: Record<string, string>
              }>
            }
          }>
          agents: Record<string, string>
          others?: Record<string, {
            title: string
            workflows: Record<string, string>
            agents: Record<string, string>
          }>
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
        values: "shown" | "hidden" | "other_person" | "conversation" | "deleted" | "left" | "too_large"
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
          people?: Record<string, string>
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
            drawn: {
              model: string
              width: number
              height: number
            } | null
          } | null
          version: number | null
          newer: string | null
          holds: Array<{
            what: "pages" | "sheets" | "rows" | "slides" | "script_out" | "frame_out" | "form_out" | "style_out" | "picture_out" | "address_out" | "link_out" | "other_out"
            count: number
          }> | null
          lookedBy: string | null
          values: "shown" | "other_person"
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
          code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "no_later" | "time_wrong" | "time_over" | "time_too_late" | "answer_refused" | "content_refused" | "unknown_field" | "unknown_group" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
          message: string
          say?: string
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
      trueValues: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number">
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
        remindedAt: string | null
        endedAt: string | null
        endedBy: string | null
        addedBy: string | null
        insteadOf: string | null
        sameAs: string | null
        group: string | null
        said: "yes" | "no" | null
        reason: string | null
        answer: Record<string, unknown> | null
        link: number
        mails: Array<{
          kind: "asked" | "remind" | "again" | "taken_back" | "settled"
          createdAt: string
          endedAt: string | null
          result: "sent" | "unsure" | "not_needed" | "refused" | "given_up" | null
        }>
        subject: string
        text: string
        facts: Array<{
          label: string
          value: string
        }>
        page: string
        mayAct: boolean
        mayRenew: boolean
        mayTakeBack: boolean
        mayReplace: boolean
      }>
      outsideRule: {
        enough: number | "one" | "all" | "each_group" | null
        stands: "open" | "reached" | "missed"
        missing: number
        yes: number
        no: number
        people: number
        most: number
        groups: Array<{
          name: string
          is: "yes" | "no" | "open"
        }>
        isShort: boolean
        remindMs: number | null
        endMs: number | null
        languages: Array<"en" | "de">
        mayAdd: boolean
        mayRemind: boolean
      } | null
      about: {
        approval: string
        title: string
        askedBy: string
      } | null
      connects: string | null
      computer: "sign_in" | "code" | null
      system: string | null
      sentences: {
        step: string
        claims: number
        held: number
        percent: number
        least: string
        below: "person" | "say_so" | "try_again"
        became: "enough" | "said" | "again" | "asks" | "let_go" | "taken_out" | "stopped"
        without: string | null
        texts: Array<{
          field: string
          text: string
        }>
        sentences: Array<{
          field: string
          start: number
          end: number
          is: "held" | "none" | "nothing" | "unknown"
          missing: Array<string>
          by: Array<number>
          says?: string
        }>
        passages: Array<{
          source: number
          place: string
          mark: string
          quote: string | null
        }>
        sources: Array<{
          kind: "input" | "file" | "person" | "earlier" | "read" | "action" | "rule" | "calculation" | "memory" | "know_how" | "package"
          title: string
          tool: string | null
          receipt: string | null
          document?: {
            page: string
            version: string
            address: string
          }
          number?: number
        }>
      } | null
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
        code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "no_later" | "time_wrong" | "time_over" | "time_too_late" | "answer_refused" | "content_refused" | "unknown_field" | "unknown_group" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
        message: string
        say?: string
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
        trueValues: Array<"card" | "iban" | "us_ssn" | "email" | "phone" | "secret" | "name" | "address" | "birth_date" | "user_name" | "tax_id" | "national_id" | "health_id" | "passport" | "driving_licence" | "number_plate" | "bank_code" | "ip_address" | "mac_address" | "location" | "link" | "date" | "time" | "age" | "device_number">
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
          remindedAt: string | null
          endedAt: string | null
          endedBy: string | null
          addedBy: string | null
          insteadOf: string | null
          sameAs: string | null
          group: string | null
          said: "yes" | "no" | null
          reason: string | null
          answer: Record<string, unknown> | null
          link: number
          mails: Array<{
            kind: "asked" | "remind" | "again" | "taken_back" | "settled"
            createdAt: string
            endedAt: string | null
            result: "sent" | "unsure" | "not_needed" | "refused" | "given_up" | null
          }>
          subject: string
          text: string
          facts: Array<{
            label: string
            value: string
          }>
          page: string
          mayAct: boolean
          mayRenew: boolean
          mayTakeBack: boolean
          mayReplace: boolean
        }>
        outsideRule: {
          enough: number | "one" | "all" | "each_group" | null
          stands: "open" | "reached" | "missed"
          missing: number
          yes: number
          no: number
          people: number
          most: number
          groups: Array<{
            name: string
            is: "yes" | "no" | "open"
          }>
          isShort: boolean
          remindMs: number | null
          endMs: number | null
          languages: Array<"en" | "de">
          mayAdd: boolean
          mayRemind: boolean
        } | null
        about: {
          approval: string
          title: string
          askedBy: string
        } | null
        connects: string | null
        computer: "sign_in" | "code" | null
        system: string | null
        sentences: {
          step: string
          claims: number
          held: number
          percent: number
          least: string
          below: "person" | "say_so" | "try_again"
          became: "enough" | "said" | "again" | "asks" | "let_go" | "taken_out" | "stopped"
          without: string | null
          texts: Array<{
            field: string
            text: string
          }>
          sentences: Array<{
            field: string
            start: number
            end: number
            is: "held" | "none" | "nothing" | "unknown"
            missing: Array<string>
            by: Array<number>
            says?: string
          }>
          passages: Array<{
            source: number
            place: string
            mark: string
            quote: string | null
          }>
          sources: Array<{
            kind: "input" | "file" | "person" | "earlier" | "read" | "action" | "rule" | "calculation" | "memory" | "know_how" | "package"
            title: string
            tool: string | null
            receipt: string | null
            document?: {
              page: string
              version: string
              address: string
            }
            number?: number
          }>
        } | null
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
        code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "no_later" | "time_wrong" | "time_over" | "time_too_late" | "answer_refused" | "content_refused" | "unknown_field" | "unknown_group" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
        message: string
        say?: string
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
        people?: Record<string, string>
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
          classes?: Record<string, string>
          plan?: {
            goal: string
            max: number
            atOnce: number
            rounds: number
            money: {
              amount: string
              currency: string
            }
            tokens?: number
            timeoutMs?: number
          }
        }>
        tools: Record<string, string>
        undo: Array<string>
        rules: Record<string, {
          title: string
          notes: Record<string, string>
          variants?: {
            by: {
              field: string
              title: string
            }
            of: Record<string, {
              title: string
              note?: string
              notes: Record<string, string>
            }>
          }
        }>
        agents: Record<string, string>
        others?: Record<string, {
          title: string
          workflows: Record<string, string>
          agents: Record<string, string>
        }>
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
          people?: Record<string, string>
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
            classes?: Record<string, string>
            plan?: {
              goal: string
              max: number
              atOnce: number
              rounds: number
              money: {
                amount: string
                currency: string
              }
              tokens?: number
              timeoutMs?: number
            }
          }>
          tools: Record<string, string>
          undo: Array<string>
          rules: Record<string, {
            title: string
            notes: Record<string, string>
            variants?: {
              by: {
                field: string
                title: string
              }
              of: Record<string, {
                title: string
                note?: string
                notes: Record<string, string>
              }>
            }
          }>
          agents: Record<string, string>
          others?: Record<string, {
            title: string
            workflows: Record<string, string>
            agents: Record<string, string>
          }>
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
          people?: Record<string, string>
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
            classes?: Record<string, string>
            plan?: {
              goal: string
              max: number
              atOnce: number
              rounds: number
              money: {
                amount: string
                currency: string
              }
              tokens?: number
              timeoutMs?: number
            }
          }>
          tools: Record<string, string>
          undo: Array<string>
          rules: Record<string, {
            title: string
            notes: Record<string, string>
            variants?: {
              by: {
                field: string
                title: string
              }
              of: Record<string, {
                title: string
                note?: string
                notes: Record<string, string>
              }>
            }
          }>
          agents: Record<string, string>
          others?: Record<string, {
            title: string
            workflows: Record<string, string>
            agents: Record<string, string>
          }>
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
      design: {
        colours: {
          header: string
          headerWords: string
          button: string
          buttonWords: string
        }
        logo: {
          address: string
          alt: string
          width: number
        } | null
        header: string
        footer: string
      } | null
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
      design: {
        colours: {
          header: string
          headerWords: string
          button: string
          buttonWords: string
        }
        logo: {
          address: string
          alt: string
          width: number
        } | null
        header: string
        footer: string
      } | null
      about: "approval" | "question"
      name: string | null
      from: string
      text: string
      facts: Array<{
        label: string
        value: string
      }>
      yes: {
        field: string
        is: string
      } | null
      mayDecline: boolean
      words: {
        yes: string | null
        no: string | null
      }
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
  /** Answers a question with its form, or an approval with yes, or no with a reason. A `no` to a question says that this person does not answer it, where `mayDecline` allows that. It counts once. `late`: somebody was first, or it is over. */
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
        code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "no_later" | "time_wrong" | "time_over" | "time_too_late" | "answer_refused" | "content_refused" | "unknown_field" | "unknown_group" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
        message: string
        say?: string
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
        design: {
          colours: {
            header: string
            headerWords: string
            button: string
            buttonWords: string
          }
          logo: {
            address: string
            alt: string
            width: number
          } | null
          header: string
          footer: string
        } | null
        about: "approval" | "question"
        name: string | null
        from: string
        text: string
        facts: Array<{
          label: string
          value: string
        }>
        yes: {
          field: string
          is: string
        } | null
        mayDecline: boolean
        words: {
          yes: string | null
          no: string | null
        }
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
        code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "no_later" | "time_wrong" | "time_over" | "time_too_late" | "answer_refused" | "content_refused" | "unknown_field" | "unknown_group" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
        message: string
        say?: string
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
  /** Asks one more person outside about a question or an approval, or another address in the place of somebody who was not reached. They read the words of the package in their language. For who decides there; whoever does it for an approval cannot decide it themselves any more. `not_asked`: `why` says what speaks against it. `many`: no more can be asked. `late`: it is over, or somebody was faster. */
  'outside_people.add': {
    params: {
      area: string
      about: "approval" | "question"
      id: string
    }
    query: undefined
    body: {
      email: string
      name?: string | null
      language: "en" | "de"
      group?: string | null
      insteadOf?: string | null
    }
    answer: {
      outcome: "done" | "late" | "many" | "not_asked" | "refused"
      why: "address" | "twice" | "domain" | "account" | "no_mail" | "content" | null
      problem: {
        code: "not_found" | "not_here" | "not_asked" | "not_yet" | "own" | "wanted" | "reason_missing" | "question_missing" | "too_long" | "bad_character" | "wanted_with_yes" | "wanted_unusable" | "said_before" | "too_many_questions" | "no_stand_in" | "no_later" | "time_wrong" | "time_over" | "time_too_late" | "answer_refused" | "content_refused" | "unknown_field" | "unknown_group" | "file_empty" | "file_too_large" | "file_kind" | "file_name" | "file_refused" | "file_not_looked_at" | "changed" | "used_before" | "said_no" | "nobody_answered" | "withdrawn" | "stopped"
        message: string
        say?: string
        fields?: Array<{
          field: string
          code: string
          message: string
        }>
      } | null
    }
  }
  /** Sends the reminder now to everybody outside who has not answered and has had none. It is the only one that they get. For who decides there, and for an operator. `people`: to how many. */
  'outside_people.remind': {
    params: {
      area: string
      about: "approval" | "question"
      id: string
    }
    query: undefined
    body: undefined
    answer: {
      outcome: "done" | "late"
      people: number
    }
  }
  /** The designs of the organisation for emails, which one this area has chosen, and which pages of the organisation may stand in front of the page for answers. */
  'mail_designs.get': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      designs: Array<{
        name: string
        title: string
        number: number
        takenAt: string
        through: {
          kind: "studio" | "person"
          name: string | null
        }
        look: {
          colours: {
            header: string
            button: string
          }
          hasLogo: boolean
          isOwnHtml: boolean
          front: string | null
        } | null
        notUsed: "not_design" | "unknown_key" | "key_revoked" | "key_expired" | "bad_signature" | "format_too_new" | "not_clean" | "other_organization" | "other" | null
      }>
      choice: {
        design: string | null
        reason: string
        setBy: string
        setAt: string
      } | null
      fronts: Array<{
        address: string
        reason: string
        addedBy: string
        addedAt: string
      }>
      sends: boolean
      studio: {
        organization: string
        isSignerTrusted: boolean | null
        isOnPages: boolean
        waiting: Array<{
          name: string
          title: string
          number: number
        }>
      } | null
      mayBring: boolean
    }
  }
  /** Which design the emails of this area and the page behind their button have from now on. `design: null`: none. A package that names another design of the organisation has that one. `seen`: `choice.setAt` of what the person has before them. */
  'mail_designs.choose': {
    params: {
      area: string
    }
    query: undefined
    body: {
      design: string | null
      seen: string | null
      reason: string
    }
    answer: {
      outcome: "done" | "same" | "changed" | "gone"
      designs: {
        designs: Array<{
          name: string
          title: string
          number: number
          takenAt: string
          through: {
            kind: "studio" | "person"
            name: string | null
          }
          look: {
            colours: {
              header: string
              button: string
            }
            hasLogo: boolean
            isOwnHtml: boolean
            front: string | null
          } | null
          notUsed: "not_design" | "unknown_key" | "key_revoked" | "key_expired" | "bad_signature" | "format_too_new" | "not_clean" | "other_organization" | "other" | null
        }>
        choice: {
          design: string | null
          reason: string
          setBy: string
          setAt: string
        } | null
        fronts: Array<{
          address: string
          reason: string
          addedBy: string
          addedAt: string
        }>
        sends: boolean
        studio: {
          organization: string
          isSignerTrusted: boolean | null
          isOnPages: boolean
          waiting: Array<{
            name: string
            title: string
            number: number
          }>
        } | null
        mayBring: boolean
      }
    }
  }
  /** Allows that this page of the organisation stands in front of the page for answers, where a design names it. The link behind it and the code stay as they are. */
  'mail_designs.allow_front': {
    params: {
      area: string
    }
    query: undefined
    body: {
      address: string
      reason: string
    }
    answer: {
      outcome: "done" | "same" | "changed" | "gone"
      designs: {
        designs: Array<{
          name: string
          title: string
          number: number
          takenAt: string
          through: {
            kind: "studio" | "person"
            name: string | null
          }
          look: {
            colours: {
              header: string
              button: string
            }
            hasLogo: boolean
            isOwnHtml: boolean
            front: string | null
          } | null
          notUsed: "not_design" | "unknown_key" | "key_revoked" | "key_expired" | "bad_signature" | "format_too_new" | "not_clean" | "other_organization" | "other" | null
        }>
        choice: {
          design: string | null
          reason: string
          setBy: string
          setAt: string
        } | null
        fronts: Array<{
          address: string
          reason: string
          addedBy: string
          addedAt: string
        }>
        sends: boolean
        studio: {
          organization: string
          isSignerTrusted: boolean | null
          isOnPages: boolean
          waiting: Array<{
            name: string
            title: string
            number: number
          }>
        } | null
        mayBring: boolean
      }
    }
  }
  /** This page stands in front of ours no more. From the next email on the button leads to our page at once. */
  'mail_designs.forbid_front': {
    params: {
      area: string
    }
    query: undefined
    body: {
      address: string
      reason: string
    }
    answer: {
      outcome: "done" | "same" | "changed" | "gone"
      designs: {
        designs: Array<{
          name: string
          title: string
          number: number
          takenAt: string
          through: {
            kind: "studio" | "person"
            name: string | null
          }
          look: {
            colours: {
              header: string
              button: string
            }
            hasLogo: boolean
            isOwnHtml: boolean
            front: string | null
          } | null
          notUsed: "not_design" | "unknown_key" | "key_revoked" | "key_expired" | "bad_signature" | "format_too_new" | "not_clean" | "other_organization" | "other" | null
        }>
        choice: {
          design: string | null
          reason: string
          setBy: string
          setAt: string
        } | null
        fronts: Array<{
          address: string
          reason: string
          addedBy: string
          addedAt: string
        }>
        sends: boolean
        studio: {
          organization: string
          isSignerTrusted: boolean | null
          isOnPages: boolean
          waiting: Array<{
            name: string
            title: string
            number: number
          }>
        } | null
        mayBring: boolean
      }
    }
  }
  /** Takes a version of a design from its signed file, for every area of this Runtime: only for an administrator of all of them. Its signature has to be of a key that is trusted here. `error.reason` says why one is refused: not_design, unknown_key, key_revoked, key_expired, bad_signature, format_too_new, not_clean, other_organization or older_number. No email has it before an area chooses it or a package names it. */
  'mail_designs.take': {
    params: {
      area: string
    }
    query: undefined
    body: Blob
    answer: {
      designs: Array<{
        name: string
        title: string
        number: number
        takenAt: string
        through: {
          kind: "studio" | "person"
          name: string | null
        }
        look: {
          colours: {
            header: string
            button: string
          }
          hasLogo: boolean
          isOwnHtml: boolean
          front: string | null
        } | null
        notUsed: "not_design" | "unknown_key" | "key_revoked" | "key_expired" | "bad_signature" | "format_too_new" | "not_clean" | "other_organization" | "other" | null
      }>
      choice: {
        design: string | null
        reason: string
        setBy: string
        setAt: string
      } | null
      fronts: Array<{
        address: string
        reason: string
        addedBy: string
        addedAt: string
      }>
      sends: boolean
      studio: {
        organization: string
        isSignerTrusted: boolean | null
        isOnPages: boolean
        waiting: Array<{
          name: string
          title: string
          number: number
        }>
      } | null
      mayBring: boolean
    }
  }
  /** Takes a design away that somebody has brought as a file: only for an administrator of every area. Emails that wanted it look as they do without one. One of Studio goes when it is deleted there (`of_studio`). */
  'mail_designs.remove': {
    params: {
      area: string
      design: string
    }
    query: undefined
    body: {
      reason: string
    }
    answer: {
      outcome: "done" | "same" | "changed" | "gone"
      designs: {
        designs: Array<{
          name: string
          title: string
          number: number
          takenAt: string
          through: {
            kind: "studio" | "person"
            name: string | null
          }
          look: {
            colours: {
              header: string
              button: string
            }
            hasLogo: boolean
            isOwnHtml: boolean
            front: string | null
          } | null
          notUsed: "not_design" | "unknown_key" | "key_revoked" | "key_expired" | "bad_signature" | "format_too_new" | "not_clean" | "other_organization" | "other" | null
        }>
        choice: {
          design: string | null
          reason: string
          setBy: string
          setAt: string
        } | null
        fronts: Array<{
          address: string
          reason: string
          addedBy: string
          addedAt: string
        }>
        sends: boolean
        studio: {
          organization: string
          isSignerTrusted: boolean | null
          isOnPages: boolean
          waiting: Array<{
            name: string
            title: string
            number: number
          }>
        } | null
        mayBring: boolean
      }
    }
  }
  /** An email with made-up words in this design, as a browser shows it. The page is closed: it has no program, no origin of its own and no network, and its links lead nowhere. Only a frame gets it so; whoever opens the address by itself gets a file. */
  'mail_designs.shown': {
    params: {
      area: string
      design: string
    }
    query: {
      language?: "en" | "de"
    }
    body: undefined
    answer: unknown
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
  /** The libraries for programs that start runs: which version goes with this Runtime, and the one line that installs it in each language. */
  'libraries.get': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      runtime: string | null
      version: string | null
      isAtRegistries: boolean
      libraries: Array<{
        language: "python" | "typescript" | "java" | "csharp"
        registry: string
        line: string | null
      }>
      versions: Array<{
        library: string
        runtimes: {
          from: string
          to: string
        } | null
        state: "newest" | "supported" | "wrong"
        why: string | null
      }>
    }
  }
  /** The gRPC interface: whether it is on, how it stands in the settings, which programs of this area are joined to an access key, and how it stands beside REST. */
  'grpc.look': {
    params: {
      area: string
    }
    query: undefined
    body: undefined
    answer: {
      on: {
        port: number
        certificate: {
          until: string
        } | null
        asksCertificates: boolean
        programs: Array<{
          shows: "certificate" | "token"
          name: string
          key: string
          holds: boolean
        }>
        reflection: boolean
        health: number | null
      } | null
      file: string
      services: string
      calls: Array<{
        service: string
        name: string
        route: string
        rest: number
        grpc: number
        more: Array<string>
        missing: Array<string>
      }>
      errors: Array<{
        code: string
        status: number
        grpc: string
      }>
    }
  }
  /** The file from which programs make their client for the gRPC interface. */
  'grpc.file': {
    params: undefined
    query: undefined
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
  /** The bytes of a file whose number stands in the input of the call, for the worker that has begun with it. What the rules of the area hide or ask about does not go out in a file. */
  'worker.file': {
    params: {
      ticket: string
      file: string
    }
    query: undefined
    body: undefined
    answer: unknown
  }
  /** Takes a file that the function has made. The answer has the text that stands for it in the output of the result. One that no result names is deleted after a while. */
  'worker.hand_over': {
    params: {
      ticket: string
    }
    query: {
      name: string
      type?: string
    }
    body: Blob
    answer: {
      file: string
      size: number
      sha256: string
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
  /** What an example has to know that calls one workflow or one agent: its fields, its starts, the first question that it asks, where it is over A2A and over MCP, and what the caller may do with it. As the active release has it now, and never a value of a case. */
  'ready_code.get': {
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
      kind: "workflow" | "agent"
      package: string
      name: string
      title: string
      description: string | null
      packageTitle: string
      version: string
      address: string
      input: Record<string, unknown> | null
      output: Record<string, unknown> | null
      isNameTwice: boolean
      starts: {
        api: Array<string>
        manual: Array<string>
      }
      needsPerson: boolean
      question: {
        title: string
        to: string
        form: Record<string, unknown>
      } | null
      workflows: Array<{
        name: string
        title: string
      }>
      a2a: {
        isPartOn: boolean
        isOpen: boolean
        address: string | null
        card: string | null
        version: number
        areaVersion: number
        isAreaOpen: boolean
        callers: Array<string>
      }
      tool: string
      webhookHosts: Array<string> | null
      hasFiles: boolean
      hasChat: boolean
      examples: Array<string>
      may: {
        start: boolean
        startWith: string | null
        talk: boolean
        makeKey: boolean
      }
      administrators: Array<string>
    }
  }
  /** The workflow as a tool, a server of the Model Context Protocol over Streamable HTTP for the versions 2026-07-28 and 2025-11-25, without a session. A call begins a run by the rules of `runs.start` and gives its result, or says after 20 seconds how it stands; a second tool says it later. */
  'ready_tool.workflow': {
    params: {
      area: string
      package: string
      name: string
    }
    query: undefined
    body: Blob
    answer: unknown
  }
  /** The agent as a tool, in the same way: a call says something to it in the name of the person who asks, or who has made the access key for it, and gives its answer. The conversation is one of this person in the Console too. */
  'ready_tool.agent': {
    params: {
      area: string
      package: string
      name: string
    }
    query: undefined
    body: Blob
    answer: unknown
  }
}

export type RouteId = keyof ApiRoutes

/** One line for each route, in the short words of route-table.ts: how it is asked, who may call it, and the type of a file. The Runtime decides who may, and this is only what the Console shows. */
export const API_ROUTES: { readonly [Id in RouteId]: ApiRoute } = readRoutes(`
health.live /health/live -
.ready /health/ready -
api.describe /api/v1/openapi.json -
sign_in.begin /sign-in -
.complete /sign-in/callback -
.end +/sign-out -
me.get /api/v1/me -
area.get ~ bpoua
connections.list ~/connections boua
.forms ~/connection-forms a
.get ~/connections/{connection} oua
.save =~/connections/{connection} a
.take_over +~/connections/{connection}/take-over a
.test +~/connections/{connection}/test oa
.try +~/connections/{connection}/try a
.uses ~/connections/{connection}/uses boua
.changes ~/connections/{connection}/changes boua
.put_secret =~/connections/{connection}/secret a
.remove_secret !~/connections/{connection}/secret a
.set_secret_end =~/connections/{connection}/secret/end a
.end_old_secret !~/connections/{connection}/secret/old a
secrets.list ~/secrets boua
.make +~/secrets a
.choices ~/secret-choices a
.move +~/secrets/move a
.get ~/secrets/{secret} boua
.change =~/secrets/{secret} a
.delete !~/secrets/{secret} a
.history ~/secrets/{secret}/history ua
.put_value +~/secrets/{secret}/value a
.test +~/secrets/{secret}/test a
.take +~/secrets/{secret}/take a
.drop +~/secrets/{secret}/drop a
.end_old +~/secrets/{secret}/end-old a
.use +~/secrets/{secret}/use a
connections.tries.start +~/connections/{connection}/tries boa
.look ~/connections/{connection}/tries/{try} boa
.answer +~/connections/{connection}/tries/{try}/answer boa
connections.check.look ~/connections/{connection}/check a
.begin +~/connections/{connection}/check a
.account +~/connections/{connection}/check/account a
.stop +~/connections/{connection}/check/stop a
.answer +~/connections/{connection}/check/answer a
.clean_up +~/connections/{connection}/check/clean-up a
.files ~/connections/{connection}/check/{check}/files a
proofs.list ~/checks-of-everything a
.look ~/checks-of-everything/{kind}/{name} a
.begin +~/checks-of-everything/{kind}/{name} a
.stop +~/checks-of-everything/{kind}/{name}/stop a
.clean_up +~/checks-of-everything/{kind}/{name}/clean-up a
.file ~/checks-of-everything/{kind}/{name}/{check}/file a
connections.questions ~/connections/{connection}/questions boua
connections.questions.table ~/connections/{connection}/questions/table boua
.look +~/connections/{connection}/questions/look a
.draft +~/connections/{connection}/questions/drafts a
mcp_servers.list ~/mcp-servers boua
.look +~/mcp-servers/look a
.look_again +~/mcp-servers/{connection}/look ba
.for_package +~/mcp-servers/{connection}/for-package ba
.save =~/mcp-servers/{connection} a
other_agents.list ~/other-agents boua
.look +~/other-agents/look a
.get ~/other-agents/{connection} boua
.save =~/other-agents/{connection} a
.look_again +~/other-agents/{connection}/look ba
.for_package +~/other-agents/{connection}/for-package ba
.called +/api/v1/agent-calls/{address} -
asked.list ~/asked boua
.callers ~/asked/callers a
.switch +~/asked/switch a
.change +~/asked/offers a
.card ~/asked/card boua
my_connections.list ~/my-connections
.connect +~/my-connections/{connection}/connect
.take_back !~/my-connections/{connection}
oauth_client.document /connect/client.json -
connections.connect +~/connections/{connection}/connect a
.take_back_account !~/connections/{connection}/account a
my_connections.page /connect -
.complete /connect/callback -
channels.take +/api/v1/channels/{channel}/{place} - application/json
.list ~/channels aou
.test +~/channels/{channel}/test ao
channel_links.list ~/channel-links au
.undo !~/channel-links/{link} a
my_channel_links.list ~/my-channel-links
.claim +~/my-channel-links
.undo !~/my-channel-links/{link}
.page /channel-link -
channels.get ~/channels/{channel} au
.save =~/channels/{channel} a
.agree =~/channels/{channel}/agreement a
.put_secret =~/channels/{channel}/secrets/{secret} a
.remove_secret !~/channels/{channel}/secrets/{secret} a
.app_file ~/channels/{channel}/app-file a
people.list ~/people au
.find ~/find-person a
.give_role =~/people/{person}/roles/{role} a
.take_role !~/people/{person}/roles/{role} a
.change_role +~/people/{person}/roles a
.roles ~/roles au
.role_times ~/role-times au
.has_left !~/people/{person} a
access_keys.list ~/access-keys au
.create +~/access-keys a
.choices ~/access-keys/choices a
.revoke !~/access-keys/{key} a
identities.list ~/identities boua
.put =~/identities/{kind}/{package}/{id} a
.remove !~/identities/{kind}/{package}/{id} a
agents.list ~/agents boua
.get ~/agents/{package}/{agent} boua
costs.list ~/costs boua
budgets.list ~/budgets boua
.give +~/budgets/{budget}/more a
alerts.list ~/alerts
.save =~/alerts/{alert} a
.test +~/alerts/{alert}/test a
.turn_on +~/alert-proposals a
.told ~/told-alerts
.told_one ~/told-alerts/{id}
.take =~/told-alerts/{id}/taker
.give_back !~/told-alerts/{id}/taker
usage.get ~/usage boua
.report ~/usage/report boua
.planned ~/usage/planned boua
.send_planned +~/usage/planned/{report}/send a
guard.ask +~/guard boa
.restore +~/guard/restore boa
.policies ~/guard/policies boua
.policy ~/guard/policies/{policy} boua
.use ~/guard/use boua
.calls ~/guard/calls boua
quality.list ~/quality boua
.days ~/quality/days boua
.runs ~/quality/runs boua
.choices ~/quality/choices boua
.run ~/runs/{run}/quality
.talk ~/conversations/{conversation}/quality
.mark =~/runs/{run}/mark
.unmark !~/runs/{run}/mark
quality_rounds.look +~/quality/rounds/look boa
.start +~/quality/rounds boa
.list ~/quality/rounds boua
.get ~/quality/rounds/{round} boua
.change %~/quality/rounds/{round} boa
.delete !~/quality/rounds/{round} boa
.runs ~/quality/rounds/{round}/runs boua
.reasons ~/quality/rounds/{round}/reasons boua
.stop +~/quality/rounds/{round}/stop boa
.file ~/quality/rounds/{round}/file boua
case_tests.make +~/runs/{run}/case-test o
.list ~/case-tests ou
.get ~/case-tests/{test} ou
.withdraw !~/case-tests/{test} o
.replace +~/case-tests/{test}/replace o
.ask +~/case-tests/{test}/ask o
.return +~/case-tests/{test}/return o
.agree +~/case-tests/{test}/agree o
case_sets.look +~/case-sets/look o
.make +~/case-sets o
.list ~/case-sets ou
.get ~/case-sets/{set} ou
.change %~/case-sets/{set} o
.delete !~/case-sets/{set} o
.runs ~/case-sets/{set}/runs ou
.open +~/case-sets/{set}/tests/{test}/open ou
.replace +~/case-sets/{set}/replace o
.leave_out +~/case-sets/{set}/leave-out o
.ask +~/case-sets/{set}/ask o
.return +~/case-sets/{set}/return o
.agree +~/case-sets/{set}/agree o
releases.list ~/releases bpoua
.install +~/releases o application/gzip
.get ~/releases/{release} bpoua
.report ~/releases/{release}/report bpoua
.changes ~/releases/{release}/changes boua
.activate +~/releases/{release}/activate o
.retire +~/releases/{release}/retire o
.delete +~/releases/{release}/delete o
rule_finds.list ~/rule-finds boua
rule_measures.list ~/rule-measures boua
.go +~/rule-measures ba
runs.in_trouble ~/runs/in-trouble boua
.retry_step +~/runs/{run}/retry-step o
.failed ~/runs/failed boua
.retry_steps +~/runs/retry-steps o
.computers ~/runs/{run}/computers
.computer_picture ~/runs/{run}/computers/pictures/{digest}
.take_computer +~/runs/{run}/computers/take
.give_computer_back +~/runs/{run}/computers/give-back
.use_computer +~/runs/{run}/computers/hand
.workbenches ~/runs/{run}/workbenches
.workbench_acts ~/runs/{run}/workbenches/acts
.workbench_folder ~/runs/{run}/workbenches/folder
.workbench_file ~/runs/{run}/workbenches/folder/file
.take_workbench +~/runs/{run}/workbenches/take
.give_workbench_back +~/runs/{run}/workbenches/give-back
.use_workbench +~/runs/{run}/workbenches/hand
.tell_plan +~/runs/{run}/plan/words o
.stop_worker +~/runs/{run}/plan/stop-worker o
.repeat_look ~/runs/{run}/repeat o
.repeat +~/runs/{run}/repeat o
actions.look +~/actions/{action}/look o
runs.tries ~/runs/{run}/tries
.try_now +~/runs/{run}/tries/now oa
.stop_tries +~/runs/{run}/tries/stop oa
troubles.list ~/troubles boua
.note +~/troubles/{trouble}/note o
stops.list ~/stops
.set +~/stops o
.lift !~/stops/{stop} o
help_doors.list ~/help-doors au
.looks ~/help-doors/{door}/looks au
.open +~/help-doors/{door}/open a
.close +~/help-doors/{door}/close a
recovery.get ~/recovery
.open +~/recovery/open o
organization_rules.get ~/organization-rules bpoua
.take +~/organization-rules/versions a application/json
.choose =~/organization-rules/from-studio a
evidence.get ~/evidence au
.exceptions ~/evidence/exceptions au
.changes ~/evidence/changes au
.files ~/evidence/files au
person_requests.list ~/person-requests ou
.add +~/person-requests o
.days ~/person-request-days ou
.get ~/person-requests/{request} ou
.finds ~/person-requests/{request}/finds ou
.prove +~/person-requests/{request}/proof o
.look +~/person-requests/{request}/look o
.decide +~/person-requests/{request}/decisions o
.place =~/person-requests/{request}/places o
.longer +~/person-requests/{request}/longer o
.answer +~/person-requests/{request}/answer o
.copy ~/person-requests/{request}/copy o
studio.page ~/studio bpoua
.connect +~/studio/connection a
.leave +~/studio/connection/end a
.ask_key +~/studio/keys a
.agree_key +~/studio/keys/requests/{request}/agree a
.refuse_key +~/studio/keys/requests/{request}/refuse a
.end_key +~/studio/keys/{key}/end a
.releases ~/studio/releases bpoua
.install +~/studio/releases/{digest}/install o
sources.list_changes ~/source-changes
.get_changes ~/source-changes/{package}/{kind}/{entry}
.confirm +~/source-changes/{package}/{kind}/{entry}/confirm
.list_not_right ~/answers-not-right
.end_not_right +~/answers-not-right/{package}/{kind}/{entry}/seen
pages.list ~/pages
.approve =~/pages
.withdraw !~/pages
.find +~/pages/find
.read ~/pages/text
.answers ~/pages/answers
knowledge_bases.list ~/knowledge-bases
.make +~/knowledge-bases ab
.get ~/knowledge-bases/{base}
.set %~/knowledge-bases/{base}
.delete !~/knowledge-bases/{base}
.choices ~/knowledge-base-choices
.documents ~/knowledge-bases/{base}/documents
.put_document =~/knowledge-bases/{base}/documents * application/octet-stream
.document ~/knowledge-bases/{base}/document
.erase !~/knowledge-bases/{base}/document
.document_file ~/knowledge-bases/{base}/document/file
.set_readers =~/knowledge-bases/{base}/document/readers
.begin_file +~/knowledge-bases/{base}/files * application/octet-stream
.go_on_with_file %~/knowledge-bases/{base}/files/{file} * application/octet-stream
.drop_file !~/knowledge-bases/{base}/files/{file}
.change +~/knowledge-bases/{base}/changes
.changes ~/knowledge-bases/{base}/changes
.get_change ~/knowledge-bases/{base}/changes/{change}
.unreadable ~/knowledge-bases/{base}/unreadable
.forget_unreadable !~/knowledge-bases/{base}/unreadable
.versions ~/knowledge-bases/{base}/versions
.compare ~/knowledge-bases/{base}/compare
.approve +~/knowledge-bases/{base}/approve
.refuse +~/knowledge-bases/{base}/refuse
.withdraw +~/knowledge-bases/{base}/withdraw
.back +~/knowledge-bases/{base}/back
.settings ~/knowledge-bases/{base}/settings
.set_settings %~/knowledge-bases/{base}/settings
.read_again +~/knowledge-bases/{base}/settings/rebuild
.stop_rebuild !~/knowledge-bases/{base}/settings/rebuild
.search +~/knowledge-bases/{base}/search
.scans ~/knowledge-bases/{base}/scans
.document_place ~/knowledge-bases/{base}/document/place
.index ~/knowledge-bases/{base}/index a
.save_index =~/knowledge-bases/{base}/index a
.test_index +~/knowledge-bases/{base}/index/test a
.list_indexes +~/knowledge-bases/{base}/index/there a
.take_index_away +~/knowledge-bases/{base}/index/take-away a
knowledge_facts.graph ~/knowledge-bases/{base}/graph a
.save_graph =~/knowledge-bases/{base}/graph a
.test_graph +~/knowledge-bases/{base}/graph/test a
.look_at_graph +~/knowledge-bases/{base}/graph/there a
.take_graph_away +~/knowledge-bases/{base}/graph/take-away a
.differences ~/knowledge-bases/{base}/graph/differences
.settle_differences +~/knowledge-bases/{base}/graph/differences/decisions
knowledge_groups.list ~/knowledge-groups
.search +~/knowledge-groups/search
.choosing ~/knowledge-groups/choosing
.set_choosing =~/knowledge-groups/choosing a
.measured ~/knowledge-groups/measured
.measure +~/knowledge-groups/measurements
.measurement ~/knowledge-groups/measurements/{id}
.stop_measuring +~/knowledge-groups/measurements/{id}/stop
knowledge_bases.questions ~/knowledge-bases/{base}/questions
.add_question +~/knowledge-bases/{base}/questions
.mark_part =~/knowledge-bases/{base}/questions/mark
.set_question %~/knowledge-bases/{base}/questions/{question}
.remove_questions +~/knowledge-bases/{base}/questions/remove
.bring_questions +~/knowledge-bases/{base}/questions/file * text/csv
.questions_file ~/knowledge-bases/{base}/questions/file
.draft_questions +~/knowledge-bases/{base}/questions/drafting
.stop_drafting !~/knowledge-bases/{base}/questions/drafting
.measured ~/knowledge-bases/{base}/measured
.compare_settings =~/knowledge-bases/{base}/measured/compared
.compare_no_more !~/knowledge-bases/{base}/measured/compared/{key}
.measurements ~/knowledge-bases/{base}/measurements
.measure +~/knowledge-bases/{base}/measurements
.measurement ~/knowledge-bases/{base}/measurements/{number}
.stop_measuring +~/knowledge-bases/{base}/measurements/{number}/stop
.measurement_file ~/knowledge-bases/{base}/measurements/{number}/file
.people ~/knowledge-bases/{base}/people
.search_of_run ~/runs/{run}/searches/{receipt}
knowledge_facts.view ~/knowledge-bases/{base}/facts
.set_kinds =~/knowledge-bases/{base}/facts/kinds
.read +~/knowledge-bases/{base}/facts/readings
.change_reading +~/knowledge-bases/{base}/facts/readings/{number}
.waiting ~/knowledge-bases/{base}/facts/waiting
.of_document ~/knowledge-bases/{base}/facts/documents/{document}
.decide +~/knowledge-bases/{base}/facts/decisions
.things ~/knowledge-bases/{base}/facts/things
.around ~/knowledge-bases/{base}/facts/things/{thing}
.pairs ~/knowledge-bases/{base}/facts/pairs
.decide_pair +~/knowledge-bases/{base}/facts/pairs/decisions
.ask +~/knowledge-bases/{base}/facts/questions
.whole ~/knowledge-bases/{base}/facts/whole
.whole_things ~/knowledge-bases/{base}/facts/whole/things
.whole_facts ~/knowledge-bases/{base}/facts/whole/facts
.whole_looks ~/knowledge-bases/{base}/facts/whole/looks
.whole_way ~/knowledge-bases/{base}/facts/whole/way
.whole_file ~/knowledge-bases/{base}/facts/whole/file
knowledge_bases.sources ~/knowledge-bases/{base}/sources
.add_source +~/knowledge-bases/{base}/sources
.source_places ~/knowledge-bases/{base}/source-places a
.try_page +~/knowledge-bases/{base}/try-page
.source ~/knowledge-bases/{base}/sources/{source}
.set_source %~/knowledge-bases/{base}/sources/{source}
.delete_source !~/knowledge-bases/{base}/sources/{source}
.read_source +~/knowledge-bases/{base}/sources/{source}/read
.pause_source +~/knowledge-bases/{base}/sources/{source}/pause
.resume_source +~/knowledge-bases/{base}/sources/{source}/resume
.source_pages ~/knowledge-bases/{base}/sources/{source}/pages
.take_page_again +~/knowledge-bases/{base}/sources/{source}/take-again
.source_readings ~/knowledge-bases/{base}/sources/{source}/readings
.source_news ~/knowledge-bases/{base}/sources/{source}/news
.ask_for_notices +~/knowledge-bases/{base}/sources/{source}/notices
notices.sharepoint +/api/v1/notices/sharepoint - application/json
.drive +/api/v1/notices/drive - application/json
memory.list ~/memory ou
.entries ~/memory-list ou
.kinds ~/memory-kinds ou
.find ~/memory-found ou
.get ~/memory/{memory} ou
.correct =~/memory/{memory}/entries/{number} o
.set_entry =~/memory/{memory}/entries/{number}/kind o
.delete_entry +~/memory/{memory}/entries/{number}/delete o
.delete +~/memory/{memory}/delete o
.delete_subject +~/memory/{memory}/delete-subject o
.hold +~/memory/{memory}/hold o
.end_hold +~/memory/{memory}/hold/end o
.growth ~/memory-growth ou
.unused ~/memory-unused ou
.delete_unused +~/memory-unused/delete o
my_memory.areas /api/v1/my-memory -
.list ~/my-memory -
.export ~/my-memory/export -
.correct =~/my-memory/{memory}/entries/{number} -
.delete_entry +~/my-memory/{memory}/entries/{number}/delete -
.delete +~/my-memory/delete -
.object =~/my-memory/objection -
.end_objection !~/my-memory/objection -
memory.activity ~/memory-activity ou
.calls ~/memory-calls ou
.agents ~/memory-try ou
.try +~/memory-try ou
.health ~/memory-health ou
.findings ~/memory-findings ou
.repair =~/memory-findings/{finding} o
.delete_found +~/memory-findings/delete o
.look +~/memory-health/look o
.old_kinds ~/memory-old-kinds ou
.give_old_kinds +~/memory-old-kinds o
memory_entries.put +~/memory-entries -
.list ~/memory-entries -
.find ~/memory-entries-found -
.get ~/memory-entries/{entry} -
.change =~/memory-entries/{entry} -
.delete !~/memory-entries/{entry} -
memory.proposals ~/memory-proposals ou
.answer_proposal +~/memory-proposals/{proposal} o
my_memory.refuse_proposal +~/my-memory/proposals/{proposal}/refuse -
memory.service ~/memory-service oua
.connect_service =~/memory-service/{service} a
.service_tools +~/memory-service/{service}/tools a
.try_service +~/memory-service/{service}/try a
.service_talks =~/memory-service/{service}/talks a
.give_service_key =~/memory-service-key a
.service_differences ~/memory-service-differences ou
.settle_differences +~/memory-service-differences/settle a
.give_up_service +~/memory-service-give-up a
kept.list ~/kept ou
.get ~/kept/{kept} ou
.correct =~/kept/{kept} o
.look +~/kept/{kept}/look ou
.delete_entry +~/kept/{kept}/entries/delete o
.delete +~/kept/{kept}/delete o
box.get ~/box aou
.set =~/box a
runs.program_again +~/runs/{run}/programs/{number}/again
settings.list ~/settings au
.changes ~/settings/changes au
.get_change ~/settings/changes/{number} au
.set =~/settings/{name} a
.back +~/settings/{name}/back a
.proposals ~/settings/proposals au
.approve +~/settings/proposals/{proposal}/approve a
.refuse +~/settings/proposals/{proposal}/refuse a
changes.overview ~/changes/overview au
.not_done ~/changes/not-done au
.looks ~/changes/looks au
.see +~/changes/looks/seen au
.unsee +~/changes/looks/unseen au
.seal ~/changes/seal au
.check_seal +~/changes/seal au
new_parts.list ~/new-parts au
.turn +~/new-parts a
.changes ~/new-parts/changes au
.stops ~/new-parts/{part}/stops au
.approve +~/new-parts/waiting/{proposal}/approve a
.refuse +~/new-parts/waiting/{proposal}/refuse a
models.list ~/models boua
.places_to_try ~/models/try boua
.catalogue ~/models/catalogue boua
.test +~/models/test oa
.run_tests +~/models/release-tests oa
.test_search +~/models/roles/{role}/test oa
.connection ~/models/connections/{connection} a
.save_connection =~/models/connections/{connection} a
.give_key =~/models/connections/{connection}/key a
.look_at_maker +~/models/look a
.look_again +~/models/connections/{connection}/look a
.try_model +~/models/try-unsaved a
checks.test +~/checks/{check}/test a
tools.list_changes ~/tool-changes
.get_change ~/tool-changes/{package}/{kind}/{entry}
.confirm_change +~/tool-changes/{package}/{kind}/{entry}/confirm
starts.list ~/starts
.form ~/starts/{start}/form
runs.start +~/workflows/{workflow}/runs
.start_with_files +~/workflows/{workflow}/runs/with-files * multipart/form-data
events.take +/api/v1/events/{address} - application/json
.take_of_connection +/api/v1/connection-events/{address} - application/json
.tell +~/events ob
.follow ~/events
schedules.list ~/schedules bpoua
.choices ~/schedules/choices a
.look +~/schedules/look a
.get ~/schedules/{schedule} bpoua
.history ~/schedules/{schedule}/starts bpoua
.pause +~/schedules/{schedule}/pause oa
.go_on +~/schedules/{schedule}/go-on oa
.start +~/schedules/{schedule}/start oa
.keep_call =~/schedules/calls/{name} a
.remove_call +~/schedules/calls/{name}/remove a
.try_call +~/schedules/calls/{name}/try a
files.list ~/files ou
.begin +~/files * application/octet-stream
.space ~/files-space oua
.delete +~/files/deletions o
holds.list ~/holds ou
.put +~/holds o
.end +~/holds/{hold}/end o
event_addresses.list ~/event-addresses bpoua
.choices ~/event-addresses/choices a
.look +~/event-addresses/look a
.get ~/event-addresses/{address} bpoua
.make_secret +~/event-addresses/{address}/secret a
.end_old_secrets +~/event-addresses/{address}/secret/end-old a
.send_example +~/event-addresses/{address}/example oa
.arrivals ~/event-addresses/{address}/arrivals bpoua
.arrival ~/event-addresses/{address}/arrivals/{arrival} bpoua
.take_again +~/event-addresses/{address}/arrivals/{arrival}/again oa
files.go_on %~/files/{file} * application/octet-stream
.drop !~/files/{file}
.get ~/files/{file}
.content ~/files/{file}/content
file_links.open /api/v1/file-links/{address}/{file} -
runs.files ~/runs/{run}/files
files.pages ~/files/{file}/pages
.page ~/files/{file}/pages/{page}
.page_picture ~/files/{file}/pages/{page}/picture
.table ~/files/{file}/table
.correct_word +~/files/{file}/pages/{page}/words/{word}
.correct_piece +~/files/{file}/pages/{page}/pieces/{piece}
.set_reading =~/files/{file}/reading
.read_page +~/files/{file}/pages/{page}/read
page_reading.get ~/page-reading boua
.try +~/page-reading/try a
.begin_test +~/page-reading/tests a
.stop_test +~/page-reading/tests/{test}/stop a
files.versions ~/files/{file}/versions
.lines ~/files/{file}/lines
.text ~/files/{file}/text
.shown ~/files/{file}/shown
.compare ~/files/{file}/compare
conversations.agents ~/chat-agents
.begin +~/conversations
.list ~/conversations -
.get ~/conversations/{conversation} -
.rename %~/conversations/{conversation} -
.delete !~/conversations/{conversation} -
.end +~/conversations/{conversation}/end -
.tool ~/conversations/{conversation}/tools/{tool} -
.messages ~/conversations/{conversation}/messages -
.send +~/conversations/{conversation}/messages -
.summary ~/conversations/{conversation}/summary -
.correct_summary =~/conversations/{conversation}/summary -
.events ~/conversations/{conversation}/events -
.stop +~/conversations/{conversation}/stop -
.again +~/conversations/{conversation}/again -
.export ~/conversations/{conversation}/export -
.all ~/all-conversations ou
.read ~/all-conversations/{conversation}/messages
.read_summary ~/all-conversations/{conversation}/summary
.sheets ~/conversations/{conversation}/sheets -
.sheet ~/conversations/{conversation}/sheets/{sheet} -
.sheet_shown ~/conversations/{conversation}/sheets/{sheet}/versions/{version}/shown -
.sheet_file ~/conversations/{conversation}/sheets/{sheet}/versions/{version}/file -
.change_sheet +~/conversations/{conversation}/sheets/{sheet}/versions -
.read_sheets ~/all-conversations/{conversation}/sheets
.read_sheet ~/all-conversations/{conversation}/sheets/{sheet}
.read_sheet_shown ~/all-conversations/{conversation}/sheets/{sheet}/versions/{version}/shown
.read_sheet_file ~/all-conversations/{conversation}/sheets/{sheet}/versions/{version}/file
work.get ~/work
my_tours.list ~/my-tours
.keep =~/my-tours/{tour}
runs.list ~/runs
.get ~/runs/{run}
.events ~/runs/{run}/events
.agents ~/runs/{run}/agents
.check ~/runs/{run}/check
.export ~/runs/{run}/export
.numbers ~/runs/numbers
.uses ~/runs/uses
.choices ~/runs/choices
.tag +~/runs/{run}/tags bpoua
run_views.list ~/run-views
.add +~/run-views
.change =~/run-views/{view}
.delete !~/run-views/{view}
run_look.get ~/run-look
.choose =~/run-look
runs.rows ~/runs/rows
run_files.list ~/run-files
.make +~/run-files
.get ~/run-files/{file}
.delete !~/run-files/{file}
.content ~/run-files/{file}/content
run_questions.list ~/run-questions
.ask +~/run-questions
.forget !~/run-questions
.stop +~/run-questions/{question}/stop
runs.picture ~/runs/{run}/picture
.step_input ~/runs/{run}/step-input
.times ~/runs/{run}/times
models.times ~/models/times boua
actions.get ~/actions/{action} ou
.undo +~/actions/{action}/undo o
runs.decision ~/runs/{run}/decision
.decision_page ~/runs/{run}/decision/page
inbox.list ~/inbox
.count ~/inbox/count
approvals.get ~/approvals/{approval}
.now ~/approvals/{approval}/now
.change ~/approvals/{approval}/change
.change_picture ~/approvals/{approval}/change/picture
.decide +~/approvals/{approval}/decide
.ask_back +~/approvals/{approval}/ask-back
.hand_over +~/approvals/{approval}/hand-over
.steps ~/approvals/{approval}/steps
.alike ~/approvals/{approval}/alike
.decide_together +~/approvals/decide-together
questions.get ~/questions/{question}
.answer +~/questions/{question}/answer
.add_file +~/questions/{question}/files * application/octet-stream
unknown_results.list ~/unknown-results ou
.get ~/unknown-results/{attempt} ou
.answer +~/unknown-results/{attempt}/answer o
.note +~/unknown-results/{attempt}/note o
outside_page.look +/api/v1/outside/{place}/{invitation}/look -
.code +/api/v1/outside/{place}/{invitation}/code -
.open +/api/v1/outside/{place}/{invitation}/open -
.get /api/v1/outside/{place}/{invitation} -
.answer +/api/v1/outside/{place}/{invitation}/answer -
.add_file +/api/v1/outside/{place}/{invitation}/files - application/octet-stream
.file /api/v1/outside/{place}/{invitation}/files/{file}/content -
outside_rules.get ~/outside aobu
.allow_domain =~/outside/domains/{domain} a
.forbid_domain +~/outside/domains/{domain}/forbid a
.allow_kinds =~/outside/kinds a
outside_people.renew +~/outside/people/{invitation}/renew
.take_back +~/outside/people/{invitation}/take-back
.add +~/outside/asked/{about}/{id}/people
.remind +~/outside/asked/{about}/{id}/remind
mail_designs.get ~/mail-designs aobu
.choose =~/mail-designs/choice a
.allow_front =~/mail-designs/fronts a
.forbid_front +~/mail-designs/fronts/forbid a
.take +~/mail-designs/versions a application/json
.remove +~/mail-designs/{design}/remove a
.shown ~/mail-designs/{design}/shown aobu
webhooks.list ~/webhooks aou
.add +~/webhooks a
.allow_host +~/webhooks/hosts a
.change =~/webhooks/{webhook} a
.switch +~/webhooks/{webhook}/switch a
.renew_secret +~/webhooks/{webhook}/secret a
.remove +~/webhooks/{webhook}/remove a
.test +~/webhooks/{webhook}/test ao
webhook_calls.list ~/webhook-calls aou
.send_again +~/webhook-calls/{call}/again ao
libraries.get ~/libraries
grpc.look ~/grpc aou
.file /api/v1/runtime.proto -
telemetry.content ~/telemetry/content oua
.show_content =~/telemetry/content a
.hide_content !~/telemetry/content a
worker.next +/api/v1/worker/next -
.alive +/api/v1/worker/calls/{ticket}/alive -
.result +/api/v1/worker/calls/{ticket}/result -
.file /api/v1/worker/calls/{ticket}/files/{file} -
.hand_over +/api/v1/worker/calls/{ticket}/files - application/octet-stream
workers.list ~/workers oaub
door.mcp +/api/v1/door/mcp -
ready_code.get ~/ready-code
ready_tool.workflow +~/workflows/{package}/{name}/mcp * application/json
.agent +~/agents/{package}/{name}/mcp * application/json
`)
