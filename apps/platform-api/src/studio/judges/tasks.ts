/**
 * What a judge that is a program needs a package for (EVA-5). Pure, and in the process of the tests (../tests/tasks.ts). A draft can have files that nobody can read: they count as not there.
 */
import { checkPackage } from '@nexgile/agent-spec/check'
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { type LookedAt, type Looks, looksAtRun } from '@nexgile/agent-spec/judges'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { judgedTry, looksAtTry, type RunOfTry, type StudioLinkJudgedRuns } from '@nexgile/agent-spec/studio-link'
import type { Texts } from '../tests/tasks.ts'

/** One run on which a judge is tried, and what its program gets of it. */
export interface RowToJudge {
  title: string
  test: string | null
  tryId: string | null
  look: LookedAt
}
export interface RowsToJudge {
  rows: RowToJudge[]
  /** Runs of which a value came only as its beginning. */
  tooLong: number
}
export interface TryToJudge extends RunOfTry {
  id: string
}

export type JudgeTask =
  /** What this judge gets of the last tests. `tests`: the runs as a Runtime sent them. */
  | { task: 'judge_tests'; files: Texts; looks: Looks; runs: StudioLinkJudgedRuns['runs'] }
  /** What it gets of tries that are over, at most `most` of them. */
  | { task: 'judge_tries'; files: Texts; looks: Looks; tries: TryToJudge[]; most: number }
  /** What the check of the package says is wrong with these files. */
  | { task: 'judge_problems'; files: Texts; inFiles: string[] }

export type JudgeResultOf<T extends JudgeTask> = T extends { task: 'judge_problems' } ? Array<{ file: string; line: number | null; message: string }> : RowsToJudge

const TASKS: readonly string[] = ['judge_tests', 'judge_tries', 'judge_problems'] satisfies Array<JudgeTask['task']>
export const isJudgeTask = (task: { task: string }): task is JudgeTask => TASKS.includes(task.task)

export function runJudgeTask(task: JudgeTask, open: (files: Texts) => AgentPackage): RowsToJudge | JudgeResultOf<{ task: 'judge_problems'; files: Texts; inFiles: string[] }> {
  switch (task.task) {
    case 'judge_tests': {
      const pkg = open(task.files)
      const rows = task.runs.flatMap(({ test, title, run }): RowToJudge[] => {
        // a test that is gone, or that is another one now, still says what its run gave
        const about = (Object.hasOwn(pkg.tests, test) ? pkg.tests[test] : { id: test, title, input: {}, expect: {} }) as PackageTest
        return looksAtRun(task.looks, run, about, pkg).map((look) => ({ title, test, tryId: null, look }))
      })
      return { rows, tooLong: 0 }
    }
    case 'judge_tries': {
      const pkg = open(task.files)
      const rows: RowToJudge[] = []
      let tooLong = 0
      for (const { id, ...tried } of task.tries) {
        if (rows.length >= task.most) break
        const judged = judgedTry(pkg, tried)
        if ('run' in judged) rows.push({ title: titleOf(pkg, tried), test: null, tryId: id, look: looksAtTry(task.looks, judged.run, tried, pkg) })
        else if (judged.without === 'too_long') tooLong += 1
      }
      return { rows, tooLong }
    }
    case 'judge_problems': {
      const files = new Map(task.files.map(([path, content]) => [path, bytesOfWords(content)]))
      return checkPackage(files, { only: 'error', most: 10_000 }).findings.filter(({ severity, file }) => severity === 'error' && task.inFiles.includes(file)).map(({ file, line, message }) => ({ file, line: line ?? null, message }))
    }
  }
}

function titleOf(pkg: AgentPackage, { start }: Pick<RunOfTry, 'start'>): string {
  if ('agent' in start) return pkg.agents[start.agent]?.title ?? start.agent
  const id = 'workflow' in start ? start.workflow : start.step.workflow
  return pkg.workflows[id]?.title ?? id
}
