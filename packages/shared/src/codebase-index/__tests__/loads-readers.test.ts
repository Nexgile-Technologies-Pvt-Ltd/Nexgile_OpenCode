/**
 * CIX-10: the readers of loads (SSIS), reports (SSRS), programs of SAS and notebooks. The first file of each kind is that
 * of the made-up freight company (`infra/dev/fixtures/figures-demo`), the second one is in `made-up-loads.ts`.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readRules, rulesPieces, rulesSymbols, withoutSasPasswords, type RulesText } from '../readers/index.ts'
import { sqlTables } from '../readers/sql-tables.ts'
import { AWKWARD_SAS, ENCRYPTED_PACKAGE, MANY_STEPS, OLD_NOTEBOOK, OLD_PACKAGE, OPEN_ORDERS_REPORT } from './made-up-loads.ts'

const DEMO = join(import.meta.dir, '../../../../../infra/dev/fixtures/figures-demo')
const demo = (path: string): string => readFileSync(join(DEMO, path), 'utf8')

function rulesOf(path: string, text: string): RulesText {
  const read = readRules(path, text)
  if (!read || 'problem' in read) throw new Error(`not read: ${JSON.stringify(read)}`)
  return read.rules
}
const said = (rules: RulesText): string[] => rules.lines.map(l => l.text)
const all = (rules: RulesText): string => said(rules).join('\n')
/** The words of one part of a file. */
const partOf = (rules: RulesText, name: string): string[] => {
  const i = rules.entries.findIndex(e => e.name === name)
  return said(rules).slice(rules.entries[i]!.at, rules.entries[i + 1]?.at).filter(Boolean)
}
const lineOf = (text: string, needle: string): number => text.slice(0, text.indexOf(needle)).split('\n').length
const symbolsOf = (rules: RulesText, ...kinds: string[]): string[] => rulesSymbols(rules).filter(s => kinds.includes(s.kind)).map(s => `${s.kind} ${s.name}`)

