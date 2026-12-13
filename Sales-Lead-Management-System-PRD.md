# Product Requirements Document

## LeadOx Sales Lead Management System

**Document status:** Draft  
**Version:** 1.1  
**Prepared for:** Sales and revenue operations stakeholders  
**Technology baseline:** Node.js application with Express-style server APIs, SQLite lead storage, and a browser-based interface

---

## 1. Executive Summary

LeadOx is a secure, web-based multi-tenant sales workspace for capturing, qualifying, pricing, tracking, and reporting sales opportunities. Each tenant has its own users, catalogue, pipeline, targets, territories, and customer registry. Tenant administrators manage their workspace; a platform Superadmin provisions and suspends tenants without access to their business records.

The product is intended to reduce lost or duplicated lead records, improve follow-up discipline, and give management a clear view of the sales pipeline. The public marketing site is served at `www.leadox.cloud`; the authenticated application is served at `app.leadox.cloud`.

---

## 2. Problem Statement

Sales leads are often managed across spreadsheets, email inboxes, messaging tools, and personal notes. This creates several problems:

- Leads can be forgotten or contacted inconsistently.
- Ownership and follow-up responsibility are unclear.
- Duplicate or outdated information reduces confidence in the pipeline.
- Managers lack a reliable view of lead volume, status, and conversion.
- Sensitive customer information may be stored without appropriate access controls.
- A shared hosted service can expose one company's information to another if tenant boundaries are not enforced consistently.
- Basic reporting becomes slow as the number of leads grows.

The system will provide a controlled source of truth for each tenant's records, enforce tenant and role boundaries on the server and database, and make the next action visible at all times.

### 2.1 Assumptions

The initial PRD was drafted before detailed application behavior was available. The implemented product now provides the following baseline:

- The application has Administrator, Sales Manager, and Sales Executive roles with server-enforced lead scopes.
- It uses Node.js, a browser front end, and SQLite.
- It includes authenticated sessions, a product catalogue, lead activities, pricing controls, CSV export, and administrator reports.
- Each lead must include at least one product line with quantity and unit price.
- The lead database is created automatically on first start.
- Local and deployment configuration is supplied through environment settings.
- `.env` and `data/` are operational assets and must not be committed.
- The application supports Sales Executive, Sales Manager, and Administrator roles; Managers work with their own and direct-report leads.
- Annual revenue targets can be allocated by month and user; geographic territories are optional and can be disabled per deployment.
- The hosted product uses one shared SQLite schema with tenant IDs, database boundary triggers, and tenant-scoped API access.
- Tenant login email addresses are globally unique across the installation; tenant business data is not shared.
- Superadmin can provision a tenant and its initial Admin account. A generated temporary password is displayed once and must be changed before workspace access.
- Existing single-tenant records are migrated into the `default` tenant.

The product owner should confirm whether mandatory product lines are intended for every lead or whether a lead should be allowed to exist before it becomes a priced opportunity.

---

## 3. Product Vision

**A simple, secure, and trusted workspace that helps sales teams move every lead toward the right outcome with less administrative work.**

The product will prioritize:

1. Fast lead entry and retrieval.
2. Clear ownership and status.
3. Consistent follow-up.
4. Useful operational reporting.
5. Secure access and responsible data handling.
6. Simple deployment and low operational overhead.

---

## 4. Goals and Non-Goals

### 4.1 Business Goals

| Goal | Intended outcome |
|---|---|
| Improve follow-up discipline | Every active lead has an owner and a clear current state |
| Increase pipeline visibility | Managers can view lead distribution and conversion trends |
| Reduce data loss and duplication | Lead records are centralized, validated, and persistently stored |
| Improve sales productivity | Common lead actions require few steps |
| Improve revenue planning | Compare role-scoped targets, won revenue, and weighted forecast |
| Support territory-aware coverage | Route leads by geographic territory with human-confirmed owner suggestions |
| Reduce operational complexity | The product runs with minimal infrastructure |
| Support governed access | Authorized users only can view or modify records |
| Safely host multiple customers | Tenant records remain isolated; Superadmin administers tenant lifecycle without business-data access |

### 4.2 User Goals

- Add a lead quickly without losing important details.
- Find and update the correct lead.
- Identify leads that need attention.
- Record the outcome of sales activity.
- Understand pipeline status and recent changes.
- Generate a reliable lead summary for follow-up or reporting.

### 4.3 Non-Goals

The following are outside the initial release unless specifically approved later:

- Full enterprise CRM functionality.
- Automated lead purchasing or third-party enrichment.
- Native mobile applications.
- Advanced marketing-automation workflows.
- Complex multi-level territory hierarchies and automated lead assignment.
- Native email, calendar, telephony, or document integrations.
- Machine-learning lead scoring and predictive forecasting; release 1 uses a transparent stage-weighted revenue estimate.
- Multiple database-per-tenant installations; the initial hosted release uses a shared schema with tenant IDs.

---

## 5. Target Users and Personas

### 5.1 Sales Executive

**Primary need:** Work assigned leads efficiently and maintain accurate follow-up records.

