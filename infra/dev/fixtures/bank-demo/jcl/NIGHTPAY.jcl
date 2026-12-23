//NIGHTPAY JOB (BANK,001),'PAY OF THE NIGHT',CLASS=A,MSGCLASS=X         NIGH0010
//*  CREDITS INTEREST, TAKES FEES, PRINTS THE STATEMENTS.               NIGH0020
//INTEREST EXEC PGM=INTCALC                                             NIGH0030
//ACCTIN   DD DSN=BANK.ACCOUNTS,DISP=SHR                                NIGH0040
//ACCTOUT  DD DSN=BANK.ACCOUNTS.NEW,DISP=(NEW,CATLG)                    NIGH0050
//*  A PROGRAM WITH DB2 RUNS UNDER TSO                                  NIGH0060
//FEES     EXEC PGM=IKJEFT01,COND=(0,NE,INTEREST)                       NIGH0070
//SYSTSIN  DD *                                                         NIGH0080
  DSN SYSTEM(DB2P)                                                      NIGH0090
  RUN PROGRAM(FEECHECK) PLAN(FEEPLAN)                                   NIGH0100
  END                                                                   NIGH0110
/*                                                                      NIGH0120
//*  THE STATEMENTS WAIT FOR BOTH: A RETURN CODE OVER 4 STOPS THEM      NIGH0130
//PRINT    EXEC STMTPROC,COND=(4,LT)                                    NIGH0140
