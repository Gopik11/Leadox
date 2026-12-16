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

The Superadmin workspace overview shows total, active and suspended workspaces, and total tenant users (including inactive users). The workspace table displays tenant metadata and counts, with suspend/reactivate controls. It does not expose tenant business records.

The Superadmin can open the platform audit log on the workspace overview. It records successful workspace creation, suspension, reactivation, feature-override changes, and subscription creation and changes from the time each capability is installed; earlier history is not reconstructed. Each entry contains the time (UTC), actor ID and email or system label, workspace ID, name and slug, and action. Feature entries also record the code, previous/new overrides, and previous/new effective values; subscription entries record before/after subscription snapshots. It excludes tenant business records and credentials. Repeated status requests that do not change the status are not logged. The change and its audit entry commit together; if logging fails, the change is rolled back. Entries are retained without automatic deletion, and database triggers block ordinary updates and deletes; this is not tamper-proof against database administrators. Include the log in SQLite backups and monitor database growth.

## Workspace display

Tenant users have a collapsible desktop sidebar with the existing role- and feature-filtered navigation. At widths up to 1024px the existing bottom navigation and More menu remain available. The **Display density** control is in the desktop header or mobile More menu. Compact is the default; Comfortable and Ultra compact are also available. The preference is stored in this browser's local storage per tenant and user, is not synchronized across devices, and may be lost when browser data is cleared. If storage is unavailable, the selected density applies for the current view but cannot be persisted. Changing density does not reload the current view.

The Sales Executive My Day summary uses existing data: due and overdue tasks, meetings and follow-ups, assigned approvals, and at-risk opportunities among the five highest-value open leads. It is not a complete count of all at-risk opportunities. The first assigned action and the first three agenda items use the existing action and agenda ordering; all existing work remains available below. Customer replies are not separately tracked. When collaboration is enabled, the since-last-login summary groups only the latest 50 accessible feed events, not all changes; see the Collaboration Hub section for the baseline and coverage limitations. Missing data and loading errors are shown instead of zero counts.

Use **Ctrl+K** (or **Command+K** on macOS), or the Search button, to open search and quick navigation. Search uses the existing permission-scoped lead and active customer endpoints and locally loaded active products, showing up to five results per category. Customer discussion links require collaboration to be enabled. Quick navigation follows the existing role and feature visibility; selecting an action opens the existing screen and follows its normal behavior. Search is not a full-text search across every record type.

## Mobile and PWA foundation

This is an incremental release, not completion of the full mobile/offline roadmap. It retains the web application and existing APIs, roles and workflows. Tenant navigation uses a sticky app bar and role-aware bottom navigation at widths up to 1024px; Sales Executive **Tasks** scrolls to the existing My Day tasks. Other roles retain their existing dashboard and follow-up access. At up to 768px, shared data tables become labeled cards and calendar days stack; wider screens retain tables. Lead cards offer permitted call, WhatsApp and edit/open actions. The existing My Day, reminders and calendar remain the source of sales work.

### Responsive audit

The initial audit used a local synthetic workspace in a browser at 320px. Statuses describe the original experience, not a certification of every workflow. The global navigation and shared table work above address common problems; detailed forms, accessibility and device-specific behavior still require testing.

| Area | Initial status | Finding / remaining work |
| --- | --- | --- |
| Dashboard / My Day | 🟡 Requires optimization | Tenant navigation occupied approximately 439–604px; validate long agenda and task flows. |
| Leads | 🟡 Requires optimization | Wide table needed horizontal scrolling; validate long text, filters and editing. |
| Follow-ups | 🟡 Requires optimization | Wide table needed horizontal scrolling; validate next-action controls. |
| Product Master | 🟡 Requires optimization | Wide table and editing forms need small-screen validation. |
| Targets | 🟡 Requires optimization | Wide allocation tables and forms need tablet and phone validation. |
| Territories | 🟡 Requires optimization | Wide tables and management forms need phone validation. |
| Reports | 🟡 Requires optimization | Tables and charts need small-screen and screen-reader validation. |
| Superadmin | 🟡 Requires optimization | Header was approximately 122px at 320px; test management drawers and long data. |
| Subscription management | 🟡 Requires optimization | Shared tables needed horizontal scrolling; validate subscription drawer. |
| Feature flags | 🟡 Requires optimization | Shared tables needed horizontal scrolling; validate filters and drawer. |
| Activity feed | 🟡 Requires optimization | Filters and long event text require phone validation. |
| Audit logs | 🟡 Requires optimization | Shared tables needed horizontal scrolling; validate pagination and long entries. |
| Calendar and reminders | 🟡 Requires optimization | Month grid scrolls horizontally; agenda and reminder controls need device validation. |

### Install, caching and privacy

The manifest, PNG icons and service worker provide an installable public app shell on supported browsers over HTTPS (or localhost). Chrome and Edge may offer an install prompt when their own criteria are met; iPhone/iPad Safari uses Share → Add to Home Screen. The manifest supplies Android launch colors and icons; dedicated iOS splash images are not provided. Installation and splash behavior differ by browser and have not been verified on physical devices.

The worker caches only the explicitly listed public shell files and serves them network-first. It does **not** cache authenticated API responses, superadmin or tenant records, or mutation requests. Offline, the shell can load but sign-in, CRM records and saving changes require connectivity; previously loaded in-memory content may still be visible until reload. An offline status message makes this clear. An installed app is not a guarantee of offline CRM access.

The selected future policy is **trusted-device opt-in**. A later offline release must isolate data and queued writes by tenant and user, disclose staleness and the possibility that revoked permissions remain observable offline, handle account changes and logout without silently losing pending writes, and avoid storing superadmin data. Queue only actions known not to have been sent. Without idempotency support, mark interrupted or ambiguous sends for user review instead of automatically retrying them. Recheck the live session and permissions before replay, and show conflicts and validation errors. The requested offline My Day, contacts, leads, tasks, calendar and automatic write sync are **not implemented**.

### Notifications and device capabilities

Existing in-app and configured email reminders are unchanged. Browser push, push subscriptions, background delivery and Firebase integration are not implemented. Future push requires an explicit permission request, secure subscription lifecycle and tenant/user-scoped server-side delivery; it must not expose customer details in lock-screen notifications. Camera, microphone, location, contacts and voice capture are likewise not implemented by this PWA foundation. Future capability adapters must feature-detect, request permission only in context and preserve existing upload and permission checks.

### Performance, verification and rollout

No Lighthouse scores, first-load measurements or physical-device results have been collected; the requested performance and accessibility thresholds are not yet established. Local Chromium emulation checked Sales Executive screens at 320, 375, 414, 768, 1024 and 1440px, administrator screens at 320px, and the Superadmin overview at 320px. This is not a substitute for Android Chrome, Samsung Browser, mobile Edge, iPhone Safari, iPad and desktop browser testing. Automated tests cover role-sensitive navigation, row keyboard/nested controls, install guidance and the public-only service worker.

Before rollout: test complete workflows with representative long data at all requested widths, keyboard and screen-reader access, physical-device installation, offline reload and reconnection, and the full permissions matrix; measure first load and Lighthouse results on representative hardware and network conditions. Then implement and independently test trusted-device storage and safe sync, followed by any separately approved push and device integrations. No API or database migration is introduced by this foundation.

To roll back, restore the previous application release and verify existing workflows. Installed browsers may retain the prior service worker and shell after a server rollback: publish a replacement worker at the same URL that removes only `leadox-app-shell-*` caches and unregisters itself, then have affected users close/reopen or reload the app. Alternatively, users can unregister the LeadOx worker and remove only those named caches through browser site settings/developer tools. Test rollback and reinstallation on supported browsers before production use; do not clear unrelated site data.

## Guided tenant onboarding

### Public subscription requests

The marketing site offers a request form, not a checkout or automatic signup. Visitors select an active registered plan and submit a company name, contact name and email. No payment is collected and no pricing, plan entitlements or payment status are inferred. Requests are stored in the `subscription_requests` table; the Superadmin overview displays a paginated pending queue. There is no automatic notification or confirmation email, so Superadmins must check the queue and contact applicants separately. Requesters' email addresses are not verified; independently confirm identity, plan terms and the recipient before provisioning or sharing credentials.

Use **Prepare approval**, review the details and choose a unique workspace slug, then create the workspace. The existing Superadmin provisioning transaction creates the tenant, initial admin, onboarding record, requested subscription and existing audit/activity entries, and marks the request approved. The generated temporary password is displayed once and must be shared securely out of band. Approval is single-use; a failed provisioning transaction leaves the request pending. **Decline** closes a pending request without provisioning; neither action sends email. A pending request with the same email prevents another pending request; after review a new request can be submitted. Subscription status remains independent of access and billing.

`GET /api/public/plans` exposes active registered plan names/codes and `POST /api/subscription-requests` accepts `company`, `contact_name`, `email` and `plan` (plan code). The public submission is limited to five requests per IP per 15 minutes; the existing JSON and `X-Requested-With: fetch` protection applies. Superadmin-only `GET /api/superadmin/subscription-requests?page=1` lists pending requests, and `PATCH /api/superadmin/subscription-requests/:id` with `{ "status": "declined" }` declines one. The existing `POST /api/superadmin/tenants` accepts an optional `subscription_request_id` for atomic approval; the tenant admin email must match the request. Request status, reviewer and workspace linkage are retained in the database, but there is currently no request-history screen, automatic retention/deletion policy, automated spam screening, payment integration or customer status portal. Restrict database and backup access and establish a retention process appropriate for contact information.

Workspace provisioning and plan assignment remain Superadmin-controlled. After changing the initial password, a tenant administrator can open **Setup** and use the seven steps: Welcome, Company profile, Products, Team setup, Prospect import, Sales process and Go live. The wizard links to existing management screens; return through **Setup** to continue. The 20-minute setup time is a target, not a measured guarantee.

The company profile stores the workspace name, HTTPS website, industry, country, IANA timezone, ISO currency and optional PNG/JPEG logo (100 KB maximum). The currency changes the displayed label only; amounts are not converted. Timezone is metadata: calendar and reporting calculations still use UTC.

Products can be created individually or imported using the downloadable Excel template. Code and name are required; category is free text and benefits are optional. Duplicate codes and invalid rows are skipped and reported. There is no separate category catalog. Team setup supports administrators, managers, sales executives and read-only users. Read-only users can view tenant-wide sales data but cannot change business data or own leads; they can change their own password and sign out.

Administrators can generate a one-time invitation for each team member. Links expire after 48 hours; a replacement invitation for the same workspace and email revokes the previous pending link. If SMTP is configured, delivery is attempted; a failed or unavailable email is reported, and the administrator must securely share the link displayed once. The server stores only a token hash. Invitations use `https://app.leadox.cloud` in production or secure-cookie mode and loopback in local development. Use only a trusted HTTPS proxy, protect invitation links like credentials, and configure the existing `SMTP_*` settings if email is desired.

The prospect importer adds records to an existing Sales Manager's registry; a manager must exist first. Select a UTF-8 CSV or Excel file, read its columns, map at least company, preview, then import ready rows. Files are limited to 5 MB, 5,000 data rows and 100 columns. Duplicate and invalid rows are skipped, not updated; duplicate matching is limited to the selected manager's registry and within the file. The preview shows the first 50 rows and totals for all rows. Changes to the file, mapping or relevant registry state require a fresh preview. The shared import rate limit is 10 requests per IP per 15 minutes; reading columns, previewing and committing each count as requests.

The existing fixed pipeline is confirmed rather than customized. Territories and annual targets use their existing screens. Readiness gives equal weight to required checks: company name, industry, country, timezone and currency; one active product; a second active user or unexpired invitation; an active suspect in a manager registry; confirmation of the default pipeline; an active territory when territory management is enabled; and a current-year annual target. Progress and setup score are the same rounded percentage. A pending invitation is not proof of acceptance and a target's existence is not an assessment of its quality. Website, logo and product category are optional.