**Typical behaviors:**
- Adds inbound and referred leads.
- Reviews the next follow-up actions.
- Records contact attempts and outcomes.
- Updates status as a prospect progresses.

**Key pain points:**
- Missing context from previous interactions.
- Leads with unclear ownership.
- Manual spreadsheet updates.

**Success criteria:**
- Can add or update a lead in under two minutes.
- Can find active leads quickly.
- Always knows the current lead state.
- Can access only leads assigned to them.

### 5.2 Sales Manager

**Primary need:** Evaluate pipeline health and coach sales activity.

**Typical behaviors:**
- Reviews lead volume and status.
- Checks conversion and follow-up trends.
- Reassigns or prioritizes leads.
- Uses summaries for sales meetings.

**Key pain points:**
- Inconsistent data.
- No reliable conversion view.
- Time spent assembling reports manually.

**Success criteria:**
- Gets a current pipeline summary on demand.
- Can identify stalled or uncontacted leads.
- Can trust the lead counts and outcomes.
- Can see and reassign leads for themselves and their directly assigned Sales Executives.
- Can review team reports and approve below-floor prices with an audit entry.

### 5.3 Tenant Administrator

**Primary need:** Configure a tenant workspace, its sales users, and business data.

**Typical behaviors:**
- Manages tenant users, products, targets, territories, and customer registry access.
- Creates and updates user accounts, roles, and active state.
- Has access to all business data inside their own tenant only.

**Key pain points:**
- Unclear configuration requirements.
- Secrets accidentally committed to source control.
- Difficult recovery after database loss.

**Success criteria:**
- Can administer their own workspace without seeing other tenants.
- Can configure sales users and review tenant-wide pipeline and reports.

### 5.4 Platform Superadmin

**Primary need:** Operate the LeadOx tenant lifecycle without being able to inspect customer business records.

**Typical behaviors:**
- Creates tenant workspaces and their first tenant Admin account.
- Shares a generated temporary password with that Admin; the password is shown only once and must be changed at first sign-in.
- Suspends or reactivates a tenant.

**Success criteria:**
- Can view tenant status and basic account/lead counts for platform operations.
- Cannot access tenant leads, customer records, reports, or exports.
- Can suspend a tenant and immediately block its active sessions and future logins.

### 5.5 Operations or Data Reviewer

**Primary need:** Detect duplicate or incomplete lead records.

**Typical behaviors:**
- Searches existing records.
- Reviews missing fields.
- Standardizes status and source values.

**Success criteria:**
- Can find likely duplicates and incomplete records.
- Can export or review data consistently.

---

## 6. Scope and Release Model

### 6.1 Release 1: Sales Lead and Opportunity Management

Release 1 must include:

- Secure administrator and sales-user sign-in.
- User management and lead ownership.
- Lead creation, viewing, editing, activity logging, and administrator deletion.
- Lead status, source, and follow-up tracking.
- Product catalogue management and priced product lines on leads.
- Server-side lead search, filtering, and pagination.
- Dashboard, pipeline reports, and CSV export.
- Server-enforced discount limits for sales users.
- Persistent SQLite storage.
- Responsive browser interface.
- Configuration through environment variables.
- Annual company revenue targets with editable month weights, team/user allocations, and target-versus-actual reporting.
- Optional geographic territory management with deterministic matching, human-confirmed owner suggestions, and a deployment-level feature flag.
- Manager-owned suspect/customer registries, Excel template download and merge import, and lead association with manager/team-scoped customer records.
- LeadOx marketing site at `www.leadox.cloud` and authenticated application at `app.leadox.cloud`.
- Shared-schema multi-tenancy, tenant-scoped uniqueness and access, a separate Superadmin role, tenant provisioning/suspension, and migration of legacy data to a default tenant.
- Created, updated, and closed timestamps.

### 6.2 Future Release Candidates

Subject to validation and prioritization:

- Email or CRM integration.
- Soft deletion and record restoration.
- Data retention policies.
- Dedicated manager role and configurable permissions.
- Database-per-tenant isolation or custom tenant domains; the initial release uses a shared schema and fixed public hosts.

---

## 7. User Journeys

### Journey 1: Admin starts the application

**Goal:** Establish a working, protected instance.

1. The administrator provides application settings through `.env`.
2. The application creates the required data directory and SQLite database on first start.
3. The first default-tenant Admin and separate platform Superadmin accounts are initialized from distinct environment credentials.
4. The Admin signs in to the default tenant; the Superadmin signs in to tenant management.
5. The lead workspace becomes available.

**Expected result:** The instance is accessible, persistent, and protected.

### Journey 2: Sales Executive adds a lead

**Goal:** Enter a prospect quickly.

1. The Sales Executive signs in.
2. The Sales Executive opens the new-lead form.
3. The Sales Executive enters company/contact details, source, stage, next follow-up, expected close date when known, and notes.
4. The Sales Executive selects at least one product and enters quantity and unit price.
5. The system validates the fields, product lines, and configured discount floor.
6. The Sales Executive saves the record; access remains scoped to leads assigned to them.
7. The lead appears in the paginated lead list and updated summaries.

