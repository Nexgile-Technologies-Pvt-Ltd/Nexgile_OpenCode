import { describe, expect, test } from 'bun:test'
import { CheckedJobs, CONFIG_TABLE_LIMITS as L } from '@nexgile/platform-client'
import { JOB_COLUMNS, plannedJobs, planOf, type JobColumn, type PlannedJob } from '@nexgile/spec-model/job-plan'
import { NIGHT, nightWith, plannedNight } from '../../../../../../packages/spec-model/src/__tests__/night-batch.ts'
import { ConfigTableRefused } from '../file.ts'
import { cronTimes, programOf } from '../jobs-cron.ts'
import { durationOf, readJobFile, timeOf, type JobFileOptions } from '../jobs-file.ts'
import { xlsx } from './made-up-tables.ts'
import { CRONTAB, planControlMJson, planControlMXml, planCsv, WINDOWS_TASKS } from './made-up-plans.ts'

const bytesOf = (text: string) => new TextEncoder().encode(text)
const read = (text: string, options: Partial<JobFileOptions> = {}) => readJobFile(bytesOf(text), { fileName: 'plan.txt', ...options })
const jobsOf = (text: string, options: Partial<JobFileOptions> = {}): PlannedJob[] => {
  const { table, facts } = read(text, options)
  expect(CheckedJobs.safeParse(facts).error).toBeUndefined()
  return plannedJobs(table.columns, table.rows.map((row) => row.cells))
}
const refusal = (text: string, options: Partial<JobFileOptions> = {}) => {
  try {
    read(text, options)
  } catch (err) {
    if (err instanceof ConfigTableRefused) return [err.reason, err.at]
    throw err
  }
  return null
}
const by = (jobs: readonly PlannedJob[], name: string) => jobs.find((j) => j.name === name)!
/** What tells the order: the same whatever file it came from. */
const order = (jobs: readonly PlannedJob[]) => jobs.map((j) => [j.name, j.starts, [...j.waitsForJobs].sort(), j.latestEnd]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))