Onboarding status is `started`, `in_progress` or `completed` (`not_started` when no record exists). Completion requires all required checks and saves a report snapshot. Later changes can make current readiness differ from the completion report. To validate the 20-minute objective, time representative new administrators from first sign-in through completion with realistic product and prospect files and report the sample and distribution; no such study has been performed.

### Onboarding schema and APIs

Startup adds company profile columns to `tenants`, `benefits` to `products`, and the `tenant_onboarding` and `user_invitations` tables. Supporting indexes are created and the existing `users` role constraint is migrated to include `viewer`, preserving IDs and existing relationships. No second prospect, product or pipeline store is created. Existing tenant isolation and session restrictions apply.

- Admin `GET /api/company` and `PATCH /api/company` read and update profile fields; `logo` accepts a PNG/JPEG data URL or null. `GET /api/company/logo` serves the authenticated tenant's logo.
- Admin `GET /api/onboarding`, `POST /api/onboarding/start`, `PATCH /api/onboarding` (optional `{ "pipeline_confirmed": true }`) and `POST /api/onboarding/complete` return readiness and status; premature completion returns 409.
- Admin `POST /api/invitations` accepts `name`, `email`, `role` and optional `manager_id`, and returns the one-time link, expiry and email delivery status. Public `POST /api/invitations/accept` accepts `token` and `password`; acceptance is single-use and checks workspace and manager status.
- Admin `GET /api/products/template.xlsx` and `POST /api/products/import.xlsx` download the template and import an XLSX body. Results include created/skipped counts and up to 100 row errors.
- Admins and managers use `POST /api/customer-records/guided-import?action=columns|preview|commit&manager_id=...` with a raw XLSX or CSV body. Preview and commit use the URL-encoded JSON mapping in `X-Import-Mapping`; commit also sends the preview fingerprint in `X-Import-Preview`. Stale previews return 409. Admins must select a manager; managers use their own registry.

### Upgrade, verification and rollback

Stop all application instances, verify the configured database path, and take and test a SQLite-aware backup including WAL data. Back up the current release and dependencies. Deploy the new release and start only that version so its startup migration runs; check service logs, health, foreign-key integrity, existing tenant access, an invitation, and an isolated import. Run `npm test` and the syntax checks before release. Never mix old and new processes during migration.

For rollback, stop the service and first take a separate SQLite-aware backup of the current database. Restore the verified pre-upgrade database together with its matching application release and dependencies, check integrity and access, then restart. Restoring the old database discards all writes made since that backup, including onboarding, invitations, users, products and sales data; arrange reconciliation before doing so. Reverting code alone is not a supported schema rollback, especially after `viewer` users are created.

## Sales Coaching Center

The Coaching navigation item offers locally authored tips, activity totals, editable personal goals, progress-based achievements and a sales-team ranking. The tip of the day rotates at midnight UTC. There are no AI calls, permanent badges, streaks or employee evaluations.

Daily, Monday-to-date weekly and month-to-date periods use UTC. Calls and meetings count logged activities, follow-ups count completed follow-ups, tasks count explicit My Day completions other than follow-ups, and pipeline activity counts lead creation and lead updates. Scheduled events, rescheduling and assistant drafts do not count as completed work. Each daily metric contributes up to 20 points: `20 × min(count / daily target, 1)`, summed and rounded. Starter daily targets for calls, meetings, follow-ups, tasks and pipeline activity are 10, 2, 5, 5 and 5; weekly targets are 50, 10, 25, 25 and 25; monthly targets are 220, 44, 110, 110 and 110. These are editable starting points, not performance standards. Different personal goals make ranking scores **not directly comparable**.

Personal metrics include the caller's actions on leads currently accessible to them. Sales executives see aggregate scores for their manager's active sales team, managers see their direct sales team, and admins see active sales executives in their workspace. Executives without a manager see only themselves. Team scores count an executive's actions only on leads they currently own; transferred or deleted leads can therefore change historical totals. No teammate lead details or personal goals are returned in rankings. Managers and admins see their own score but are not included in the sales-executive ranking.

Startup creates `coaching_goals` with one row per user, period and metric and adds actor/time indexes for activity and follow-up aggregation. No pre-existing history is modified. `GET /api/coaching` returns the caller's periods, score and scoped ranking. `PUT /api/coaching/goals` accepts `{ "goals": { "day": {...}, "week": {...}, "month": {...} } }`; each period must contain integer `calls`, `meetings`, `followups`, `tasks` and `pipeline` targets between 1 and 10,000. The entire update is atomic and affects only the authenticated user. Existing session, workspace and password restrictions apply; superadmins cannot access this tenant endpoint.

## Market Intelligence Center

The Market Intelligence navigation item lets tenant users manually curate news, events, conferences, exhibitions, government tenders and procurement opportunities. Items are visible to all users in the same workspace; do not enter confidential sales or customer details. An HTTPS source link is required. Industry, country, territory and product category are optional, free-text classifications; filters match the entire value without case sensitivity. Dates and summaries are entered by users and are not verified or updated automatically.

UAE source shortcuts include GITEX, Big 5 Global, ADIPEC, Arab Health/WHX Dubai and the federal procurement portal. These are links to sources, **not current event listings or tender announcements**. Users can copy a shortcut into the add form and curate specific information after checking the source. Access to procurement details may require registration. Opening or copying an external link is a user action; the server does not fetch links. Never rely on a listing without checking its source and deadline.

Bookmarks and market follow-ups are private to the user. Follow-ups appear in the Market Intelligence Center and the user's calendar as all-day UTC entries; the center lists up to 100 open follow-ups. Completing one removes it from the calendar. No email, WhatsApp, in-app reminder notification or My Day task is generated. Sharing copies only the source URL for the user to share manually. For an event, conference or exhibition, **Create lead from event** opens the normal lead form; the user supplies prospect details, and existing duplicate and permission checks still apply. The saved lead is linked to the market item and receives a source activity entry.

Startup adds `market_items`, `market_bookmarks`, `market_followups` and `market_item_leads` plus indexes, without changing existing records. `market_items` includes origin and optional external ID fields with a tenant/origin/external-ID uniqueness index as an integration seam; this release has no external news API, importer, background synchronization or AI provider. A future importer must enforce tenant ownership, validate links and content, respect licensing, attribute sources, handle deduplication and update/delete semantics, and add tests before connecting a provider.

Authenticated tenant APIs:

- `GET /api/market/items` accepts `kind`, `industry`, `country`, `territory`, `product_category`, `bookmarked=true`, `page` and `page_size` (maximum 100). Items are workspace-wide; bookmark status is personal.
- `POST /api/market/items` accepts `kind`, `title`, `source_url`, and optional `summary`, classifications and `event_date` (`YYYY-MM-DD`). Valid kinds are `news`, `event`, `conference`, `exhibition`, `tender` and `procurement`. Only credential-free HTTPS URLs are accepted.
- `PUT` / `DELETE /api/market/items/:id/bookmark` add or remove the caller's bookmark.
- `GET /api/market/followups`, `POST /api/market/items/:id/followups` (`due_date`, optional `note`), and `PATCH /api/market/followups/:id` list, create and complete the caller's follow-ups.
- `POST /api/leads` optionally accepts a same-workspace `market_item_id` for event, conference or exhibition provenance. Linking commits atomically with lead creation.

Superadmins and suspended or unauthenticated users cannot access tenant market data. All item lookups and lead associations are tenant-scoped; personal records are additionally user-scoped. The normal authenticated API and request protections apply.

## Platform activity foundation

The Superadmin overview displays a filterable, paginated timeline of platform metadata. It records successful `WORKSPACE_CREATED`, `WORKSPACE_SUSPENDED`, `WORKSPACE_REACTIVATED`, `TENANT_ADMIN_CREATED`, `TENANT_ADMIN_LOGIN`, `FEATURE_ENABLED`, `FEATURE_DISABLED`, `SUBSCRIPTION_CREATED`, `SUBSCRIPTION_CHANGED`, `SUBSCRIPTION_RENEWED`, and `SUBSCRIPTION_SUSPENDED` events. Workspace provisioning emits workspace, tenant-admin, and subscription creation events; creating another tenant admin through user management emits `TENANT_ADMIN_CREATED`. A successful tenant-admin login is recorded even when the admin must change a temporary password. Failed or suspended logins, no-op status changes, bootstrap user creation, user invitations, and tenant business operations are not recorded by this version. Subscription backfills generate system-attributed creation events at migration time; earlier subscription history is not reconstructed.

### Migration and architecture

The activity migration adds the `platform_activity` table and indexes for time, workspace/time, and event/time with `CREATE IF NOT EXISTS`; it does not reconstruct earlier activity. Rows contain the event type, workspace ID and slug, actor ID and role, fixed description, JSON metadata, and UTC timestamp. Workspace names in the API are resolved from current tenant metadata; if a workspace is unavailable, the UI uses the recorded slug. System-attributed subscription backfills have a null actor ID.

```text
Workspace/admin operation or successful tenant-admin login
                  |
                  v
       SQLite transaction
       +-- domain change / session
       +-- audit log (workspace and feature changes)
       +-- approved platform activity event(s)
                  |
                commit
                  v
 Superadmin-only activity API -> filtered timeline
```

Activity and its originating write commit together. If activity insertion fails, workspace changes, admin creation, or the login session are rolled back; the request fails and the server logs the error. This deliberately makes activity storage a dependency of successful tenant-admin login. Activity is retained without automatic deletion; monitor database growth and include it in SQLite-aware backups. Unlike the separate audit log, activity has no append-only triggers and must not be treated as a tamper-proof audit trail.

### Activity API

`GET /api/superadmin/activity` requires an authenticated Superadmin. Optional query parameters:

| Parameter | Meaning |
| --- | --- |
| `page` | Positive integer, default `1` |
| `page_size` | Positive integer from `1` to `100`, default `10` |
| `from`, `to` | Inclusive UTC dates in `YYYY-MM-DD` form; `from` cannot be later than `to` |
| `workspace_id` | Exact positive workspace ID |
| `event_type` | Exact uppercase event identifier, e.g. `TENANT_ADMIN_LOGIN` |

Results are ordered by `created_at` descending, then ID descending. Pagination uses offsets, so new events arriving between page requests can shift results; refresh to see the newest events. The response is:

```json
{
  "items": [{
    "id": 42,
    "event_type": "WORKSPACE_CREATED",
    "workspace_id": 3,
    "workspace_slug": "example-workspace",
    "workspace_name": "Example Workspace",
    "performed_by": 2,
    "performed_by_role": "superadmin",
    "description": "Workspace created",
    "metadata_json": "{\"status\":\"success\"}",
    "created_at": "2026-01-02T15:04:05.000Z",
    "status": "success",
    "feature_code": null
  }],
  "total": 1,
  "page": 1,
  "page_size": 10,
  "pages": 1
}
```

`metadata_json` is a JSON-encoded string; `status` and the nullable `feature_code` are also exposed as conveniences. This version only emits `success`. Empty results have `items: []` and `pages: 0`. Invalid filters return 400, unauthenticated requests return 401, and tenant users return 403. Responses use the existing `Cache-Control: no-store` policy.

### Security review and publishing guidelines

