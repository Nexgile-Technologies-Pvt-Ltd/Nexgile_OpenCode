/** For each line of a table a run begins (#2215). docs/agents/start-lists.md is the page. */
export { AT_ONCE, type BegunList, IN_A_ROW, KEPT_MS, type NewStartListAsked, StartListDesk, type StartListDeskOptions, type TableAsked, type TableChecked, type WrongLine } from './desk.ts'
export { CELL_CODES, type CellCode, type FieldsProblem, type LineProblem, type TableField, type TakenFields, type TakenFrom } from './lines.ts'
export { openLine, openListKey } from './sealed.ts'
