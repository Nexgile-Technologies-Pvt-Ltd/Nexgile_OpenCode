-- two views in one file, as the editor of the database saves them
CREATE OR REPLACE VIEW shop.metrics.stock
  WITH METRICS
  LANGUAGE YAML
  COMMENT 'Products that are sold at the moment'
AS $$
version: 1.1
source: shop.public.products
filter: active
joins:
  - name: sold
    source: shop.public.order_lines
    using: [id]
    cardinality: one_to_many
dimensions:
  - name: category
    expr: category
measures:
  - name: active_products
    expr: "count(*)"
  - name: value_of_stock
    expr: "sum(price * stock)"
  - name: highest_price
    expr: "max(price)"
  - name: childrens_products
    expr: "count_if(category = 'Children\\'s')"
  - name: wide_products
    expr: "count_if(`größe` = 'XL \"wide\"')"
  - name: pieces_of_active
    expr: "sum(sold.quantity)"
$$;

GRANT SELECT ON VIEW shop.metrics.stock TO `everybody`;

create view shop.metrics.cheap_stock with metrics language yaml as
$$
version: 1.1
source: shop.metrics.stock
filter: category IN ('Books', 'Toys')
fields:
  - expr: source.*
measures:
  - expr: source.*
  - name: books_and_toys
    expr: "MEASURE(source.active_products)"
  - name: worth_per_product
    expr: "MEASURE(value_of_stock) / MEASURE(source.active_products)"
  - name: hidden_column
    expr: "SUM(stock)"
$$;