- The API is guarded by the existing session and Superadmin checks. Tenant admins, managers, and sales users cannot read platform activity. The timeline uses text nodes, not HTML injection.
- Events contain actor IDs and roles, not actor email, names, credentials, tenant user details, lead/customer information, communications, or arbitrary request bodies. Workspace names and slugs are platform metadata. Login timestamps and user IDs still reveal administrative activity and require restricted Superadmin/database access and secure backups.
- Only registered event types, allowed actor roles, fixed descriptions/statuses, and explicitly enumerated primitive metadata values may pass `publishPlatformActivity`. Feature events allow only registered feature codes and enumerated override states; subscription events allow only registered plan codes and subscription statuses. Other current events accept no caller metadata. Tenant actors must belong to the referenced workspace. Each publisher must run inside the same SQLite transaction as its originating write.
- To add an event, register a stable uppercase type with a fixed description, status and allowed roles in `PLATFORM_EVENTS`. For a platform-wide event use `scope: "platform"`, a null workspace, and, if applicable, an explicit `{ id: null, role: "system", tenant_id: null }` actor. For workspace events pass the trusted workspace ID/slug and authenticated actor. If additional metadata is essential, define a per-key array of approved primitive values in the definition; never permit free text, credentials, emails, request bodies, business data, or sensitive identifiers. Reserved `status` is set by the definition, not the caller. Register new event labels in the UI when adding filter options.
- Publish exactly once per real state change, not on rejected requests or no-op retries; use transactional idempotency if future modules introduce retries. Add access-control, minimization, rollback, event-specific and UI tests. Do not publish speculative AI or monitoring events until those modules exist.
- SQLite file access can alter or delete activity, and the feed does not record failed authentication attempts. It is not a security monitoring or tamper-evident system. Establish a retention policy and any external security logging separately before relying on it for compliance.

## Tenant feature flags

The Superadmin feature panel searches, filters, and sorts the catalog and shows enabled/disabled workspace counts, including suspended workspaces. Use a workspace's **Features** action to set several overrides together or restore inheritance and review paginated activation history. Counts reflect effective status, not whether a module has been built.

The system default applies when there is no tenant override; an override wins even if it equals the default. `FORECASTING` defaults to enabled to preserve the existing application. The other seeded flags (`AI_COPILOT`, `AI_INSIGHTS`, `WHATSAPP`, `LINKEDIN_SYNC`, `EMAIL_AUTOMATION`, `ADVANCED_ANALYTICS`, `API_ACCESS`) default to disabled. `AI_COPILOT` enables the local template-based Sales Assistant and rule-based Sales Copilot described below; the other flags represent future entitlements only and do not install unimplemented modules. `API_ACCESS` is reserved for a future external API and does not disable the application's own API.

For `FORECASTING` and `AI_COPILOT`, the server resolves the effective value on each request. When forecasting is disabled, `/api/forecast` returns 403 with `code: "FEATURE_DISABLED"`; target reports and target-save responses return `null` for forecast values rather than fabricated zeros. Other lead, target, and dashboard functions remain available. The UI updates after an authenticated response reflects a flag change. Reload the page after enabling forecasting to load newly available data.

### Migration and ERD

Startup creates `feature_flags` and `tenant_features` idempotently and seeds missing catalog entries without overwriting existing defaults or tenant overrides. `tenant_features` has a unique `(workspace_id, feature_flag_id)` pair and foreign keys to the workspace, feature, and updating Superadmin. `enabled_by` and `enabled_at` identify the last override update, including disabling; deleting an override restores inheritance. No override rows are created for inherited defaults.

The migration transaction rebuilds the old `platform_audit_log` only when needed to add feature actions and the feature/override/effective-value columns. Existing audit IDs and rows are copied, and update/delete protection triggers are recreated. It adds a workspace/feature history index. Stop older application processes, take and verify a SQLite-aware backup before upgrading, and restart on the new version; do not run old and new application versions against the database during migration.

```text
tenants 1 ─── * tenant_features * ─── 1 feature_flags
                      *
                      └────────────── 1 users (enabled_by)
tenants 1 ─── * platform_audit_log     (feature_code and before/after values)
tenants 1 ─── * platform_activity      (approved feature metadata)
```

### Feature API

All endpoints require a Superadmin session. PATCH requests require JSON and the existing `X-Requested-With: fetch` header.

- `GET /api/superadmin/features` returns an array of catalog entries: `id`, `code`, `name`, `description`, `category`, boolean `default_enabled`, `created_at`, `enabled_tenants`, and `disabled_tenants`.
- `GET /api/superadmin/tenants/:id/features?history_page=1&history_page_size=10` returns `{ workspace, features, history }`. Each feature includes the boolean `default_enabled`, nullable boolean `override_enabled`, effective boolean `enabled`, `source` (`default` or `override`), and nullable `enabled_by`/`enabled_at`. History contains `items`, `total`, `page`, `page_size`, and `pages`; items contain audit actor/time, feature code, and previous/new override and effective values as `0`/`1` (override values are nullable for inheritance). History page size is 1–100.
- `PATCH /api/superadmin/tenants/:id/features` accepts `{ "features": [{ "code": "FORECASTING", "enabled": false }, { "code": "AI_COPILOT", "enabled": null }] }`. `true`/`false` set an override; `null` removes it. Supply 1–100 unique registered codes. The response is `{ "updated": 2 }`, counting actual override changes.

Invalid input returns 400, missing workspaces 404, unauthenticated callers 401, and tenant users 403. The entire batch, audit entries, and matching `FEATURE_ENABLED`/`FEATURE_DISABLED` activity events commit together; on failure none commit. Repeating an identical override is a no-op. Creating or clearing an override that happens to equal the default is still a configuration change and is recorded; its event name describes the resulting effective status.

### Security review and extension guide

Only Superadmins can list or change feature settings and view activation history. Tenant requests cannot set flags, and the server—not the UI—enforces the existing forecasting entitlement using the authenticated tenant ID. Audit entries include administrative actor metadata; activity includes only the approved feature code and override states, not tenant business content or credentials. Existing SQLite access controls and audit triggers are not a boundary against a host/database administrator: restrict filesystem access, retain verified backups, and do not edit the database directly. This is not a tamper-evident audit system.

To introduce a feature, register its stable uppercase code, metadata, category, and safe default in `FEATURE_CATALOG`; deploy through the migration/seed path rather than editing SQLite. Add server-side checks with `featureEnabled(authenticatedTenantId, code)` to every relevant endpoint, derived report, and background job before exposing functionality. A UI toggle alone is never authorization. Add the user-facing module only when it exists, preserve old defaults deliberately, and test inheritance, overrides, tenant isolation, unauthorized access, retries, atomic logging, and enforcement. Feature activity metadata accepts only catalog codes and defined override states.

## Subscription management foundation

The Superadmin overview shows counts by subscription status and upcoming renewals. The workspace table includes the plan, subscription status and renewal date; select **Subscription** to edit the plan, status, start or renewal date and inspect paginated history. Subscription status is independent of workspace access and feature flags: changing it does not suspend access, enable entitlements, collect payment or trigger automatic expiry. Subscription renewal dates are administrative records, not evidence of payment.

Exactly one current subscription is provisioned for each workspace, with one of `trial`, `active`, `suspended`, or `expired`. Here "current" describes the single record, not necessarily an `active` status. New and existing workspaces receive Professional/active, a start date equal to the UTC creation or migration date, and no renewal date. Set renewal dates explicitly; no billing cadence is assumed. The upcoming-renewal count includes **all statuses** with a renewal date from today through 30 days ahead, inclusive, in UTC.

### Migration summary and ERD

Startup creates `plans` and `subscriptions` and seeds missing `STARTER`, `PROFESSIONAL`, and `ENTERPRISE` plans without overwriting existing catalog records. A foreign key links each subscription to its workspace and plan; a unique workspace constraint enforces at most one row. The backfill transaction creates one Professional/active subscription for each workspace missing a row, together with a `subscription_created` audit entry and `SUBSCRIPTION_CREATED` activity event attributed to `system` (null actor ID). It preserves existing subscription rows, and subsequent startups do not create duplicates. Workspace provisioning creates its subscription in the same transaction as the workspace and tenant admin.

The migration transaction rebuilds older `platform_audit_log` schemas to add subscription actions, nullable actor ID, actor role and before/after snapshots. Existing IDs and feature history are preserved and append-only triggers restored. Schema upgrades and subscription backfill are separate transactions; a failed backfill rolls back its subscription records and events and prevents startup, and the next startup retries missing workspaces. Stop old processes, take and verify a SQLite-aware backup before upgrading, and do not run old and new application versions against the database together. Subscription data, platform audit and activity must be included in backups.

```text
tenants 1 ───── 1 subscriptions * ───── 1 plans
   │                     │
   ├──── * platform_activity     (workspace metadata and approved event metadata)
   └──── * platform_audit_log    (subscription ID and before/after snapshots)
```

The unique constraint enforces at most one subscription, while startup backfill and transactional application provisioning establish one for each workspace. Direct database modifications are unsupported and can break this invariant.

### Subscription API

All routes require an authenticated Superadmin. Mutations require JSON and `X-Requested-With: fetch`. Invalid input returns 400, an unknown subscription returns 404, unauthenticated callers return 401, and tenant users return 403.

- `GET /api/superadmin/plans` returns an array of `{ id, code, name, description, is_active, created_at }`; `is_active` is boolean.
- `GET /api/superadmin/subscriptions?page=1&page_size=25` returns `{ items, total, page, page_size, pages, summary, renewal_window }`. Page size is 1–100. Each item includes subscription ID, workspace ID/name/slug, plan ID/code/name, status, start/renewal dates and creation/update timestamps. `summary` contains `total`, `trial`, `active`, `suspended`, `expired`, and `upcoming_renewals`; `renewal_window` gives inclusive UTC `from` and `to` dates. Summary counts cover all subscriptions, not just the current page.
- `GET /api/superadmin/subscriptions/:id?history_page=1&history_page_size=10` returns `{ subscription, history }`, where history contains paginated `items`, `total`, `page`, `page_size`, and `pages`. Entries contain time, actor ID/email/role, action, and nullable `before` and `after` snapshots (`plan_id`, `plan_code`, `status`, `start_date`, `renewal_date`).
- `PATCH /api/superadmin/subscriptions/:id` accepts any non-empty subset of `{ "plan_id": 1, "status": "trial", "start_date": "2026-01-01", "renewal_date": "2026-12-31" }`. Plan IDs must be active registered plans; dates must be valid `YYYY-MM-DD`, and renewal cannot precede start. Use `null` or an empty string to clear renewal; start is required. The response is `{ updated, subscription }`; an identical update returns `updated: false` and creates no audit or activity.

Every real update writes one `subscription_changed` audit record and `SUBSCRIPTION_CHANGED` activity event. A transition into suspended additionally publishes `SUBSCRIPTION_SUSPENDED`. Extending an already-set renewal date additionally publishes `SUBSCRIPTION_RENEWED`; setting a first renewal date does not. These describe administrative edits, not billing transactions. The subscription change, audit record and all resulting events commit or roll back together.

### Security review and future billing integration

Only Superadmins can read plans, subscriptions and subscription history or make changes. Tenant roles cannot use these endpoints, and subscription data contains no leads, customers, communications, credentials, or payment information. Audit history includes administrative identity and workspace metadata; activity only allows registered plan codes and enumerated statuses. Logs are not tamper-proof against database or host administrators. Restrict SQLite files and backups, control Superadmin access and monitor retained log growth.

Future billing work should introduce its own payment provider identifiers, billing records and verified webhooks, enforce idempotency, explicitly define renewal/trial/access policies and reconcile failures before linking payments to subscription state. Use the existing transaction, audit and activity publishing path for authenticated state transitions; register new event types and bounded metadata before publishing. Any future plan-to-feature mapping must use server-side entitlement checks rather than UI visibility. This phase implements no gateway, invoicing, usage billing, trial automation, access enforcement, revenue analytics, or AI.

The database is created at `data/leads.db` by default. Keep `.env`, `data/`, and database files out of version control. The local HTTP configuration uses `COOKIE_SECURE=false`; do not use that setting for a production deployment. Email addresses are globally unique across the installation so each login identifies exactly one user.

