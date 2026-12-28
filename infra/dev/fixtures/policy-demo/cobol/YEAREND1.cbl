       IDENTIFICATION DIVISION.
       PROGRAM-ID. YEAREND1.
      * On 31 December: the bonus, and the letter to each customer.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
           COPY POLREC.
       01  WS-BONUS                    PIC S9(7)V99 COMP-3.
       01  WS-MONTHS                   PIC S9(5) COMP.
       01  WS-LINE-COUNT               PIC 99 VALUE 99.
       01  WS-PAGE                     PIC 9(4) VALUE ZERO.
       01  WS-YEAR-END                 PIC 9(8).
       01  HEAD-LINE.
           05  FILLER  PIC X(30) VALUE 'HARBOUR LIFE'.
           05  FILLER  PIC X(30) VALUE 'YOUR CONTRACT THIS YEAR'.
           05  HD-PAGE PIC ZZZ9.
       01  SQL-ERROR                   PIC X(60).
       PROCEDURE DIVISION.
       0000-MAIN.
           PERFORM 0100-YEAR
           PERFORM 1000-CONNECT
           PERFORM 1500-ALL-CONTRACTS
           PERFORM 9000-DISCONNECT
           GOBACK.
       0100-YEAR.
           ACCEPT WS-YEAR-END FROM DATE YYYYMMDD
           MOVE 1231 TO WS-YEAR-END(5:4).
       1000-CONNECT.
           EXEC SQL CONNECT TO POLICYDB END-EXEC
           IF SQLCODE NOT = 0
              MOVE SQLERRMC TO SQL-ERROR
              DISPLAY SQL-ERROR
              STOP RUN
           END-IF.
       1500-ALL-CONTRACTS.
           EXEC SQL DECLARE ALLPOL CURSOR FOR
              SELECT * FROM POLICY WHERE STATE IN ('F', 'R')
           END-EXEC
           EXEC SQL OPEN ALLPOL END-EXEC
           PERFORM UNTIL SQLCODE = 100
              EXEC SQL FETCH ALLPOL INTO :POLICY-RECORD END-EXEC
              PERFORM 2000-BONUS
              PERFORM 2100-NO-BONUS-WITH-DEBT
              PERFORM 3000-LETTER
           END-PERFORM
           EXEC SQL CLOSE ALLPOL END-EXEC.
      * 1.25 percent of what was saved, from the first full year on.
       2000-BONUS.
           MOVE ZERO TO WS-BONUS
           CALL 'DATEMON' USING POL-START-DATE WS-YEAR-END WS-MONTHS
           IF WS-MONTHS >= 12
              COMPUTE WS-BONUS ROUNDED = POL-SAVED * 0.0125
           END-IF.
       2100-NO-BONUS-WITH-DEBT.
           IF POL-STATE = 'R'
              MOVE ZERO TO WS-BONUS
           END-IF
           ADD WS-BONUS TO POL-SAVED.
       3000-LETTER.
           IF WS-LINE-COUNT > 60
              PERFORM 3100-NEW-PAGE
           END-IF
           DISPLAY POL-NUMBER ' ' POL-SAVED ' ' WS-BONUS
           ADD 1 TO WS-LINE-COUNT.
       3100-NEW-PAGE.
           ADD 1 TO WS-PAGE
           MOVE WS-PAGE TO HD-PAGE
           DISPLAY HEAD-LINE
           MOVE ZERO TO WS-LINE-COUNT.
       9000-DISCONNECT.
           EXEC SQL COMMIT END-EXEC
           EXEC SQL CONNECT RESET END-EXEC.