describe('a plan as a table', () => {
  test('60 jobs of a CSV file are the 60 jobs of the plan', () => {
    const { facts, table } = read(planCsv())
    expect(plannedJobs(table.columns, table.rows.map((row) => row.cells))).toEqual(plannedNight())
    expect(facts).toEqual({ format: 'table', jobs: 60, waits: NIGHT.reduce((n, j) => n + j.waitsForJobs.length + j.waitsForFiles.length, 0), chains: 4, withDuration: 58, withLatestEnd: 6, circles: [], circlesTotal: 0, unknownWaits: 0, fills: false, kept: [], unknownJobs: 0, unknownNames: [], unread: [], unreadTotal: 0, passedOver: [], passedOverTotal: 0 })
  })

  test('JSON as a list, and jobs by their names, are the same', () => {
    const list = plannedNight().map((j) => ({ job: j.name, startsAt: j.starts, waitsFor: j.waitsForJobs, files: j.waitsForFiles, calendar: j.calendar, duration: j.minutes, latestEnd: j.latestEnd, team: j.owner, program: j.runs, folder: j.group, remarks: j.remarks }))
    expect(jobsOf(JSON.stringify({ version: 1, jobs: list }))).toEqual(plannedNight())
    expect(jobsOf(JSON.stringify(Object.fromEntries(list.map(({ job, ...rest }) => [job, rest]))))).toEqual(plannedNight())
  })

  test('a row for each wait is one job, and two things said of one job are refused with their rows', () => {
    const jobs = jobsOf('job;depends on;duration (sec)\nLOAD;EXTRACT;90\nLOAD;CHECK;90\nEXTRACT;;30\nCHECK;-;\n')
    expect(jobs.map((j) => [j.name, j.waitsForJobs, j.minutes])).toEqual([['LOAD', ['EXTRACT', 'CHECK'], 1.5], ['EXTRACT', [], 0.5], ['CHECK', [], null]])
    expect(refusal('job,waits for,latest end\nA,B,06:00\nB,,\nA,C,07:00\n')).toEqual(['key_not_unique', { rows: [2, 4] }])
    expect(refusal('job,waits for,owner\nA,B,x\nA,C,y\n')).toEqual(['key_not_unique', { rows: [2, 3] }])
  })

  test.each(['Muss fertig sein um', 'Muss fertig sein bis', 'Frist', 'Heure limite', 'Doit finir avant'])('a deadline under the heading “%s” is read', (heading) => {
    expect(jobsOf(`Job;${heading}\nLADEN;6:00\n`)[0]).toMatchObject({ name: 'LADEN', latestEnd: '06:00' })
  })

  test('headings in German and French, and a cron line in the column of the start', () => {
    const [job] = jobsOf('Job;Startet um;Wartet auf;Wartet auf Dateien;Dauer;Spätestes Ende;Zuständig\nLADEN;22 Uhr;PRÜFEN|HOLEN;/in/a.csv;1 h 20 min;6:00;Lager\n')
    expect(job).toMatchObject({ name: 'LADEN', starts: ['22:00'], waitsForJobs: ['PRÜFEN', 'HOLEN'], waitsForFiles: ['/in/a.csv'], minutes: 80, latestEnd: '06:00', owner: 'Lager' })
    expect(jobsOf('job,début,attend,durée\nCHARGER,22h30,LIRE,45\n')[0]).toMatchObject({ starts: ['22:30'], waitsForJobs: ['LIRE'], minutes: 45 })
    for (const heading of ['Auftrag', 'Auftragsname', 'Aufgabe', 'Tâche', 'Nom du job']) expect([heading, jobsOf(`${heading};Wartet auf\nLADEN;HOLEN\nHOLEN;\n`).map((j) => j.name)]).toEqual([heading, ['LADEN', 'HOLEN']])
    expect(jobsOf('job,start\nA,30 2 * * 1-5\n')[0]).toMatchObject({ starts: ['02:30'], calendar: 'Mon-Fri' })
  })

  test('of a workbook the first sheet with jobs, or the one that is named', () => {
    const sheets = { Cover: [['Night batch', 'Plan'], ['Version', '7']], Plan: [['Job', 'Waits for'], ['LOAD', 'FETCH'], ['FETCH', '']], Old: [['Job', 'Waits for'], ['GONE', '']] }
    const names = (sheet?: string) => {
      const { table } = readJobFile(xlsx(sheets), { fileName: 'plan.xlsx', ...(sheet === undefined ? {} : { sheet }) })
      return [table.sheet, ...plannedJobs(table.columns, table.rows.map((row) => row.cells)).map((j) => j.name)]
    }
    expect(names()).toEqual(['Plan', 'LOAD', 'FETCH'])
    expect(names('Old')).toEqual(['Old', 'GONE'])
    expect(() => names('Cover')).toThrow(ConfigTableRefused)
    expect(() => readJobFile(xlsx({ Cover: sheets.Cover }), { fileName: 'plan.xlsx' })).toThrow(ConfigTableRefused)
  })

  test('a time or a duration that does not read is left out and counted, never guessed', () => {
    const { facts, table } = read('job,start,duration,latest end\nA,soon,5,\nB,22:00,a while,06:00\nC,25:00,5,morning\nD,7,5,\n')
    expect(plannedJobs(table.columns, table.rows.map((row) => row.cells)).map((j) => [j.starts, j.minutes, j.latestEnd])).toEqual([[[], 5, null], [['22:00'], null, '06:00'], [[], 5, null], [[], 5, null]])
    expect([facts.unread, facts.unreadTotal]).toEqual([[2, 3, 4, 5], 4])
  })

  test('a job that starts every five minutes says so, also beside a calendar of its own', () => {
    const { facts, table } = read('job,starts,days\nA,*/5 * * * *,daily\nB,*/5 8-17 * * *,working days\nC,0 22 * * 1-5,\nD,0 22 * * 1-5,not in August\nE,*/5 * * * *,\n')
    expect(plannedJobs(table.columns, table.rows.map((row) => row.cells)).map((j) => [j.starts, j.calendar])).toEqual([
      [[], 'daily, every 5 minutes'],
      [['08:00'], 'working days, every 5 minutes in the hours 08-17'],
      [['22:00'], 'Mon-Fri'],
      [['22:00'], 'not in August'],
      [[], 'every 5 minutes'],
    ])
    expect(facts.unreadTotal).toBe(0)
  })

  test('columns that nothing is read from are named; a deadline is known by its everyday names', () => {
    const { facts, table } = read('job;must be done by;wichtig bis;cost centre\nA;05:00;06:00;7\n')
    expect(plannedJobs(table.columns, table.rows.map((row) => row.cells))[0]!.latestEnd).toBe('05:00')
    expect([facts.passedOver, facts.passedOverTotal]).toEqual([['wichtig bis', 'cost centre'], 2])
    const json = read(JSON.stringify([{ job: 'A', after: 'B', colour: 'red' }, { job: 'B', after: '', size: 1 }]))
    expect(json.facts.passedOver).toEqual(['colour', 'size'])
  })

  test('of a whole command only its program is kept', () => {
    expect(jobsOf('job,command,waits for\nA,python3 /opt/batch/load.py --password=hunter2,\nB,C:\\batch\\run.cmd,A\n').map((j) => j.runs)).toEqual(['load.py', 'run.cmd'])
  })

  test('a circle and a wait for nobody are said, and stop nothing', () => {
    const { facts } = read(planCsv(nightWith({ STK050: { waitsForJobs: ['STK040', 'STK080'] }, PAYRPT: { waitsForJobs: ['GONE', 'PAYGLX'] } })))
    expect(facts).toMatchObject({ jobs: 60, circles: [['STK050', 'STK080', 'STK070', 'STK060']], circlesTotal: 1, unknownWaits: 1 })
  })

  test('a cell may list hundreds of jobs, and not thousands', () => {
    const many = Array.from({ length: 300 }, (_, i) => `LONGNAME_OF_JOB_${i}`)
    expect(by(jobsOf(JSON.stringify([{ job: 'END', waitsFor: many }])), 'END').waitsForJobs).toEqual(many)
    expect(jobsOf(`job,waits for\nEND,"${many.join(', ')}"\n`)[0]!.waitsForJobs).toEqual(many)
    expect(refusal(JSON.stringify([{ job: 'A' }, { job: 'END', waitsFor: Array.from({ length: 1000 }, (_, i) => `LONGNAME_OF_JOB_${i}`) }]))).toEqual(['cell_too_long', { row: 2, column: 'waits for jobs', max: L.longCellChars }])
    expect(refusal(JSON.stringify([{ job: 'x'.repeat(L.jobChars + 1), waitsFor: 'A' }]))).toEqual(['cell_too_long', { row: 1, column: 'job', max: L.jobChars }])
  })

  test('what is no plan is refused with the reason', () => {
    expect(refusal('')).toEqual(['empty', {}])
    expect(refusal('job,owner\n')).toEqual(['no_rows', {}])
    expect(refusal('customer,limit\nNEW,500\n')).toEqual(['jobs_no_name', {}])
    expect(refusal('job,colour\nA,red\n')).toEqual(['jobs_nothing_said', {}])
    expect(refusal('job,owner\n,x\n')).toEqual(['jobs_no_name', {}])
    expect(refusal('{"job": ')).toEqual(['unreadable', {}])
    expect(refusal('[1, 2]')).toEqual(['jobs_no_name', {}])
    expect(refusal('[{"colour": "red"}]')).toEqual(['jobs_no_name', {}])
    expect(refusal('<html><body>Sign in</body></html>')).toEqual(['jobs_unknown_xml', {}])
    expect(refusal('<DEFTABLE><FOLDER FOLDER_NAME="A">')).toEqual(['unreadable', {}])
    expect(refusal('<DEFTABLE></DEFTABLE>')).toEqual(['no_rows', {}])
    expect(refusal(JSON.stringify(Array.from({ length: L.rows + 1 }, (_, i) => ({ job: `J${i}`, start: '22:00' }))))).toEqual(['too_many_rows', { count: L.rows + 1, max: L.rows }])
  })
})