Run the integration tests with `npm test`.

## Sales manager command center

Sales Managers see team-scoped operational alerts, revenue and conversion measures, funnel and pipeline health, team and territory performance, follow-ups, aging, customer insights, activity trends and forecast scenarios. Admin and Sales Executive dashboards retain their existing views. The dashboard includes the manager's own leads and those currently owned by their direct team; team rankings include direct Sales Executives only. Data remains scoped to the signed-in tenant and current team. The territory section is hidden when territory management is disabled.

All reporting dates use UTC. Open pipeline includes the existing open stages. Won and lost monthly revenue uses current lead values and the current `closed_at` date; edits, reassignments, reopening or deletion can change these reports. Calls, emails and meetings count logged lead activities; contacted leads are distinct leads with a logged call, email or meeting this month. Lead updates count actual changes made through the lead edit API after this feature is installed. Active/inactive means the user account's active flag, not recent activity.

The manager dashboard's **Activity recency** chart uses the latest lead update or logged activity: under 7 days is healthy, 7 to under 14 days at risk, and 14 days or more critical. It is an activity-age summary, separate from the explainable Opportunity Health score below. Aging is based on elapsed whole days since creation: 0–7, 8–15, 16–30, and 31+. The dashboard lists the five highest-value open leads aged 31+ days. The closing-soon alert means a close date in the next seven UTC dates, **not** a prediction. Team win rate is current won divided by current won plus lost; rankings can be sorted by won value, lead count, win rate, or completed-follow-up count. "Needs attention" means at least one currently overdue follow-up, not a personnel evaluation.

The follow-up section shows up to ten open leads due today or overdue, oldest date first and higher value first within a date. **Complete** explicitly records the due date and actor, clears the current follow-up date, and logs a task in the same transaction. The user can set a new date on the lead afterward. Historical completed or missed follow-ups cannot be reconstructed; overdue means an open lead's current follow-up date is before today. Call and email links open external applications and do not automatically record an activity. The WhatsApp link is shown only when the tenant's `WHATSAPP` flag is enabled and opens an external service with the phone number; it is not an integration. Schedule/edit opens the existing lead editor and does not send a meeting invitation.

Conversions use only leads created after stage tracking was installed and still visible to the manager. The denominator is the tracked cohort that reached the source stage, and the numerator reached the destination afterward; lead-to-qualified uses all tracked leads as the denominator. Skipped, reversed and unrecorded stages do not imply a conversion. Results are observed-to-date, not finalized cohort conversion rates. Older leads do not enter these denominators, and ownership changes or deletion affect results. `n/a` means there is no denominator.

Forecast scenarios are available only when `FORECASTING` is enabled. For the selected month or quarter, worst is period-to-date won revenue; likely adds the existing stage-weighted dated open pipeline; best adds the full dated open pipeline. These are transparent scenarios, not predicted outcomes. Managers can explicitly record a snapshot; snapshots are private to the manager and tenant and are not automatically captured. **Forecast accuracy and historical actuals remain unavailable** because the application does not yet retain reliable immutable period-end outcomes. A productivity score is intentionally deferred pending an agreed formula. There is no AI prediction, automatic call/email logging, meeting invitation, notification system or retrospective reconstruction.

Customer insights use active registry records assigned to the manager. "Added this month" refers to creation date and current classification, not a historical status transition. Customers without contact have no linked team lead with a logged call/email/meeting; dormant customers have a recorded contact but none in the last 90 days. Repeat records have at least two currently visible linked leads. Activity trends use logged events on leads currently visible to the team; logged tasks are not necessarily completed follow-ups. Weekly buckets use SQLite's UTC `%Y-W%W` convention.

### Migration and APIs

Startup adds `lead_stage_history`, `followup_completions`, `manager_forecast_snapshots`, `dashboard_tracking` and lookup indexes without backfilling past events. Stage changes and lead creation record their stage history atomically; deleting a lead removes its stage and completion history. Snapshots persist separately and are included in database backups. Take and verify a SQLite-aware backup before upgrading and do not run old and new application versions against the database simultaneously.

- `GET /api/manager/dashboard` is Sales Manager-only and returns current team-scoped aggregates, conversion coverage, follow-ups and up to ten manager-owned snapshots.
- `POST /api/leads/:id/followup-completions` requires a visible open lead and `{expected_followup, next_followup}` or `{expected_followup, followup_defer_reason}`. `expected_followup` is the current date; stale or absent follow-ups return 409 and inaccessible leads return 404. Completion and the replacement action are recorded atomically.
- `POST /api/manager/forecast-snapshots` accepts `{ "period": "month" }` or `{ "period": "quarter" }`, requires a Sales Manager and the tenant's enabled `FORECASTING` flag, and records the current scenario inputs.

Mutations require the existing `X-Requested-With: fetch` header. The dashboard does not expose a tenant-wide lead viewer to managers, and a disabled forecasting flag prevents retrieval of weighted pipeline and saved snapshots. Scores, AI, period-end accuracy and a complete scheduling workflow require separate designs and reliable data capture.

## Sales Executive My Day

Sales Executives see My Day first; their existing dashboard, KPIs, forecasts and targets remain under the collapsed **Sales Performance** section. The consolidated workspace puts **Today's Actions**, **Since Last Login**, **Pipeline At Risk**, and **Upcoming Agenda** before the full task groups. Its attention strip shows actions due today, meetings, approvals, urgent items, and overdue items. The action list combines existing My Day tasks and accessible active collaboration actions, capped at five and prioritizing urgent/escalated actions, overdue work, the five highest-value open leads, and task priority. It reuses existing open, call, email, WhatsApp, complete, reschedule, note, approval, and action-lifecycle controls. All assigned collaboration actions and all task groups remain available in expandable sections; the full due-today/overdue list is also expandable. No tasks, APIs, tables, permissions, or completion workflows are duplicated or changed.

The workspace shows the unread count from existing reminder and collaboration notification sources when available; if a collaboration source fails, it reports that the count is partial. My Day tasks remain the actionable source of truth for due work, so a reminder is not added as a duplicate task. Since Last Login groups assignments, messages, mentions, customer updates, and opportunity updates, but its source feed is capped at the latest 50 events and depends on a previous successful login. Approvals and urgent-action counts include only accessible collaboration actions; the section is feature-gated. Replies to customers are not separately tracked as an event.

The pipeline overview reuses existing signals: at-risk deals are restricted to the five highest-value open leads with seven days without activity or an overdue follow-up; high-value deals are the top five by value; missing follow-ups use Calendar's undated-action count and show at most 100 records; missing close dates use the existing open-lead attention list. Seven-day activity and 14-day stale-lead lists remain expandable. Upcoming Agenda uses existing My Day tasks due in the next six UTC dates and due collaboration actions in that period. All due-today/overdue tasks remain available in an expandable list. Calendar data is loaded through the existing Calendar API; no new API or schema is introduced.

Tasks are scoped to open leads currently owned by the signed-in executive in the current tenant. The agenda and task dates use UTC. Calls and meetings have an explicit UTC time; existing follow-up and expected-close dates do not, and are displayed without an invented time. The agenda puts overdue work first, then high-value leads and action types; it is not a chronological calendar.

- Current follow-up dates generate overdue or today reminders. Completing one records completion history and requires either a new date or a documented deferral reason; rescheduling changes its follow-up date.
- Open leads with an expected close date within the next seven UTC dates, or already past it, generate a closing reminder. Rescheduling this reminder does not change the lead's expected close date.
- An open lead generates an inactivity reminder seven days after its latest update or logged activity. My Day's own completion/rescheduling log entries do not reset this timer. Completing the reminder suppresses it until another lead update or activity starts a new interval.
- A manager assigning a lead to a Sales Executive generates an assignment reminder for that owner. Only assignments made after this version is installed are recorded; past assignments are not reconstructed.
- From an open lead's **My Day scheduling** form, record an actual proposal sent date or schedule a call, meeting or demonstration. A proposal reminder is due three calendar days after the recorded sent date; calls, meetings and demonstrations are due at the entered UTC time. These records generate reminders automatically; there is no separate manual task-entry workflow.
- New logged meeting activities, open-stage changes and lead-linked manager instructions generate a next-UTC-day review for a Sales Executive owner. Each review retains a reference to its source activity, stage-history entry or instruction. The source change and review commit together. Historical records are not backfilled, closing a lead does not create a stage review, and customer-only instructions do not create a lead task. Reassignment or closing cancels pending event-backed reviews, consistent with existing scheduling.

Tasks remain visible until completed, rescheduled, or their underlying lead or reminder source changes; rescheduled tasks reappear when due, except closing reminders also appear within seven days. Today's Work appears first, followed by quick actions, productivity, attention and the agenda. Each due task can be opened, completed, rescheduled or given a note; contact actions appear when contact details and permissions permit. Call, email and feature-enabled WhatsApp links open external applications and do not send or record communications. Completing a reminder records a task activity, not a call or meeting outcome. Scheduling a meeting does not send an invitation.

My Day's own task completion and rescheduling logs do not reset inactivity. Recently assigned lists pending, due manager-assignment reminders created in the last seven UTC dates; it is not a complete historical assignment list. High-priority task rows are due tasks linked to the five highest-value open leads. High-value leads without a due task remain visible in the pipeline overview but are not fabricated as completable tasks. A lead can appear in multiple groups.

Upcoming Agenda lists work due during the next six UTC dates, including future scheduled events and active collaboration actions. Customer search uses the executive's existing manager-owned registry permissions; product search uses loaded active products. New lead creation already supports searching and selecting registry records, copying their fields and checking accessible potential duplicates across leads and prospects. Similar records are exact/normalized duplicate matches, not a broader similarity recommendation engine. Daily, weekly and monthly productivity reuses the Coaching Center; the displayed completion score also includes pipeline activity and is not simply completed tasks divided by assigned tasks. No fixed times are invented for date-only reminders.

Startup adds `my_day_events` and `my_day_reminders` without backfilling history. Events retain their assignee, creator, due date/time, proposal sent date and completion/cancellation status. Closing or reassigning a lead cancels its pending scheduled events and assignment reminders; deleted leads cascade their My Day records. Derived closing and inactivity reminders are keyed to the underlying close date or latest activity and may be completed or rescheduled independently. Follow-up completions continue to use `followup_completions`.

### My Day API

- `GET /api/my-day`: Sales Executive only; returns the caller's current tasks, `upcoming`, top open leads, attention lists and WhatsApp entitlement. Event-backed tasks include their creation timestamp.
- `POST /api/leads/:id/my-day-events`: an authorized lead owner, manager or admin records `{ "kind": "call" | "meeting" | "demo", "due_at": "YYYY-MM-DDTHH:mm" }` in UTC, or `{ "kind": "proposal", "sent_date": "YYYY-MM-DD" }`. The lead must be open and owned by a Sales Executive. Proposal dates cannot be in the future.
- `POST /api/my-day/actions`: Sales Executive only; accepts `{ "key": "...", "action": "complete" }` or `{ "key": "...", "action": "reschedule", "due_at": "..." }`, including future accessible events. Follow-up completion additionally requires `next_followup` or `followup_defer_reason`. Use a date for date-only reminders and a UTC `YYYY-MM-DDTHH:mm` value for calls, meetings and demonstrations. Stale or inaccessible tasks return 409. All mutations require the existing `X-Requested-With: fetch` header.

## Explainable Opportunity Health

The Opportunity Health score is calculated at request time from existing lead, activity, stage-history, My Day event and accessible collaboration-action records. It is deterministic and non-AI: start at 100, subtract the penalties below, and clamp the result at zero.

