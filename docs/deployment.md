# Deployment and verification

These configurations are preparation, not evidence of a live deployment. The supplied GitHub workflow publishes short-lived build artifacts **only after verification**, not an external deployment. Use the same reviewed commit for both hosts.

## Normal deployment

1. Provision a dedicated Atlas database and separate least-privilege user for this environment. Permit the required egress addresses only, use TLS, and keep secrets in host settings. Use an explicit database name, not `incidentflow_dev` or a test database. Never put Atlas URIs in client settings.
2. [Render blueprint](../render.yaml): one Node 24 web service, root npm workspaces, compiled Express on the host PORT. Use `NODE_ENV=production`, `DEMO_MODE=false`, `HOSTED_ASSESSMENT=false`, `MONITOR_ENABLED=false`. Set `MONGODB_URI`, `APP_ORIGIN` (exact HTTPS Vercel origin without a slash), and a fresh server-only `JWT_SECRET` (32 random bytes encoded as 64 hex characters). Set `SESSION_MINUTES` to 1–120, default 30. A real production team needs separately provisioned users; demo scripts and registration are not production provisioning.
3. The default `TRUST_PROXY_HOPS=0` ignores forwarded client IPs. Only set it to 1 after checking one sanitizing ingress always sits directly before Express. Otherwise leave it off: limits can be shared by proxy clients. Never blindly trust arbitrary forwarded headers. The original Origin header must survive the proxy.
4. Vercel: use repository root, Node 24, copy [vercel.example.json](../vercel.example.json) to `vercel.json` in the deployment configuration, replacing **all** occurrences of the reserved invalid hostname with the actual Render hostname. Set public build variable `VITE_SOCKET_ORIGIN=https://<render-host>` (no trailing slash). Rebuild after changes. The template routes REST and health before the SPA fallback and limits WebSocket connections via CSP. Use one stable frontend origin, not arbitrary preview origins.
5. REST stays same-origin from the browser. Forward Origin, Set-Cookie, Cookie, X-CSRF-Token and Idempotency-Key unchanged. The frontend gets a host-only HttpOnly Secure SameSite=Lax cookie. No cross-site cookies, wildcard CORS, tokens in localStorage or third-party cookie exceptions. Do not cache API responses. Socket.IO uses the [ticket flow](realtime.md) directly to Render; do not proxy WebSockets through the SPA fallback.

### Optional public signup

Only enable this for a workspace whose contents can be shared publicly. Anyone who registers can read the team's services and incident details as a Viewer.

For normal hosting, deploy the updated backend and set `REGISTRATION_ENABLED=true` in Render. Keep `DEMO_MODE=false`, `HOSTED_ASSESSMENT=false` and `MONITOR_ENABLED=false`. Set `APP_ORIGIN` to the exact HTTPS origin serving the login page. After deploying, check that `/api/v1/config` on that origin returns `registrationEnabled: true` and refresh `/login`. Removing the flag closes signup without removing existing accounts. Local demo mode still enables signup independently.

## Isolated hosted assessment

This is **not** a production feature switch for an existing customer installation. Use an independent service, independent key and a dedicated Atlas user scoped only to a fictional `incidentflow_assessment` database. Use a MongoDB SRV URI ending in `/incidentflow_assessment` before any query string. Use the HTTPS production transport settings above, **keep DEMO_MODE=false**, and explicitly set both `HOSTED_ASSESSMENT=true` and `MONITOR_ENABLED=true`. The interval must be at least 5 seconds; defaults are 10 seconds and a 3000 ms timeout. Only the three fixed internal loopback handlers are probed. Registration, Swagger and arbitrary destinations remain disabled.

On a trusted workstation with the assessment settings supplied **as process environment variables**, run `npm run assessment:prepare` in a private interactive terminal once. It refuses CI, noninteractive output, and normal deployments. It creates missing fictional accounts/services/incidents and displays only new passwords once. Never run it in a build log or share credentials through the repository. Give the evaluator private, time-limited access out of band. The Admin controls the simulator under Services; a Viewer observes. After evaluation restore healthy mode, disable both flags, revoke credentials and retire the isolated environment.

## Safety and acceptance

- Check `/healthz`, `/readyz`, deep links, login, reload, a CSRF-protected change, logout, and rejection of the old session. Check the Live indicator, a second browser receiving a change and reconnect after a disconnect. Verify no third-party cookie is sent to Render and that the REST proxy never caches responses. Confirm interactive docs return 404 on both hosted modes. Registration should return 404 unless explicitly enabled for normal hosting.
- Local coverage: [split-host.spec.ts](../e2e/split-host.spec.ts) uses two HTTPS listeners, a temporary test certificate and a separate client build. It checks production cookie scope, deep links, proxy health, ticket exchange, authenticated WebSocket and sign-out. [contract.test.ts](../server/tests/contract.test.ts) tests the isolated assessment gate against a disposable database. These are not cloud-provider verification.
- The process owns sockets, tickets, rate limits and monitoring. Sleep, restarts and outages stop sampling; no uptime guarantee, external probes or multi-replica coordination. A cold start can take longer than the browser timeout. Retry after readiness. Roll back both builds to the previous compatible commit and repeat smoke checks. Do not roll back stored records or indexes without a separate compatibility review.
