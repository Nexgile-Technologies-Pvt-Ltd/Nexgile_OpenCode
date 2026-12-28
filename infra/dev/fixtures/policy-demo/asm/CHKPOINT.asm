* Takes a checkpoint, so that a job goes on where it stopped.
CHKPOINT CSECT
         STM   14,12,12(13)
         LR    12,15
         USING CHKPOINT,12
         L     2,0(1)
         MVC   LASTKEY,0(2)
         CHKPT CHKDCB,CHKID,8
         LTR   15,15
         BZ    LEAVE
         WTO   'CHECKPOINT NOT TAKEN'
LEAVE    L     14,12(13)
         LM    0,12,20(13)
         SR    15,15
         BR    14
LASTKEY  DS    CL10
CHKID    DS    CL8
CHKDCB   DCB   DDNAME=SYSCKPT,DSORG=PS,MACRF=(W)
         END