describe('a load package', () => {
  const text = demo('etl/LoadMonthlyFigures.dtsx')
  const rules = rulesOf('etl/LoadMonthlyFigures.dtsx', text)

  it('names both sources, the filter, the computed column and the target, in the order in which the rows pass', () => {
    expect(partOf(rules, 'Load payments')).toEqual([
      '## Data flow "Load payments" of the load package "LoadMonthlyFigures"',
      'Sources:',
      '- "Payments" in "Shop": select p.Region, p.Currency, p.Amount, p.Status, p.BookedOn from dbo.Payments p where p.BookedOn >= ? and p.BookedOn < ?',
      '  Its parameters: 0 is $Package::Month, 1 is User::NextMonth',
      '  Columns: Region, Currency, Amount, Status',
      String.raw`- "Rates" in "Rates file": file \\files.harbour.test\in\exchange_rates.csv`,
      '  Columns: CurrencyCode, Rate',
      'Steps, in the order in which the rows pass them:',
      '1. Filter "Only booked", from "Payments"',
      '   - if [Status] == "B" && [Amount] > 0: the rows "Booked" go to "Payment with rate"',
      '   - all other rows ("Not booked") are left out',
      '2. Join (left join) of "Payment with rate", from "Only booked", the rows "Booked" and "Rates"',
      '   - where Currency = CurrencyCode',
      '3. Computed columns "Amount in euros", from "Payment with rate"',
      '   - AmountEur = ROUND(Amount * (ISNULL(Rate) ? 1 : Rate), 2)',
      '4. Totals "Total of each region", from "Amount in euros"',
      '   - one row for each Region',
      '   - FigureEur = sum of AmountEur',
      'Targets:',
      '- "Monthly figure" in "Warehouse", from "Total of each region": table dwh.MonthlyFigure',
      '  Columns: Region, FigureEur',
    ])
  })

  it('says the tasks in the order in which they run, with what each waits for', () => {
    expect(partOf(rules, 'LoadMonthlyFigures')).toEqual([
      '## Load package "LoadMonthlyFigures"',
      'Note: Computes the monthly figure of each region from the booked payments.',
      'Parameters, variables and connections:',
      '- Parameter $Package::Month = 2026-11 (who runs the package gives it)',
      '- Parameter $Package::UploadPassword, a secret',
      '- Variable User::NextMonth is computed: DATEADD("mm", 1, (DT_DATE)(@[$Package::Month] + "-01"))',
      '- Variable User::RowsLoaded = 0',
      '- Connection "Shop" (OLEDB): server sql-shop.harbour.test, database Shop',
      '- Connection "Warehouse" (OLEDB): server sql-dwh.harbour.test, database Dwh',
      String.raw`- Connection "Rates file" (FLATFILE): file \\files.harbour.test\in\exchange_rates.csv`,
      'Steps, in the order in which they run:',
      '1. SQL "Remove the month"',
      '  - runs in "Warehouse": delete from dwh.MonthlyFigure where FigureMonth = ?',
      '  - parameter 0 is $Package::Month',
      '2. Data flow "Load payments"',
      '3. SQL "Correct the refunds"',
      '  - runs in "Warehouse": exec dwh.usp_SubtractRefunds @Month = ?',
      '  Only when 2. "Load payments" went well and @[User::RowsLoaded] > 0.',
    ])
    // the layout of the editor is no part of it
    expect(text).toContain('GraphLayout')
    expect(all(rules)).not.toMatch(/GraphLayout|TopLeft/)
  })

  it('never says a password, not even to who masks the words afterwards', () => {
    for (const secret of ['Sommer-Regen-7', 'Winter-Sonne-9']) {
      expect(text).toContain(secret)
      expect(all(rules) + JSON.stringify(rulesSymbols(rules))).not.toContain(secret)
    }
    const many = rulesOf('refunds.dtsx', MANY_STEPS)
    expect(all(many) + JSON.stringify(rulesSymbols(many))).not.toMatch(/Nebel|Tau-4|tok-en-4711|somebody@/)
    expect(all(rulesOf('old.dtsx', OLD_PACKAGE))).not.toContain('Schnee-Mann-1')
  })

  it('opens where the thing is said, and marks what is a rule', () => {
    const at = (needle: string) => rules.lines.find(l => l.text.includes(needle))!
    expect(at('AmountEur = ROUND')).toEqual({ text: '   - AmountEur = ROUND(Amount * (ISNULL(Rate) ? 1 : Rate), 2)', from: lineOf(text, '>ROUND(Amount * (') - 4, to: lineOf(text, '>ROUND(Amount * ('), rule: true })
    expect(at('delete from dwh.MonthlyFigure')).toMatchObject({ from: lineOf(text, 'SqlStatementSource="delete'), rule: true })
    expect(at('table dwh.MonthlyFigure').rule).toBeUndefined()
    // a file is named by its connection: those lines, not the start of the component
    expect(at('"Rates" in "Rates file"')).toMatchObject({ from: lineOf(text, 'connectionManagerID="Package.ConnectionManagers[Rates file]"') - 2, to: lineOf(text, 'connectionManagerID="Package.ConnectionManagers[Rates file]"') + 2 })
    // each table once for each part that uses it
    expect(symbolsOf(rules, 'load', 'source', 'target', 'rule')).toEqual([
      'load LoadMonthlyFigures', 'load Load payments', 'target MonthlyFigure', 'source Payments', 'rule Booked', 'source exchange_rates.csv', 'rule AmountEur', 'rule FigureEur', 'target MonthlyFigure',
    ])
    expect(rulesPieces(rules).every(p => p.from >= 1 && p.to >= p.from && p.to <= text.split('\n').length)).toBe(true)
  })

  it('reads the older format, whose columns are numbers and whose classes too', () => {
    const old = rulesOf('old.dtsx', OLD_PACKAGE)
    expect(said(old).filter(Boolean)).toEqual([
      '## Load package "OldOrders"',
      'Parameters, variables and connections:',
      `- Variable User::Query is computed: "select * from dbo.Orders where Kind = 'K'"`,
      '- Connection "Old shop" (OLEDB): server OLDSQL, database Orders',
      'Steps, in the order in which they run:',
      '1. Group "Orders"',
      '  1.1. Data flow "Copy orders"',
      '  1.2. SQL "Tell" (switched off: it does not run)',
      '    - runs in "Old shop", this query:',
      '      insert into dbo.LoadLog (At) values (getdate())',
      '      -- done',
      '    Only when 1.1. "Copy orders" fails.',
      '## Data flow "Copy orders" of the load package "OldOrders"',
      'Sources:',
      `- "Orders" in "Old shop": what User::Query holds: select OrderId, Net, Kind from dbo.Orders where Kind = 'K'`,
      '  Columns: Net, Kind',
      'Steps, in the order in which the rows pass them:',
      '1. Computed columns "With tax", from "Orders"',
      '   - Net = Net * 1.19',
      '2. Totals "Sum", from "With tax"',
      '   - Total = sum of Net',
      'Targets:',
      '- "Totals" in "Old shop", from "Sum": table dbo.OrderTotal',
      '  Columns: Total',
    ])
  })

  it('says loops, scripts, lookups and the other steps', () => {
    const many = rulesOf('refunds.dtsx', MANY_STEPS)
    expect(partOf(many, 'Refunds').slice(5)).toEqual([
      '- Connection "Mail" (SMTP)',
      'Steps, in the order in which they run:',
      '1. For each "Files"',
      String.raw`  - each file refund_*.csv of D:\in\refunds`,
      '  - User::File holds the value of each turn',
      '  1.1. Script "Check"',
      '    - its code:',
      '        public void Main()',
      '          // a file older than three days is not a refund of this week',
      '          if (age > 3) Dts.TaskResult = (int)ScriptResults.Failure;',
      '2. Data flow "Rows"',
      '  - [Refunds].[SqlCommand] is computed when it runs: "select * from dbo.Refund where Kind = " + @[User::Kind]',
      '  Only when 1. "Files" has ended, well or not.',
      '3. Repeat "Again"',
      '  - as long as @n < 4, starting with @n = 1, and after each turn @n = @n + 1',
      '4. Package "Next"',
      '  - runs the package "LoadMonthlyFigures.dtsx"',
      '  Only when 3. "Again" went well and @n == 4.',
      'When OnError happens:',
      '  1. SendMailTask "Tell"',
    ])
    expect(partOf(many, 'Rows').slice(1)).toEqual([
      'Sources:',
      '- "Refunds" in "Shop": table dbo.Refund',
      '- "Old refunds" in "Shop": select Id, Amount from dbo.OldRefund',
      'Steps, in the order in which the rows pass them:',
      '1. All rows together: "Both", from "Refunds" and "Old refunds"',
      '2. Lookup "Customer", from "Both"',
      '   - looks in: select * from [dbo].[Customer]',
      '   - where CustomerId = Id',
      '   - takes RegionName as Region, Kind',
      '   - rows without a match are left out',
      '3. Sort "Once", from "Customer", the rows "Lookup Match Output"',
      '   - by Amount, the highest first, then Region',
      '   - of rows with the same values in these columns only one stays',
      '4. SQL for each row "Mark", from "Once"',
      '   - runs: update dbo.Refund set Done = 1 where Id = ?',
      '5. Row count "How many", from "Mark"',
      '   - the number of rows goes to User::Rows',
      '6. Script "Fee", from "How many"',
      '   - its code:',
      '     public override void Input0_ProcessInputRow(Input0Buffer Row)',
      '       Row.Fee = Row.Amount < 20 ? 0 : 2.5m;',
      '7. SomebodysComponent "Special", from "Fee"',
      '   - FilterExpression: Amount > 7',
      'Targets:',
      '- "Totals" in "Shop", from "Special": the table that User::Target names, dbo.RefundTotal',
    ])
  })

  it('has no words when it is damaged, and says when it is encrypted', () => {
    expect(readRules('a.dtsx', text.slice(0, text.length / 2))).toEqual({ problem: 'damaged' })
    expect(readRules('a.dtsx', '<other/>')).toEqual({ problem: 'damaged' })
    expect(readRules('a.dtsx', `<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]>${ENCRYPTED_PACKAGE.slice(22)}`)).toEqual({ problem: 'document_type' })
    expect(said(rulesOf('a.dtsx', ENCRYPTED_PACKAGE))).toEqual(['## Load package', 'The whole package is encrypted: nothing of it can be read.'])
    // two parts that lead to each other do not keep the reader busy for ever
    const circle = MANY_STEPS.replace('DTS:From="Package\\Rows" DTS:To="Package\\Again"', 'DTS:From="Package\\Rows" DTS:To="Package\\Files"')
    expect(said(rulesOf('a.dtsx', circle)).filter(l => /^\d\. /.test(l)).slice(0, 4)).toHaveLength(4)
  })
})