**Expected result:** A complete lead record is stored once, rather than in a personal spreadsheet or note.

### Journey 3: Sales Executive follows up

**Goal:** Update lead progress after contact.

1. The Sales Executive searches or filters their server-paginated lead list.
2. The Sales Executive opens the lead detail view or edit action.
3. The Sales Executive updates status or supporting information.
4. The system validates and saves the change, recording stage or ownership changes in the activity timeline.
5. The lead's updated state and summary counts are visible immediately.

**Expected result:** Lead history and current status remain accurate.

### Journey 4: Sales manager reviews the pipeline

**Goal:** Understand current sales activity.

1. The manager signs in.
2. The manager reviews total and status-based lead counts.
3. The manager filters for source, status, or search criteria.
4. The manager identifies uncontacted, stalled, won, or lost leads.
5. The manager reassigns leads within their direct team or approves a below-floor price.

**Expected result:** Managers see team-scoped data and can take authorized action; approval decisions are recorded in the lead activity timeline.

### Journey 5: Administrator resolves access or storage concerns

**Goal:** Maintain availability and security.

1. The administrator checks deployment configuration.
2. The administrator updates environment settings or credentials securely.
3. The administrator restarts or redeploys the application.
4. The administrator verifies sign-in and database persistence.
5. The administrator confirms a backup exists and can be restored.

**Expected result:** The system remains available without exposing secrets or losing records.

### Journey 6: Administrator provisions the sales team

**Goal:** Give each person appropriate access without exposing other teams' leads.

1. The administrator creates user accounts and assigns each Sales Executive to a Sales Manager.
2. The administrator assigns a role and activates the account.
3. The new user signs in and can access only the records permitted by that role.
4. The administrator disables or updates accounts when responsibilities change, reassigning direct reports before changing or deactivating a manager.

**Expected result:** Team access follows least-privilege rules and account changes do not leave direct reports orphaned.

### Journey 7: Administrator sets targets and reviews territory coverage

**Goal:** Distribute an annual revenue goal and support consistent geographic coverage.

1. The administrator opens Targets, enters a calendar-year revenue goal, and reviews the proposed monthly distribution.
2. The system uses won revenue from the preceding three calendar years, or equal monthly weights if no revenue history exists.
3. The administrator adjusts month weights if the plan requires a different seasonality profile and saves the target.
4. The system allocates the company target across territory weights and then user weights; without territory management, it allocates directly to active sales users.
5. Where enabled, the administrator configures geographic territory rules and assigns users. A manager or administrator may request an owner suggestion for a lead and explicitly confirm the assignment.
6. Authorized users review target, won revenue, and weighted forecast according to their role scope.

**Expected result:** A transparent and adjustable target plan is available without forcing organizations to use territory management.

### Journey 8: Manager maintains a reusable suspect and customer list

**Goal:** Keep a current, team-shared source of customer details and reduce repeated data entry.

1. A Sales Manager opens **Suspects & customers** and downloads the Excel template populated with their existing records.
2. The Manager adds new prospects or customers, or updates existing rows using their Customer IDs, then uploads the workbook.
3. The system validates the workbook and imports valid rows as a merge; omitted rows remain unchanged, while rows marked inactive are deactivated.
4. The Manager's direct Sales Executives can search active records while creating or editing a lead.
5. Selecting a record pre-fills the lead's contact/location fields and links the reusable registry entry to that lead.
6. An Administrator can select a Sales Manager to review or import that manager's list.

**Expected result:** Customer details are maintained once, available to the appropriate team, and linked to opportunities without granting cross-team access.

### Journey 9: Superadmin provisions and governs a tenant

**Goal:** Onboard or suspend a customer workspace without accessing its business data.

1. The Superadmin signs in at `app.leadox.cloud` and opens tenant management.
2. The Superadmin creates a workspace with a unique slug and tenant Admin email.
3. The application stores only a password hash and displays a cryptographically generated temporary password once.
4. The tenant Admin signs in, changes the temporary password, and can then use only that tenant's workspace.
5. If required, the Superadmin suspends the tenant; existing sessions and new logins are blocked until reactivation.

**Expected result:** Workspace provisioning is auditable at the application boundary and the Superadmin cannot use tenant business-data endpoints.

---

## 8. Functional Requirements

The following requirements use **must**, **should**, and **may** to indicate priority.

### 8.1 Authentication and Session Management

| ID | Requirement |
|---|---|
| FR-AUTH-001 | The system must require authentication for access to lead data and management actions. |
| FR-AUTH-002 | The system must validate credentials securely and reject invalid credentials. |
| FR-AUTH-003 | The system must support session or token expiration according to deployment configuration. |
| FR-AUTH-004 | The system must provide a sign-out action that invalidates the active session. |
| FR-AUTH-005 | The system must not disclose whether an account exists in authentication error messages. |
| FR-AUTH-006 | The first administrator account should be configurable without storing it in source code. |
| FR-AUTH-007 | The system should allow administrator credentials to be changed through a secure configuration or management flow. |

