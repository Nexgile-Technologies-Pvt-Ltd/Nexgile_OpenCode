/**
 * What is in the things that go for good, as far as somebody put it there: `components/last-look.tsx` compares it with what is stored
 * before it deletes. Not what a clock counts on, nor what follows from other documents.
 */
import type {
  AiTestSetDetail,
  ChangeRequest,
  CodeImport,
  CutoverPlan,
  CutoverStep,
  DemandList,
  DrawingDetail,
  LostProgram,
  OldSpecPlan,
  ParityPlan,
  Places,
  PlatformUpgrade,
  ProductMerge,
  ProgrammeReleaseView,
  ProgrammeWeek,
  QuestionSetSummary,
  StandardsFile,
  TestDataSet,
  TestRun,
  WorkItemDetail,
} from '@nexgile/platform-client'

export const PARTS = [
  'demands', 'answers', 'decisions', 'projects', 'states', 'steps', 'runs', 'screens', 'tries', 'pictures', 'notes', 'versions', 'cases', 'results',
  'rows', 'questions', 'comments', 'files', 'links', 'rules', 'exceptions',
] as const
export type Part = (typeof PARTS)[number]

export interface Inside {
  /** How many of each; one that is not known yet is left out, and is not compared. */
  parts: Partial<Record<Part, number>>
  /** Moves on with each change that no number shows: a version, or what was said, in letters. */
  version?: string | number | null
}

/** The parts of which there are more or fewer now: none when only something else changed, null when nothing did. */
export function otherwise(before: Inside, now: Inside): readonly Part[] | null {
  const parts = PARTS.filter((part) => before.parts[part] !== undefined && now.parts[part] !== undefined && before.parts[part] !== now.parts[part])
  return parts.length > 0 || (before.version ?? null) !== (now.version ?? null) ? parts : null
}

const letters = (...all: unknown[]) => JSON.stringify(all)

export function insideDemandList({ counts: c, revision }: Pick<DemandList, 'counts' | 'revision'>): Inside {
  return { parts: { demands: c.listed, answers: c.listed - c.open, links: c.linked }, version: letters(revision, c.met, c.partly_met, c.refused, c.not_a_demand) }
}

/** A drop that waits for a second person, and what was decided before the rule changed, are decisions too: with their reasons they go as well. */
export function insideParityPlan({ name, features: f, rules: r, agent }: Pick<ParityPlan, 'name' | 'features' | 'rules' | 'agent'>): Inside {
  const decided = [f, r].map((c) => [c.kept, c.changed, c.dropped, c.waiting, c.lookAgain])
  return { parts: { decisions: decided.flat().reduce((n, c) => n + c, 0) }, version: letters(name, decided, agent.looked) }
}

export function insideMerge({ version, counts: c }: Pick<ProductMerge, 'version' | 'counts'>): Inside {
  return { parts: { decisions: c.a + c.b + c.c + c.new + c.drop }, version: letters(version, c.rows, c.a, c.b, c.c, c.new, c.drop, c.made, c.proposed) }
}

export const insideOldSpecs = (plan: Pick<OldSpecPlan, 'runs' | 'state' | 'startedAt'>): Inside => ({ parts: { runs: plan.runs }, version: letters(plan.state, plan.startedAt) })

/** That a component needs nothing is only ever said by a person; what else the numbers say comes from the comparison, which ends by itself. */
export const insideUpgrade = ({ name, plannedOn, notes, counts }: Pick<PlatformUpgrade, 'name' | 'plannedOn' | 'notes' | 'counts'>): Inside => ({
  parts: { files: notes.length, ...(counts ? { decisions: counts.nothingToDo } : {}) },
  version: letters(name, plannedOn),
})

export const insideCutover = (plan: Pick<CutoverPlan, 'steps' | 'runs' | 'version'>): Inside => ({ parts: { steps: plan.steps.length, runs: plan.runs.length }, version: plan.version })
export const insideStep = (step: Pick<CutoverStep, 'version'>): Inside => ({ parts: {}, version: step.version })

