# Queue and deduplicate events with n8n

Use a disposable workspace, PostgreSQL database, and self-hosted n8n instance. Apply [schema.sql](schema.sql). Import [process.json](process.json) with PostgreSQL credentials and Header Auth named `X-Integration-Token`. Publish it and copy its Production URL.

Import [enqueue.json](enqueue.json), protect **Incoming event** with a separate `X-Event-Token`, and set the processing URL in **Enqueue job**. Attach a Custom Auth credential with a `jobs:write` SendMQ key in `headers.Authorization` as `Bearer YOUR_KEY` and set `body.headers.X-Integration-Token` to the processing token. Keep secrets in n8n credentials.

Publish the ingress workflow. POST `{"event_id":"recipe:1","payload":{"value":1}}` twice with `X-Event-Token` and compare the returned job IDs. Query `sendmq_demo_events` for `recipe:1` and expect one row. To exercise retry, make the disposable database unavailable for the first delivery and restore it before a subsequent attempt. Expect HTTP 503 followed by 204 and a single row. Remove the demo workflows and disposable database when finished.