### 8.2 Lead Record Management

| ID | Requirement |
|---|---|
| FR-LEAD-001 | The system must allow authorized users to create a lead. |
| FR-LEAD-002 | The system must store a lead name or organization name and the available contact details. |
| FR-LEAD-003 | The system should support email, telephone, source, status, notes, and custom follow-up context. |
| FR-LEAD-004 | The system must validate that required fields are present before saving. |
| FR-LEAD-005 | The system must reject malformed email addresses; telephone normalization and validation remain a product decision. |
| FR-LEAD-006 | The system must allow authorized users to view lead details. |
| FR-LEAD-007 | The system must allow authorized users to edit an existing lead. |
| FR-LEAD-008 | The system must allow administrators to permanently delete leads after confirmation; soft deletion is a future enhancement. |
| FR-LEAD-009 | The system must display clear success and failure feedback after lead operations. |
| FR-LEAD-010 | The system must retain created and updated timestamps. |
| FR-LEAD-011 | Leads should support an optional expected close date; active leads without one must be visible as undated and excluded from date-based forecasts. |

### 8.3 Status and Pipeline Tracking

| ID | Requirement |
|---|---|
| FR-PIPE-001 | The system must support a controlled set of lead statuses. |
| FR-PIPE-002 | The initial stage set must include: New, Contacted, Qualified, Proposal, Negotiation, Won, and Lost. |
| FR-PIPE-003 | The system must display the current stage for every lead and distinguish open stages from Won/Lost outcomes. |
| FR-PIPE-004 | The system should prevent transition to statuses that are not configured. |
| FR-PIPE-005 | The system should allow status changes to be made directly from the edit flow or lead detail view. |
| FR-PIPE-006 | The dashboard must show all stages with scoped lead counts and values; selecting a stage must open the corresponding filtered lead list. |
| FR-PIPE-007 | The lead edit form must explain the purpose of the selected stage; Lost leads must require a loss reason. |

### 8.4 Search, Filtering, and Display

| ID | Requirement |
|---|---|
| FR-LIST-001 | The system must display leads in a readable tabular or card-based list. |
| FR-LIST-002 | The system must support server-side search by company, contact, email, phone, notes, and source. |
| FR-LIST-003 | The system should support filtering by status, product, owner, and open/closed state. |
| FR-LIST-004 | The system should sort leads by most recently updated and by next follow-up date. |
| FR-LIST-005 | The system must use server-side pagination; list requests must return no more than 100 leads. |
| FR-LIST-006 | The system must preserve the user's search and filter context while navigating between list and detail actions. |
| FR-LIST-007 | The system must display an empty state when no leads match the current criteria. |

### 8.5 Dashboard and Reporting

| ID | Requirement |
|---|---|
| FR-RPT-001 | The system must show the total number of leads. |
| FR-RPT-002 | The system should show lead counts grouped by status. |
| FR-RPT-003 | The dashboard must show upcoming and overdue follow-ups. |
| FR-RPT-004 | Counts must remain consistent with the underlying lead records. |
| FR-RPT-005 | Reporting should exclude deleted records if soft deletion is implemented. |
| FR-RPT-006 | The dashboard must report weighted open revenue forecast and closed-won revenue for the current month or quarter, scoped to the signed-in user's authorized records. |
| FR-RPT-007 | The weighted forecast must use expected close dates and transparent stage probabilities; leads with past or missing expected close dates must be called out separately. |
| FR-RPT-008 | Dashboard KPIs must include win rate, average won deal, average sales cycle, overdue follow-ups, stale open leads, and open leads without a next follow-up. |
| FR-RPT-009 | Forecast probabilities must be labeled as starting estimates and not represented as statistically calibrated predictions. |

### 8.6 Product, Activity, and Administration

| ID | Requirement |
|---|---|
| FR-ADMIN-001 | Administrators must be able to create and update users, roles, manager assignments, and active state. |
| FR-ADMIN-002 | Administrators must be able to create and update product code, name, category, unit, list price, and active state. |
| FR-ADMIN-003 | A lead must contain at least one product line; each line must have an active or previously selected product, positive finite quantity, and non-negative finite price. |
| FR-ADMIN-004 | Sales Executives must not price a product below the configured discount floor; Sales Managers and Administrators may approve lower prices. Manager approvals must be recorded in the lead activity timeline. |
| FR-ACT-001 | Authorized lead owners and administrators must be able to record typed activity notes against a lead. |
| FR-ACT-002 | The system must record lead creation, stage changes, and reassignment in the activity timeline. |
| FR-ADMIN-005 | Authorized users must be able to export leads as CSV; spreadsheet-formula injection must be mitigated. |
| FR-ADMIN-006 | Administrators must be able to view global pipeline, owner, product, source, lost-reason, and monthly-won reports; Sales Managers must see supported reports scoped to themselves and their direct reports. |

### 8.6.1 User Management and Role-Based Access Control

