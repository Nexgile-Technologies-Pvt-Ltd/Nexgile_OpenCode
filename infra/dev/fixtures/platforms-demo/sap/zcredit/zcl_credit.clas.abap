CLASS zcl_credit DEFINITION
  PUBLIC
  FINAL
  CREATE PUBLIC .

  PUBLIC SECTION.
    METHODS release_order
      IMPORTING !iv_amount TYPE netwr
      RAISING   zcx_credit .
ENDCLASS.



CLASS zcl_credit IMPLEMENTATION.


  METHOD release_order.
    AUTHORITY-CHECK OBJECT 'Z_CREDIT'
      ID 'ACTVT' FIELD '02'.
    IF sy-subrc <> 0 AND iv_amount > 25000.
      MESSAGE e017(zcredit) INTO DATA(lv_text).
      RAISE EXCEPTION TYPE zcx_credit.
    ENDIF.
  ENDMETHOD.
ENDCLASS.
