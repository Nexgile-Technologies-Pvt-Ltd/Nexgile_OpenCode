/**
 * Limits and lists of names that other files of schemas need too. No schema stands here, and nothing is imported: whoever takes a number
 * from the file that it belongs to gets all schemas of that file and of those it imports, and a page of the web app waits for them
 * (PRF, #2286). Each file named here hands its own on, so everybody else imports them from there.
 */

// specs-releases.ts
export const RELEASE_LIMITS = {
  nameChars: 100,
  noteChars: 2000,
  reasonChars: 1000,
  /** Frozen releases a project keeps (a deleted one does not count). */
  frozenPerProject: 200,
  /** Planned ones beside them. */
  plannedPerProject: 200,
  /** Specs or features a scope names. */
  scopeIds: 500,
  repositories: 20,
  refChars: 255,
  /** Releases one person makes, and planned ones they freeze, in a minute. */
  freezesPerMinute: 10,
  /** Comparisons one person asks for, and exports they download, in a minute. */
  comparesPerMinute: 30,
  exportsPerMinute: 10,
  /** Entries of one answer of `specs.releases.states`. */
  statesPage: 1000,
  /** Documents and requirements a comparison lists (its counts are always the whole numbers). */
  comparedDocuments: 2000,
  comparedRequirements: 2000,
  /** Characters of a criterion a comparison shows. */
  comparedChars: 1000,
  pageMax: 100,
  /** The newest deleted ones that the list of releases names. */
  deletedListed: 50,
} as const
export const RELEASE_REF_TYPES = ['branch', 'tag', 'commit'] as const

// specs-tests.ts
/** Draft (new cases), Active (what a run picks), Deprecated (kept with its history, never in a new run). */
export const TEST_CASE_STATUSES = ['draft', 'active', 'deprecated'] as const
/**
 * A bug's status: Unresolved (new), Planned (a work item is linked), Declined (with a reason; never changed by itself)
 * or Resolved (by a person, or by itself once every live linked work item is Done).
 */
export const TEST_BUG_STATUSES = ['unresolved', 'planned', 'declined', 'resolved'] as const

// specs-feedback.ts
export const THEME_STATUSES = ['open', 'planned', 'shipped', 'archived'] as const

// specs-comments.ts
/** Limits of SPC-05 step 7. */
export const COMMENT_LIMITS = {
  /** Characters of one comment (as artifact comments, ART-40's `COMMENT_TEXT_MAX`). */
  bodyChars: 4000,
  commentsPerThread: 200,
  threadsPerDocument: 2000,
  /** Comments (new threads and replies) one person writes in a minute. */
  perMinute: 30,
  mentionsPerComment: 10,
  /** Days a comment can be edited by its author. */
  editDays: 7,
  /** Threads one list page holds (the Comments panel reads 500 at once). */
  pageMax: 500,
  quoteExact: 4000,
  quoteContext: 64,
  /** RVW-1: characters of the text an offer writes, and of the words on its button. */
  offerChars: 4000,
  offerLabelChars: 40,
  /** RVW-1: characters of the words quoted of the other place, and of the ID of a criterion, requirement or heading there. */
  otherQuoteChars: 1000,
  /** The key of a ticket that a comment names as its other place. */
  otherTicketChars: 255,
  otherAnchorChars: 200,
  /** RVW-2: characters of the reason why a finding is not a problem. */
  reasonChars: 200,
  /** RVW-1: documents with open findings one answer counts. */
  countedDocuments: 10_000,
  /** RVW-6: comments that the agent is asked about at once, and the places that one answer of it names. */
  asksAtOnce: 20,
  checkPlaces: 6,
} as const

// specs-design-map.ts
export const DESIGN_MAP_LIMITS = {
  boxes: 1000,
  arrows: 5000,
  /** Documents and places in the code of one box. */
  documents: 10,
  code: 20,
  /** Files and lines of one mark. */
  markPlaces: 10,
  /** Decisions, marks and designs of features, each. */
  entries: 1_000,
  levelChars: 200,
  /** What a person writes in the forms: a name, the one line of a box, and the words of an arrow. */
  nameChars: 80,
  lineChars: 160,
  wordChars: 80,
  /** A look at the code that is longer ago does not say that it still matches. */
  checkedDays: 30,
  /** Items that a box names; `workCount` counts all of them. */
  work: 5,
  /** Differences of one level. */
  differences: 500,
  /** What "Update from the code" suggests in one request; `more` says that there is more. */
  proposed: 40,
  fromCodePerMinute: 6,
  /** Build and start files that an answer names since they do not read. */
  broken: 20,
} as const

// specs-features.ts
/** The features of one spec, and a project's live feature documents (`@nexgile/spec-model/features`; a test keeps them equal). */
export const SPEC_FEATURE_LIMITS = { perSpec: 20, perProject: 1_000 } as const

// specs-knowledge.ts
export const KNOWLEDGE_NAME_MAX_CHARS = 255

// handoff.ts
/** A run's status: the first four are active (one per item at a time), the others final. */
export const CLOUD_RUN_STATUSES = ['queued', 'starting', 'running', 'needs_you', 'finished', 'failed', 'stopped', 'refused'] as const
export const CLOUD_RUN_ACTIVE_STATUSES = ['queued', 'starting', 'running', 'needs_you'] as const

// knowledge-connections.ts
/** The kinds whose tickets are read (`schemas/specs-trackers.ts`). `figma` holds designs (`schemas/specs-figma.ts`), the others documents. */
export const TRACKER_CONNECTION_KINDS = ['jira_cloud', 'jira_datacenter', 'azure_devops', 'github_issues', 'gitlab_issues', 'linear'] as const
/**
 * `ok`: the last check signed in and could read; `failing`: it could not (`lastErrorCode` says why); `expired`: the
 * credential's end date has passed; `paused`: a person paused it, and nothing is called.
 */
export const KNOWLEDGE_CONNECTION_STATES = ['ok', 'failing', 'expired', 'paused'] as const
/** A person's own sign-in at an MCP server, or where their meetings are: `ended`: they were signed in, and the system lets them in no more. */
export const SYSTEM_SIGN_IN_STATES = ['needed', 'done', 'ended'] as const