| Signal | Penalty |
| --- | ---: |
| No follow-up date | 10 |
| No follow-up date, active scheduled task or visible collaboration action | 10 |
| No LeadOx activity logged, or latest logged activity is 14+ days old | 20 |
| Expected close date is today, within the next seven UTC dates, or already passed | 10 |
| Current stage has not changed in 14+ days | 15 |
| Overdue follow-up, owner-assigned scheduled event, or visible collaboration action | 10 each, capped at 20 |
| Active visible escalation (escalated status or escalation category) | 25 |

Score bands are **Healthy 91–100**, **Needs Attention 76–90**, **At Risk 51–75**, and **Critical 0–50**. The response includes each applied factor, its evidence/reason, points, and one recommended next action selected by a fixed rule order: escalation, overdue work, missing next action, missing follow-up, missing close date, activity gap, close-date review, then stage review. A missing close date remains unassessed and does not change the score; it can still produce a recommendation to set the date.

The recommendation is advisory and deterministic, and includes a stable action code and reason. Rules include creating a dated follow-up when none is set, setting an expected close date when absent, scheduling customer contact after a 14+ day activity gap, and resolving a visible escalated action. No task, date, opportunity field or workflow is changed automatically, and the engine does not infer customer intent. The Manager Dashboard separates Critical and At Risk opportunities and shows the prioritized recommended actions alongside the existing score and reasons.

Unavailable evidence is not treated as healthy or as a negative. A missing close date, missing stage-history record, or disabled Collaboration feature appears under `unassessed_factors` with an explanation and does not subtract points. Activity means activity logged in LeadOx, not proof of real-world customer contact; My Day's own task-log entries and assistant drafts are excluded from activity recency. Scheduled tasks are matched to the opportunity owner. Collaboration action signals use the current user's existing thread and assignment visibility, so scores may have different collaboration evidence for different authorized users.

The health card appears on My Day (top five needing attention), each active Pipeline/list result and Opportunity Detail, Forecast (in-period counts and up to ten highest-risk deals), and the Manager Dashboard (team-wide counts and up to ten highest-risk deals). Existing `GET /api/leads`, `GET /api/leads/:id`, `GET /api/my-day`, `GET /api/forecast`, and `GET /api/manager/dashboard` responses add `opportunity_health` data; no route, permission, workflow, or database structure is added. List endpoints remain paginated. Forecast health applies to open opportunities with expected-close dates inside the selected period; the manager summary assesses all visible team opportunities.

Stage history is recorded for new leads and later stage changes, but existing history is not backfilled. Therefore an older opportunity without a recorded transition has stage age marked unassessed. The implementation uses bounded batches for per-opportunity signal queries; it adds read-time work but stores no score or history. Migration risk is low because no migration is required. Validate response latency against large tenants before deployment; rollback is an application-version rollback with no database rollback step.

Focused integration coverage checks score/status calculation, individual factor reasons and penalties, unassessed signals, API-surface visibility, and manager tenant/team scoping. Additional production-scale latency and mobile/device testing remain deployment checks; no deployment has been performed.

### Sales execution gap analysis and rollout

| Area | Existing / improved | Remaining gap |
| --- | --- | --- |
| My Day | Derived reminders, action-first work groups, agenda, attention and task notes | High-value leads without a due task have no task-completion action; recent assignments cover pending due reminders only. |
| Calendar | Existing day, week, month and agenda; pending manager assignments added to derived events | No external calendar integration or automatic invitation. |
| Collaboration | Existing lead/opportunity comments and new customer comments/replies reuse the same history and feature flag | Private threads remain lead-linked; customer comments are reached through customer search or collaboration. |
| Lead creation | Existing registry lookup, field copy and duplicate checking | Broader similar-customer/opportunity recommendations are not implemented. |
| Productivity | Existing activity-based goals and scores surfaced on My Day | Scheduled reminders do not establish that a call or meeting occurred; score includes pipeline activity. |
| Mobile | Shared tables become cards and calendar days stack through 768px | Full workflow, long-content, keyboard, screen-reader and physical-device validation remain necessary. |

### Calendar and smart-sales extension: current coverage

| Area | Reused or extended | Remaining gap |
| --- | --- | --- |
| Calendar | Existing day/week/month/agenda and lead-linked events; owners can complete or reschedule event-backed work from calendar, including future events. Scheduling starts from an existing lead. | No standalone event editor, direct change of event type or external calendar integration. Follow-ups and expected-close dates remain managed through their existing lead workflows. |
| Automatic tasks | Existing follow-up, proposal, assignment, close-date and inactivity tasks; new meeting, stage and lead-instruction reviews use `my_day_events`. | Customer-only instructions do not identify a lead; no automatic standalone task is fabricated. Existing explicit meeting scheduling does not itself mean a meeting occurred. |
| Alerts | Existing customer contact, inactivity, proposal, overdue, missing-action and closing rules; added due-today, meeting/lead assignment and manager closing alerts. Managers receive an in-app alert for positive-value top-five direct-team open opportunities closing today or within six more UTC dates. | Manager overdue-task and dormant-pipeline details remain in the manager dashboard rather than individual notifications; no inferred meeting-outcome or new-opportunity notification is generated. |
| Notifications | Existing reminder, record-comment and private-thread stores are shown together, with read, pin, dismiss and all/unread/pinned filters. Each source returns at most 100 records; counts and permissions are rechecked per source. | There is no cross-source server pagination or type-specific filter; delivery remains existing in-app/optional email, not push. |
| Productivity | Existing daily/weekly/monthly coaching goals and logged calls, meetings, tasks, follow-ups and pipeline activity. | Score is goal-based, not an independently measured completion percentage; new-lead and stage-progress totals are not separately broken out in My Day. |

No separate tasks or notifications table is added. Startup rebuilds older `my_day_events` schemas to add review types and nullable `source_ref`, preserving event IDs and state; it adds nullable `pinned_at` and `dismissed_at` to the three existing notification tables. Dismissal hides one occurrence, not the underlying task; a changed source can produce a new notification. Read, pin, unpin and dismiss are requested via `{ "action": "read" | "pin" | "unpin" | "dismiss" }` on each existing notification `/read` endpoint; an empty body retains the previous mark-read behavior. Dismissed pending reminder emails are stopped, but an email already being sent cannot be recalled. Manager closing alerts are in-app only. The existing session, collaboration feature and record/team permissions remain in force.

Local Chromium checks with synthetic data covered My Day, Notification Center and Calendar at 320, 375, 414 and 768px without page-level horizontal overflow. At 320px, a future calendar review was rescheduled and completed, and a reminder was pinned, filtered and dismissed. These checks do not certify physical devices, keyboard access, screen readers or every workflow. The automated tests cover existing-schema migration, transactional task creation, tenant and team access, future-event actions, manager alert scoping and notification state; run `npm test` before release.

Use the existing test suite (`npm test`) for migration, team and tenant isolation, calendar, task and UI behavior. A local Chromium test with a synthetic sales lead found no page-level horizontal overflow in My Day, Leads, New Lead or the four calendar views at 320, 375, 414 and 768px; a My Day note was saved at 320px and the dashboard was checked at 1440px. Before release, test representative long data, all task actions and customer discussions, and check desktop behavior and assistive technology separately. Browser emulation does not constitute device certification. Pilot with a small sales team, monitor errors and query performance, gather feedback on task ordering and scores, then expand. `COLLABORATION` can block the conversation APIs per workspace but is not a switch for the dashboard changes.

Stop all instances before upgrading, take a verified SQLite-aware backup including WAL, retain the previous release, and check startup migration logs, `PRAGMA foreign_key_check`, existing conversations, tenant/team access and My Day after deployment. Do not mix application versions against the database during migration. To roll back, stop the application and back up the current database, then restore the matching pre-upgrade database and release; restoring the old backup loses subsequent writes, so plan reconciliation. No production rollout or device certification is implied by these instructions.

## Collaboration Hub

The Collaboration Hub adds searchable, record-linked comments, user mentions, in-app notifications and manager instructions. LeadOx represents opportunities as lead records in pipeline stages, so lead and opportunity discussions use the same record; no duplicate opportunity table is created. Open a saved lead to comment, select eligible users to mention, or issue an instruction as a manager or administrator. Read-only users can read comments and mark their own notifications read, but cannot post. An instruction notifies the lead's current owner when that owner is active, has completed the initial password change, and is not the sender. Mentions notify selected active users who can access the lead; no email or external message is sent. The hub's badge refreshes approximately once a minute.

The hub groups record mentions and manager instructions above a compact private-conversation sidebar. The sidebar is paginated, sorted by latest message visible to the current member, and displays a per-conversation unread count across all accessible notifications, not just the first 100 alerts. Message previews and counts respect membership intervals and current lead access. The message composer is available without opening the voice-note tools. On smaller screens the sidebar stacks above the conversation.

Opening a conversation does not mark its messages read. **Mark conversation read** explicitly marks all currently accessible, non-dismissed notifications in that conversation as read, including messages on other pages. Authors see aggregate read counts for active current participants who retain lead access and whose current membership covers the message. These are notification-read indicators, not proof that the content was viewed; dismissed notifications are not automatically read. Removed, inactive, inaccessible or later-rejoined participants are excluded from the relevant aggregate.

Private text messages may be labelled Information, Action Required, Approval Required, Follow-Up Required or Escalation, with a sender-selected Urgent, High, Normal or Information priority. Existing messages have no inferred priority or action. Action messages require one currently eligible conversation member other than the sender. The recipient may set Pending, In Progress, Waiting or Escalated, and may complete or reject an action, or explicitly approve or reject an approval. Escalation changes status only; it neither reassigns nor sends an escalation notification. Terminal decisions cannot be reopened. The requester or assignee may edit priority and optional due and reminder times in UTC; concurrent schedule edits are rejected if the action changed.

Action Center shows totals and up to 50 active and 50 resolved actions, with overdue work first. My Day, Calendar and the related lead/opportunity show up to 100 currently accessible assigned actions. Calendar shows dated actions in its selected period; undated actions remain visible on My Day and the lead. A scheduled reminder appears in the existing in-app notification center at or after its reminder time; it does not send email. Reading or dismissing an alert does not resolve the action. Actions are not duplicate My Day tasks and do not change the lead's follow-up date. All views recheck current lead access, active conversation membership and the historical visibility interval. Priority is user-selected, not an automated risk assessment. Private-message mentions are not supported.

Managers and administrators can create a new private action or approval request from a message, or copy it into a lead instruction; for an eligible Sales Executive owner on an open lead, the existing My Day engine creates the next-day review task. They may also schedule one meeting per source message for the current Sales Executive lead owner using the existing My Day event workflow. That stores a source reference without copying the message text, and does not send an invitation. Other permitted users can copy a message into a lead note activity or explicitly create a lead follow-up from a message. The follow-up form displays the current date or deferral before replacing it and rejects stale lead-owner or follow-up changes. It stores a private source reference without copying the message text; a message can only create one follow-up. Copying text to the lead requires review and explicit saving because lead records are visible to a broader audience than private conversations. A Follow-Up Required message alone does not change the lead's follow-up date.

The changes feed uses the previous successful account login on any device, recorded when the current session was created. Its baseline stays fixed for that session; old sessions and the first recorded login have no baseline. It shows up to 50 currently accessible messages and announcements, record mentions/instructions, action assignments and approval decisions, manager-assignment events, stage changes, logged lead updates and the latest update to each customer record since that time. Customer records do not retain every individual update. The boundary includes events sharing the login timestamp's millisecond. It cannot reconstruct missing history, and assignment and lead-change coverage is limited to events captured by the existing tracking mechanisms. Current lead and customer permissions and private membership intervals are rechecked on every request.