The application must enforce authorization on the server for every protected endpoint; hiding a page or control in the browser is not authorization. The initial roles are:

| Capability | Sales Executive | Sales Manager | Administrator |
|---|---|---|---|
| View and update leads | Own assigned leads | Own and direct-report leads | All leads |
| Create leads | Assigned to self | Assign to self or a direct Sales Executive | Assign to any active user |
| Reassign leads | No | Self or direct Sales Executive | Any active user |
| Delete leads | No | No | Yes |
| View reports | No | Team-scoped | Global |
| Manage products | No | No | Yes |
| Manage users and roles | No | No | Yes |
| Approve below-floor pricing | No | Yes; audit approval | Yes |

The table above describes tenant roles. Platform Superadmin is a separate global role: it may list, create, suspend, and reactivate tenants and see minimal tenant operational counts, but it must not read or modify tenant leads, customer records, products, users, targets, reports, or exports.

| ID | Requirement |
|---|---|
| FR-RBAC-001 | The system must enforce role permissions on the server for each API operation and record scope, returning no data outside the authenticated user's scope. |
| FR-RBAC-002 | A Sales Executive must be limited to leads assigned to their account. |
| FR-RBAC-003 | A Sales Manager's scope must include only their own records and records assigned to their direct Sales Executive reports; nested manager hierarchies are out of scope. |
| FR-RBAC-004 | A manager may assign leads only to themselves or their direct Sales Executive reports; an Administrator may assign leads to any active user. |
| FR-RBAC-005 | Administrators alone may create, update, activate, deactivate, or change roles for user accounts. |
| FR-RBAC-006 | A manager with direct reports must have those reports reassigned before the manager is deactivated or changed to another role. |
| FR-RBAC-007 | The system must not allow removal or deactivation of the last active Administrator. |
| FR-RBAC-008 | Deactivation and password changes must invalidate the affected user's active sessions. |

### 8.6.2 Multi-Tenant Workspace Management

| ID | Requirement |
|---|---|
| FR-TENANT-001 | The system must assign every tenant-owned record to exactly one tenant and scope every business-data read, write, aggregate, report, and export to the authenticated tenant. |
| FR-TENANT-002 | The system must not trust a tenant ID, role, owner, or scope supplied by a client. Tenant context must come from the authenticated user record. |
| FR-TENANT-003 | The system must reject cross-tenant references between users, leads, products, territories, customer records, activities, and targets; database constraints/triggers should enforce this invariant in addition to API checks. |
| FR-TENANT-004 | Product codes and territory names must be unique within a tenant rather than globally; login email remains globally unique. |
| FR-TENANT-005 | Only Superadmin may create, suspend, or reactivate tenants. Superadmin must not access tenant business-data endpoints. |
| FR-TENANT-006 | Tenant provisioning must create a tenant Admin with a cryptographically random temporary password, store only its hash, show the password once, and require password change before business-data access. |
| FR-TENANT-007 | Suspending a tenant must block existing sessions and new logins without deleting tenant data; reactivation may restore access. |
| FR-TENANT-008 | Existing single-tenant databases must migrate transactionally into a default tenant while preserving user/session and business-record relationships. |
| FR-TENANT-009 | The marketing site must be served from `www.leadox.cloud` (and the apex domain if configured); the application must be served from `app.leadox.cloud`. |

### 8.7 Data Persistence and Configuration

| ID | Requirement |
|---|---|
| FR-DATA-001 | The system must persist leads in SQLite. |
| FR-DATA-002 | The system must initialize required database structures on first start or startup migration. |
| FR-DATA-003 | The system must not include `.env` or SQLite database files in version control. |
| FR-DATA-004 | The system should create or validate the configured data directory before database access. |
| FR-DATA-005 | Configuration must support an override for database location and authentication settings through environment variables. |
| FR-DATA-006 | Database schema changes must use repeatable migrations or an existing migration mechanism. |
| FR-DATA-007 | Startup must reject invalid port, discount, and security-cookie configuration rather than silently falling back. |

### 8.8 Security and Administration

| ID | Requirement |
|---|---|
| FR-SEC-001 | The system must validate all API input on the server. |
| FR-SEC-002 | The system must use parameterized database queries. |
| FR-SEC-003 | The system must escape or safely render user-entered content in the browser. |
| FR-SEC-004 | The system must hash passwords using a current, appropriate password-hashing algorithm. |
| FR-SEC-005 | The system must not expose secrets, passwords, or internal database errors in API responses or logs. |
| FR-SEC-006 | The system should apply rate limiting to authentication attempts in production. |
| FR-SEC-007 | The system should use secure cookie settings for session data in HTTPS deployments. |
| FR-SEC-008 | Authorization checks must use least privilege and must not rely on client-supplied role, owner, or team scope. |

### 8.9 Annual Targets and Territory Management

