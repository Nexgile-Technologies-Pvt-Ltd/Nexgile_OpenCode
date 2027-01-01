# Examples of others

Small models that the programs themselves or an open project publish, so that the readers are tried on files that we did not write. Everything else in `bench/models` is made up here.

| Files | From | Licence |
| --- | --- | --- |
| `dbt/events.yml`, `dbt/semantic_manifest.json` | [apache/ossie-converters](https://github.com/apache/ossie-converters), `dbt/tests/fixtures/dbt_v2`, commit `3d3e69c`. dbt 2.0.20 wrote the manifest | Apache-2.0, © The Apache Software Foundation |
| `power-bi/` | The same project, `microsoft/tests/fixtures`, commit `3d3e69c`: one model as TMDL and as JSON, and the folder of a project that Power BI wrote | Apache-2.0, © The Apache Software Foundation |
| `snowflake/cortex_sales.yaml`, `snowflake/cfo_cockpit.yaml`, `snowflake/tpcds.yaml` | The same project, `interop`, `wisdom-semantic-view` (`cfo_cockpit.before.yaml`) and `snowflake/tests` (`example_converted_tpcds_semantic_model.yaml`), commit `3d3e69c` | Apache-2.0, © The Apache Software Foundation |
| `databricks/` | The same project, `databricks/tests/fixtures`, commit `3d3e69c`: three metric views, with joins and with parameters | Apache-2.0, © The Apache Software Foundation |
| `ossie/` | [apache/ossie](https://github.com/apache/ossie), `examples`, commit `409d704`, and from the project above `databricks/tests/fixtures/retail.ossie.yaml` and `microsoft/tests/fixtures/snowflake_semantic_view_0_1_1.yaml`, which has the older form | Apache-2.0, © The Apache Software Foundation |
| `snowflake/revenue_timeseries.yaml` | [Snowflake-Labs/sfguide-getting-started-with-cortex-analyst](https://github.com/Snowflake-Labs/sfguide-getting-started-with-cortex-analyst), commit `871f629`: the example of Snowflake's own guide, in the older form | Apache-2.0, © Snowflake Inc. |

The files are as they were published. Nothing that ships uses them.
