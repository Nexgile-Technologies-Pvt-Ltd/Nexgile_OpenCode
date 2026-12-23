//STMTPROC PROC HLQ=BANK                                                STMT0010
//PRINT    EXEC PGM=STMTPRT                                             STMT0020
//ACCTIN   DD DSN=&HLQ..ACCOUNTS.NEW,DISP=SHR                           STMT0030
//STMTOUT  DD SYSOUT=A                                                  STMT0040
//         PEND                                                         STMT0050