| ID | Requirement |
|---|---|
| FR-TGT-001 | An Administrator must be able to set one non-negative company revenue target per calendar year. |
| FR-TGT-002 | A new target must use won-revenue seasonality from the prior three calendar years, with equal-month fallback when there is no won-revenue history. |
| FR-TGT-003 | An Administrator must be able to adjust monthly distribution weights; the system must normalize valid non-negative weights whose sum is greater than zero. |
| FR-TGT-004 | With territories enabled, the target must be allocated through relative territory, manager-team, and Sales Executive weights. When territory management is disabled, allocation must proceed directly to active Sales Executives. |
| FR-TGT-005 | The dashboard must compare role-scoped allocated target, won revenue, and date-based weighted forecast by month. |
| FR-TGT-006 | Sales Executives must see only their own target and performance; Managers must see their own and direct-report allocations; Administrators may see company-wide allocations. |
| FR-TGT-007 | Administrators must be able to adjust relative manager-team and Sales Executive weights through user management. |
| FR-TERR-001 | Territory management must be optionally disabled through `TERRITORY_MANAGEMENT_ENABLED` without deleting territory or lead location data. |
| FR-TERR-002 | An Administrator must be able to create, edit, activate, and deactivate geographic territories and configure their relative target weights. |
| FR-TERR-003 | Territory matching must be case-insensitive, deterministic by matching specificity, and return no match when equally specific active territories overlap. |
| FR-TERR-004 | Lead owner suggestions must use the matching territory and current open-lead load, remain advisory, and require explicit Manager or Administrator confirmation. |
| FR-TERR-005 | The system must not suggest owners outside the requesting Manager's direct team. |

### 8.10 Suspect and Customer Registry

| ID | Requirement |
|---|---|
| FR-CUST-001 | Each Sales Manager must be able to maintain a suspect/customer list shared only with that Manager's direct Sales Executives and Administrators. |
| FR-CUST-002 | The system must provide an Excel `.xlsx` template containing stable headers, instructions, existing records, and a unique Customer ID for each existing record. |
| FR-CUST-003 | Workbook imports must merge/upsert records; omitted rows must be preserved, and an explicit inactive value must deactivate rather than delete a record. |
| FR-CUST-004 | Imports must validate file structure and row values, enforce upload/row limits, report row-level errors, and avoid formula or rich-content execution. |
| FR-CUST-005 | Managers and Administrators must be able to search, paginate, view, and import records only within their authorized manager scope; Administrators must select a manager for manager-owned imports. |
| FR-CUST-006 | Authorized lead users must be able to search active registry records available to the lead owner, prefill lead contact/location fields, and associate or remove the link. |
| FR-CUST-007 | The server must reject unauthorized, inactive-new, and cross-manager record associations regardless of browser-supplied values. |
| FR-CUST-008 | Deactivating a record must not delete existing leads or erase their recorded association. |

---

## 9. Non-Functional Requirements

| Area | Requirement |
|---|---|
| Availability | The application should target at least 99.5% monthly availability for a hosted deployment. |
| Performance | The lead list and detail endpoints should respond in less than 2 seconds at the 95th percentile under the expected release-1 load. |
| Scalability | Release-1 capacity must be established by load testing; SQLite is a single-writer database and is not presumed to support 100 concurrent users. |
| Capacity | Lead lists and dashboard summaries must be computed server-side; list requests must be paginated with a maximum page size of 100. |
| Initial load-test gate | Before production, benchmark at least 10,000 leads and 25 concurrent users; record p95 latency and database write contention. Treat this as a provisional gate, not a measured guarantee. |
| Reliability | A lead-save operation must either complete successfully or return a clear error without falsely confirming persistence. |
| Data integrity | Database writes must use transactions where multiple records or indexes are updated together. |
| Usability | Core lead tasks should be discoverable without technical or CRM expertise. |
| Accessibility | The UI should meet WCAG 2.1 Level AA for keyboard navigation, labels, focus, contrast, and status announcements. |
| Responsiveness | The UI should remain usable on desktop, tablet, and modern mobile browsers. |
| Browser support | The UI should support current versions of Chrome, Edge, Firefox, and Safari. |
| Security | Secrets must be supplied through environment configuration and excluded from source control. |
| Backup | The SQLite database should be backed up on a documented schedule; restoration should be tested. |
| Recoverability | Admin documentation should state a target recovery point objective of 24 hours or less for release 1. |
| Maintainability | API behavior, environment variables, schema migrations, and startup instructions should be documented. |
| Observability | Application errors, startup failures, authentication failures, and database failures should produce actionable server logs without recording sensitive payloads. |
| Deployment | The application should be startable with a repeatable package command and environment configuration. |
| Privacy | Lead data should be minimized and displayed only to authorized users. |
| Tenant isolation | Cross-tenant API, aggregate, export, and object-reference tests must show zero unauthorized data exposure; tenant ID must be derived from authenticated server-side identity. |
| Tenant lifecycle | Suspending a tenant should block its existing sessions and new logins within one request cycle, without deleting or changing its stored business data. |
| Tenant migration | Legacy migration must be transactional, repeatable, preserve relationships, and pass SQLite foreign-key integrity checks before production rollout. |
| Data retention | A retention and deletion policy should be defined before production use. |

---

## 10. Success Metrics

