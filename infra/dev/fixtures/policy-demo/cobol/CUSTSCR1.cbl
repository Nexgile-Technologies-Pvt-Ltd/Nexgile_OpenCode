       IDENTIFICATION DIVISION.
       PROGRAM-ID. CUSTSCR1.
      * The screen on which the office changes a contract.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
           COPY POLREC.
           COPY POLCODES.
       01  WS-MESSAGE                  PIC X(50).
       01  WS-RESP                     PIC S9(8) COMP.
       01  WS-OPERATOR-ROLE            PIC X.
       01  WS-NEW-SUM                  PIC S9(9)V99 COMP-3.
       PROCEDURE DIVISION.
       0000-MAIN.
           EVALUATE EIBAID
              WHEN DFHENTER PERFORM 2000-CHANGE
              WHEN DFHPF3   PERFORM 9000-LEAVE
              WHEN OTHER    PERFORM 1000-SEND-SCREEN
           END-EVALUATE
           EXEC CICS RETURN TRANSID('CU01') END-EXEC.
       1000-SEND-SCREEN.
           EXEC CICS SEND MAP('CUSTM1') MAPSET('CUSTSET')
                ERASE FREEKB
           END-EXEC.
       1100-RECEIVE-SCREEN.
           EXEC CICS RECEIVE MAP('CUSTM1') MAPSET('CUSTSET')
                RESP(WS-RESP)
           END-EXEC
           IF WS-RESP NOT = DFHRESP(NORMAL)
              MOVE 'SCREEN COULD NOT BE READ' TO WS-MESSAGE
              PERFORM 1000-SEND-SCREEN
           END-IF.
       2000-CHANGE.
           PERFORM 1100-RECEIVE-SCREEN
           PERFORM 2100-MAY-CHANGE
           IF WS-MESSAGE = SPACES
              PERFORM 2200-NEW-SUM
              PERFORM 3000-SAVE
           END-IF
           PERFORM 1000-SEND-SCREEN.
       2100-MAY-CHANGE.
           MOVE SPACES TO WS-MESSAGE
           MOVE POL-STATE TO WS-STATE
           IF NOT ST-MAY-BE-CHANGED
              MOVE 'THIS CONTRACT HAS ENDED' TO WS-MESSAGE
           END-IF
           IF WS-NEW-SUM > 250000 AND WS-OPERATOR-ROLE NOT = 'M'
              MOVE 'ONLY A MANAGER MAY DO THIS' TO WS-MESSAGE
           END-IF.
      * More than a fifth more needs a new health form: the sum is cut,
      * and the record is freed for others.
       2200-NEW-SUM.
           IF WS-NEW-SUM > POL-SUM-INSURED * 1.20
              COMPUTE WS-NEW-SUM = POL-SUM-INSURED * 1.20
              MOVE 'NEW HEALTH FORM NEEDED FOR MORE' TO WS-MESSAGE
           END-IF
           MOVE WS-NEW-SUM TO POL-SUM-INSURED
           EXEC CICS UNLOCK FILE('POLICY') RESP(WS-RESP) END-EXEC
           EXEC CICS FREEMAIN DATAPOINTER(ADDRESS OF WS-MESSAGE)
           END-EXEC.
       3000-SAVE.
           EXEC CICS REWRITE FILE('POLICY') FROM(POLICY-RECORD)
                RESP(WS-RESP)
           END-EXEC
           IF WS-RESP NOT = DFHRESP(NORMAL)
              MOVE 'COULD NOT BE SAVED, TRY AGAIN' TO WS-MESSAGE
              EXEC CICS SYNCPOINT ROLLBACK END-EXEC
           END-IF.
       9000-LEAVE.
           EXEC CICS XCTL PROGRAM('MENU01') END-EXEC.
