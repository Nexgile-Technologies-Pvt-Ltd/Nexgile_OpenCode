# @nexgile/platform-client

**Product:** Cloud (product 2) and Specs (product 3)

Typed client of `apps/platform-api`.

Used by `apps/web`, and later by the desktop app to sign in to the cloud product and pull spec work items.
It must stay browser-safe (no Node-only imports).

## Status

- `defineRoute` and the route types (`RouteDef`, `NonJsonResponse`, `RouteParams`, `RouteBody`, `RouteResponse`);
- `ERROR_CODES` (code, status, i18n key), `ApiErrorBody` and its schema;
- `ROUTES`, the route table both the service and the web app use (health routes today).

The typed fetch client is added by PLT-13. See [docs/cloud/platform-api.md](../../docs/cloud/platform-api.md).