describe('Control-M', () => {
  test('60 jobs of the XML have the starts, the waits and the latest ends of the plan', () => {
    const jobs = jobsOf(planControlMXml())
    const said = jobs.map((j) => ({ ...j, waitsForJobs: j.waitsForJobs.filter((name) => !name.startsWith('FILE-')) }))
    expect(order(said)).toEqual(order(plannedNight()))
    // the condition that a file has come is set by no job of the export
    expect(by(jobs, 'BILPRT')).toMatchObject({ waitsForJobs: ['FILE-PROD.BIL.INVOICES'], group: 'BILLING', runs: 'BILPRT', calendar: 'calendar WORKDAYS' })
    expect(by(jobs, 'BILEND')).toMatchObject({ runs: '-', remarks: 'Others wait for it', latestEnd: '06:00' })
  })

  test('60 jobs of the JSON too', () => {
    const jobs = jobsOf(planControlMJson())
    expect(order(jobs)).toEqual(order(plannedNight()))
    expect(by(jobs, 'PAYCALC')).toMatchObject({ runs: 'PAYCALC', group: 'PAYROLL', calendar: 'Mon-Fri' })
    expect(by(jobs, 'PAYEND').runs).toBe('-')
  })

  test('who runs a job, who made it, its variables and its arguments are nowhere', () => {
    for (const text of [planControlMXml(), planControlMJson(), CRONTAB, WINDOWS_TASKS]) {
      const kept = JSON.stringify(read(text))
      for (const secret of ['hunter2', 'jdoe', 'batchusr', 'S-1-5', 'night.test']) expect(kept).not.toContain(secret)
    }
  })

  test('smart folders, OR, the day before, a file watcher, a rhythm, the same name twice, and a condition set by an action', () => {
    const jobs = jobsOf(`<?xml version="1.0"?>
<!DOCTYPE DEFTABLE SYSTEM "deftable.dtd">
<DEFTABLE>
  <SMART_FOLDER FOLDER_NAME="DAY" TIMEFROM="1900" DAYS="ALL">
    <INCOND NAME="OPEN" ODATE="ODAT" AND_OR="A"/>
    <OUTCOND NAME="DAY-DONE" ODATE="ODAT" SIGN="+"/>
    <JOB JOBNAME="LOAD" CMDLINE="ctmfw &quot;/in/orders*.csv&quot; CREATE 0"><OUTCOND NAME="L1" ODATE="ODAT" SIGN="+"/></JOB>
    <SUB_FOLDER JOBNAME="DEEP">
      <JOB JOBNAME="SUM" CMDLINE="/opt/run.sh -p hunter2" CYCLIC="1" INTERVAL="00015M"><INCOND NAME="L1" ODATE="ODAT" AND_OR="A"/></JOB>
    </SUB_FOLDER>
  </SMART_FOLDER>
  <FOLDER FOLDER_NAME="NIGHT">
    <JOB JOBNAME="LOAD" MEMNAME="LOADN" WEEKDAYS="1,2,3" MONTHS="" JAN="1" FEB="1" MAR="1" APR="0">
      <INCOND NAME="DAY-DONE" ODATE="ODAT" AND_OR="A"/><INCOND NAME="REPAIRED" ODATE="ODAT" AND_OR="O"/><INCOND NAME="END-OK" ODATE="PREV" AND_OR="A"/>
    </JOB>
    <JOB JOBNAME="REPAIR"><ON STMT="*" CODE="NOTOK"><DOCOND NAME="REPAIRED" ODATE="ODAT" SIGN="+"/></ON></JOB>
    <JOB JOBNAME="END"><OUTCOND NAME="END-OK" ODATE="ODAT" SIGN="+"/><SHOUT WHEN="LATETIME" TIME="0530" URGENCY="R"/></JOB>
  </FOLDER>
</DEFTABLE>`)
    expect(jobs.map((j) => [j.name, j.starts.join(), j.waitsForJobs, j.group])).toEqual([
      ['DAY/LOAD', '19:00', ['OPEN'], 'DAY'],
      ['SUM', '', ['DAY/LOAD'], 'DAY/DEEP'],
      ['NIGHT/LOAD', '', ['SUM', 'REPAIR'], 'NIGHT'],
      ['REPAIR', '', [], 'NIGHT'],
      ['END', '', [], 'NIGHT'],
    ])
    expect(by(jobs, 'DAY/LOAD')).toMatchObject({ waitsForFiles: ['/in/orders*.csv'], runs: 'ctmfw', calendar: 'daily' })
    expect(by(jobs, 'SUM')).toMatchObject({ runs: 'run.sh', calendar: 'every 15 minutes' })
    expect(by(jobs, 'NIGHT/LOAD')).toMatchObject({ runs: 'LOADN', calendar: 'weekdays 1,2,3, in Jan-Mar', remarks: 'Not all of its waits are needed. Waits for END of the day before' })
    expect(by(jobs, 'END').latestEnd).toBe('05:30')
  })

  test('a job that takes the calendars of its folder has the days of the folder, and `*` is no calendar', () => {
    const xml = jobsOf(`<DEFTABLE>
  <SMART_FOLDER FOLDER_NAME="WEEKLY" DAYS="SA">
    <JOB JOBNAME="CLOSE"><RULE_BASED_CALENDARS NAME="*"/></JOB>
    <JOB JOBNAME="COUNT"><RULE_BASED_CALENDARS NAME="QUARTER"/><RULE_BASED_CALENDARS NAME="*"/></JOB>
  </SMART_FOLDER>
  <FOLDER FOLDER_NAME="DAILY"><JOB JOBNAME="COPY" DAYS="ALL"><RULE_BASED_CALENDARS NAME="*"/></JOB></FOLDER>
  <FOLDER FOLDER_NAME="MONTHLY"><JOB JOBNAME="INTEREST"><RULE_BASED_CALENDARS NAME="*"/></JOB></FOLDER>
</DEFTABLE>`)
    expect(xml.map((j) => [j.name, j.calendar])).toEqual([['CLOSE', 'days SA'], ['COUNT', 'calendar QUARTER'], ['COPY', 'daily'], ['INTEREST', '']])
    const json = jobsOf(JSON.stringify({
      Weekly: {
        Type: 'Folder', When: { WeekDays: ['SAT'] },
        Close: { Type: 'Job:Command', Command: '/opt/close.sh', When: { RuleBasedCalendars: { Included: ['USE PARENT'] } } },
      },
    }))
    expect(json.map((j) => [j.name, j.calendar])).toEqual([['Close', 'Sat']])
  })

  test('JSON with a sequence of jobs and of folders, arrays, OR and a file watcher', () => {
    const job = (more: object = {}) => ({ Type: 'Job:Command', Command: 'run.sh', ...more })
    const jobs = jobsOf(JSON.stringify({
      Defaults: { RunAs: 'batchusr' },
      NIGHT: {
        Type: 'Folder',
        When: { FromTime: '2100', Schedule: 'Everyday' },
        A: job({ Type: 'Job:FileWatcher:Create', Command: undefined, Path: '/in/a.csv' }),
        B: job({ Type: 'Job:Script', Command: undefined, FileName: 'b.sh', FilePath: '/opt' }),
        SUB: { Type: 'SubFolder', C: job({ Rerun: { Every: '10', Units: 'Minutes' } }), D: job({ wait: { Type: 'WaitForEvents', Events: [{ Event: 'c' }, 'OR', { Event: 'x' }] } }) },
        E: job({ When: { MonthDays: ['1', '15'], Months: ['JAN', 'JUL'] }, 'IfBase:Folder:Output_1': { Type: 'If:Output', add: { Type: 'Event:Add', Event: 'x' } } }),
        order: { Type: 'Flow', Sequence: ['A', 'B', 'SUB', 'E'] },
        Jobs: [{ Name: 'F', ...job() }],
      },
      last: { Type: 'Flow', Sequence: ['NIGHT:E', 'LATER:G'] },
      LATER: { Type: 'SimpleFolder', G: job() },
    }))
    expect(jobs.map((j) => [j.name, j.starts.join(), j.waitsForJobs])).toEqual([['A', '21:00', []], ['B', '', ['A']], ['C', '', ['B']], ['D', '', ['c', 'E', 'B']], ['E', '', ['C', 'D']], ['F', '21:00', []], ['G', '', ['E']]])
    expect(by(jobs, 'A')).toMatchObject({ waitsForFiles: ['/in/a.csv'], calendar: 'daily' })
    expect([by(jobs, 'B').runs, by(jobs, 'C').calendar, by(jobs, 'E').calendar, by(jobs, 'D').remarks]).toEqual(['b.sh', 'every 10 minutes', 'monthly on 1, 15, in Jan, Jul', 'Not all of its waits are needed'])
  })
})