Comments are visible to users who currently have access to the lead: its owner, their manager, workspace administrators and read-only users. Standalone customer conversations are available from My Day customer search, and through collaboration search and alerts. Their visibility follows the customer registry: the owning manager, that manager's sales team, workspace administrators and read-only users. Search and notifications recheck current tenant and record permissions, so reassignment can remove access to earlier messages and alerts. Mention choices are limited to users who can see that record. Replies must reference the same record; customer instructions notify the assigned user only if eligible. Notifications show at most the latest 100, with an unread count across all currently accessible notifications. Comment lists are paginated; searches match comment text, current or recorded company name, author or mentioned user. Content is plain text.

Startup reuses `collaboration_comments`, `collaboration_mentions` and `collaboration_notifications`; existing comment tables are migrated to support exactly one lead or customer record and an optional reply reference. Existing IDs and references are preserved. Comments and mentions are append-only and are not editable or deletable through the app; SQLite triggers guard them against ordinary updates and deletes. The comment stores a record ID and company snapshot without a cascading record foreign key so deletion does not erase its audit history. After deletion, only tenant administrators can search retained comments, labeled as belonging to a deleted record; the original record is no longer accessible. Database administrators can still alter the database, so this is not tamper-proof. Comments and company snapshots may contain sensitive business data; protect backups and establish a retention process before production use.

The Superadmin can disable the `COLLABORATION` feature for a workspace. It is enabled by default; disabling blocks the API without deleting history. The notification and comment APIs use existing tenant authentication and record scopes:

- `GET /api/leads/:id/collaboration/people` lists eligible mention recipients.
- `GET /api/customer-records/:id/collaboration/people` lists eligible customer-conversation recipients.
- `POST /api/leads/:id/collaboration/comments` and `POST /api/customer-records/:id/collaboration/comments` accept `{kind:"comment"|"instruction",body,mentions:[userId,...],reply_to?:commentId}`. Text is required and limited to 2,000 characters; at most 50 distinct recipients are allowed. The comment, mentions and notifications commit together.
- `GET /api/collaboration/comments?q=...&lead_id=...&page=...&page_size=...` searches accessible comments; use `customer_record_id` instead of `lead_id` for a customer. Record filters are optional and permission checked.
- `GET /api/collaboration/notifications` lists the caller's accessible alerts; `PATCH /api/collaboration/notifications/:id/read` marks an accessible alert read.

### Rollout

1. Back up the database using a verified SQLite-aware backup, including WAL data. Deploy Phase 1 to a test workspace, verify the migration and cross-tenant/team access, then pilot with a small team. The feature can be disabled per workspace through the existing Superadmin feature controls. Monitor database growth and search latency; search uses bounded pages and a substring scan, not a full-text index.
2. Before enabling for a pilot, verify private-message isolation, role changes, removal and rejoining, and voice expiry in a test workspace. The same `COLLABORATION` flag controls all phases; it is enabled by default, so disable it in workspaces that are not ready before deploying. It is not a separate Phase 2/3 rollout switch. Monitor upload volume, database and WAL growth, notification counts, and cleanup errors in the server logs.
3. Gradually enable pilot workspaces, verify playback and mobile file capture on their supported devices, and expand only after confirming backup retention and operational monitoring. Disable the workspace feature to block all collaboration API access without deleting history.

Rollback requires stopping the new application and taking a current SQLite-aware backup before restoring the matching application and pre-upgrade database. Restoring a pre-upgrade backup loses all subsequent writes, including collaboration and other CRM changes; plan reconciliation rather than silently discarding them.

### Private conversations and voice notes

The hub supports direct messages, private team channels, one-way broadcasts and war rooms, each linked to a lead (opportunities are lead pipeline records). Private threads do not directly attach to standalone customer records or tasks; customer comments are supported separately as described above. It does not provide free-standing chat. To start, search for a lead in the hub or open private collaboration from a saved lead. Only selected active users who can access that lead may participate. A direct message has exactly one recipient; channels and war rooms allow up to 50 initial recipients. Administrators and managers may send one-way broadcasts; a manager's recipients must be direct reports with access to the linked lead. Because sales users normally see only their own leads, that access rule can limit a broadcast to one sales recipient. Broadcasts have no replies.

Private history is visible only to current participants who still have current access to the linked lead. Membership intervals use message IDs, not clocks: after removal and rejoining, participants can see messages sent during their earlier membership and their new membership, but not during the gap. A newly added participant cannot see earlier messages. Only the group creator can add or remove channel and war-room members; a creator must remove other members before leaving. Direct and broadcast membership cannot be changed. Other administrators, including Superadmins, do not gain private access merely by role. A deleted lead makes its private history inaccessible through the API, but the audit records remain in SQLite. An unavailable or deactivated creator cannot delegate group management in this version. Conversation notifications are in-app only, visible and markable only while the same access conditions hold; the private notification list is refreshed from the hub. The existing header badge counts comment notifications, not private messages.

Text and sender-provided voice transcripts can be searched within each conversation. Summaries are **local extractive excerpts** from up to the latest 10 visible messages, not generative AI, not a full-history analysis and not automatic transcription. No content is sent to external AI providers. Voice notes are uploaded from a selected recording; supported formats are WebM, Ogg and MP4 audio, with a 5 MB limit. Some mobile browsers may offer microphone capture in the file picker, but an in-app recorder is not provided. A transcript is required and searchable, but it is supplied by the sender and may not accurately describe the audio.

Voice blobs are stored separately from immutable message text, author, timestamps, MIME type, size, SHA-256 digest and expiry metadata. Playback is authenticated and rechecks membership and lead access. Audio becomes inaccessible at 90 days; a startup and hourly cleanup deletes expired blobs, so physical database deletion may occur up to an hour later while the service is running, or at the next startup. SQLite secure deletion is enabled for the running database; WAL files, snapshots, backups and infrastructure replicas can retain copies. Operators must independently enforce a compatible backup/replica retention schedule and monitor `[collaboration] Voice retention cleanup failed` errors. Transcripts and audit metadata are retained, so they require a separate business-data retention policy. The database triggers provide ordinary append-only protection, not tamper-proof auditing against database administrators.

Startup adds `collaboration_threads`, `collaboration_thread_members`, `collaboration_thread_messages`, `collaboration_voice_blobs` and `collaboration_thread_notifications`, with indexes, tenant-boundary checks and append-only guards. Existing lead IDs are retained without a cascading foreign key. All endpoints use the existing session and collaboration feature checks; mutations require `X-Requested-With: fetch`.

The action-center upgrade adds `collaboration_message_actions`, an optional activity source reference, and nullable login timestamps on users and sessions. Existing messages and sessions are not backfilled. Stop all application instances and take a verified SQLite-aware backup before upgrading; do not run old and new versions concurrently against the same database.

- `POST /api/collaboration/threads` takes `lead_id`, `kind` (`direct`, `channel`, `broadcast`, `war_room`), `title`, initial `body` and numeric `recipients`. Creation, membership, initial message and notifications are transactional.
- `GET /api/collaboration/threads?page=...` and `GET /api/collaboration/threads/:id` list and inspect accessible conversations. `POST .../:id/members`, `POST .../:id/remove-member` and `POST .../:id/leave` manage eligible participants.
- `PATCH /api/collaboration/threads/:id/read` marks the caller's currently visible, non-dismissed conversation notifications read. Thread lists include permission-filtered latest-message previews and complete unread counts; messages authored by the caller include aggregate notification-read counts for currently eligible participants.
- `GET .../:id/messages?q=...&page=...` searches visible history; `POST .../:id/messages` sends text. `GET .../:id/summary` returns local excerpts. Lists are paginated; searches are substring scans.
- Text-message posts optionally accept `action: {category, priority, assignee_id, due_at, reminder_at}`, where the assignee and optional `YYYY-MM-DDTHH:mm` UTC times apply to non-information categories. `PATCH .../:id/messages/:messageId/action` accepts a named recipient's `{status}` transition or the requester's or recipient's `{schedule: {priority, due_at, reminder_at}, expected_version}`; empty times are `null`. `GET /api/collaboration/actions` returns currently accessible assigned actions; `GET /api/collaboration/since-login` returns the session-scoped changes feed.
- `PATCH /api/leads/:id` accepts `collaboration_followup: {thread_id, message_id, owner_id, expected_followup, expected_defer_reason, due_date}` to create one follow-up from a visible private message. Owner and current follow-up are compared atomically; changed values or a previously converted message return 409. `POST /api/leads/:id/my-day-events` accepts `source_thread_id` and `source_message_id` for a meeting, validates current message visibility and rejects a duplicate non-cancelled meeting from the same message.
- `POST .../:id/voice` takes `{type,data,transcript}`, where `data` is base64 audio. `GET .../:id/voice/:messageId` streams an unexpired authorized recording. `GET /api/collaboration/thread-notifications` and `PATCH /api/collaboration/thread-notifications/:id/read` expose accessible private alerts.

## Sales Assistant

The floating Sales Assistant is available to tenant users when a Superadmin enables the workspace's `AI_COPILOT` feature flag (off by default). It is **deterministic local templates, not an AI model**. It makes no external provider calls and never sends messages. Select an accessible saved lead, choose a draft type, provide the product and pain points, and review the result before copying or using it. Company, industry, country, stage and the first product are prefilled from the lead where available; the user can edit them. No claims about product capabilities or outcomes are verified.

Supported types are elevator pitches (approximately 30 and 60 seconds at normal speaking speed), introduction and follow-up emails, proposal reminders, meeting requests with a meeting opener, and WhatsApp drafts. Each successful generation saves the complete draft as an `assistant_draft` activity on the selected lead and records one usage event in the same transaction. It does not record an actual call, meeting, email or WhatsApp message and does not reset lead inactivity reminders. Repeated generation creates new records. Generated drafts and any supplied pain points are business data visible to users who can access that lead; protect database backups and apply your normal retention policy.

Startup creates `sales_assistant_usage(id, tenant_id, user_id, lead_id, activity_id, kind, provider, created_at)` and its tenant/lead/time index. Usage stores identifiers and the fixed `local-template` provider, not a second copy of the draft. Deleting a lead or its activity removes its usage record; counts follow **current** lead visibility and ownership, not a billing-grade historical ledger.

- `POST /api/leads/:id/sales-assistant` accepts `kind` (`elevator_pitch`, `introduction_email`, `followup_email`, `proposal_reminder`, `meeting_request`, `whatsapp`), `company`, `industry`, `product`, `country`, `stage` and `pain_points`. Company, industry, country and stage default to the selected lead if omitted; product and pain points are required. Returns `{provider:"local-template",activity_id,outputs:[{label,text}]}`. Invalid input returns 400, an inaccessible lead 404, and a disabled flag 403 with `FEATURE_DISABLED`. Session authentication and `X-Requested-With: fetch` are required.
- `GET /api/sales-assistant/usage` returns `{total,by_kind:[{kind,count}]}` for leads currently accessible to the caller. Sales users see their own, managers their own and direct reports', and admins their tenant's leads. Superadmins cannot access tenant content.

The generation function in `sales-assistant.js` is the current local provider boundary. Future OpenAI or OpenRouter adapters are not implemented: before adding one, separately design tenant consent, data minimization, credential handling, provider contracts, retries, cost limits and auditability. Never transmit lead details to a provider merely because this feature flag is enabled.

## Conversational Sales Copilot

The **Sales Copilot** panel is available with `AI_COPILOT` enabled. It uses local, deliberately limited phrase matching, not an AI model; unsupported requests are rejected without an action. It supports the six commands shown in the panel and a few equivalent phrases. No external provider is contacted. Suggestions are fixed next-command prompts, not personalized AI recommendations.

```text
Browser: phrase matching -> authenticated LeadOx leads/calendar APIs -> scoped results
                         -> authenticated Copilot history API -> private history/usage/feedback
                         -> explicit lead selection and confirmation -> guarded lead PATCH
```

