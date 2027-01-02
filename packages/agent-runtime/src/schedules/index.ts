/** What an area says about its schedules: times, holidays, values (FLW-1, #2062). docs/agents/schedules.md is the page. What starts them is in `triggers`. */
export { type HolidayCalendar, holidayCalendars, holidayOn, holidaysOf, isHolidayPlace, nameOfPlace, type Words } from '@nexgile/agent-spec/holidays'
export { type AreaSchedule, type AreaSchedules, inputOfSchedule, isOwnSchedule, keyOfSchedule, MOST_CAUGHT_UP, MOST_SCHEDULES, placeOfSchedule, problemsOfKey, SCHEDULE_KEY, scheduleSchema, timesProblem } from './setting.ts'
export { TIME_VALUES, type TimeValue, valuesOfTime } from './time-values.ts'
export {
  CALL_METHODS, CALL_PACKAGE, CALL_TITLES, CALL_WORKFLOW, type CallMethod, callSchema, type CallTrouble, type CallWay, changes, inputOfCall, isCallId, isCallKey, LOOKED_AT_BYTES, type ScheduleCall, tellsAfter, troubleInWords, USUAL_FAILED, USUAL_KEY_HEADER, USUAL_WITHIN, wayOfCall, whyNoCall,
} from './call.ts'
