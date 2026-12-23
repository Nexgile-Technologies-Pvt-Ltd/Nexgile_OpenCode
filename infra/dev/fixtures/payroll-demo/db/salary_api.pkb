CREATE OR REPLACE PACKAGE BODY salary_api AS

  FUNCTION salary_of(p_employee NUMBER) RETURN NUMBER IS
    v_salary NUMBER;
  BEGIN
    SELECT salary INTO v_salary FROM employees WHERE id = p_employee AND left_on IS NULL;
    RETURN v_salary;
  END salary_of;

  PROCEDURE raise_salary(p_employee NUMBER, p_new NUMBER) IS
    v_old NUMBER := salary_of(p_employee);
  BEGIN
    IF p_new > v_old * 1.1 THEN
      raise_application_error(-20001, 'A raise of more than 10 percent needs the board');
    END IF;
    INSERT INTO salary_changes (employee_id, changed_on, old_salary, changed_by)
    VALUES (p_employee, SYSDATE, v_old, USER);
    UPDATE employees SET salary = p_new WHERE id = p_employee;
  END raise_salary;

END salary_api;
/
