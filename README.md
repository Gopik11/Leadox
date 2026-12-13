# LeadOx — Sales Lead Management

## Requirements

- Node.js 20.6 or newer.
- A C++ build toolchain on platforms where `better-sqlite3` has no prebuilt binary.
- A reverse proxy with HTTPS for hosted deployments.

## Local setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env`.
3. Set distinct `ADMIN_EMAIL` / `ADMIN_PASSWORD` credentials for the default workspace admin and `SUPERADMIN_EMAIL` / `SUPERADMIN_PASSWORD` credentials for the platform administrator. Tenant admin passwords must contain at least 10 characters; Superadmin passwords must contain at least 16 characters.
4. Run `npm start`.
5. Open `http://localhost:3000`.

The default workspace admin manages sales users and business data in the default tenant. The Superadmin signs in through the same local URL but manages tenants only; it cannot access tenant leads or other business records. Create tenant workspaces from the Superadmin screen. Each new tenant receives a generated temporary admin password that is shown once and must be changed before accessing workspace data.

The database is created at `data/leads.db` by default. Keep `.env`, `data/`, and database files out of version control. The local HTTP configuration uses `COOKIE_SECURE=false`; do not use that setting for a production deployment. Email addresses are globally unique across the installation so each login identifies exactly one user.

Run the integration tests with `npm test`.

## Production deployment

The application binds to `127.0.0.1`; expose it through a trusted reverse proxy configured for HTTPS. Set `NODE_ENV=production` and `COOKIE_SECURE=true` in the deployment environment. Startup fails closed if production is configured without secure cookies.

Bootstrap passwords are used only when their initial accounts are created. Changing `ADMIN_PASSWORD` or `SUPERADMIN_PASSWORD` in `.env` does not update an existing password hash. Production startup also refuses the sample `replace-with-*` password values.

To reset the default tenant Admin and Superadmin from the current `.env`, first verify that the running service's `EnvironmentFile`, `WorkingDirectory`, and resolved `DB_PATH` point to the intended installation. Stop the service and take a SQLite-aware backup. Run `npm run reset:bootstrap-passwords` for a dry run, then `npm run reset:bootstrap-passwords -- --apply` to update only mismatching hashes and revoke those accounts' active sessions. The command checks account roles, active state, configured emails, database path, and placeholder values; it does not reset tenant Admins.

Point `www.leadox.cloud` (and optionally the apex `leadox.cloud`) and `app.leadox.cloud` at the reverse proxy. Preserve the request `Host` header when proxying to the Node process: the marketing site is served for `www.leadox.cloud` and `leadox.cloud`, while the authenticated workspace is served on `app.leadox.cloud`. The marketing site's workspace links use `https://app.leadox.cloud/`. Configure TLS certificates and HTTP-to-HTTPS redirects at the proxy for all public hostnames; do not expose port 3000 directly.

The application uses a shared SQLite schema with tenant IDs on tenant-owned records. Every tenant-facing API query is scoped to the signed-in user's tenant, tenant-local uniqueness is enforced for product codes and territory names, and database triggers reject cross-tenant references between users, leads, products, territories, customer records, activities, and targets. Superadmin has a separate role and cannot use tenant business-data endpoints. Tenant suspension blocks existing sessions as well as new logins.

The provided systemd unit is in `deploy/lead-management.service`. Before starting it, create `/opt/leads/app/data` and give it to the `leads` service account. If `DB_PATH` points elsewhere, update the unit's `ReadWritePaths` to that database directory. Set unique, strong `ADMIN_*` and `SUPERADMIN_*` credentials before first production startup; never reuse sample credentials.

On startup, an existing single-tenant database is migrated into the `default` workspace without changing existing user IDs, sessions, leads, or related records. Take and verify a SQLite-aware backup before upgrading a production database. New tenant databases are not created: tenant records are isolated in the same database using tenant IDs.

Back up the SQLite database using a SQLite-aware backup method and test restoration regularly; do not assume copying only the `.db` file while the application is running is a complete backup when WAL mode is enabled.

## Annual targets and territory management

Administrators can set one company revenue target per calendar year. The application distributes it monthly using won revenue from the previous three calendar years, with a small equal-month smoothing factor; when there is no won-revenue history, it starts with equal monthly weights. Admins can adjust the monthly weights. The dashboard compares the role-scoped target with won revenue and the existing stage-weighted forecast.

Target allocation is hierarchical: territory weights divide the company target, manager team weights divide each territory's share, and Sales Executive weights divide each team target. Users without an active territory share an unassigned allocation pool. When territory management is turned off, the target is allocated directly to active Sales Executives by their user weights. Weights are relative, positive values; they do not need to sum to a particular number.

Territories match exact country, region, city, and postal-code values without case sensitivity. A more specific unique match wins. Equally specific overlapping territories are treated as ambiguous. Admins and managers can request a suggested owner based on the matching territory and open-lead load; the suggestion never changes ownership automatically and must be confirmed.

Set `TERRITORY_MANAGEMENT_ENABLED=false` in `.env` (or the deployment environment) and restart the app to hide and disable territory management. Existing territory and location data is retained, target allocation continues directly to users, and the feature can be re-enabled by setting the flag to `true`. The default is `true`.

The target API is `GET /api/targets/:year` for a role-scoped report and admin-only `PUT /api/targets/:year` to set the annual amount and optional 12-month weight array. Territory CRUD and owner suggestions are available at `/api/territories`; these routes return 404 when territory management is disabled.

## Suspect and customer registry

Sales Managers maintain a customer list shared with their direct Sales Executives. Admins can choose a manager to view or import that manager's list. From **Suspects & customers**, download the `.xlsx` template (which includes existing records), update it, and upload it to merge changes. Keep the template headers unchanged, use the Customer ID to update a record, and leave the ID blank to add one. Matching new rows are reconciled by email, phone, then company/contact. Rows omitted from an upload are preserved; set `Active` to `No` to deactivate a record without deleting it. Uploads are limited to 5 MB and 5,000 data rows; row-level errors are reported in the import results.

When creating or editing a lead, authorized users can search the active list available to the lead's manager. Selecting a record copies its contact and location details and links the reusable registry entry to the lead. The server verifies team access and prevents cross-manager links. Registry endpoints include `GET /api/customer-records`, `GET /api/customer-records/template.xlsx`, and `POST /api/customer-records/import.xlsx`.

## Lead list API

`GET /api/leads` supports `q`, `stage`, `product`, `owner` (admin only), `open_only`, `sort`, `page`, and `page_size`. The default page size is 25 and the maximum is 100. Dashboard summaries and reports are calculated server-side.

## Revenue forecast and KPIs

Leads can include an optional expected close date. `GET /api/forecast?period=month` or `period=quarter` returns role-scoped open pipeline and weighted forecast totals, plus closed-won revenue for the selected period. Open leads without a close date are reported separately and are not included in the weighted forecast; leads whose expected close date has passed are called out for review.

The initial estimate uses stage probabilities of New 10%, Contacted 20%, Qualified 40%, Proposal 60%, and Negotiation 80%. These are transparent starting assumptions, not statistically calibrated predictions. Review them against actual conversion outcomes before using the forecast for commitments.

The dashboard also monitors win rate, average won deal, average sales cycle, overdue follow-ups, stale open leads, and open leads without a next follow-up. Forecast and KPI data follows the same role scope as lead records.