describe('a report', () => {
  const text = demo('reports/MonthlyFigures.rdl')
  const rules = rulesOf('reports/MonthlyFigures.rdl', text)

  it('has its data sets with their queries, filters and computed fields', () => {
    expect(partOf(rules, 'Figures')).toEqual([
      '## Data set "Figures" of the report "MonthlyFigures"',
      'Sources:',
      '- in "Warehouse": select f.Region, f.FigureEur, t.TargetEur from dwh.MonthlyFigure f left join dwh.RegionTarget t on t.Region = f.Region where f.FigureMonth = @Month',
      '- @Month is Parameters!Month.Value',
      'Steps:',
      '- only rows where Fields!Region.Value <> "Test"',
      '- NetFigure = Fields!Figure.Value / 1.19',
      'Columns: Region, FigureEur as Figure, TargetEur as Target',
    ])
    expect(partOf(rules, 'Months')).toContain('- in "Warehouse": the stored procedure dwh.usp_Months')
    expect(symbolsOf(rules, 'report', 'dataset', 'source', 'rule')).toEqual(['report MonthlyFigures', 'dataset Figures', 'source MonthlyFigure', 'source RegionTarget', 'rule NetFigure', 'dataset Months', 'rule Reached'])
    expect(rulesSymbols(rules).find(s => s.name === 'RegionTarget')).toMatchObject({ line: lineOf(text, 'left join dwh.RegionTarget'), of: 'Figures', text: 'dwh.RegionTarget' })
  })

  it('says its parameters and what it works out itself, without its look, its pictures and its password', () => {
    expect(partOf(rules, 'MonthlyFigures')).toEqual([
      '## Report "MonthlyFigures"',
      'Note: The monthly figure for the regional managers.',
      'Parameters:',
      '- Month: String; asked as "Month of the figure"; if nothing is given: Format(DateAdd("m", -1, Today()), "yyyy-MM"); one of the data set "Months"',
      'Data sources:',
      '- "Warehouse": server sql-dwh.harbour.test, database Dwh',
      'What it shows:',
      '- "Reached" shows Sum(Fields!NetFigure.Value) / Code.AtLeastOne(Sum(Fields!Target.Value))',
      '- the colour of "Reached" is IIF(Sum(Fields!NetFigure.Value) < Sum(Fields!Target.Value), "Red", "Black")',
      '- "ByRegion" has one group for each Fields!Region.Value',
      '- "ByRegion" is sorted by Sum(Fields!NetFigure.Value), the highest first',
      '- "ByRegion" shows the data set "Figures"',
      '- "ByRegion" is hidden when CountRows("Figures") = 0',
      'Code of the report:',
      "  ' A region without a target counts as reached.",
      '  Public Function AtLeastOne(ByVal target As Decimal) As Decimal',
      '    If target < 1 Then Return 1',
      '    Return target',
      '  End Function',
    ])
    expect(text).toContain('Herbst-Laub-3')
    expect(all(rules)).not.toMatch(/Herbst-Laub-3|iVBOR|Segoe|6\.5in/)
  })

  it('reads the older format with shared sources, and refuses a damaged one', () => {
    const old = rulesOf('open orders.rdlc', OPEN_ORDERS_REPORT)
    expect(said(old).filter(Boolean)).toEqual([
      '## Report "open orders"',
      'Parameters:',
      '- From: Integer; one of 100, 500; not shown',
      'Data sources:',
      '- "Main": the shared data source "/Shared/Warehouse"',
      'What it shows:',
      '- "List" shows only rows where Fields!Net.Value > Parameters!From.Value',
      '- "Late" shows IIf(Fields!Days.Value > 30, "late", "")',
      '- "Late" is hidden when Not Parameters!ShowLate.Value',
      '- opens or holds the report "Customer details"',
      '## Data set "Orders" of the report "open orders"',
      'Sources:',
      '- the shared data set "OpenOrders"',
      'Steps:',
      '- Gross = Fields!Net.Value * 1.19',
      'Columns: Net',
      '## Data set "Direct" of the report "open orders"',
      'Sources:',
      '- in "Main": select * from dbo.Customer',
    ])
    expect(readRules('a.rdl', text.replace('</DataSets>', ''))).toEqual({ problem: 'damaged' })
  })
})

