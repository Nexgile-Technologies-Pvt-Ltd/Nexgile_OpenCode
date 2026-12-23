CLASS zcl_pur_release DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    "! Who releases a purchase order: nobody up to the plant's limit, above it the release code of the limit.
    METHODS release_code
      IMPORTING iv_plant       TYPE werks_d
                iv_amount      TYPE wrbtr
      RETURNING VALUE(rv_code) TYPE frgco.
ENDCLASS.

CLASS zcl_pur_release IMPLEMENTATION.
  METHOD release_code.
    SELECT SINGLE limit_eur, release_code FROM zpur_limits
      WHERE werks = @iv_plant
      INTO @DATA(ls_limit).
    IF sy-subrc = 0 AND iv_amount > ls_limit-limit_eur.
      rv_code = ls_limit-release_code.
    ENDIF.
  ENDMETHOD.
ENDCLASS.