describe('a crontab', () => {
  const { table, facts } = read(CRONTAB)
  const jobs = plannedJobs(table.columns, table.rows.map((row) => row.cells))

  test('each line is a job with its times, its days and the name of its program', () => {
    expect(jobs.map((j) => [j.name, j.starts.join(), j.calendar])).toEqual([
      ['export_orders.sh', '22:00', 'Mon-Fri'],
      ['load_orders.py', '01:30,13:30', 'daily'],
      ['heartbeat', '', 'every 15 minutes'],
      ['sync.pl', '08:05', 'Mon-Fri, every hour at minute 5 in the hours 08-18'],
      ['invoices.rb', '06:00', 'monthly on 1, 15'],
      ['archive.sh', '03:15', 'monthly on 1, and Sun in Jan, Jul'],
      ['cleanup.sh', '00:00', 'daily'],
      ['agent', '', 'at the start of the machine'],
      ['heartbeat (2)', '05:00', 'daily'],
      ['mail', '07:00', 'daily'],
    ])
    expect(jobs.map((j) => j.runs)).toEqual(['export_orders.sh', 'load_orders.py', 'heartbeat', 'sync.pl', 'invoices.rb', 'archive.sh', 'cleanup.sh', 'agent', 'heartbeat', 'mail'])
    expect(jobs[0]!.remarks).toBe('Nightly export of orders')
    // a line that was taken out is no remark of the next one, and a wrong time is counted with its line
    expect(jobs.find((j) => j.name === 'heartbeat (2)')!.remarks).toBe('')
    expect([facts.format, facts.unread, facts.unreadTotal]).toEqual(['cron', [17], 1])
  })

  test('the crontab of the system names who runs each line, and nobody keeps it', () => {
    const [a, b] = jobsOf('17 * * * * root cd / && run-parts --report /etc/cron.hourly\n25 6 * * * www-data test -x /usr/sbin/anacron || { cd / && /opt/site/daily.sh; }\n')
    expect([a!.name, a!.calendar, b!.name, b!.starts]).toEqual(['run-parts', 'every hour at minute 17', 'daily.sh', ['06:25']])
    expect(JSON.stringify([a, b])).not.toMatch(/root|www-data/)
  })

  test('times that are a rhythm, a range or a list', () => {
    const times = (line: string) => cronTimes(line.split(' '))
    expect(times('0 */6 * * *')).toEqual({ starts: ['00:00', '06:00', '12:00', '18:00'], calendar: 'daily' })
    expect(times('*/5 8-17 * * 1-5')).toEqual({ starts: ['08:00'], calendar: 'Mon-Fri, every 5 minutes in the hours 08-17' })
    expect(times('* * * * *')).toEqual({ starts: [], calendar: 'every minute' })
    expect(times('10,40 * * * *')).toEqual({ starts: [], calendar: 'at the minutes 10, 40 of every hour' })
    expect(times('0 0 * * 0')).toEqual(times('0 0 * * 7'))
    expect(times('0 1 * JAN-MAR SUN,TUE')).toEqual({ starts: ['01:00'], calendar: 'Tue, Sun in Jan-Mar' })
    for (const wrong of ['60 1 * * *', '0 24 * * *', '0 1 0 * *', '0 1 * 13 *', '0 1 * * 8', '5-1 1 * * *', '0 1 * * XYZ', '*/0 1 * * *']) expect([wrong, times(wrong)]).toEqual([wrong, null])
  })

  test('the program of a command, and nothing else of it', () => {
    const of: Record<string, string> = {
      '/opt/a/run.sh hunter2': 'run.sh',
      'sudo -u batch nice -n 10 /opt/run': 'run',
      'su - batch -c "cd /x && ./go.sh hunter2"': 'go.sh',
      'timeout 30m java -Xmx2g -jar /opt/night.jar hunter2': 'night.jar',
      'python3 -m batch.load --key hunter2': 'batch.load',
      'env A=hunter2 B=2 perl -w /opt/x.pl': 'x.pl',
      'if [ -f /tmp/x ]; then /opt/then.sh; fi': 'then.sh',
      'cmd /c "C:\\Program Files\\Night\\run.bat" hunter2': 'run.bat',
      'sqlplus scott/hunter2@db @/opt/sql/load.sql': 'load.sql',
      'echo hunter2': 'echo',
      '$RUN hunter2': '',
      '$HOME/bin/go.sh': 'go.sh',
      '': '',
    }
    expect(Object.fromEntries(Object.keys(of).map((line) => [line, programOf(line)]))).toEqual(of)
  })
})

