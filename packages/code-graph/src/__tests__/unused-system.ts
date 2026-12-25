/**
 * An old system in which some code is used, some is used by a name that stands in a table, and some by nothing (DBR-8). Beside
 * the payroll of `payroll-system.ts`: a package of the database of which nothing remembers one routine, jobs that a table
 * lists, a program that no job runs, and the leftovers of a web application.
 */
const cobol = (...lines: string[]) => lines.map(line => `       ${line}\n`).join('')

export const UNUSED_SYSTEM: Record<string, string> = {
  'db/tables.sql': `CREATE TABLE salary_log (id NUMBER, old_salary NUMBER);
CREATE TABLE job_table (id NUMBER, routine VARCHAR2(80));
CREATE VIEW well_paid AS SELECT id FROM salary_log WHERE old_salary > 1000;
`,
  // The routines that the scheduler runs, by name
  'db/job_table.sql': `INSERT INTO job_table VALUES (1, 'old_api.called_by_name');
INSERT INTO job_table VALUES (2, 'ALONE_BY_NAME');
`,
  'db/run_jobs.sql': `CREATE OR REPLACE PROCEDURE run_jobs IS s VARCHAR2(80);
BEGIN
  SELECT routine INTO s FROM job_table WHERE id = 1;
  EXECUTE IMMEDIATE 'begin ' || s || '; end;';
END;
/
`,
  'db/old_api.pks': `CREATE OR REPLACE PACKAGE old_api AS
  PROCEDURE never_called(p_id NUMBER);
  PROCEDURE called_by_name(p_id NUMBER);
  PROCEDURE yearly;
END old_api;
/
GRANT EXECUTE ON old_api TO reports;
`,
  'db/old_api.pkb': `CREATE OR REPLACE PACKAGE BODY old_api AS
  -- never_called: nobody knows any more
  PROCEDURE never_called(p_id NUMBER) IS
  BEGIN
    clean_up(p_id);
  END;
  PROCEDURE called_by_name(p_id NUMBER) IS
  BEGIN
    DELETE FROM salary_log WHERE id = p_id;
  END;
  PROCEDURE yearly IS
  BEGIN
    NULL;
  END;
END old_api;
/
`,
  'db/clean_up.sql': `CREATE OR REPLACE PROCEDURE clean_up(p_id NUMBER) IS
BEGIN
  DELETE FROM salary_log WHERE id = p_id;
END clean_up;
/
`,
  'db/alone.sql': `CREATE OR REPLACE PROCEDURE alone_by_name IS BEGIN NULL; END;
/
CREATE OR REPLACE PROCEDURE from_the_loader IS BEGIN NULL; END;
/
CREATE OR REPLACE PROCEDURE from_the_web IS BEGIN NULL; END;
/
CREATE OR REPLACE PROCEDURE only_tested IS BEGIN NULL; END;
/
CREATE OR REPLACE PROCEDURE from_a_secret IS BEGIN NULL; END;
/
`,
  // `yearly` of this package is run, the one of old_api is not
  'db/reports_api.pkb': `CREATE OR REPLACE PACKAGE BODY reports_api AS
  PROCEDURE yearly IS
  BEGIN
    run_jobs;
  END;
END reports_api;
/
`,
  'db/nightly.sql': 'exec reports_api.yearly;\n',
  'db/check_salary.trg.sql': `CREATE OR REPLACE TRIGGER check_salary BEFORE UPDATE ON salary_log FOR EACH ROW
BEGIN
  NULL;
END;
/
`,
  'db/tests/test_only.sql': 'exec only_tested;\n',
  // No parser reads this one
  'load/jobs.ctl': 'LOAD DATA INFILE * INTO TABLE job_table (id, routine)\nBEGINDATA\n3,FROM_THE_LOADER\n',
  '.secret.sql': 'exec from_a_secret;\n',
  'secret/run.sql': 'exec from_a_secret;\n',
  'README.md': '# Payroll\n\n`never_called` was for the move of 1999.\n',

  'cobol/PAYROLL.cbl': cobol('IDENTIFICATION DIVISION.', 'PROGRAM-ID. PAYROLL.', 'PROCEDURE DIVISION.', 'MAIN-PARA.', '    CALL "TAXCALC".', '    STOP RUN.', 'NEVER-PARA.', '    DISPLAY "X".'),
  'cobol/TAXCALC.cbl': cobol('IDENTIFICATION DIVISION.', 'PROGRAM-ID. TAXCALC.', 'PROCEDURE DIVISION.', 'MAIN-PARA.', '    STOP RUN.'),
  'cobol/OLDPROG.cbl': cobol('IDENTIFICATION DIVISION.', 'PROGRAM-ID. OLDPROG.', 'PROCEDURE DIVISION.', 'MAIN-PARA.', '    STOP RUN.'),
  'jobs/PAYJOB.jcl': ["//PAYJOB   JOB (ACCT),'PAY',CLASS=A", '//STEP010  EXEC PGM=PAYROLL', ''].join('\n'),

  'package.json': '{ "name": "shop", "dependencies": { "express": "^4" }, "scripts": { "start": "node api/server.ts" } }\n',
  'api/server.ts': `import express from 'express'
import { listOrders, oldReport } from './orders'
const app = express()
app.get('/orders/:id', listOrders)
app.post('/reports/old', oldReport)
app.listen(3000)
`,
  'office/Dockerfile': 'FROM node:22\nCOPY src /app\nCMD ["node", "/app/server.ts"]\n',
  'office/src/server.ts': `import express from 'express'
const office = express()
office.get('/office/keys', (req: any, res: any) => res.json([]))
office.listen(8081)
`,
  // two files that somebody starts, and one that others import
  'tools/digest.py': 'import textwrap\n\nfrom paper import wide\n\n\ndef main():\n    print(textwrap.fill(wide()))\n\n\nif __name__ == "__main__":\n    main()\n',
  'tools/paper.py': 'def wide():\n    return "a page"\n',
  'tools/rotate_logs.sh': 'mv app.log app.log.1\n',
  'api/orders.ts': `export function listOrders(req: any, res: any) { res.json([]) }
export function oldReport(req: any, res: any) { db.run('BEGIN from_the_web; END;') }
export function neverWired(req: any, res: any) { res.json([]) }
`,
  'api/island.ts': `export function islandOne() { return islandTwo() }
function islandTwo() { return 1 }
`,
  'java/Old.java': `package shop;
public class Old {
  private int unusedPrivate() { return 1; }
  public int calledFromTheTable() { return 2; }
}
`,
  'java/App.java': `package shop;
public class App {
  public static void main(String[] args) { System.out.println(new Old()); }
}
`,
  'db/java_jobs.sql': "INSERT INTO job_table VALUES (4, 'shop.Old#calledFromTheTable');\n",
}
