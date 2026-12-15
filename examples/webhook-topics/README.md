# Try webhook topics with two subscribers

In a disposable workspace, create an empty topic and two enabled test endpoints in the same webhook application. Use endpoints you control that return HTTP 204. Export `SENDMQ_API_KEY` with `webhooks:read` and `webhooks:write`.

```sh
node examples/webhook-topics/run.mjs APP_ID TOPIC_ID ENDPOINT_A_ID ENDPOINT_B_ID
```

The script subscribes both endpoints, publishes a synthetic invoice event, pauses B, and verifies replay returns the original deliveries. A fresh publish schedules a delivery to A. The script resumes B and prints the two event IDs. Check the corresponding receiver activity. Remove the topic and disposable endpoints when finished.