export const insideDrawing = (drawing: Pick<DrawingDetail, 'versions' | 'comments' | 'updatedAt'>): Inside => ({
  parts: { versions: drawing.versions.length, comments: drawing.comments.length },
  version: drawing.updatedAt,
})

export const insideAiTestSet = (set: Pick<AiTestSetDetail, 'groups' | 'resultCount' | 'version'>): Inside => ({
  parts: { cases: set.groups.reduce((n, g) => n + g.cases, 0), results: set.resultCount },
  version: set.version,
})

/** An uploaded code or database: the sendings are the people's, the rest follows from them. */
export const insideImport = ({ latest }: Pick<CodeImport, 'latest'>): Inside => ({ parts: { versions: latest?.number ?? 0 } })

export function insideLostProgram({ version, screens, notes }: Pick<LostProgram, 'version' | 'screens' | 'notes'>): Inside {
  const many = (of: (s: LostProgram['screens'][number]) => number) => screens.reduce((n, s) => n + of(s), 0)
  return { parts: { screens: screens.length, tries: many((s) => s.tries.length), pictures: many((s) => s.pictures.length), notes: notes.length }, version: letters(version, screens.map((s) => [s.id, s.version])) }
}
export const insideLostScreen = (screen: Pick<LostProgram['screens'][number], 'version' | 'tries' | 'pictures'>): Inside => ({
  parts: { tries: screen.tries.length, pictures: screen.pictures.length },
  version: screen.version,
})

export const insideTestData = (set: Pick<TestDataSet, 'rows' | 'cases' | 'version'>): Inside => ({ parts: { rows: set.rows, cases: set.cases }, version: set.version })

export const insideWorkItem = ({ item, comments, files }: { item: Pick<WorkItemDetail, 'links' | 'version'>; comments?: number | undefined; files?: number | undefined }): Inside => ({
  parts: { links: item.links.length, ...(comments === undefined ? {} : { comments }), ...(files === undefined ? {} : { files }) },
  version: item.version,
})

export const insideTestRun = ({ counts, version }: Pick<TestRun, 'counts' | 'version'>): Inside => ({ parts: { cases: counts.total, results: counts.total - counts.untested }, version: letters(version, counts) })

export const insideQuestionSet = (set: Pick<QuestionSetSummary, 'questions' | 'updatedAt'>): Inside => ({ parts: { questions: set.questions }, version: set.updatedAt })

export const insideChangeRequest = (request: Pick<ChangeRequest, 'version'>): Inside => ({ parts: {}, version: request.version })

export const insideProgrammeRelease = ({ release, projects }: Pick<ProgrammeReleaseView, 'release' | 'projects'>): Inside => ({
  parts: { projects: projects.filter((p) => p.release !== null).length },
  version: letters(release.version, projects.filter((p) => p.leftOut).length),
})
export const insideWeek = (week: Pick<ProgrammeWeek, 'version'>): Inside => ({ parts: {}, version: week.version })

/** The states that the features have in one place. */
export function insidePlace({ places, features }: Pick<Places, 'places' | 'features'>, id: string): Inside {
  const n = places.findIndex((p) => p.id === id)
  const said = features.flatMap((f) => f.states.filter((s) => s.places.includes(n)).map((s) => [f.id, s.state, s.since]))
  return { parts: { states: new Set(said.map(([feature]) => feature)).size }, version: letters(places[n]?.name, said) }
}

export const insideStandardsFile = ({ rules, owner }: Pick<StandardsFile, 'rules' | 'owner'>): Inside => ({
  parts: { rules: rules.length, exceptions: rules.reduce((n, r) => n + r.exceptions, 0) },
  // changedAt is the day of a rule's words only; the rest is what a person set for it.
  version: letters(owner, rules.map((r) => [r.id, r.changedAt, r.level, r.kinds, r.owner, r.ownOwner])),
})