describe('Windows Task Scheduler', () => {
  test('tasks with their folder, their days, what they wait for and what they run', () => {
    const { table, facts } = read(WINDOWS_TASKS)
    const jobs = plannedJobs(table.columns, table.rows.map((row) => row.cells))
    expect(facts.format).toBe('task_scheduler')
    expect(jobs.map((j) => ({ name: j.name, starts: j.starts, waits: j.waitsForJobs, calendar: j.calendar, runs: j.runs, group: j.group, remarks: j.remarks }))).toEqual([
      { name: 'Payroll/Extract', starts: ['22:00'], waits: [], calendar: 'Mon-Fri', runs: 'extract.cmd', group: 'Payroll', remarks: 'Gets the times of all people' },
      { name: 'Calculate', starts: [], waits: ['Payroll/Extract'], calendar: '', runs: 'calculate.ps1', group: 'Payroll', remarks: 'Runs 1 more program after it' },
      { name: 'Stock/Extract', starts: ['03:30'], waits: [], calendar: 'every 2 days, every 15 minutes, or at the start of the machine', runs: 'extract.bat', group: 'Stock', remarks: 'Switched off. Its time is one of UTC' },
      { name: 'MonthEnd', starts: ['01:00'], waits: [], calendar: 'monthly on 1, last in Mar, Jun, Sep, Dec', runs: 'month_end.exe', group: '', remarks: '' },
    ])
  })

  test('all tasks in one element, one task saved as a file, and a file in UTF-16', () => {
    const one = `<Tasks>${WINDOWS_TASKS.replace(/<\?xml[^>]*\?>/g, '')}</Tasks>`
    expect(jobsOf(`<?xml version="1.0"?>\n${one}`)).toEqual(jobsOf(WINDOWS_TASKS))
    const single = '<?xml version="1.0" encoding="UTF-16"?>\n<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task"><Triggers/><Actions><Exec><Command>a.exe</Command></Exec></Actions></Task>'
    const utf16 = new Uint8Array(new Uint16Array([0xfeff, ...single].map((c) => (typeof c === 'number' ? c : c.charCodeAt(0)))).buffer)
    const { table } = readJobFile(utf16, { fileName: 'Nightly load.xml' })
    expect(table.rows.map((row) => [row.cells[0], row.cells[8]])).toEqual([['Nightly load', 'a.exe']])
  })
})

