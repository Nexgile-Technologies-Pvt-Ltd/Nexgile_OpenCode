/**
 * The routes of the company map, whose ids begin with `companyMap`: a table of its own, because the web app loads it alone for the pages of the map and for a
 * question without a workspace (`createClient`'s `routesOf`). The schemas of every route take a browser nearly half a second. `routes.ts` holds these too.
 */
import { COMPANY_MAP_ROUTES } from './schemas/company-map.ts'
import { MAP_ASK_ROUTES, MAP_PLACE_ROUTES } from './schemas/company-map-ask.ts'
import { COMPANY_MAP_CHANGE_ROUTES } from './schemas/company-map-changes.ts'
import { MAP_DRAFT_ROUTES } from './schemas/company-map-draft-runs.ts'
import { COMPANY_MAP_FILE_ROUTES } from './schemas/company-map-files.ts'
import { COMPANY_MAP_HOME_ROUTES } from './schemas/company-map-home.ts'
import { COMPANY_MAP_GRAPH_ROUTES } from './schemas/company-map-graph.ts'
import { MAP_LEADS_ROUTES } from './schemas/company-map-leads.ts'
import { MAP_MATCH_ROUTES } from './schemas/company-map-matches.ts'
import { COMPANY_MAP_NUMBER_ROUTES } from './schemas/company-map-numbers.ts'
import { COMPANY_MAP_WATCHED_ROUTES } from './schemas/company-map-watched-numbers.ts'
import { MAP_QUALITY_ROUTES } from './schemas/company-map-quality.ts'
import { MAP_WRONG_ROUTES } from './schemas/company-map-wrong.ts'
import { COMPANY_MAP_TOUR_ROUTES } from './schemas/company-map-tours.ts'
import { COMPANY_MAP_VALUE_ROUTES, COMPANY_MAP_VERSION_ROUTES } from './schemas/company-map-versions.ts'
import { COMPANY_MAP_PAPER_CHANGE_ROUTES } from './schemas/company-map-paper-changes.ts'
import { COMPANY_MODEL_ROUTES } from './schemas/company-map-models.ts'
import { COMPANY_NOTE_ROUTES } from './schemas/company-map-notes.ts'
import { COMPANY_MAP_WORD_ROUTES } from './schemas/company-map-words.ts'

export const COMPANY_MAP_AREA_ROUTES = {
  ...COMPANY_MAP_ROUTES,
  ...COMPANY_MAP_GRAPH_ROUTES,
  ...MAP_ASK_ROUTES,
  ...MAP_PLACE_ROUTES,
  ...MAP_DRAFT_ROUTES,
  ...MAP_LEADS_ROUTES,
  ...MAP_MATCH_ROUTES,
  ...MAP_QUALITY_ROUTES,
  ...MAP_WRONG_ROUTES,
  ...COMPANY_MAP_FILE_ROUTES,
  ...COMPANY_MAP_HOME_ROUTES,
  ...COMPANY_MAP_NUMBER_ROUTES,
  ...COMPANY_MAP_WATCHED_ROUTES,
  ...COMPANY_MAP_VERSION_ROUTES,
  ...COMPANY_MAP_VALUE_ROUTES,
  ...COMPANY_MODEL_ROUTES,
  ...COMPANY_MAP_CHANGE_ROUTES,
  ...COMPANY_MAP_PAPER_CHANGE_ROUTES,
  ...COMPANY_NOTE_ROUTES,
  ...COMPANY_MAP_TOUR_ROUTES,
  ...COMPANY_MAP_WORD_ROUTES,
} as const