The command layer has no direct database access: it calls the existing authenticated LeadOx APIs. Server-side API handlers use SQLite normally. Sales executives see their own leads, managers see their own and direct reports' leads, and tenant admins see their tenant. Superadmins cannot use tenant Copilot APIs. Results show at most 20 leads and report the full matching count. Dates use UTC:

- Overdue: open leads with a follow-up before today.
- Today's calls: scheduled call events in the caller's calendar scope, not calls already made.
- Closing this month: open leads with expected close dates within the current calendar month, including dates already passed.
- High-value: open leads with positive line-item value, ranked highest first; no fixed threshold.
- Inactive prospects: open leads not updated in the last 14 elapsed days, not a measure of customer contact.
- Create follow-up tomorrow: search and select an accessible open lead, review its current date or deferral, and explicitly confirm. The date is tomorrow UTC. This replaces any existing follow-up or deferral; the server atomically verifies the prior date and reason, owner, open stage and feature flag before updating. A stale selection returns 409. It does not send a message or schedule a call.

Startup adds `copilot_history`, indexed by tenant and user. Each caller's latest 25 prompts, outcomes, fixed recommendation identifiers and helpful/not-helpful feedback can be viewed in the panel; usage counts include all recorded prompts. Prompts are stored as entered (up to 500 characters), may contain sensitive information, and are not automatically deleted. Results and lead details are not automatically stored in history. Do not enter sensitive information in prompts; protect SQLite backups and establish a retention policy. History and feedback are personal, not visible to teammates, and survive feature disablement. Usage/outcomes are client-reported operational records, not an audit or billing ledger; if recording fails the interface reports it. Follow-up confirmation is blocked if the initial history record cannot be saved.

- `GET /api/copilot/history` returns the caller's latest records, total and counts by intent.
- `GET /api/copilot/context` returns the server's UTC today and tomorrow dates.
- `POST /api/copilot/history` accepts `{prompt,intent,outcome,recommendation}` from the command client.
- `PATCH /api/copilot/history/:id` records `feedback` (`helpful` or `not_helpful`) or transitions an own pending follow-up record to `completed`/`failed`.
- `GET /api/leads?insight=overdue|closing_month|high_value|inactive` applies the normal lead scope and pagination. `GET /api/calendar` supplies scheduled calls.
- `PATCH /api/leads/:id` with `{copilot:true,next_followup,expected_next_followup,expected_defer_reason,require_open:true}` performs the guarded follow-up update; both dates use `YYYY-MM-DD`, with `expected_next_followup` null for no prior date and `expected_defer_reason` empty when none. The new date must still be tomorrow UTC on the server when confirmed.

The local parser and API-only command boundary are intended as an integration seam for future OpenAI, Azure OpenAI, Claude or OpenRouter providers. None is configured. Introducing a provider requires a separate design and approval for tenant consent, data minimization, prompt-injection defenses, provider credentials, external transmission, cost limits, retention, output validation and explicit authorization of every action. Enabling the current flag does not authorize sending data externally.

## Calendar and Reminder Center

The Calendar has UTC day, Monday-to-Sunday week, month and monthly agenda views. It derives all-day events from open leads' follow-up and expected close dates and pending proposal reviews and manager assignments; calls, meetings and demonstrations use their explicitly recorded UTC times. Completing or cancelling a scheduled event removes it from the calendar; closing or reassigning a lead cancels its pending scheduled events. Sales users see their own leads, managers see their own and direct reports' leads, and tenant admins see their tenant. Superadmins cannot access tenant business data through these endpoints. Scheduling does not send an invitation.

Open leads require exactly one next action: a follow-up date or a nonblank deferral reason of up to 1,000 characters. Closed leads may omit both. Existing undated leads are not modified; they are marked "Needs next action" and must be corrected on their next edit or reopening. Deferrals and missing actions appear in Follow-ups, the lead record, owner reminders and Calendar's separate undated review list, not as invented calendar dates. Calendar shows up to 100 undated leads and the total; Follow-ups is paginated. Scheduling a date clears an existing deferral reason. Deferral changes are recorded in lead activity.

Notification Center reconciles owner alerts for open leads and the manager-specific closing alerts described above. The worker reconciles active users' alerts on startup and approximately every minute; opening the center also reconciles that user's alerts. Rules are:

- Customer not contacted: at least seven elapsed days since the most recent logged call, email or meeting, or lead creation if none.
- Deal inactive: at least seven elapsed days since the latest lead update or logged activity, excluding My Day task logs.
- Follow-up missed: the follow-up date is before the current UTC date.
- Follow-up due: the follow-up date is the current UTC date.
- Follow-up deferred or next action needed: the open lead has no follow-up date, with or without a documented reason.
- Expected close approaching: the date is today through the next six UTC dates.
- Proposal pending: a recorded proposal review is due (three calendar days after its recorded sent date) and not completed or cancelled.
- A pending scheduled meeting/demonstration or manager assignment produces an owner alert until the event is completed or cancelled.

Read or dismiss status does not complete the underlying task. Alerts are deduplicated by user, kind and source occurrence; resolved and dismissed alerts are hidden. If an identical resolved occurrence becomes applicable again, its in-app alert is reactivated unless that occurrence was dismissed; its email is not automatically resent. The center displays up to 100 accessible alerts per source without pagination; unread counts include all currently accessible undismissed alerts. Calendar ranges are capped at 93 days but results within the range are not paginated; monitor resource usage with large datasets.

### Schema and API

Startup adds `leads.followup_defer_reason` with an empty default and preserves existing follow-up dates and records; missing actions are not backfilled. It also adds `notification_preferences(user_id, email_enabled)` and `reminder_notifications(id, tenant_id, user_id, lead_id, kind, occurrence, created_at, read_at, resolved_at, email_status, email_attempts, email_next_attempt, email_lease_until, email_lease_token)`, with user and delivery indexes and a unique user/kind/occurrence key. The startup migration rebuilds older `my_day_events` tables to permit `demo`, retaining their records and IDs.

- `GET /api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD`: inclusive UTC range, at most 93 days; returns `{from,to,timezone:"UTC",events,undated_actions,undated_total}`. The separate scoped undated list contains up to 100 `{id,company,owner_name,followup_defer_reason}` records independent of date range. Events contain `{id,type,lead_id,company,owner,due_at,all_day}`. Date-only values are `YYYY-MM-DD`; timed events use UTC timestamps.
- `GET /api/notifications`: reconciles the caller's alerts and returns `{items,unread_count,email_enabled,smtp_configured,limit}`. Each item includes `id`, `kind`, `created_at`, `read_at`, `pinned_at`, `email_status`, `lead_id`, `company`, `stage`, `next_followup` and `followup_defer_reason`.
- `PATCH /api/notifications/preferences`: accepts `{ "email_enabled": true | false }`. Enabling returns 409 when SMTP is not configured.
- `PATCH /api/notifications/:id/read`: marks an accessible active alert read, returning `{ "ok": true }`; inaccessible alerts return 404. Mutations require `X-Requested-With: fetch`.

### Delivery and future integrations

In-app alerts are stored locally. Email is off by default; configure `SMTP_ENABLED=true`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `SMTP_FROM` in the server's private environment, then restart and have each user opt in in Reminder Center. Port 465 uses implicit TLS; other ports require STARTTLS. An enabled but incomplete configuration prevents startup. Do not commit credentials. Emails contain generic reminder text only, although the SMTP provider receives the recipient's email address. Only newly generated occurrences while opted in are queued; opting out cancels queued deliveries, but cannot recall a message already in flight.

The local worker claims at most 50 messages per pass, with a two-minute lease, five-minute retry delay and five-attempt limit. Failed delivery is shown in the center and logged without SMTP error details. Delivery is **at least once**: a crash or expired lease after provider acceptance may result in duplicates. SMTP acceptance is not proof of final delivery. Resolved alerts are hidden; logs and backups must be protected, and retention and production monitoring need operational policies.

Calendar event IDs and UTC/all-day fields provide a starting point for future Google Calendar, Microsoft 365 or Outlook adapters. No OAuth, remote IDs, sync, invitations, webhooks or external calendar integration are implemented; a future adapter must define tenant-scoped authorization, external ID mappings, conflict handling and deletion semantics. No WhatsApp notification delivery is implemented; it would need a separate consent-aware channel and delivery adapter.

### Upgrade and rollback

Before upgrading, stop all old application processes and take and verify a SQLite-aware backup, including WAL data. Back up the application version and dependency state as well. Start only the new version, verify the migration and test the dashboard. Do not mix old and new processes.

For rollback, stop the application and take a separate SQLite-aware backup of the current database first. Restore the verified pre-upgrade backup and the matching previous application version and dependencies, then verify integrity and access before restarting. Restoring that backup discards **all** data changes made since it was taken, including new leads, follow-up completions and schedules; agree on reconciliation before restoring. Merely reverting code does not undo new tables or restore cleared follow-up dates. Keep backups private and test restoration separately.

## Production deployment

The application binds to `127.0.0.1`; expose it through a trusted reverse proxy configured for HTTPS. Set `NODE_ENV=production` and `COOKIE_SECURE=true` in the deployment environment. Startup fails closed if production is configured without secure cookies.

For voice notes, allow at least 7 MiB request bodies at the reverse proxy for `POST /api/collaboration/threads/:id/voice`; the application independently limits decoded audio to 5 MiB. Keep other route limits unchanged.

Bootstrap passwords are used only when their initial accounts are created. Changing `ADMIN_PASSWORD` or `SUPERADMIN_PASSWORD` in `.env` does not update an existing password hash. Production startup also refuses the sample `replace-with-*` password values.

To reset the default tenant Admin and Superadmin from the current `.env`, first verify that the running service's `EnvironmentFile`, `WorkingDirectory`, and resolved `DB_PATH` point to the intended installation. Stop the service and take a SQLite-aware backup. Run `npm run reset:bootstrap-passwords` for a dry run, then `npm run reset:bootstrap-passwords -- --apply` to update only mismatching hashes and revoke those accounts' active sessions. The command checks account roles, active state, configured emails, database path, and placeholder values; it does not reset tenant Admins.

Point `www.leadox.cloud` (and optionally the apex `leadox.cloud`) and `app.leadox.cloud` at the reverse proxy. Preserve the request `Host` header when proxying to the Node process: the marketing site is served for `www.leadox.cloud` and `leadox.cloud`, while the authenticated workspace is served on `app.leadox.cloud`. The marketing site's workspace links use `https://app.leadox.cloud/`. Configure TLS certificates and HTTP-to-HTTPS redirects at the proxy for all public hostnames; do not expose port 3000 directly.

The application uses a shared SQLite schema with tenant IDs on tenant-owned records. Every tenant-facing API query is scoped to the signed-in user's tenant, tenant-local uniqueness is enforced for product codes and territory names, and database triggers reject cross-tenant references between users, leads, products, territories, customer records, activities, and targets. Superadmin has a separate role and cannot use tenant business-data endpoints. Tenant suspension blocks existing sessions as well as new logins.

The provided systemd unit is in `deploy/lead-management.service`. Before starting it, create `/opt/leads/app/data` and give it to the `leads` service account. If `DB_PATH` points elsewhere, update the unit's `ReadWritePaths` to that database directory. Set unique, strong `ADMIN_*` and `SUPERADMIN_*` credentials before first production startup; never reuse sample credentials.

On startup, an existing single-tenant database is migrated into the `default` workspace without changing existing user IDs, sessions, leads, or related records. Take and verify a SQLite-aware backup before upgrading a production database. New tenant databases are not created: tenant records are isolated in the same database using tenant IDs.

Back up the SQLite database using a SQLite-aware backup method and test restoration regularly; do not assume copying only the `.db` file while the application is running is a complete backup when WAL mode is enabled.

### Automated production deployment