describe('a plan that is imported again', () => {
  const before = { columns: JOB_COLUMNS as readonly string[], rows: read(planCsv()).table.rows.map((row) => row.cells) }

  test('the export of a scheduler knows no durations and no owners: they stay as they were', () => {
    const { table, facts } = read(planControlMXml(nightWith({ PAYBNK: { waitsForJobs: ['PAYNET', 'PAYGLX'] }, STATS: null })), { before })
    const jobs = plannedJobs(table.columns, table.rows.map((row) => row.cells))
    expect(facts).toMatchObject({ jobs: 59, fills: false, kept: ['usual duration (min)', 'owner'], withDuration: 58 })
    expect(by(jobs, 'PAYBNK')).toMatchObject({ waitsForJobs: ['PAYNET', 'PAYGLX'], minutes: 8, owner: 'Payroll team' })
  })

  test('a file with durations alone fills them in, and leaves the order as it is', () => {
    const { table, facts } = read('job,run time (seconds)\npaybnk,600\nSTATS,120\nNOBODY,5\n', { before })
    const jobs = plannedJobs(table.columns, table.rows.map((row) => row.cells))
    expect(facts).toMatchObject({ jobs: 60, fills: true, unknownJobs: 1, unknownNames: ['NOBODY'], kept: [] })
    expect(jobs).toEqual(plannedNight(nightWith({ PAYBNK: { minutes: 10 }, STATS: { minutes: 2 } })))
    expect(refusal('job,duration\nX,5\nY,6\n', { before })).toEqual(['jobs_none_known', {}])
    // without a plan it is one: jobs of which nobody knows the order
    expect(read('job,duration\nX,5\nY,6\n').facts).toMatchObject({ jobs: 2, fills: false, chains: 0 })
  })
})

