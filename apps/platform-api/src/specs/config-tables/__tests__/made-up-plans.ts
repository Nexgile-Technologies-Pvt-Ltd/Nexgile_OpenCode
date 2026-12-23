/**
 * Made-up exports of schedulers (DBR-6), written after what their documentation says of the elements and fields. The night of 60
 * jobs (`packages/spec-model/src/__tests__/night-batch.ts`) in the three ways that hold a whole plan, and a crontab and tasks of
 * Windows with what is hard in them. No line is of a real installation.
 */
import { listCell } from '@nexgile/spec-model/job-plan'
import { NIGHT, type NightJob } from '../../../../../../packages/spec-model/src/__tests__/night-batch.ts'

const quote = (cell: string) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)

/** A row for each job, as a person writes it down. */
export const planCsv = (jobs: readonly NightJob[] = NIGHT): string =>
  [
    'Job,Starts at or after,Waits for,Files,Calendar,Usual duration (min),Latest end,Owner,Program,Folder,Remarks',
    ...jobs.map((j) => [j.name, listCell(j.starts), listCell(j.waitsForJobs), listCell(j.waitsForFiles), j.calendar, j.minutes === null ? '' : String(j.minutes), j.latestEnd ?? '', j.owner, j.runs, j.group, j.remarks].map(quote).join(',')),
  ].join('\n')

const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
const attributes = (of: Record<string, string | null>) => Object.entries(of).flatMap(([name, value]) => (value === null ? [] : [` ${name}="${xml(value)}"`])).join('')

/** As `ctm exportdeftable` writes folders: jobs know each other by conditions, and each deletes the ones it waited for. */
export function planControlMXml(jobs: readonly NightJob[] = NIGHT): string {
  const ended = (name: string) => `${name}-ENDED-OK`
  const folders = [...Map.groupBy(jobs, (j) => j.group)]
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<!--Exported at 22-12-2026 10:00:00-->',
    '<DEFTABLE xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="Folder.xsd">',
    ...folders.flatMap(([folder, own]) => [
      `  <FOLDER DATACENTER="ctm" VERSION="919" PLATFORM="UNIX" FOLDER_NAME="${folder}" FOLDER_ORDER_METHOD="SYSTEM" TYPE="1" USED_BY_CODE="0">`,
      ...own.flatMap((j, i) => [
        `    <JOB${attributes({
          JOBISN: String(i + 1), APPLICATION: folder, SUB_APPLICATION: 'NIGHT', JOBNAME: j.name, MEMNAME: j.runs === '-' ? null : j.runs, DESCRIPTION: j.remarks || null, CREATED_BY: 'jdoe', RUN_AS: 'batchusr', CRITICAL: '0',
          TASKTYPE: j.runs === '-' ? 'Dummy' : 'Job', CYCLIC: '0', INTERVAL: '00001M', TIMEFROM: j.starts[0]?.replace(':', '') ?? null, TIMETO: null, DAYSCAL: 'WORKDAYS', DAYS_AND_OR: 'O',
          JAN: '1', FEB: '1', MAR: '1', APR: '1', MAY: '1', JUN: '1', JUL: '1', AUG: '1', SEP: '1', OCT: '1', NOV: '1', DEC: '1', DUE_OUT: j.latestEnd?.replace(':', '') ?? null,
        })}>`,
        '      <VARIABLE NAME="%%PASSWORD" VALUE="hunter2" />',
        ...j.waitsForJobs.map((name) => `      <INCOND NAME="${ended(name)}" ODATE="ODAT" AND_OR="A" />`),
        ...j.waitsForFiles.map((name) => `      <INCOND NAME="FILE-${name}" ODATE="ODAT" AND_OR="A" />`),
        `      <OUTCOND NAME="${ended(j.name)}" ODATE="ODAT" SIGN="+" />`,
        ...j.waitsForJobs.map((name) => `      <OUTCOND NAME="${ended(name)}" ODATE="ODAT" SIGN="-" />`),
        '    </JOB>',
      ]),
      '  </FOLDER>',
    ]),
    '</DEFTABLE>',
  ].join('\n')
}

/** As the Automation API has folders: jobs by their names, events between them. */
export function planControlMJson(jobs: readonly NightJob[] = NIGHT): string {
  const events = (names: readonly string[]) => names.map((name) => ({ Event: `${name}-OK` }))
  return JSON.stringify(
    Object.fromEntries(
      [...Map.groupBy(jobs, (j) => j.group)].map(([folder, own]) => [
        folder,
        {
          Type: 'Folder', ControlmServer: 'ctm', SiteStandard: '', RunAs: 'batchusr',
          ...Object.fromEntries(
            own.map((j) => [
              j.name,
              {
                Type: j.runs === '-' ? 'Job:Dummy' : 'Job:Command',
                ...(j.runs === '-' ? {} : { Command: `/opt/batch/${j.runs} --password=hunter2` }),
                RunAs: 'batchusr',
                ...(j.remarks ? { Description: j.remarks } : {}),
                When: { WeekDays: ['MON', 'TUE', 'WED', 'THU', 'FRI'], ...(j.starts[0] ? { FromTime: j.starts[0].replace(':', '') } : {}) },
                ...(j.waitsForJobs.length > 0 ? { eventsToWaitFor: { Type: 'WaitForEvents', Events: events(j.waitsForJobs) } } : {}),
                eventsToAdd: { Type: 'AddEvents', Events: events([j.name]) },
                eventsToDelete: { Type: 'DeleteEvents', Events: events(j.waitsForJobs) },
                ...(j.latestEnd ? { tooLate: { Type: 'Notify:DoesNotEnd', By: j.latestEnd.replace(':', ''), Message: 'Too late' } } : {}),
              },
            ]),
          ),
        },
      ]),
    ),
    null,
    1,
  )
}

