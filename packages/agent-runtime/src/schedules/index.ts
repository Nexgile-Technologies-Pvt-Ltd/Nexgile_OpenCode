/** What an area says about its schedules: times, holidays, values (FLW-1, #2062). docs/agents/schedules.md is the page. What starts them is in `triggers`. */
export { type HolidayCalendar, holidayCalendars, holidayOn, holidaysOf, isHolidayPlace, nameOfPlace, type Words } from './holidays.ts'
export { type AreaSchedule, type AreaSchedules, inputOfSchedule, isOwnSchedule, keyOfSchedule, MOST_CAUGHT_UP, MOST_SCHEDULES, placeOfSchedule, problemsOfKey, SCHEDULE_KEY, scheduleSchema, TIME_VALUES, timesProblem, type TimeValue, valuesOfTime } from './setting.ts'