`.github/workflows/deploy-production.yml` deploys every push to `main` (including merged pull requests). GitHub Actions runs `npm ci`, `npm audit --audit-level=critical`, and `npm test` before connecting to the VPS. It then stages the deployment scripts over SSH, verifies that the VPS `main` branch exactly matches the triggering commit, stops PM2, creates and verifies a timestamped backup under `/root/leadox-backups`, installs the release, repeats the dependency audit and tests, checks SQLite integrity and foreign keys, restarts PM2, and verifies the HTTPS health endpoint. Concurrent production runs are serialized and never cancel a deployment in progress.

```mermaid
flowchart TD
  A[Push or merge to main] --> B[GitHub Actions: npm ci, audit, tests]
  B -->|pass| C[SSH with pinned host key]
  C --> D[Verify clean VPS checkout and exact commit]
  D --> E[Stop PM2 and create SQLite-aware backup]
  E --> F[Reset to origin/main, install, audit, test]
  F --> G[SQLite integrity and foreign-key checks]
  G --> H[Restart PM2 and verify online]
  H --> I[HTTPS health check: 5 attempts, 30s timeout]
  I -->|pass| J[Persist deployment report]
  F -->|failure| K[Restore prior code, .env, database; restart]
  G -->|failure| K
  H -->|failure| K
  I -->|failure| K
```

#### GitHub secrets and pinned SSH trust

Add these Actions secrets under **Repository Settings → Secrets and variables → Actions**:

| Secret | Value |
| --- | --- |
| `VPS_HOST` | `145.223.90.247` |
| `VPS_USER` | Dedicated non-root deployment account |
| `VPS_PORT` | SSH port, normally `22` |
| `SSH_PRIVATE_KEY` | Private key for that deployment account; never commit or paste it into chat |
| `VPS_KNOWN_HOSTS` | Verified SSH host-key line for this host and port |

Obtain the VPS host public key and fingerprint through the provider console or another trusted out-of-band channel. Verify the fingerprint, then store the correctly formatted `known_hosts` line in `VPS_KNOWN_HOSTS` (`host key` for port 22, `[host]:port key` for a non-default port). Do not use an unverified `ssh-keyscan` result as the trust anchor. The workflow requires strict host-key checking and will fail closed if the pinned entry does not match.

Use an SSH key dedicated to deployment and a non-root `VPS_USER`. On the VPS, that account must be able to fetch `Gopik11/Leadox`, write `/opt/leadox`, and run the existing PM2 daemon for `leadox`. The PM2 application must be managed under the same account used by the workflow. To keep backups at `/root/leadox-backups` without granting root SSH access, an administrator can provision the narrow directory access once:

```sh
VPS_USER=leadox-deploy
VPS_GROUP="$(id -gn "$VPS_USER")"
setfacl -m "u:$VPS_USER:--x" /root
install -d -o "$VPS_USER" -g "$VPS_GROUP" -m 700 /root/leadox-backups
sudo -u "$VPS_USER" test -w /root/leadox-backups
sudo -u "$VPS_USER" test ! -r /root
```

Verify the ACL with `getfacl /root`; the deployment account must be able to traverse to the named backup directory but not list `/root`. Configure and verify the existing PM2 startup integration under `VPS_USER` once before enabling the workflow; do not blindly change ownership of a live application or database. If the repository is private, configure a read-only GitHub deploy key for the VPS checkout.

The workflow does not access or modify `.env` values. It copies `.env` into each backup with mode `0600`; backup and report directories are mode `0700`. Deployment reports and logs are stored under `/root/leadox-backups/reports/` as `<deployment-id>.json` and `<deployment-id>.log`. Backups are retained for operator-managed retention and must be included in the VPS backup policy.

#### VPS scripts, checks, and recovery

- `deploy/deploy-production.sh` performs the locked release, pre-deploy backup, post-update checks, PM2 restart, health verification, report writing, and automatic rollback on failure.
- `deploy/rollback-production.sh BACKUP_DIR SQLITE_HELPER` can restore a selected verified backup. It stops PM2, restores the matching commit and `.env`, atomically replaces the SQLite database, checks it, reinstalls the locked dependencies, restarts PM2, and checks health.
- `deploy/sqlite-maintenance.js` creates SQLite-consistent backups through `better-sqlite3` and verifies both `PRAGMA integrity_check` and `PRAGMA foreign_key_check`.

The VPS release uses `npm ci` (the lockfile-exact equivalent of `npm install`), audits critical vulnerabilities, runs `npm test`, and aborts on any failure. The app is stopped while the VPS-side release checks run to prevent database writes during the backup/upgrade window. GitHub Actions also retains its run logs and summary; a failure in the hosted pre-deploy checks does not connect to or alter the VPS.

PM2 operator checks (run as `VPS_USER`):

```sh
pm2 status
pm2 describe leadox
pm2 jlist
```

The deployment verifies that the named process is `online`. It then makes up to five HTTPS requests to `https://app.leadox.cloud/api/health`, each with a 30-second timeout and 10 seconds between attempts, and requires a JSON response containing `"ok": true`. TLS verification stays enabled.

If dependency installation, audit, tests, SQLite checks, PM2, or health verification fails after the backup, the script restores the previous commit, `.env`, and database, then restarts and rechecks the previous release. Reports include the target commit, timestamp, backup path, audit/test/database/PM2/health outcomes, rollback outcome, and final status. A failed rollback is reported as a deployment failure and requires operator recovery from the report/log and the preserved backup.

**Data-loss warning:** automatic database restoration returns to the pre-deploy snapshot. If the new release briefly accepts writes before its health check fails, those post-snapshot writes can be lost. Keep the health endpoint fast, monitor failed rollbacks, and reconcile any writes before restoring a backup manually.

## Annual targets and territory management

Administrators can set one company revenue target per calendar year. The application distributes it monthly using won revenue from the previous three calendar years, with a small equal-month smoothing factor; when there is no won-revenue history, it starts with equal monthly weights. Admins can adjust the monthly weights. The dashboard compares the role-scoped target with won revenue and the existing stage-weighted forecast.

Target allocation is hierarchical: territory weights divide the company target, manager team weights divide each territory's share, and Sales Executive weights divide each team target. Users without an active territory share an unassigned allocation pool. When territory management is turned off, the target is allocated directly to active Sales Executives by their user weights. Weights are relative, positive values; they do not need to sum to a particular number.

Territories match exact country, region, city, and postal-code values without case sensitivity. A more specific unique match wins. Equally specific overlapping territories are treated as ambiguous. Admins and managers can request a suggested owner based on the matching territory and open-lead load; the suggestion never changes ownership automatically and must be confirmed.

Set `TERRITORY_MANAGEMENT_ENABLED=false` in `.env` (or the deployment environment) and restart the app to hide and disable territory management. Existing territory and location data is retained, target allocation continues directly to users, and the feature can be re-enabled by setting the flag to `true`. The default is `true`.

The target API is `GET /api/targets/:year` for a role-scoped report and admin-only `PUT /api/targets/:year` to set the annual amount and optional 12-month weight array. Territory CRUD and owner suggestions are available at `/api/territories`; these routes return 404 when territory management is disabled.

## Suspect and customer registry

Sales Managers maintain a customer list shared with their direct Sales Executives. Admins can choose a manager to view or import that manager's list. From **Suspects & customers**, download the `.xlsx` template (which includes existing records), update it, and upload it to merge changes. Keep the template headers unchanged, use the Customer ID to update a record, and leave the ID blank to add one. Matching new rows are reconciled by email, phone, then company/contact. Rows omitted from an upload are preserved; set `Active` to `No` to deactivate a record without deleting it. Uploads are limited to 5 MB and 5,000 data rows; row-level errors are reported in the import results.

### Intelligent lead creation

The new-lead form searches active manager-owned records by company, contact, email, phone, industry or country. Selecting a record copies company, contact, email, phone, industry, website and location into the lead, displays accessible relationship history, and links the reusable registry entry. **Convert prospect to lead** saves through the normal lead workflow, including product, ownership and duplicate validation. It does not change or delete the original prospect. Existing linked leads and their activity remain associated through `customer_record_id`; history shows up to 20 accessible leads and 20 accessible activities, not other teams' leads.

The form recommends up to five prospects per group: most recently contacted through an accessible linked lead's logged call, email or meeting; highest manager-entered estimated value; and prospects without a current active Sales Executive assignee in that manager's team. Missing values or contact history are not inferred. Sales Executives can see their manager's shared prospect list but only their own linked lead history; managers see their team, and admins see their tenant. Choose a lead owner before searching when using an admin account.

The duplicate check and save warning cover active accessible registry records and accessible leads, using case-insensitive exact company/email, phone digits, and similar company names sharing the first three characters and within 20% edit distance (at most two edits). It is advisory: users may explicitly save anyway. The selected prospect itself is excluded, but its linked leads are not. Searches never inspect other tenants or inaccessible teams; therefore “no matches” does not guarantee uniqueness across the whole system. At most 200 candidates of each type are examined and 20 matches returned; the response flags truncated results. Exact matches are prioritized. Search is not a substitute for a uniqueness constraint.

Startup adds `industry` and `website` to `customer_records` and `leads`, plus nullable `estimated_value` and `assigned_to` to `customer_records`. Existing data is retained. The workbook appends Industry, Website, Estimated Value and Assigned Sales User ID columns; the **Sales users** sheet lists eligible IDs. Value must be blank or non-negative, and an assignee must be an active Sales Executive reporting to that list's manager. Blank clears a field. Legacy workbooks lacking these optional columns remain accepted and preserve existing values. A later inactive or transferred assignee is considered unassigned in recommendations. Take a verified SQLite-aware backup before upgrading; the general upgrade and rollback instructions above also apply.

APIs:

- `GET /api/customer-records?q=...&manager_id=...&page=1&page_size=100` returns scoped, paginated records; `recommendation=recent|value|unassigned` selects a prospect recommendation group. The optional manager ID is for admins. Text search is a case-insensitive literal substring, including industry and country.
- `GET /api/customer-records/:id/history` returns `{leads,activities}` restricted to the caller's existing lead scope.
- `GET /api/leads/duplicates?company=...&email=...&phone=...&customer_record_id=...` returns `{matches,truncated}`; match items contain `id`, `type`, `company`, `owner_name`, `stage` and `reasons`.
- `POST /api/leads` accepts `customer_record_id`, `industry` and `website` along with the normal lead fields; a 409 duplicate warning can be explicitly overridden using the existing `force` flag. `PATCH /api/leads/:id` preserves these fields when omitted.

Searches use tenant/manager indexes, and duplicate lookups use tenant/company and tenant/email indexes where SQLite can apply them. Substring, normalized-phone and similarity matching still scan within the permitted scope; monitor response times on large registries. The results are bounded but substring matching is not full-text indexed. Registry workbook APIs remain `GET /api/customer-records/template.xlsx` and `POST /api/customer-records/import.xlsx`.

## Lead list API

`GET /api/leads` supports `q`, `stage`, `product`, `owner` (admin only), `open_only`, `sort`, `page`, and `page_size`. The default page size is 25 and the maximum is 100. Dashboard summaries and reports are calculated server-side.

## Revenue forecast and KPIs

Leads can include an optional expected close date. `GET /api/forecast?period=month` or `period=quarter` returns role-scoped open pipeline and weighted forecast totals, plus closed-won revenue for the selected period. Open leads without a close date are reported separately and are not included in the weighted forecast; leads whose expected close date has passed are called out for review.

The initial estimate uses stage probabilities of New 10%, Contacted 20%, Qualified 40%, Proposal 60%, and Negotiation 80%. These are transparent starting assumptions, not statistically calibrated predictions. Review them against actual conversion outcomes before using the forecast for commitments.

The dashboard also monitors win rate, average won deal, average sales cycle, overdue follow-ups, stale open leads, and open leads without a next follow-up. Forecast and KPI data follows the same role scope as lead records.
