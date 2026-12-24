# Queue a job with the SendMQ n8n node

The [workflow](workflow.json) queues one HTTP job, waits 10 seconds, and returns the delivery attempts.

1. Install [`@sendmq/n8n-nodes-sendmq`](../../integrations/n8n/README.md#installation) in n8n.
2. Import `workflow.json`. Select a **SendMQ API** credential in both SendMQ nodes. The key needs `jobs:write` and `jobs:read`.
3. In **Enqueue job**, replace the target URL with a public HTTPS endpoint you control.
4. Run the workflow. The last node returns an `attempts` array with the HTTP status of each delivery attempt. If it is empty, the job is still pending. Increase the wait and run again.

The idempotency key is the order ID, so running the workflow again returns the same job. Change `order_id` in **Sample order** to queue a new one.