export const CRONTAB = `# m h  dom mon dow   command
SHELL=/bin/bash
MAILTO="someone@night.test"
DB_PASSWORD=hunter2

# Nightly export of orders
0 22 * * 1-5 cd /opt/batch && ./export_orders.sh --password=hunter2 > /var/log/export.log 2>&1
30 1,13 * * * /usr/bin/flock -n /tmp/load.lock /usr/bin/python3 /opt/batch/load_orders.py --key hunter2
*/15 * * * * /opt/batch/heartbeat
5 8-18 * * mon-fri PGPASSWORD=hunter2 /opt/batch/sync.pl
0 6 1,15 * * bash -lc 'source ~/.env; /opt/batch/invoices.rb hunter2'
15 3 1 1,7 0 /opt/batch/archive.sh
@daily /opt/batch/cleanup.sh
@reboot nohup /opt/batch/agent &
# 0 4 * * * /opt/batch/old_job.sh
0 5 * * * /opt/batch/heartbeat
99 5 * * * /opt/batch/wrong_time.sh
0 7 * * * echo "today is $(date +\\%F)" | mail -s hunter2 someone@night.test
`

/** `schtasks /query /xml`: each task with a declaration and its path in a comment. */
export const WINDOWS_TASKS = `<?xml version="1.0" encoding="UTF-16"?>
<!-- \\Payroll\\Extract -->
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Date>2026-01-01T10:00:00</Date>
    <Author>NIGHT\\jdoe</Author>
    <Description>Gets the times of all people</Description>
    <URI>\\Payroll\\Extract</URI>
  </RegistrationInfo>
  <Triggers>
    <CalendarTrigger>
      <StartBoundary>2026-01-01T22:00:00</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByWeek>
        <DaysOfWeek><Monday /><Tuesday /><Wednesday /><Thursday /><Friday /></DaysOfWeek>
        <WeeksInterval>1</WeeksInterval>
      </ScheduleByWeek>
    </CalendarTrigger>
  </Triggers>
  <Principals><Principal id="Author"><UserId>S-1-5-21-1</UserId></Principal></Principals>
  <Actions Context="Author">
    <Exec><Command>"C:\\Batch Files\\extract.cmd"</Command><Arguments>/password:hunter2</Arguments></Exec>
  </Actions>
</Task>

<?xml version="1.0" encoding="UTF-16"?>
<!-- \\Payroll\\Calculate -->
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><URI>\\Payroll\\Calculate</URI></RegistrationInfo>
  <Triggers>
    <EventTrigger>
      <Enabled>true</Enabled>
      <Subscription>&lt;QueryList&gt;&lt;Query Id="0" Path="Microsoft-Windows-TaskScheduler/Operational"&gt;&lt;Select Path="Microsoft-Windows-TaskScheduler/Operational"&gt;*[EventData[@Name='TaskSuccessEvent'][Data[@Name='TaskName']='\\Payroll\\Extract']]&lt;/Select&gt;&lt;/Query&gt;&lt;/QueryList&gt;</Subscription>
    </EventTrigger>
  </Triggers>
  <Actions Context="Author">
    <Exec><Command>powershell.exe</Command><Arguments>-NoProfile -ExecutionPolicy Bypass -File "C:\\Batch Files\\calculate.ps1" -Key hunter2</Arguments></Exec>
    <Exec><Command>C:\\Batch Files\\log.cmd</Command></Exec>
  </Actions>
</Task>

<?xml version="1.0" encoding="UTF-16"?>
<!-- \\Stock\\Extract -->
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Settings><Enabled>false</Enabled></Settings>
  <Triggers>
    <CalendarTrigger>
      <Repetition><Interval>PT15M</Interval><Duration>P1D</Duration></Repetition>
      <StartBoundary>2026-01-01T03:30:00Z</StartBoundary>
      <ScheduleByDay><DaysInterval>2</DaysInterval></ScheduleByDay>
    </CalendarTrigger>
    <CalendarTrigger>
      <StartBoundary>2026-01-01T05:00:00</StartBoundary>
      <Enabled>false</Enabled>
      <ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay>
    </CalendarTrigger>
    <BootTrigger />
  </Triggers>
  <Actions><Exec><Command>cmd.exe</Command><Arguments>/c C:\\stock\\extract.bat</Arguments></Exec></Actions>
</Task>

<?xml version="1.0" encoding="UTF-16"?>
<!-- \\MonthEnd -->
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Triggers>
    <CalendarTrigger>
      <StartBoundary>2026-01-01T01:00:00</StartBoundary>
      <ScheduleByMonth><DaysOfMonth><Day>1</Day><Day>Last</Day></DaysOfMonth><Months><March /><June /><September /><December /></Months></ScheduleByMonth>
    </CalendarTrigger>
  </Triggers>
  <Actions><Exec><Command>%BATCH%\\month_end.exe</Command></Exec></Actions>
</Task>
`
