CREATE TABLE employees (
  id          NUMBER        PRIMARY KEY,
  name        VARCHAR2(80)  NOT NULL,
  salary      NUMBER(9, 2)  NOT NULL,
  left_on     DATE
);

CREATE TABLE salary_changes (
  employee_id NUMBER        NOT NULL REFERENCES employees (id),
  changed_on  DATE          NOT NULL,
  old_salary  NUMBER(9, 2)  NOT NULL,
  changed_by  VARCHAR2(30)  NOT NULL
);

CREATE TABLE payslips (
  employee_id NUMBER        NOT NULL REFERENCES employees (id),
  month       CHAR(7)       NOT NULL,
  gross       NUMBER(9, 2)  NOT NULL,
  PRIMARY KEY (employee_id, month)
);
