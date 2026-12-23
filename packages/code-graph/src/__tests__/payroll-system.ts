/** A small old system: Oracle tables and packages, COBOL programs, a job that runs them, a script and some TypeScript. */

const cobol = (...lines: string[]) => lines.map(line => `       ${line}\n`).join('')

export const PAYROLL_SYSTEM: Record<string, string> = {
  'db/tables.sql': `CREATE TABLE hr.employees (id NUMBER PRIMARY KEY, name VARCHAR2(80), salary NUMBER);
CREATE TABLE salary_log (id NUMBER, old_salary NUMBER);
CREATE VIEW well_paid AS SELECT id, salary FROM hr.employees WHERE salary > 1000;
`,
  'db/check_salary.trg.sql': `CREATE OR REPLACE TRIGGER check_salary BEFORE UPDATE ON hr.employees FOR EACH ROW
BEGIN
  IF :new.salary > 9000 THEN raise_application_error(-20001, 'too much'); END IF;
END;
/
`,
  'db/payroll_api.pks': `CREATE OR REPLACE PACKAGE payroll_api AS
  PROCEDURE raise_salary(p_id NUMBER);
  FUNCTION pay_of(p_id NUMBER) RETURN NUMBER;
  PROCEDURE yearly;
  PROCEDURE rename(p_id NUMBER);
END payroll_api;
/
`,
  'db/payroll_api.pkb': `CREATE OR REPLACE PACKAGE BODY payroll_api AS
  PROCEDURE raise_salary(p_id NUMBER) IS
  BEGIN
    INSERT INTO salary_log VALUES (p_id, 1);
    UPDATE hr.employees
       SET salary = salary + 1 WHERE id = p_id;
  END;
  FUNCTION pay_of(p_id NUMBER) RETURN NUMBER IS n NUMBER;
  BEGIN
    SELECT salary INTO n FROM hr.employees WHERE id = p_id;
    RETURN n;
  END;
  PROCEDURE yearly IS
  BEGIN
    raise_salary(pay_of(1));
  END;
  PROCEDURE rename(p_id NUMBER) IS
  BEGIN
    UPDATE hr.employees SET name = 'x' WHERE id = p_id;
  END;
END payroll_api;
/
`,
  'reports/report_api.pkb': `CREATE OR REPLACE PACKAGE BODY report_api AS
  PROCEDURE yearly IS n NUMBER;
  BEGIN
    n := payroll_api.pay_of(2);
    DELETE FROM archive.old_pay;
  END;
END report_api;
/
`,
  'reports/nightly.sql': 'exec payroll_api.yearly;\n',
  'cobol/PAYROLL.cbl': cobol('IDENTIFICATION DIVISION.', 'PROGRAM-ID. PAYROLL.', 'DATA DIVISION.', 'WORKING-STORAGE SECTION.', '01 WS-SALARY PIC 9(9).', 'PROCEDURE DIVISION.', 'MAIN-PARA.',
    '    CALL "TAXCALC".', '    STOP RUN.'),
  'cobol/TAXCALC.cbl': cobol('IDENTIFICATION DIVISION.', 'PROGRAM-ID. TAXCALC.', 'DATA DIVISION.', 'WORKING-STORAGE SECTION.', '01 WS-SALARY PIC 9(9).', 'PROCEDURE DIVISION.', 'MAIN-PARA.',
    '    PERFORM READ-EMP.', '    STOP RUN.', 'READ-EMP.', '    EXEC SQL', '      SELECT COUNT(*) INTO :WS-SALARY', '        FROM EMPLOYEES', '    END-EXEC.'),
  'jobs/PAYJOB.jcl': ["//PAYJOB   JOB (ACCT),'PAY',CLASS=A", '//STEP010  EXEC PGM=PAYROLL', '//STEP020  EXEC PGM=TAXCALC', '//OUTFILE  DD DSN=PROD.PAY.OUTPUT,DISP=(NEW,CATLG)', '//STEP030  EXEC PGM=IEFBR14', '//INFILE   DD DSN=PROD.PAY.OUTPUT,DISP=SHR', ''].join('\n'),
  'jobs/SENDJOB.jcl': "//SENDJOB  JOB (ACCT),'SEND'\n//SEND     EXEC ELSEWHER\n",
  'web/pay.ts': `export function payOf(id: number): number {
  return id
}
export class PayService {
  pay(id: number) { return payOf(id) }
}
`,
  'web/page.ts': `import { payOf, PayService } from './pay'
export type Unused = typeof payOf
export function page() { return new PayService().pay(1) }
`,
  'web/__tests__/pay.test.ts': "import { payOf } from '../pay'\ntest('pay', () => { expect(payOf(1)).toBe(1) })\n",
}

/** Another table with a column of the same name, and a program that uses only that one. */
export const OFFERS: Record<string, string> = {
  'crm/tables.sql': 'CREATE TABLE offers (\n  id NUMBER,\n  salary NUMBER\n);\n',
  'crm/offers.pkb': `CREATE OR REPLACE PACKAGE BODY offers_api AS
  PROCEDURE raise_offer IS
  BEGIN
    UPDATE offers SET salary = salary + 1;
  END;
END offers_api;
/
`,
}