### 10.1 Primary Metrics

| Metric | Baseline | Release 1 target | Measurement |
|---|---:|---:|---|
| Lead creation success rate | TBD | 99% or higher | Successful saves divided by save attempts |
| Median time to add a lead | TBD | Under 2 minutes | Time from opening form to confirmed save |
| Lead list and detail latency | TBD | 95th percentile under 2 seconds | Server/API timing |
| Authentication failure rate | TBD | Investigate any unexpected increase | Failed logins divided by login attempts |
| Tenant boundary violations | TBD | Zero unauthorized reads or writes | Adversarial cross-tenant API, report, export, and reference tests |
| Tenant provisioning completion | TBD | 100% of created tenants have an active Admin | Tenant status and admin account checks |
| Active leads with current status | TBD | 95% or higher | Leads with a status from the allowed set |
| Duplicate lead rate | TBD | 20% lower than the previous process | Review of duplicate records by name/contact key |

### 10.2 Operational Metrics

- Application uptime.
- Database size and growth.
- Successful and failed database migrations.
- Backup completion and restoration success.
- API error rate by operation.
- Average and 95th-percentile API latency.

### 10.3 Adoption Metrics

- Weekly active sales users.
- Leads created per active user.
- Leads updated in the last seven days.
- Percentage of leads that have moved to a terminal status.
- Percentage of active leads reviewed at least weekly.
- Percentage of open leads with an expected close date.
- Percentage of open leads with a scheduled next follow-up.

### 10.4 Guardrails

- No exposed credentials or secrets in logs or source control.
- No loss of confirmed lead records after restart or deployment.
- No unauthorized access in role and tenant-isolation testing.
- No critical accessibility defects in core flows.
- No data corruption during concurrent saves.

---

## 11. Competitive Analysis

The primary alternatives fall into three categories: enterprise CRM platforms, small-business CRM tools, and spreadsheets or ad hoc databases. The initial system should compete on simplicity and low operating overhead rather than feature breadth.

This comparison is qualitative and is not a current pricing or feature benchmark; validate vendor details before using it for a purchasing decision.

| Competitor/category | Strengths | Weaknesses | Differentiation for this product |
|---|---|---|---|
| Salesforce | Extensive CRM, automation, analytics, integrations | High cost and configuration complexity | Faster setup and clearer core workflow |
| HubSpot CRM | Strong marketing and sales integration, broad ecosystem | Advanced needs require paid tiers; data may be externally hosted | Lower operational overhead and local SQLite control |
| Pipedrive | Pipeline-first sales experience, intuitive UX | Requires subscription and may exceed small-team needs | Lightweight deployment and minimal infrastructure |
| Zoho CRM | Broad feature set and customization | Administration and configuration can become complex | Focused lead-management scope |
| Microsoft Dynamics 365 | Enterprise integration and extensibility | Cost and implementation complexity | Lower time-to-value for a small team |
| Spreadsheets | Familiar, inexpensive, flexible | Poor access control, duplication, limited auditability | Centralized records, validation, search, and status visibility |

### 11.1 Competitive Position

The product is positioned as a **focused multi-tenant sales workspace** for teams that need a clear pipeline, role-based access, and simple operation rather than a full CRM replacement.

Its strongest advantages are:

- Fast deployment.
- Small infrastructure footprint.
- A focused interface for lead entry and follow-up.
- Separate tenant workspaces with a platform Superadmin lifecycle.
- Tenant-scoped reports, products, targets, territories, and customer registries.
- Straightforward operating model with shared-schema SQLite storage.

Its most important gaps relative to mature products:

- Fewer integrations.
- Less reporting and automation.
- Limited account hierarchy and enterprise permissions.
- Lower customization.
- Less mature analytics and mobile support.

---

## 12. Data Model

The initial conceptual entities are:

### Lead

- Unique identifier.
- Company name.
- Contact name.
- Email address.
- Telephone number.
- Lead source.
- Lead status.
- Notes.
- Owner user.
- Next follow-up date.
- Optional expected close date.
- Lost reason when the status is Lost.
- Created timestamp.
- Updated timestamp.
- Closed timestamp when the lead is Won or Lost.

### Product and lead line

- Product code, name, category, unit, list price, and active state.
- Product-line identifier, lead, product, quantity, and negotiated unit price.

### Activity

- Activity type, note, author, lead, and creation timestamp.

### Tenant

- Unique identifier, slug, display name, status (`active` or `suspended`), and creation timestamp.
- Tenant status gates login and every authenticated business-data request.

### User

- Unique identifier, name, email, password hash, role, active state, and creation timestamp.
- Tenant identifier for tenant users; Superadmin has no tenant.
- Temporary-password-change-required state for newly provisioned tenant Admins.

Tenant role values are `admin`, `manager`, and `sales` (displayed as **Administrator**, **Sales Manager**, and **Sales Executive**). Sales Executives have individual lead scope; managers have direct-report team scope; tenant Administrators have tenant-wide scope. The separate `superadmin` role manages tenant lifecycle only and has no tenant business-data access. Nested manager hierarchies and custom role definitions are out of scope for the initial release.

