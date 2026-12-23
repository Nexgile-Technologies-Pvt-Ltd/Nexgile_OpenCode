/**
 * A made-up shop: 30 tables, of which two hold settings (`T_LIMITS`, `T_SHIPPING_RATES`); the others hold what the
 * business does, though some are only read, some are named like settings, and one is made nowhere here. With what makes
 * the choice hard: a script fills the two, a test writes one of them, and a customer has preferences and limits of their own.
 */
const table = (name: string, columns: string) => `CREATE TABLE ${name} (\n  ${columns.split(', ').join(',\n  ')}\n);\n`

/** Written by the code, each by a procedure of its own. */
const WRITTEN = [
  'customers', 'customer_addresses', 'orders', 'order_lines', 'order_status_history', 'invoices', 'invoice_lines', 'payments', 'refunds', 'credit_notes', 'products', 'product_prices', 'categories', 'stock',
  'stock_movements', 'warehouses', 'suppliers', 'purchase_orders', 'deliveries', 'returns', 'complaints', 'newsletters',
]

export const SHOP_SYSTEM: Record<string, string> = {
  'db/tables.sql': [
    ...WRITTEN.map(name => table(name, 'id NUMBER, name VARCHAR2(100), amount NUMBER, changed_at DATE')),
    // Settings
    table('t_limits', 'customer_type VARCHAR2(20), country CHAR(2), max_amount NUMBER, valid_from DATE'),
    table('t_shipping_rates', 'zone VARCHAR2(10), weight_class VARCHAR2(10), fee NUMBER'),
    // Named like settings, or only read, and none
    table('customer_settings', 'customer_id NUMBER, setting_key VARCHAR2(50), setting_value VARCHAR2(200)'),
    table('credit_limits', 'customer_id NUMBER, max_amount NUMBER, min_amount NUMBER'),
    table('order_archive', 'id NUMBER, amount NUMBER'),
    table('price_rules_log', 'id NUMBER, rule_text VARCHAR2(200)'),
    table('loyalty_members', 'member_id NUMBER, points NUMBER'),
  ].join('\n'),
  'db/seed.sql': "INSERT INTO t_limits VALUES ('NEW', 'DE', 5000, DATE '2020-01-01');\nINSERT INTO t_shipping_rates VALUES ('EU', 'S', 4.9);\n",
  'db/shop_api.pkb': `CREATE OR REPLACE PACKAGE BODY shop_api AS
${WRITTEN.map(name => `  PROCEDURE save_${name}(p_id NUMBER, p_amount NUMBER) IS
  BEGIN
    UPDATE ${name} SET amount = p_amount WHERE id = p_id;
  END;
`).join('')}
  PROCEDURE save_setting(p_customer NUMBER, p_key VARCHAR2, p_value VARCHAR2) IS
  BEGIN
    UPDATE customer_settings SET setting_value = p_value WHERE customer_id = p_customer AND setting_key = p_key;
  END;
  PROCEDURE log_rule(p_text VARCHAR2) IS
  BEGIN
    INSERT INTO price_rules_log (rule_text) VALUES (p_text);
  END;
END shop_api;
/
`,
  'db/order_check.pkb': `CREATE OR REPLACE PACKAGE BODY order_check AS
  FUNCTION may_order(p_customer NUMBER, p_type VARCHAR2, p_country VARCHAR2, p_amount NUMBER) RETURN BOOLEAN IS
    v_max NUMBER;
    v_own NUMBER;
  BEGIN
    SELECT max_amount INTO v_max FROM t_limits WHERE customer_type = p_type AND country = p_country;
    SELECT max_amount INTO v_own FROM credit_limits WHERE customer_id = p_customer;
    RETURN p_amount <= LEAST(v_max, v_own);
  END;
  FUNCTION shipping(p_zone VARCHAR2) RETURN NUMBER IS
    v_fee NUMBER;
  BEGIN
    SELECT fee INTO v_fee FROM t_shipping_rates WHERE zone = p_zone;
    RETURN v_fee;
  END;
  FUNCTION old_total RETURN NUMBER IS
    v_sum NUMBER;
  BEGIN
    SELECT SUM(amount) INTO v_sum FROM order_archive;
    SELECT SUM(points) INTO v_sum FROM loyalty_members;
    SELECT SUM(amount) INTO v_sum FROM partner_orders_archive;
    RETURN v_sum;
  END;
END order_check;
/
`,
  'test/ut_order_check.sql': "CREATE OR REPLACE PROCEDURE ut_limit IS\nBEGIN\n  UPDATE t_limits SET max_amount = 1 WHERE customer_type = 'NEW';\nEND;\n/\n",
}
/** Those that a file makes, and `partner_orders_archive`, which none does. */
export const SHOP_TABLES = WRITTEN.length + 8
