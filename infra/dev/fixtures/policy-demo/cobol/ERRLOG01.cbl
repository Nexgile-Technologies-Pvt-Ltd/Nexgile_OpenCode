       IDENTIFICATION DIVISION.
       PROGRAM-ID. ERRLOG.
      * Writes what went wrong into the log of the night.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT LOG-FILE ASSIGN TO ERRLOG.
       DATA DIVISION.
       FILE SECTION.
       FD  LOG-FILE.
       01  LOG-LINE                    PIC X(132).
       WORKING-STORAGE SECTION.
       01  WS-OPEN                     PIC X VALUE 'N'.
       01  WS-NOW                      PIC X(21).
       LINKAGE SECTION.
           COPY ERRAREA.
       PROCEDURE DIVISION USING ERROR-AREA.
       0000-MAIN.
           PERFORM 1000-OPEN-ONCE
           PERFORM 2000-WRITE
           GOBACK.
       1000-OPEN-ONCE.
           IF WS-OPEN = 'N'
              OPEN EXTEND LOG-FILE
              MOVE 'Y' TO WS-OPEN
           END-IF.
       2000-WRITE.
           MOVE FUNCTION CURRENT-DATE TO WS-NOW
           STRING WS-NOW ' ' ERR-PROGRAM ' ' ERR-PARAGRAPH ' '
                  ERR-FILE-STATUS ' ' ERR-TEXT
                  DELIMITED BY SIZE INTO LOG-LINE
           WRITE LOG-LINE.
