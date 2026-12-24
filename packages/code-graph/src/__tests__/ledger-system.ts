/** Batch jobs that share one ledger: what a job does with it stands in its program and not in its DD card. */

const cobol = (...lines: string[]) => lines.map(line => `       ${line}\n`).join('')
const jcl = (...lines: string[]) => lines.map(line => `${line}\n`).join('')

const online = (name: string, command: string) => cobol('IDENTIFICATION DIVISION.', `PROGRAM-ID. ${name}.`, 'PROCEDURE DIVISION.', 'A-PARA.', `    EXEC CICS ${command} FILE('CUSTDAT')`, '      INTO(WS-A) RIDFLD(WS-K)', '    END-EXEC.', '    GOBACK.')

export const LEDGER_SYSTEM: Record<string, string> = {
  // It starts a program that calls the one which rewrites the ledger. SHR says nothing of that
  'jobs/POST.jcl': jcl("//POST     JOB (ACCT),'POST',CLASS=A", '//S1       EXEC PGM=POSTING', '//LEDGER   DD DSN=PROD.LEDGER.KSDS,DISP=SHR', '//DAILY    DD DSN=PROD.DAILY,DISP=SHR', '//WORK     DD DSN=&&WORK,DISP=(NEW,PASS)'),
  'cobol/POSTING.cbl': cobol('IDENTIFICATION DIVISION.', 'PROGRAM-ID. POSTING.', 'PROCEDURE DIVISION.', 'A-PARA.', '    CALL "WRITER".', '    GOBACK.'),
  'cobol/WRITER.cbl': cobol('IDENTIFICATION DIVISION.', 'PROGRAM-ID. WRITER.', 'ENVIRONMENT DIVISION.', 'INPUT-OUTPUT SECTION.', 'FILE-CONTROL.', '    SELECT LEDGER-FILE ASSIGN TO LEDGER', '           ORGANIZATION IS INDEXED.', 'DATA DIVISION.', 'FILE SECTION.', 'FD  LEDGER-FILE.', '01  LEDGER-REC PIC X(80).', 'PROCEDURE DIVISION.', 'A-PARA.',
    "    DISPLAY 'OPEN INPUT LEDGER-FILE'", '    OPEN I-O LEDGER-FILE', '    REWRITE LEDGER-REC', '    CLOSE LEDGER-FILE.', '    GOBACK.'),
  // and OLD does not say that it writes
  'jobs/CLOSE.jcl': jcl("//CLOSE    JOB (ACCT),'CLOSE',CLASS=A", '//S1       EXEC PGM=CLOSING', '//REPORT   DD DSN=PROD.REPORT,DISP=(NEW,CATLG)', '//LEDGER   DD DSN=PROD.LEDGER.KSDS,DISP=OLD'),
  'cobol/CLOSING.cbl': cobol('IDENTIFICATION DIVISION.', 'PROGRAM-ID. CLOSING.', 'ENVIRONMENT DIVISION.', 'INPUT-OUTPUT SECTION.', 'FILE-CONTROL.', '    SELECT LEDGER-FILE ASSIGN TO LEDGER.', '    SELECT REPORT-FILE ASSIGN TO REPORT.', 'DATA DIVISION.', 'FILE SECTION.', 'FD  LEDGER-FILE.', '01  LEDGER-REC PIC X(80).', 'FD  REPORT-FILE.', '01  REPORT-REC PIC X(80).', 'PROCEDURE DIVISION.', 'A-PARA.',
    '    OPEN OUTPUT REPORT-FILE', '         INPUT LEDGER-FILE.', '    GOBACK.'),
  // the system's own programs: a copy into the ledger, and a sort of it
  'jobs/COPY.jcl': jcl("//COPY     JOB (ACCT),'COPY',CLASS=A", '//S1       EXEC PGM=IDCAMS', '//IN       DD DSN=PROD.LEDGER.FLAT,DISP=SHR', '//OUT      DD DSN=PROD.LEDGER.KSDS,DISP=SHR', '//SYSIN    DD *', '  REPRO INFILE(IN) OUTFILE(OUT)', '/*', '//S2       EXEC PGM=SORT', '//SORTIN   DD DSN=PROD.LEDGER.KSDS,DISP=OLD', '//SORTOUT  DD DSN=PROD.SORTED,DISP=SHR', '//WORK     DD DSN=&&WORK,DISP=(NEW,PASS)'),
  // a job that has the name of the DD card
  'jobs/LEDGER.jcl': jcl("//LEDGER   JOB (ACCT),'DEFINE',CLASS=A", '//S1       EXEC PGM=IEFBR14', '//D        DD DSN=PROD.OTHER,DISP=(NEW,CATLG)'),
  'cobol/SHOWCUST.cbl': online('SHOWCUST', 'READ'),
  'cobol/EDITCUST.cbl': online('EDITCUST', 'REWRITE'),
}
