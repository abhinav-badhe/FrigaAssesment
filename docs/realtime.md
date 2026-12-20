# Authenticated live updates

Socket.IO 4 uses WebSocket transport at `/socket.io` with exact APP_ORIGIN. The service is one shared team. Every authenticated role can read notifications; no client commands, arbitrary rooms or write events are accepted. HTTP remains the only mutation path.

For same-origin use, the browser sends the HttpOnly session on upgrade. For a split host, the client POSTs `{}` with the session and CSRF header to same-origin `/api/v1/realtime/ticket`, then passes the returned opaque ticket in Socket.IO auth (never a query string). It is single use, expires after 15 seconds, and is checked against session version and expiry. Each reconnect obtains a new ticket. Logout or a role change revokes the user's sockets and pending tickets. Expiry timers and periodic session checks remove invalid connections.

| Event | Payload | What to refresh |
| --- | --- | --- |
| incident.changed | id, integer version | Queue, changed detail, service counts, dashboard and recovery state |
| service.checked | id, UTC slot, health | Check history and changed health status |
| service.changed | id | Service list, detail, simulation state and dashboard |
| directory.changed | none | Owner choices and team list |

Events are post-write hints, not a persistent message log. The client ignores old slots and versions, batches invalidations for 150 ms, backs off reconnects from 1 to 15 seconds, polls every 30 seconds while disconnected and refetches active queries on reconnect and browser online. The UI retains an edit's original version until the user explicitly reviews a conflict. Test coverage: [server](../server/tests/monitoring.test.ts), [client](../client/src/providers/LiveProvider.test.tsx), [two-window workflows](../e2e/workflows.spec.ts) and [split hosting](../e2e/split-host.spec.ts).