describe('a program of SAS', () => {
  const text = demo('sas/monthly_figures.sas')
  const rules = rulesOf('sas/monthly_figures.sas', text)

  it('has its libraries, steps and macros, each with sources, steps and targets', () => {
    expect(partOf(rules, 'monthly_figures.sas')).toEqual([
      '## Program of SAS "monthly_figures.sas"',
      'Libraries, files and macro variables:',
      '- Macro variable month = 202611',
      '- Macro variable limit = %sysevalf(0.15 * 100)',
      '- Library shop: oracle user=loader password=[REDACTED] path=shopdb schema=shop',
      '- Library dwh: "/data/dwh" access=readonly',
      '- File targets: "/data/in/region_targets.csv"',
      '- runs the program "/programs/mail_result.sas"',
    ])
    expect(partOf(rules, 'work.booked')).toEqual([
      '## Data step work.booked',
      'Sources:',
      '- shop.payments',
      "  only rows where status = 'B' and amount > 0",
      'Steps:',
      '- amount_eur = round(amount * coalesce(rate, 1), 0.01)',
      '- if refunded = 1 then amount_eur = 0',
      "- else if region = '' then region = 'Unknown; see ticket'",
      '- only rows where amount_eur ne 0',
      'Targets:',
      '- work.booked (drop=status)',
    ])
    expect(partOf(rules, 'work.compared').slice(1, 12)).toEqual([
      'Sources:', '- work.totals (joined) (in=now)', '- work.region_targets (joined) (in=wanted)', 'Steps:', '- joined where region is the same', '- only rows where now', '- retain running 0',
      '- running = running + figure_eur, from row to row', '- reached = figure_eur / max(target_eur, 1)', '- if reached < 1 then do', "  - mark = 'below'",
    ])
    expect(partOf(rules, 'proc sort')).toContain('- of rows with the same key only one stays (nodupkey)')
    expect(partOf(rules, 'export_region')).toEqual(['## Macro %export_region', 'Parameters: region=, folder=/data/out', '- %if %length(&region) = 0 %then %return'])
    expect(symbolsOf(rules, 'macro', 'step', 'rule')).toEqual([
      'step work.booked', 'rule amount_eur', 'step proc sort', 'step proc means', 'step work.compared', 'rule running', 'rule reached', 'rule mark', 'rule missing_eur', 'step proc sql', 'macro export_region', 'step work.one', 'step proc export',
    ])
    expect(symbolsOf(rules, 'source', 'target')).toEqual(expect.arrayContaining(['source payments', 'source monthly_figure', 'target monthly_comparison', 'source region_targets']))
  })

  it('is not led astray by comments, quotes, lines of data and names in quotes', () => {
    const awkward = rulesOf('a.sas', AWKWARD_SAS)
    expect(awkward.entries.map(e => [e.name, e.from, e.to])).toEqual([
      ['a.sas', 1, 1], ['_null_', 3, 8], ['work.typed', 9, 11], ['My table', 15, 22], ['proc sql', 23, 27], ['proc import', 28, 28], ['proc append', 29, 29],
    ])
    expect(partOf(awkward, 'My table')).toEqual([
      '## Data step My table, work.b', 'Sources:', '- work.master (update)', '- work.changes (update)', 'Steps:', '- joined where id is the same', '- select (kind)', "  - when ('A') fee = 0", '  - otherwise fee = 2.5', '- data = 7',
      'Targets:', '- My table', '- work.b', '  only rows where x > (1 + 2)',
    ])
    expect(partOf(awkward, 'proc sql').slice(1)).toEqual([
      "- connect to oracle (user=scott orapw=[REDACTED] path='shop')",
      '- asks: select count(*) into :n from connection to oracle (select * from shop.refund where done = 0)',
      "- runs: insert into dwh.log select 'x;y' as a from work.b",
    ])
    expect(symbolsOf(awkward, 'source', 'target')).toEqual([
      'source a', 'target typed', 'target My table', 'target b', 'source master', 'source changes', 'source refund', 'target log', 'source b', 'target rates', 'source b', 'target all',
    ])
    expect(all(awkward)).not.toMatch(/hidden|trap|never|geheim|tiger/)
    expect(said(rulesOf('empty.sas', ''))).toEqual(['## Program of SAS "empty.sas"', 'It has no data step and no procedure.'])
    // a quote that is never closed loses nothing behind it
    expect(rulesOf('a.sas', `title Don't;\n${'x = 1;\n'.repeat(2_000)}data work.after; set work.before; run;`).entries.at(-1)?.name).toBe('work.after')
  })

  it('masks what SAS writes as an option and no other mask knows', () => {
    expect(withoutSasPasswords('libname a oracle user=x pw=tiger; data b(read=green alter="a b"); password = "x\ny"; keep = 3; read = 4;')).toBe(
      'libname a oracle user=x pw=[REDACTED]; data b(read=[REDACTED] alter=[REDACTED]); password = [REDACTED]\n; keep = 3; read = 4;',
    )
  })
})