test('a table finds a job that stands in several folders by its folder', () => {
  const xml = `<DEFTABLE>
  <FOLDER FOLDER_NAME="DAY"><JOB JOBNAME="CLOSE"><OUTCOND NAME="D" SIGN="+"/></JOB><JOB JOBNAME="COPY"><INCOND NAME="D"/></JOB></FOLDER>
  <FOLDER FOLDER_NAME="MONTH"><JOB JOBNAME="CLOSE"><OUTCOND NAME="M" SIGN="+"/></JOB><JOB JOBNAME="INTEREST"><INCOND NAME="M"/></JOB></FOLDER>
</DEFTABLE>`
  const before = { columns: JOB_COLUMNS as readonly string[], rows: read(xml).table.rows.map((row) => row.cells) }
  const minutes = (file: string) => {
    const { table, facts } = read(file, { before })
    return [plannedJobs(table.columns, table.rows.map((row) => row.cells)).map((job) => [job.name, job.minutes, job.waitsForJobs.join()]), facts.unknownNames]
  }
  expect(minutes('job,folder,duration\nCLOSE,DAY,2\nclose,month,3\nCOPY,DAY,4\nINTEREST,,80\nCLOSE,YEAR,5\n')).toEqual([[
    ['DAY/CLOSE', 2, ''], ['COPY', 4, 'DAY/CLOSE'], ['MONTH/CLOSE', 3, ''], ['INTEREST', 80, 'MONTH/CLOSE'],
  ], ['CLOSE']])
  // without its folder nobody knows which one is meant
  expect(minutes('job,duration\nCLOSE,2\nCOPY,4\n')[1]).toEqual(['CLOSE'])
})

