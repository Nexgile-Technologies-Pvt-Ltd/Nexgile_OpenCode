       IDENTIFICATION DIVISION.
       PROGRAM-ID. PRMDUE02.
      * Every night: which premiums were not paid, and what follows.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT POLICY-FILE ASSIGN TO POLICY
                  ORGANIZATION IS INDEXED ACCESS IS SEQUENTIAL
                  RECORD KEY IS FD-POL-NUMBER
                  FILE STATUS IS WS-POLICY-STATUS.
           SELECT LETTER-FILE ASSIGN TO LETTERS.
       DATA DIVISION.
       FILE SECTION.
       FD  POLICY-FILE.
       01  FD-POLICY.
           05  FD-POL-NUMBER           PIC X(10).
           05  FILLER                  PIC X(110).
       FD  LETTER-FILE.
       01  LETTER-LINE                 PIC X(132).
       WORKING-STORAGE SECTION.
           COPY POLREC.
           COPY POLCODES.
           COPY ERRAREA.
       01  WS-POLICY-STATUS            PIC XX.
           88  POLICY-OK               VALUE '00'.
           88  POLICY-END              VALUE '10'.
       01  WS-TODAY                    PIC 9(8).
       01  WS-DAYS-LATE                PIC S9(5) COMP.
       01  WS-FEE                      PIC 9(3)V99.
       01  WS-SINCE-CHECKPOINT         PIC 9(5) VALUE ZERO.
       PROCEDURE DIVISION.
       0000-MAIN.
           PERFORM 0500-START
           PERFORM 1000-NEXT-POLICY
           PERFORM 2000-ONE-POLICY UNTIL POLICY-END
           PERFORM 9000-END
           GOBACK.
       0500-START.
           OPEN I-O POLICY-FILE
           OPEN OUTPUT LETTER-FILE
           ACCEPT WS-TODAY FROM DATE YYYYMMDD
           IF NOT POLICY-OK
              MOVE 'POLICY FILE DOES NOT OPEN' TO ERR-TEXT
              PERFORM 9900-ABEND
           END-IF.
       1000-NEXT-POLICY.
           READ POLICY-FILE NEXT RECORD INTO POLICY-RECORD
           IF NOT POLICY-OK AND NOT POLICY-END
              PERFORM 9900-ABEND
           END-IF.
       2000-ONE-POLICY.
           MOVE POL-STATE TO WS-STATE
           IF ST-IN-FORCE OR ST-REMINDED
              PERFORM 2100-DAYS-LATE
              PERFORM 2200-REMIND
              PERFORM 2300-LAPSE
           END-IF
           PERFORM 8000-CHECKPOINT
           PERFORM 1000-NEXT-POLICY.
       2100-DAYS-LATE.
           CALL 'DATEDAYS' USING POL-PAID-UNTIL WS-TODAY WS-DAYS-LATE.
      * The first letter after 14 days is free, the second costs.
       2200-REMIND.
           IF WS-DAYS-LATE > 14 AND POL-REMINDERS = 0
              MOVE ZERO TO WS-FEE
              PERFORM 3000-WRITE-LETTER
           END-IF
           IF WS-DAYS-LATE > 28 AND POL-REMINDERS = 1
              MOVE 5.00 TO WS-FEE
              ADD WS-FEE TO POL-PREMIUM
              PERFORM 3000-WRITE-LETTER
           END-IF.
      * Sixty days without money and two letters: the contract ends.
       2300-LAPSE.
           IF WS-DAYS-LATE > 60 AND POL-REMINDERS >= 2
              AND POL-SAVED < POL-PREMIUM
              MOVE 'L' TO POL-STATE
              MOVE WS-TODAY TO POL-END-DATE
              REWRITE FD-POLICY FROM POLICY-RECORD
           END-IF.
       3000-WRITE-LETTER.
           ADD 1 TO POL-REMINDERS
           MOVE 'R' TO POL-STATE
           STRING 'PLEASE PAY ' POL-NUMBER DELIMITED BY SIZE
                  INTO LETTER-LINE
           WRITE LETTER-LINE
           REWRITE FD-POLICY FROM POLICY-RECORD.
       8000-CHECKPOINT.
           ADD 1 TO WS-SINCE-CHECKPOINT
           IF WS-SINCE-CHECKPOINT >= 500
              CALL 'CHKPOINT' USING POL-NUMBER
              MOVE ZERO TO WS-SINCE-CHECKPOINT
           END-IF.
       9000-END.
           CLOSE POLICY-FILE LETTER-FILE.
       9900-ABEND.
           MOVE 'PRMDUE02' TO ERR-PROGRAM
           MOVE WS-POLICY-STATUS TO ERR-FILE-STATUS
           CALL 'ERRLOG' USING ERROR-AREA
           CALL 'CEE3ABD'.
