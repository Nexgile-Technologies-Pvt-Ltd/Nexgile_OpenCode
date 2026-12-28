      * Where a program says what went wrong.
       01  ERROR-AREA.
           05  ERR-PROGRAM             PIC X(8).
           05  ERR-PARAGRAPH           PIC X(30).
           05  ERR-FILE-STATUS         PIC XX.
           05  ERR-TEXT                PIC X(60).
       01  RETURN-AREA                 PIC S9(4) COMP.