describe('a notebook', () => {
  const text = demo('notebooks/monthly_forecast.ipynb')
  const rules = rulesOf('notebooks/monthly_forecast.ipynb', text)

  it('has its texts and its code in order, and nothing of its outputs', () => {
    expect(said(rules).filter(Boolean)).toEqual([
      '## Forecast of the monthly figure (notebook "monthly_forecast")',
      'Cell 1, text:', '# Forecast of the monthly figure', 'The figure of a region is forecast from the last twelve months.', 'Regions below 80 % of their target are looked at by hand.',
      'Cell 2, Python, its parameters:', '  month = "2026-11"', '  threshold = 0.8',
      'Cell 3, Python:', 'Reads: ../data/region_targets.csv, dwh.MonthlyFigure', '  import pandas as pd', '  from sqlalchemy import create_engine',
      expect.stringContaining('  engine = create_engine('), '  figures = pd.read_sql("""', '      select Region, FigureMonth, FigureEur', '      from dwh.MonthlyFigure', "      where FigureMonth < '2026-11'", '  """, engine)',
      '  targets = pd.read_csv("../data/region_targets.csv")', '  figures.head(2)',
      '## How a forecast is computed (notebook "monthly_forecast")',
      'Cell 4, text:', '## How a forecast is computed', 'The average of the last three months counts twice.', '![Season](data:…)',
      'Cell 5, Python:', '  def forecast(rows):', '      recent = rows.tail(3)["FigureEur"].mean()', '      return (rows["FigureEur"].mean() + 2 * recent) / 3',
      '  result = figures.groupby("Region").apply(forecast).rename("ForecastEur").reset_index()', '  result = result.merge(targets, on="Region")',
      '  result["Reached"] = result["ForecastEur"] / result["TargetEur"]', '  result["LookAt"] = result["Reached"] < threshold',
      'Cell 6, Python:', 'Writes: MonthlyForecast', '  result.to_sql("MonthlyForecast", engine, schema="dwh", if_exists="replace", index=False)',
    ])
    for (const shown of ['Hanna Beispielfrau', 'Orhan Mustermann', 'Kaufhaus']) {
      expect(text).toContain(shown)
      expect(all(rules) + JSON.stringify(rulesSymbols(rules))).not.toContain(shown)
    }
    // each line opens at its own place in the file
    for (const l of rules.lines.filter(l => l.text.startsWith('  result'))) expect(text.split('\n')[l.from - 1]).toContain(JSON.stringify(l.text.trim()).slice(1, -1))
    expect(symbolsOf(rules, 'notebook', 'function', 'source', 'target')).toEqual([
      'notebook Forecast of the monthly figure', 'source MonthlyFigure', 'source region_targets.csv', 'notebook How a forecast is computed', 'function forecast', 'target MonthlyForecast',
    ])
  })

  it('names a part with the whole name of a table, without the marks of its heading', () => {
    const cell = (source: string) => ({ cell_type: 'markdown', metadata: {}, source: [source] })
    const rules = rulesOf('load.ipynb', JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [cell('# Load `customer_orders` into **DWH_ORDERS**'), cell('## _Then_ the rest')] }))
    expect(said(rules).filter(l => l.startsWith('## ') && l.includes('notebook'))).toEqual(['## Load customer_orders into DWH_ORDERS (notebook "load")', '## Then the rest (notebook "load")'])
  })

  it('reads the older format and a file in one line', () => {
    const old = rulesOf('weekly.ipynb', OLD_NOTEBOOK)
    expect(said(old).filter(Boolean)).toEqual([
      '## Refunds of a week (notebook "weekly")', 'Cell 1, text:', 'Refunds of a week',
      'Cell 2, R:', 'Reads: in/refunds.csv', 'Writes: out/weekly.csv', '  refunds <- read.csv("in/refunds.csv")', '  weekly <- function(x) sum(x)', '  write.csv(refunds, "out/weekly.csv")',
      'Cell 3, SQL:', 'Reads: dwh.MonthlyFigure', '  %%sql', '  select Region from dwh.MonthlyFigure', '  where FigureEur > 0',
    ])
    expect(said(rulesOf('a.ipynb', JSON.stringify(JSON.parse(text))))).toEqual(said(rulesOf('a.ipynb', text)))
    expect(said(rulesOf('a.ipynb', '\ufeff{"cells":[]}'))).toEqual(['## Notebook "a"', 'It has no cells.'])
  })

  it('has no words when it is damaged or none', () => {
    for (const damaged of [text.slice(0, -40), `<<<<<<< HEAD\n${text}`, '{"a":1}', '[]', '', `${'['.repeat(300)}${']'.repeat(300)}`]) expect(readRules('a.ipynb', damaged)).toEqual({ problem: 'damaged' })
  })
})

