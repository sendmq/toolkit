# Send an event catalog sample from a webhook sandbox

As a workspace owner, open **Webhook applications**, select **Provision webhook sandbox**, and switch to the new workspace. In that sandbox, create a scoped key with `webhooks:read` and `webhooks:write`, an application, and an endpoint you control. Add `invoice.paid` to the catalog with the sample `{"invoice":"inv_fixture"}`. Use an HTTPS receiver that verifies the SendMQ signature and returns HTTP 204.

Set `SENDMQ_SANDBOX_KEY` to the new key and run from the Toolkit root:

```sh
node examples/webhook-sandbox/run.mjs APP_ID ENDPOINT_ID invoice.paid
```

The recipe looks up the type in the application catalog before requesting the signed test delivery. It prints the event ID and job IDs for matching deliveries. Repeat with an unknown event type and expect an error before enqueue. Inspect the attempt and receiver data, then remove the temporary endpoint and revoke the test key.