test('times and durations as people write them', () => {
  const times: Record<string, string | null> = { '22:00': '22:00', '6:05': '06:05', '22.30': '22:30', '2200': '22:00', '22h': '22:00', '10 pm': '22:00', '12:15 a.m.': '00:15', '12 pm': '12:00', '22:00:00': '22:00', '24:00': null, '13 pm': null, '7': null, 'after 7': null, '': null }
  expect(Object.fromEntries(Object.keys(times).map((text) => [text, timeOf(text)]))).toEqual(times)
  const durations: Record<string, number | null> = { '35': 35, '1,5': 1.5, '35 min': 35, '1 h 20 min': 80, '1h20m': 80, '1:20': 80, '0:01:30': 1.5, 'PT1H20M': 80, '90 s': 1.5, '2 Stunden': 120, '1:75': null, 'long': null, '': null, '-5': null, '999999': null }
  expect(Object.fromEntries(Object.keys(durations).map((text) => [text, durationOf(text)]))).toEqual(durations)
})

test('the plan of each format has the same chains', () => {
  // which of two that wait for the same comes first, the durations say, and Control-M has none
  const chains = (text: string) => planOf(jobsOf(text)).chains.map((c) => [...c.jobs].sort())
  expect(chains(planControlMXml()).map((c) => c.length)).toEqual([23, 18, 12, 2])
  expect(chains(planControlMXml())).toEqual(chains(planCsv()))
  const columns: readonly JobColumn[] = JOB_COLUMNS
  expect(read(planCsv()).table.columns).toEqual([...columns])
})