describe('the tables of a query', () => {
  const uses = (sql: string) => sqlTables(sql).map(t => `${t.use} ${t.name}`)

  it('are what it reads and what it writes, by their real names', () => {
    expect(uses('select a from dbo.Payments p join [dbo].[Exchange Rates] as r on r.c = p.c where x in (select id from "s"."Open" o)')).toEqual(['source dbo.Payments', 'source dbo.Exchange Rates', 'source s.Open'])
    expect(uses('select 1 from a, b x, (select * from c) d, e where a.id = b.id')).toEqual(['source a', 'source b', 'source c', 'source e'])
    expect(uses('with m as (select * from pay), n (k, l) as (select 1 from m) select * from m join n on 1 = 1 join z using (id)')).toEqual(['source pay', 'source z'])
    expect(uses('update f set a = 1 from dwh.fact f join stg.s on s.id = f.id')).toEqual(['target dwh.fact', 'source dwh.fact', 'source stg.s'])
    expect(uses('delete p from pay p; delete from log; truncate table stg.x; exec dbo.usp_Load @a = 1')).toEqual(['target pay', 'source pay', 'target log', 'target stg.x', 'routine dbo.usp_Load'])
    expect(uses('merge into tgt t using src s on (t.id = s.id) when matched then update set a = 1 when not matched then insert (a) values (1)')).toEqual(['target tgt', 'source src'])
    expect(uses('select * into #tmp from pay; create table if not exists x.y as select * from q')).toEqual(['target #tmp', 'source pay', 'target x.y', 'source q'])
  })

  it('are not in comments, texts, functions and variables', () => {
    expect(uses("insert into f (a) select extract(year from d), trim(both from b) from src -- from nothing\n where t = 'from here' /* join there */")).toEqual(['target f', 'source src'])
    expect(uses('select * from split(1) f cross apply dbo.other(2) cross join k left join @tab')).toEqual(['source k'])
    expect(uses('select * from t for update')).toEqual(['source t'])
    for (const none of ['', 'select * from', 'from a', 'the money comes from customers']) expect(uses(none)).toEqual([])
  })
})
