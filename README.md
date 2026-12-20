# IncidentFlow

**Intelligent Service Monitoring and Incident Management Platform**

IncidentFlow checks predefined demo services, opens one incident after three consecutive failures and tracks recovery through human review. The MERN application also accepts manual reports.

An engineer responding to a payment outage needs to know who owns it, what changed, and how long the team has to restore service. IncidentFlow puts those answers on one incident page. The team can follow a shared timeline instead of reconstructing the outage from chat messages.

**Author** Abhinav Badhe · **Project** Frigga Cloud Labs Software Developer Intern assessment

> **Assessment build.** The local application uses fictional demo fixtures and controlled loopback monitoring. See [requirement coverage](docs/traceability.md), [OpenAPI](server/openapi.yaml), [socket protocol](docs/realtime.md) and [deployment and rollback](docs/deployment.md). Remote CI, hosting and personal Code0 evidence are not implied by local results.

[Demo](#demo-walkthrough) · [Setup](#local-setup) · [Architecture](#architecture) · [Monitoring](#service-monitoring) · [Permissions](#permissions) · [API](#api-contract) · [Tests](#testing) · [Code0](#ai-development-experience)

## Demo walkthrough

### Two-minute monitoring demo

1. Start the local demo, open the dashboard as Admin and sign in as Viewer in a separate browser profile. Start with a healthy Payment API and no active automatic incident for that service.
2. Select **Simulate outage**. Watch the failure counter move from one to three. Show one automatic incident on both screens. Leave the service down for one more check and confirm the same incident ID remains.
3. Claim the incident as Admin. Show that Viewer cannot assign it. Restore the simulator, wait for two healthy checks, then confirm that the incident remains open for investigation.
4. Record the diagnosis and mitigation, advance through Monitoring, and resolve. Refresh both windows to confirm persistence. Show the timeline, sampled availability and resolution time.

### Manual incident walkthrough

**Scenario** — Customers cannot complete checkout because Payment API is returning HTTP 500. Two engineers are responding.

| Time (IST) | Action | Expected evidence |
| --- | --- | --- |
| 10:00 | Report a Critical incident for Payment API | A new Open incident shows a target of 11:00 |
| 10:05 | Assign the incident to an engineer | The timeline records the actor and assignee |
| 10:10 | Start investigating | The incident appears under Investigating |
| 10:25 | Identify an incorrect database connection limit | The timeline shows the diagnosis |
| 10:40 | Restore the previous setting and monitor checkout | The incident remains active during monitoring |
| 10:45 | Try resolving with a blank summary | The API rejects the request and history stays unchanged |
| 10:50 | Enter the root cause and resolution, then resolve | The incident took 50 minutes and met its target |

Refresh the page to demonstrate persistence. Open the same incident in two tabs before a change to demonstrate how stale edits are handled. The timestamps above illustrate the calculation. A live demo uses server time.

**Demo screenshots:** [Dashboard](docs/screenshots/dashboard.png), [queue](docs/screenshots/queue.png), [resolved incident](docs/screenshots/resolved.png). Capture the dashboard, filtered queue and resolved timeline using demo data. Place screenshots in `docs/screenshots/` and embed them here, or add a short accessible recording. Hide credentials and personal data.

## Scope and build order

The assessment requires a working MERN application, testing, evidence of Code0 use and a documented public repository. The additional engineering features below are project choices. Complete each stage before expanding the next one.

| Stage | Build | Exit check |
| --- | --- | --- |
| 1 · Core | React queue and detail page, Express API, MongoDB persistence, manual reporting and transitions | Complete the manual walkthrough after a server restart |
| 2 · Access and integrity | Authentication, roles, assignment, validation, concurrency and request deduplication | Repeated submits create one record and unauthorized edits leave no history |
| 3 · Reviewable demo | Seed data, SLA and MTTR cards, search, filters, OpenAPI and screenshots | A reviewer can run the demo from a clean clone |
| 4 · Monitoring | Controlled checks, automatic incidents, recovery evidence and availability | Reproduce an outage without external services or duplicate incidents |
| 5 · Live UI | Socket.IO updates, reconnect handling and browser tests | Two browser sessions converge after a disconnect |

Test each stage and record genuine Code0 work as it happens. If time is limited, submit the last working stage and describe the rest as future work. Keep the final README aligned with the code. Never trade the submission evidence for a feature that cannot be demonstrated.

## Local setup

These commands define the expected npm workspace scripts. Run from the repository root after cloning the public repository. The target environment is Node.js 24.x, npm and a running local MongoDB instance or a dedicated MongoDB Atlas development database.

1. Install the locked dependencies and create the server environment file.

   ```bash
   npm ci
   node -e "require('node:fs').copyFileSync('server/.env.example','server/.env',require('node:fs').constants.COPYFILE_EXCL)"
   ```

2. Edit `server/.env`. Generate a private random key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Keep it out of Git and browser code.

   ```dotenv
   NODE_ENV=development
   PORT=4000
   DEMO_MODE=true
   MONITOR_ENABLED=true
   CHECK_INTERVAL_SECONDS=10
   CHECK_TIMEOUT_MS=3000
   APP_ORIGIN=http://localhost:5173
   MONGODB_URI=mongodb://127.0.0.1:27017/incidentflow_dev
   TEST_MONGODB_URI=mongodb://127.0.0.1:27017/incidentflow_test
   JWT_SECRET=replace_with_the_generated_value
   ```

3. Seed fictional services, then start both workspaces.

   ```bash
   npm run seed
   npm run dev
   ```

4. Visit [the React app](http://localhost:5173) and sign in with a generated demo account. Check [readiness](http://localhost:4000/readyz); open [Swagger UI](http://localhost:5173/docs/) or [the JSON contract](http://localhost:5173/openapi.json). Proxy `/api`, `/docs`, `/openapi.json` and `/socket.io` through Vite to port 4000, including WebSocket upgrades.

### Repeatable demo data

- `npm run seed` targets only a dedicated development database in demo mode. Upsert one Admin, two Engineers and a Viewer. Generate credentials locally on first creation and display them once in the local terminal. Keep them out of logs, screenshots and Git. Provide `npm run demo:reset-passwords` for local demo accounts only.
- Upsert Payment API, Catalog API and Orders API by stable keys. Start Payment API healthy. Seed two resolved incidents lasting 50 and 90 minutes plus one overdue manual incident on Orders API. A fresh seed should show **three incidents, one active, one overdue and 70 minutes MTTR**.
- Use unique fixture keys and insert-only defaults. Repeating the seed must preserve existing records, passwords and edits. Never reset real data. Refuse demo scripts in production or against the test database.
- Keep real-time probe samples separate from fictional incident history. Availability starts empty until the first check. For Atlas, use distinct development and test databases with restricted network access.

| Symptom | First check |
| --- | --- |
| `npm ci` cannot find a lockfile | During initial scaffolding, run `npm install` at the root and commit the generated lockfile |
| Readiness returns 503 | Verify the database process, URI, database permissions and network access |
| Browser reports 401 after login | Inspect cookie flags, token expiry and whether the UI calls relative `/api` paths |
| Dashboard is empty | Confirm the seed and API use the same database, then clear queue filters |

## Architecture

One Express application owns the business rules. One MongoDB database stores the team’s records. The React client uses REST for data and Socket.IO for change notifications. This modular monolith keeps deployment simple while giving authentication, services, incidents and reporting separate responsibilities.

```mermaid
flowchart TD
    UI[React pages and forms] --> HTTP[Axios client]
    HTTP --> API[Express router]
    API --> Guard[Authentication and validation]
    Guard --> C[Controllers]
    C --> I[Incident rules]
    C --> A[Account and service management]
    C --> R[Dashboard aggregation]
    Scheduler[node-cron] --> Checks[Fixed service probes]
    Checks --> I
    Checks --> M
    I --> M[Mongoose models]
    I --> Notify[Socket.IO after commit]
    Notify --> UI
    A --> M
    R --> M
    M --> DB[(MongoDB)]
    C -. errors .-> E[Error middleware]
    Guard -. errors .-> E
```

| Layer | Technology | Design choice |
| --- | --- | --- |
| Client | React, Vite, TypeScript, React Router | Route by screen, keep filters in the URL and form drafts in local state |
| Interface | Tailwind CSS, shadcn/ui, Lucide React, Recharts | Reuse accessible controls, pair severity colors with text and provide counts beside charts |
| Forms and server data | React Hook Form, Zod, TanStack Query | Validate fields, cache by filter and refresh affected queries |
| Monitoring | node-cron, Socket.IO | Schedule one check per service per interval and push changes after persistence |
| Diagnostics | Pino, Swagger UI, OpenAPI | Correlate errors with request IDs and expose testable contracts |
| HTTP | Axios | Centralize base URL, timeouts and error display. Cancel obsolete searches |
| Runtime | Node.js, Express, TypeScript | Await database operations, keep handlers small and forward failures to one error handler |
| Domain | Zod and plain TypeScript functions | Validate input at the boundary and test lifecycle and timing rules independently |
| Storage | MongoDB and Mongoose | Reference shared records, embed incident events and aggregate metrics on the server |
| Tests | Vitest, Supertest, React Testing Library, Playwright | Cover business rules, real API writes and critical form interactions |

### Repository layout

| Path | Responsibility |
| --- | --- |
| `client/src/pages/` | Login, registration, dashboard, services, incident queue and incident details |
| `client/src/components/` | Incident form, status badge, assignment picker, timeline, metric cards and chart |
| `client/src/api/` | Typed API calls and normalized errors |
| `server/src/app.ts` | Construct the Express app for runtime and Supertest without opening a port |
| `server/src/server.ts` | Validate configuration, connect to MongoDB, listen and handle shutdown |
| `server/src/modules/` | Feature folders for auth, users, services, incidents, monitoring and dashboard, each with relevant routes, schemas, controllers, services and models |
| `server/src/middleware/` | Identity, origin checks, rate limits, request IDs and error responses |
| `server/tests/` | API integration tests and isolated fixtures |
| `.github/workflows/ci.yml` | Automated lint, type checks, tests and build |
| `docs/` | Screenshots and optional detailed Code0 notes |

### React user experience

- **Dashboard** shows total, active, active Critical, resolved, currently overdue and mean resolution time. A severity chart and recent events provide context.
- **Incident queue** supports title or code search, service, severity, status and assignee filters. Reset pagination when a filter changes. Make the clear-filters action visible.
- **Incident details** show owner, target, history and allowed next actions. Preserve unsaved notes on errors. On a conflict, offer to reload the latest version before retrying.
- **Forms** use labels, keyboard navigation, field-level errors and disabled pending actions. Distinguish loading, no results and request failure. Refresh affected views after successful mutations.

Use **Dashboard**, **Incidents** and **Services** as primary navigation. Place Monitoring on the service detail page, Analytics on the dashboard and Activity on each incident. Keep Team Management under Admin settings. Include accessible loading skeletons, retry controls, confirmation dialogs, responsive tables and success notifications. Keep all essential controls usable by keyboard.

## Permissions

| Action | Viewer | Engineer | Admin |
| --- | --- | --- | --- |
| Read services, metrics, queue and timelines | Yes | Yes | Yes |
| Report a manual incident | No | Yes | Yes |
| Claim an unassigned active incident | No | Self only | Yes |
| Reassign or transition an active incident | No | Reporter or current assignee | Yes |
| Manage services, team roles or local simulator | No | No | Yes |

Enforce the matrix on the server for every request. New demo registrations receive Viewer. Reject role fields at registration. Only Engineers and Admins are eligible owners. Automatic incidents start unassigned with a system actor. Check the empty assignment in the same conditional write when claiming. Prevent removing the last Admin or demoting an active owner to Viewer until their incidents are reassigned. Invalidate sessions on role changes.

## Service monitoring

### Running the local monitor

Use **Node 24**. In the ignored `server/.env`, set `NODE_ENV=development`, `DEMO_MODE=true`, `MONITOR_ENABLED=true` and `APP_ORIGIN=http://localhost:5173`. Restart after editing environment variables. Use a dedicated development database; the scheduler writes real samples. Run `npm run seed` once and `npm run dev` from the root. A local simulator starts healthy on each process start. Its selected mode is temporary; MongoDB samples, incidents, activity and the processing cursor survive restarts.

| Setting | Meaning |
| --- | --- |
| `CHECK_INTERVAL_SECONDS` | Integer 1–3600; default 10. The cron tick selects a UTC interval slot; it does not probe every second at the default setting. |
| `CHECK_TIMEOUT_MS` | Integer 50–30000, strictly below the interval in milliseconds; default 3000. Keep above 1100 ms to observe a slow success rather than a timeout. |
| `VITE_SOCKET_ORIGIN` | Optional **public** HTTPS origin of a separate Socket.IO server. Leave unset for Vite and same-origin deployment. Never put secrets in client settings. |

As Admin, visit **Services → Payment API**, select HTTP 503 and click **Simulate outage → Start simulation**. Watch the counter progress, then follow the linked incident. In a separate Viewer profile check that the same ID appears and that simulation controls are absent. Use **Restore service** and wait for two healthy samples. Recovery does not change workflow status. Claim the incident, investigate, diagnose, monitor and resolve it manually. A renewed failure revokes recovery until two more healthy samples arrive. Only automatic reports from these demo targets have `simulated: true`.

**Persistence and safety.** A single in-flight batch bounds concurrency to three probes. After MongoDB indexes are ready, replay samples newer than each service checkpoint in slot order before probing. Process the incident before advancing the checkpoint, using the unique sample slot, active incident key and event slot to make replays safe. An interrupted or late probe is not counted as a service failure. Shutdown stops new work, aborts probes, closes sockets and waits for outstanding writes before disconnecting MongoDB. Probe keys map only to a separate HTTP listener on numeric loopback and its own ephemeral port, inside the same process. No destination comes from the browser, no DNS lookup is used, and redirects are failures. The simulator cannot reach a real production dependency.

**API** (relative to `/api/v1`):

- `GET /services/:id/health` — authenticated; returns `data` with current health, enabled/stale flags, simulation mode, interval, streaks, active automatic incident and recovery state, last check time, 24-hour sample count, sampled availability (%) and mean successful latency (ms), and up to 30 newest checks. Empty metrics are null. No fabricated rows for missing intervals. Samples expire via MongoDB TTL after seven days.
- `POST /demo/services/:id/simulation` — local demo or explicitly isolated hosted assessment, Admin, exact origin, CSRF and rate limit. JSON: `{"mode":"error"}`; choices: `healthy`, `slow` (~1100 ms), `error` (503), `timeout`. No URL, host, port, path or other fields accepted. A mode change affects the next check, not a check already underway.
- `POST /realtime/ticket` — for split hosting only. Authenticated same-origin request with CSRF and empty JSON object. Returns a single-use opaque socket ticket, valid for 15 seconds and never sent in a URL.

### Live transport and deployment boundary

The HTTP server also serves Socket.IO at `/socket.io` using WebSocket transport. The handshake requires the exact application Origin and either the session cookie or a one-use ticket tied to the same verified session. The server rechecks session versions and disconnects clients on logout, role changes or expiry. All authenticated roles have read access in this single team. There are no client-supplied subscriptions or mutation events.

| Server event | Payload | REST reconciliation |
| --- | --- | --- |
| `incident.changed` | `{id, version}` | Refresh incident detail, queue, dashboard and service statistics after a committed creation, assignment, transition, recovery or relapse. |
| `service.checked` | `{id, slot, health}` | Refresh the service's history and update service views on health changes. The slot is ISO UTC. |
| `service.changed` | `{id}` | Refresh service metadata, simulator state and dashboard after service creation or simulation changes. |
| `directory.changed` | No payload | Refresh team and owner options after role changes. |

The client coalesces notifications, ignores stale versions/slots and reloads active queries after reconnect. While disconnected it polls every 30 seconds. Events are hints, not a durable event stream; MongoDB and authenticated REST responses are authoritative.

**Vercel + Render + Atlas (deployment guidance, not a hosted service).** Build the Vite client with the public `VITE_SOCKET_ORIGIN` set to the Render HTTPS origin. Route `/api/:path*` through a same-origin Vercel rewrite to the Render API **before** the SPA fallback to `/index.html`. Preserve Origin, Cookie, Set-Cookie and CSRF headers and never cache authenticated responses. WebSockets connect directly to Render, not through the Vercel rewrite. On Render use the compiled server, host-provided PORT, Atlas URI, private JWT secret and exact Vercel HTTPS APP_ORIGIN. Use a dedicated production database, `NODE_ENV=production`, `DEMO_MODE=false`, `MONITOR_ENABLED=false` and provision authorized users separately. The local simulator and target registry are not production monitoring. Use a single instance: sockets, tickets, rate limits and job coordination are process-local. Free-tier sleep, restarts, host failure and network interruptions stop checks and disconnect sockets. Gaps are not backfilled as successes or failures; **this does not provide continuous uptime monitoring**.

Chrome evidence using isolated demo data: [outage](docs/screenshots/outage.png), [recovery awaiting review](docs/screenshots/recovered.png), [mobile Viewer](docs/screenshots/mobile-outage.png), [resolved timeline](docs/screenshots/simulated-resolution.png). Browser tests use 1-second slots and a 700 ms timeout to exercise outages quickly; local defaults are 10 seconds and 3000 ms.

### Probe and failure policy

Use a server-owned registry of demo service keys mapped to fixed loopback HTTP handlers. The Admin simulator switches a handler between healthy, slow, error and timeout responses in local demo mode. Do not accept user-provided URLs, hosts, ports, paths or redirects. Unknown keys must fail before any network request. Manual services without a registered probe show **Unmonitored**.

| Observation | Recorded result | Effect |
| --- | --- | --- |
| HTTP 2xx within 1,000 ms | Healthy | Clear failure streak and count toward recovery |
| HTTP 2xx over 1,000 ms before timeout | Degraded | Clear both streaks and display slow response |
| Non-2xx, connection failure or 3-second timeout | Failed | Increment failures and clear recovery streak |
| Missed interval or stale sample | Unknown | Break the streak and exclude the missing interval from availability |

1. Use one scheduler in the demo process. Run every 10 seconds, cancel at the timeout and prevent overlapping probes for each service. The next scheduled check is the retry. Use UTC interval keys so duplicate executions cannot count twice.
2. Store the sample before evaluating the latest contiguous samples. After three failures, mark the service Down and upsert one active automatic incident for its key. Use Critical for Payment API and High for the other demo services. The resolution clock starts when the incident is created. Preserve the first failure time separately.
3. Keep the outage active until two consecutive healthy samples. Append a single recovery event per recovery episode. Leave workflow decisions to an engineer. Block resolution of automatic incidents until recovery is confirmed. A renewed failure before resolution belongs to the existing incident.
4. On restart, reconcile recent samples against active incidents. Repeated processing must leave one opening event and one event per recovery episode. A new outage after resolution creates a new incident only after three new failures.

### Dashboard calculations

For a rolling 24-hour window, **sampled availability** equals 100 × (healthy + degraded) / completed checks. Include failed checks in the denominator. Show “—” for zero checks. Display sample count, latest timestamp and average successful response time. For example, eight healthy checks, one slow success and one timeout give 90% sampled availability. Mark data stale after two missed intervals. Plot daily incident counts separately from probe results.

### Live updates

Authenticate Socket.IO connections using the same session and trusted origin as HTTP. Send minimal `incident.changed` and `service.checked` events after successful writes. Include record ID and version or sample time. Invalidate relevant TanStack Query keys and fetch canonical data via REST. Ignore stale events, refetch after reconnect and poll every 30 seconds while disconnected. Revoke sockets on logout, session expiry or role change. Keep mutations on authenticated REST routes.

## Incident rules

```mermaid
stateDiagram-v2
    [*] --> Open
    Open --> Investigating
    Investigating --> Identified
    Identified --> Monitoring
    Monitoring --> Investigating: Symptoms return
    Monitoring --> Resolved: Recovery verified
    Resolved --> [*]
```

- The API creates incidents as `OPEN`. Assignment can change while an incident is active. An owner is required before investigation begins.
- Record a diagnosis when entering `IDENTIFIED` and a mitigation note when entering `MONITORING`. Return to investigation if symptoms recur.
- Require a nonblank root cause and resolution summary to resolve. Set `resolvedAt` on the server. A resolved incident is read-only in this version.
- Reject skipped states and repeated transitions. Never append an event for an unsuccessful action.

### Service targets and analytics

These example service-level agreement (SLA) targets are project assumptions. They run continuously from creation, including monitoring time.

| Severity | Target | Example impact |
| --- | ---: | --- |
| Critical | 1 hour | All payments fail |
| High | 4 hours | A major checkout method fails |
| Medium | 12 hours | Search results are delayed |
| Low | 24 hours | An internal report is stale |

Store UTC dates and display local time. Freeze severity and the calculated deadline at creation for this MVP. Use one server timestamp per dashboard request.

- `dueAt = createdAt + targetDuration`
- **Active** includes every state except `RESOLVED`. **Currently overdue** means active and `now > dueAt`. Resolution exactly at the deadline meets the target.
- **Historical breach** means `resolvedAt > dueAt`. Keep it separate from the currently overdue count.
- **Mean time to resolution (MTTR)** is the average of `resolvedAt - createdAt` for resolved incidents only. Divide milliseconds by 60,000 and round the final result to one decimal minute. Return `null` and show “—” when none are resolved.

For example, two incidents resolved in 50 and 90 minutes yield **70 minutes MTTR**. A third open incident increases total and active counts without changing MTTR. The dashboard covers all incidents in the team, independent of queue filters. Incident records alone cannot measure uptime.

## MongoDB design

Use three collections for manual incident management and a fourth for probe samples. Each activity belongs to one incident, so embed the timeline in the incident document. This lets one write update the state and its history together. A separate `ActivityLogs` collection is a future option for long histories or independent audit retention.

| Collection | Core fields | Constraints and indexes |
| --- | --- | --- |
| `users` | `_id`, `name`, `emailNormalized`, `passwordHash`, `role`, `sessionVersion`, `createdAt` | Unique normalized email. Exclude credentials from every response |
| `services` | `_id`, `name`, `nameNormalized`, `description`, `probeKey`, `createdBy`, `createdAt` | Unique normalized name. Preserve referenced services |
| `incidents` | `_id`, `code`, `title`, `description`, `serviceId`, `reporterId`, `source`, `activeProbeKey`, `requestKey`, `requestHash`, `assigneeId`, `severity`, `status`, `dueAt`, `resolvedAt`, `rootCause`, `resolution`, `version`, `events`, `createdAt`, `updatedAt` | Unique code. Start with indexes on `{status:1,createdAt:-1}` and `{serviceId:1,createdAt:-1}` |
| `healthChecks` | `serviceId`, `slot`, `checkedAt`, `result`, `durationMs`, `httpStatus`, `failureKind` | Unique pair `{serviceId:1,slot:-1}`, TTL on `checkedAt` for seven-day retention |

### Duplicate prevention

- **Manual reports** require a client-generated `Idempotency-Key` per submission. Keep the same key for a network retry. Store it with a hash of the normalized input. Use a partial unique index on reporter and request key for manual reports with a string key. An identical retry returns the existing incident with 200. Reuse with changed input returns 409. Handle duplicate-key races by reading the winning record.
- **Automatic reports** use a partial unique index on `activeProbeKey` where it is a string. Upsert by that key using `$setOnInsert`. On a concurrent duplicate, fetch the winner. Unset the key in the same update that resolves the incident. Omit the field for manual reports. Use a stable event key derived from the recovery sample slot to suppress replayed recovery events.
- **Probe samples** use one document per service per scheduled slot. Query explicit time bounds for metrics even if expired rows have not yet been deleted.

References use ObjectIds. A service has many incidents. A user can report and own many incidents. Generate a short random display code such as `INC-7F3AC819` and retry a code collision within a bounded limit. Use the document ID for API routes. Check that referenced records exist before writing.

Each embedded event stores `type`, `actorType`, `actorId` (nullable for system events), `at`, `from`, `to` and an optional `note`. The server supplies actor and time. Restrict note length and monitor document growth. The timeline records application history and provides no guarantee against tampering.

### Concurrent writes

Suppose two engineers open version 3. Both send an update. After permission and transition checks, match the ID, expected version and original status in the update filter. The following illustrates a transition after those checks.

```ts
const updated = await Incident.findOneAndUpdate(
  { _id: current._id, version: expectedVersion, status: current.status },
  {
    $set: validatedChanges,
    $push: { events: serverGeneratedEvent },
    $inc: { version: 1 }
  },
  { new: true, runValidators: true }
);
```

Only the first valid write matches version 3. Return `409 STALE_VERSION` for a stale write after confirming access. Apply the same version rule to assignments. Prevent stale authorization by incrementing the version on every ownership change. Build `validatedChanges` from explicitly allowed fields.

### Query design and scaling

Use a MongoDB aggregation with conditional counts, date subtraction and averaging for the dashboard. Project only queue columns for list requests. Sort by newest creation time with `_id` as a tie-breaker. Paginate results and check query plans before adding more indexes. Start with bounded, escaped literal search. Consider a dedicated search index if the dataset grows.

For a larger installation, move long event histories to a separate collection with transactional writes, replace deep page offsets with cursor pagination and use a shared rate-limit store across API instances. Add a queue only when asynchronous notifications are required.

## API contract

Base path `/api/v1`. Send JSON. Require a signed-in user for all business routes and enforce the permissions table. Login and enabled registration are public. Include the CSRF token on authenticated writes.

[OpenAPI 3.0.3](server/openapi.yaml) covers the REST contract. Development only: `/docs/` and `/openapi.json`. Use the app origin, not the backend port, to satisfy Origin checks. The browser manages the HttpOnly cookie. In Swagger UI, log in on the same origin, obtain the CSRF token from `/auth/me` and supply the header before trying a mutation. Use **Authorize → csrf**, then supply a distinct Idempotency-Key per report. Reuse it only when retrying the same payload. Do not paste session cookies into Swagger.

| Method | Route | Success | Purpose |
| --- | --- | --- | --- |
| GET | `/config` | 200 | Public registration capability |
| POST | `/realtime/ticket` | 200 | Single-use socket credential for split hosting |
| POST | `/auth/register` | 201 | Create a Viewer when registration is enabled |
| POST | `/auth/login` | 200 | Set the session cookie |
| GET | `/auth/me` | 200 | Restore the current user |
| POST | `/auth/logout` | 204 | Invalidate sessions and clear the cookie |
| GET | `/users` | 200 | List IDs and display names for assignment |
| GET | `/services` | 200 | List registered services |
| POST | `/services` | 201 | Add a named service |
| PATCH | `/users/:id/role` | 200 | Admin changes a team role |
| GET | `/services/:id` | 200 | Service metadata and incident metrics |
| GET | `/services/:id/health` | 200 | Read recent checks and rolling metrics |
| POST | `/demo/services/:id/simulation` | 200 | Authorized demo Admin selects `healthy`, `slow`, `error` or `timeout` |
| POST | `/incidents` | 201 or 200 | Report a new incident |
| GET | `/incidents` | 200 | Search and paginate the queue |
| GET | `/incidents/:id` | 200 | Read details and timeline |
| PATCH | `/incidents/:id/assignment` | 200 | Set `assigneeId` with `expectedVersion` |
| POST | `/incidents/:id/transitions` | 200 | Validate and apply a state change |
| GET | `/dashboard` | 200 | Return team metrics, severity counts and recent activity |

Outside the version prefix, `GET /healthz` checks the process; `GET /readyz` checks MongoDB and returns 503 while unavailable.

**Create** with `POST /api/v1/incidents`. Supply a fresh `Idempotency-Key` and valid `X-CSRF-Token`. Replace the example service ID with one returned by `GET /services`.

```json
{
  "title": "Payment API returning HTTP 500",
  "description": "Checkout fails for card and UPI payments.",
  "serviceId": "650000000000000000000001",
  "severity": "CRITICAL"
}
```

Return a `data` object with the new record, generated ID and code, `status: OPEN`, `version: 0`, timestamps and initial event. List responses include `data` and `meta` with `page`, `limit` and `total`. Example query with combined filters follows.

```http
GET /api/v1/incidents?status=OPEN&severity=CRITICAL&q=payment&page=1&limit=20
```

**Resolve** with `POST /api/v1/incidents/:id/transitions` from `MONITORING`. Read the latest version before submitting.

```json
{
  "to": "RESOLVED",
  "expectedVersion": 4,
  "rootCause": "The deployment lowered the database connection limit.",
  "resolution": "Restored the previous limit and verified successful checkouts."
}
```

**Error contract** — Example of a rejected transition.

```json
{
  "error": {
    "code": "INVALID_TRANSITION",
    "message": "Move the incident to Monitoring before resolving it.",
    "requestId": "req-demo-42"
  }
}
```

Use `400` for malformed input or missing fields, `401` for an absent or invalid session, `403` for insufficient permissions, `404` for missing resources, `409` for duplicates, stale versions or invalid transitions, `429` for throttling and `500` for unexpected failures. Never expose stack traces or raw database errors.

## Security and privacy

| Concern | Implementation and verification |
| --- | --- |
| Password storage | Prefer Argon2id for a new implementation. Store only the encoded hash. Verify that wrong-password and unknown-account attempts return the same generic error |
| Session handling | Sign short-lived JWTs with a server-only key. Pin the algorithm and verify issuer, audience, expiration and user session version. Store the token in an HttpOnly, SameSite=Lax cookie with Secure enabled over production HTTPS |
| Logout | Increment the user’s session version and clear the cookie using matching scope. This deliberately signs out all devices. Test that the old token is rejected |
| Cross-site requests | Keep UI and API same-origin. Require an exact trusted Origin and a CSRF token on authenticated mutations. Issue the token at login and session restoration. Reject unexpected origins on login and registration too |
| Access control | Derive identity from the verified session. Test an uninvolved engineer against an assigned incident ID. Never trust client-supplied ownership, timestamps or event history |
| Input and NoSQL injection | Use strict Zod objects, validate ObjectIds and enums, reject object-shaped filters and construct database queries from approved primitives only |
| Browser safety | Render incident notes as plain text, use Helmet headers and avoid raw HTML rendering. Never put credentials in Vite environment variables |
| Abuse and data exposure | Rate-limit authentication, cap JSON bodies and paginate list responses. Redact cookies, keys, passwords and connection strings from logs. Use a dedicated database account with minimal permissions |

Proposed limits are 5–120 characters for titles, 10–2,000 for descriptions, 1–1,000 for required notes after trimming, 80 for search and 1–100 for page size. Document any implementation changes.

**Deployment boundary** — Use fictional records in the shared demo. Bind the simulator locally. Production rejects `DEMO_MODE=true`. Normal hosting disables signup by default. [Optional public signup](docs/deployment.md#optional-public-signup) lets anyone join as a Viewer and read workspace data. A separate [hosted assessment](docs/deployment.md#isolated-hosted-assessment) can explicitly enable the same fixed internal targets on an isolated database. It never enables public registration, production target checks or development documentation. Never expose the interactive API console or test credentials on a public deployment by default.

## Testing

Run from the repository root with Node 24, npm and OpenSSL (Git for Windows also supplies it). The suites launch their own disposable loopback mongod processes named `incidentflow_test`; they never select a database from the development environment. The first run downloads the MongoDB binary. Destructive test setup verifies the target first.

```bash
npm run lint
npm run typecheck
npm test
npm run docs:validate
npm run format:check
npm run security:scan
npm audit
npm run build
npx playwright install chromium firefox webkit
npm run test:e2e
```

| Level | Test | Expected outcome |
| --- | --- | --- |
| Unit | Each allowed and forbidden state transition | Only edges in the diagram succeed |
| Unit | Exactly at deadline, one millisecond late and no resolved records | On time, overdue and null MTTR respectively |
| API | Repeat registration with different email casing | One user, second request returns 409 |
| API | Missing session, invalid CSRF token and unauthorized engineer | 401, 403 and 403 with no writes |
| API | Missing service or malformed ID | 404 or 400 and no orphan incident |
| Integration | Create, assign, diagnose, monitor and resolve | Database fields, actor IDs, timestamps and ordered events match the requests |
| Integration | Submit blank resolution | 400 with unchanged state, version and timeline |
| Integration | Race two writes against the same version | One success, one 409 and one new event |
| Integration | Two resolved incidents of 50 and 90 minutes plus one overdue active incident | Total 3, active 1, resolved 2, overdue 1, MTTR 70 minutes |
| UI | Submit twice, filter to zero results and simulate a failed request | One pending submission, helpful empty state and retry without losing input |
| Manual | Reload, log out and revisit a protected route | Saved data persists and unauthenticated access is blocked |

### Additional acceptance tests

| Scenario | Expected evidence |
| --- | --- |
| Two failures, a success, then three failures | Only the last three trigger an automatic incident |
| Two scheduler runs in one slot plus a restart | One sample for the slot, one active incident and one opening event |
| Two healthy samples after an outage | One recovery event and no automatic resolution |
| Two Engineers claim one alert | One owner, one successful update and one conflict |
| Retry a manual request with the same key | Same ID on replay and 409 for changed input |
| Viewer calls the simulation route and submits a role field on signup | 403 on simulation and 400 on signup |
| Unregistered probe key or redirect | No outbound request to a caller-controlled destination |
| Two Playwright browser contexts, one offline briefly | Second dashboard catches up on reconnect without duplicate history |
| Seed twice and validate OpenAPI examples | Stable fixture counts and matching response shapes |

Vitest uses deterministic samples, controlled HTTP handlers, fake timers and isolated databases. Playwright runs five workflows per browser plus an HTTPS split-origin smoke test in Chromium. Each scenario owns its fixtures, limiter and database.

**Phase 5 local verification (20 December 2026, Windows, Node 24).** Formatting, ESLint, strict TypeScript, OpenAPI validation (21 operations and two request examples), the production builds and dependency audit passed. The audit reported zero known vulnerabilities at verification time. A clean temporary workspace installed with `npm ci --strict-peer-deps` and produced builds and JUnit reports. The final local run passed 82 server tests, 9 frontend tests and 16 Playwright tests (five workflows on each of Chromium, Firefox and WebKit plus one Chromium split-origin HTTPS check). No final failures or skips. The [coverage matrix](docs/traceability.md) maps checks to requirements. Neither a remote Actions run nor a hosted deployment is claimed.

**Cross-browser regression evidence.** The 360px dashboard could exceed the viewport while a responsive chart was resizing. An explicit single-column mobile track and a settled-width assertion cover this. WebKit did not focus a mouse-clicked workflow opener before the dialog mounted; the opener now receives focus explicitly so Escape restores it. A disconnected Viewer could wait for the fallback poll after reconnect. Browser online/offline events now trigger immediate reconciliation and reconnect, and the live scenario checks the recovered timeline and dashboard across sessions.

**Regression evidence.** A first Chrome run flagged a check-history region that keyboard users could not scroll. The region is now named and focusable, with a compact list on narrow screens. Desktop and mobile monitoring accessibility checks passed on rerun. Sharing one browser-test server also exhausted the normal request budget across scenarios; each scenario now owns a fresh app and database instead of relaxing the application's rate limits.

## DevOps and operations

1. **Version control.** Commit coherent working changes with clear messages. Keep the root lockfile and `.env.example` in Git. Ignore local secrets, dependencies, coverage, build output and logs.
2. **Continuous integration.** [GitHub Actions](.github/workflows/ci.yml) installs the lockfile, verifies formatting, types, lint, contracts, secrets and dependencies, runs isolated MongoDB and browser tests, then packages builds. No automatic deployment.
3. **Release.** Build the client and server. The `npm start` script runs compiled Express code, serving the React build and API from one origin. Route API requests before the SPA fallback. Supply deployment secrets through the host.
4. **Readiness and logging.** `GET /healthz` reports process liveness. `GET /readyz` checks MongoDB connectivity and returns 503 when unavailable. Log request ID, method, route template, duration and status. On shutdown, stop the scheduler, cancel outstanding probes, close sockets, stop accepting requests and close the database connection.
5. **Verification and rollback.** Smoke-test login, creation, persistence and resolution with fictional data. If checks fail, restore the previous compatible build and repeat the checks. Review database compatibility separately before reversing schema changes.

Optional Docker packaging can use a multi-stage build and a non-root runtime. A public GitHub repository with working setup instructions and screenshots is sufficient for the stated deliverables. Hosted deployment is optional.

## AI development experience

**Planning disclosure.** ChatGPT assisted with the project concept and this design document. Record GPT Astra implementation assistance separately from [Code0 for VS Code](https://marketplace.visualstudio.com/items?itemName=frigga.code0). Only count work actually carried out using Code0.

The following are candidate activities. Replace three to five rows with actual observations and remove unused rows before submission.

| Code0 task | Suggested prompt | Independent check | Actual help and outcome |
| --- | --- | --- | --- |
| Data model | Review the incident schema for references and duplicate codes. | Try duplicate codes and a missing service. Inspect MongoDB. | Pending |
| API rules | Review the transition function for invalid paths. | Exercise each allowed edge and reject Open to Resolved. | Pending |
| React form | Help preserve resolution notes after an API error. | Force a 400 and retry without retyping. | Pending |
| Debugging | Review why overlapping checks could create two automatic incidents. | Replay one slot concurrently and inspect sample and incident counts. | Pending |
| Tests | Suggest edge cases for MTTR and SLA boundaries. | Calculate expected values manually and compare with test output. | Pending |

For each completed row, describe what Code0 suggested, what you accepted or corrected, how you independently verified it and what changed. Include a real test name or commit link where helpful. Keep secrets and private data out of prompts and screenshots.

### AI and machine learning scope

The MVP uses explicit severity rules and deterministic calculations. These are easy to demonstrate against a small fixture. A future duplicate-incident suggestion feature could start with title similarity scoped to the same service. Evaluate it on labeled incident pairs and require an engineer to confirm matches. No ML service or external AI key is needed for the application.

## Optional enhancements

- **Dark and light themes** with persistent preference, readable contrast and visible focus states.
- **CSV export** of filtered incidents with authorization checks, bounded row counts and spreadsheet formula protection.
- **Email notifications** for assignment changes using an opt-in test mailbox and deduplicated delivery.
- **AI summaries** drafted from redacted timeline entries only after explicit approval. Require human review and keep the original timeline visible. The application must run without an AI provider.

## Known design limits

- The demo monitors controlled services in one process. It cannot detect its own host going offline. A separate worker with coordination would be needed for multiple replicas.
- Sampled availability can miss short outages. The dashboard shows observed checks and gaps. It does not certify contractual uptime.
- One shared team, fixed severity targets, no reopening after resolution and no business-hours calendar.
- Socket updates can be missed during disconnections. REST reconciliation restores authoritative state.
- Embedded history suits short incident timelines. A long-running deployment needs a retention policy.

## Review evidence

| Frigga criterion | Weight | Evidence to show |
| --- | ---: | --- |
| Technical implementation | 25% | Trace a React action through Express into MongoDB and back |
| Code quality | 20% | Typed modules, small controllers, consistent errors and CI checks |
| Problem-solving | 15% | Explain the threshold, deduplication and stale-write checks |
| AI tool usage | 15% | Three to five genuine Code0 activities with independent checks |
| Functionality and testing | 10% | Passing workflow tests and a reproducible failure case |
| GitHub and documentation | 10% | Clean-clone instructions, screenshot or recording and API examples |
| Independent understanding | 5% | Explain one design trade-off and one bug fixed during development |

## Submission checklist

- [ ] Verify installation from a clean clone and align this README with actual scripts, routes and dependencies.
- [ ] Confirm each feature claimed in the final README works. Move incomplete items to limitations.
- [ ] Add real screenshots or a demo recording, test results and three to five verified Code0 activities.
- [ ] Review tracked files and Git history for secrets. Verify the public GitHub URL while signed out.
- [ ] Replace the draft notice and planning prompts with final evidence. Share the repository URL and any demo link.
- [ ] Be ready to explain one request end to end, why the timeline is embedded, how concurrent edits are handled and how MTTR is tested.

## Engineering references

- [MongoDB single-document atomicity](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/)
- [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [OWASP REST security guidance](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)
- [OWASP CSRF prevention guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