### Customer record

- Unique identifier, owning Sales Manager, company/contact details, record type (`Suspect` or `Customer`), location, notes, active state, and audit timestamps.
- Tenant identifier; manager ownership and tenant ownership must agree.
- A lead may link to one registry record; the registry record remains reusable and retains its own manager/team access scope.

All tenant-owned records use tenant-local scoping. The initial storage model is one SQLite database with `tenant_id` columns and cross-tenant relationship guards, not one database file per tenant.

---

## 13. API and System Expectations

Release 1 should use server-enforced validation and return predictable, user-safe responses.

Representative operations:

- Authenticate and establish a session.
- List, create, suspend, and reactivate tenants (Superadmin only).
- Provision a tenant Admin with one-time temporary credentials and required password change.
- Sign out.
- List leads.
- Search and filter leads.
- Paginate lead results with bounded page size.
- Retrieve dashboard summaries and administrator reports.
- Retrieve one lead.
- Create a lead.
- Update a lead.
- Delete or soft-delete a lead.
- Retrieve pipeline summary counts.
- Download and import manager-scoped suspect/customer workbooks.
- Search active customer records and link them to leads.

Detailed request, response, and error schemas should be documented with the implementation.

---

## 14. Acceptance Criteria

The release is acceptable when:

1. An administrator can start the application using documented environment settings.
2. A database is created or migrated on first start.
3. Unauthenticated users cannot access lead records or management APIs.
4. Authorized users can create, view, edit, search, filter, and paginate leads; only administrators can permanently delete them.
5. Invalid required fields, malformed dates, non-finite prices/quantities, and invalid configuration are rejected.
6. Lead counts update correctly after create, update, and delete operations.
7. Existing leads remain available after application restart.
8. Protected fields are not exposed in API responses or logs.
9. Dashboard summaries and reports do not require the browser to download the entire lead table.
10. The interface is usable with keyboard-only navigation and is responsive.
11. Backups and restoration procedures are documented and verified.
12. Core flows meet the agreed response-time and success-rate targets under a recorded load test.
13. A manager can download, merge-import, and search their team-scoped registry; omitted records remain intact, and invalid rows are reported without cross-manager changes.
14. A Sales Executive can prefill and associate an authorized customer record with a lead, while the API rejects a record owned by another manager.
15. Legacy data migrates into the default tenant with relationships and sessions intact.
16. Two tenants can use the same product code and territory name without seeing or changing one another's records.
17. Cross-tenant guessed IDs and product/customer/user references are rejected; reports and CSV exports remain tenant-scoped.
18. Superadmin can provision and suspend a tenant but cannot access its business-data endpoints; a new tenant Admin must change the one-time password before proceeding.
19. `www.leadox.cloud` serves the marketing page and `app.leadox.cloud` serves the authenticated workspace.

---

## 15. Risks and Mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| SQLite becomes a scaling bottleneck | Medium | High | Define load limits, indexed fields, and an upgrade path to a server database |
| Secrets are committed to source control | Medium | High | Add `.env` to `.gitignore`, use secrets tooling, and scan commits |
| Duplicate records are created | Medium | Medium | Add search-first UX and duplicate-key review |
| Password or session protection is weak | Medium | High | Use established libraries, secure cookies, and security testing |
| Status definitions vary between teams | Medium | Medium | Define a controlled status model and migration policy |
| Database is lost or corrupted | Medium | High | Document and test backups and restoration |
| Scope expands into enterprise CRM | Medium | Medium | Preserve release boundaries and require formal scope approval |
| Requirements are interpreted without stakeholder validation | Medium | High | Conduct a requirements review and confirm assumptions before build |

---

## 16. Open Questions

1. Who is allowed to create, edit, and delete leads?
2. Is one administrator role sufficient, or is role-based access required?
3. Should a future release add soft-delete and restore alongside the current administrator-only permanent deletion?
4. Which fields are mandatory for every lead?
5. Are lead owners or assigned sales representatives required in release 1?
6. What status values and transitions must be enforced?
7. Is lead import or export required at launch?
8. What is the expected concurrent-user and lead-record volume?
9. What database backup and retention policy is required?
10. Is the application intended for local use, a private network, or public internet hosting?
11. Are there any legal, privacy, or industry requirements for lead data?
12. What browser and accessibility standards are contractual requirements?
13. Should sales managers receive a distinct role with team-scoped access, or is the current admin/sales split sufficient?

---

## 17. Traceability and Delivery Checklist

- [ ] Stakeholders confirm scope and open questions.
- [ ] Product and design approve personas and key journeys.
- [ ] Engineering confirms architecture and data model.
- [ ] Security requirements are included in implementation and testing.
- [ ] Test cases cover create, edit, delete, search, filter, authentication, restart persistence, and reporting.
- [ ] Deployment instructions exclude secrets and database files from source control.
- [ ] Backup and restore are tested.
- [ ] Analytics or operational logging is configured.
- [ ] Release metrics and guardrails are baselined.
