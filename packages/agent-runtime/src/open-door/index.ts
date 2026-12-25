/** The open door (ADK-7): agents of other kits use the reads and actions of an area through the gateway. See docs/agents/open-door.md. */
export { isCaseId, MOST_CASE_ID, OpenDoor, requestKeysOf, toolsForPerson } from './door.ts'
export type { DoorAnswer, DoorParts, DoorRelease, DoorRun, DoorRuns, DoorTool, OutsideAgent, WaitingRequest } from './door.ts'
export { APPROVAL_TOOL, CASE_HEADER, CLOSE_TOOL, createDoorHandler, MOST_BODY_BYTES } from './mcp.ts'
export type { DoorHandler, DoorHandlerOptions } from './mcp.ts'
export { createStoredDoor, MOST_SEEN } from './stored.ts'
export type { StoredDoor, StoredDoorOptions } from './stored.ts'
