CREATE OR REPLACE PACKAGE salary_api AS
  PROCEDURE raise_salary(p_employee NUMBER, p_new NUMBER);
  FUNCTION salary_of(p_employee NUMBER) RETURN NUMBER;
END salary_api;
/
