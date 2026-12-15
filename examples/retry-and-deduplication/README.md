# Verify HTTP retry and idempotency

This example uses a receiver that returns HTTP 503 the first time it sees a run ID and HTTP 204 the second time. The script enqueues a synthetic delivery, waits for success, checks both attempts, and submits the same request again with the same idempotency key.

Use Node.js 22 or newer and a test workspace key with `jobs:write` and `jobs:read`. Set `SENDMQ_API_KEY` in your shell. For a local SendMQ stack, also set `SENDMQ_API_URL` and use a receiver URL reachable by its worker. Hosted SendMQ requires a publicly reachable HTTPS receiver you control. Forward that receiver's `/delivery` route to the local example process over a temporary HTTPS tunnel or reverse proxy.

From the Toolkit root, start the receiver in one terminal.

```sh
node examples/retry-and-deduplication/receiver.mjs
```

In a second terminal, replace the example URL with the receiver URL visible to your SendMQ worker.

```sh
node examples/retry-and-deduplication/run.mjs https://your-test-receiver.example/delivery
```

The script prints `status: succeeded`, attempt statuses `[503, 204]`, and matching `job_id` and `duplicate_job_id` values in its JSON result. Check the receiver terminal for exactly two entries for the printed `run_id`. You can inspect the job again from the checkout.

```sh
node cli/bin/sendmq.mjs jobs diagnose JOB_ID --json
```

Stop the receiver and remove the temporary route when finished. The example creates one completed job in the test workspace and keeps its receiver state in memory.

The automated check runs the example receiver and CLI against a loopback API fixture. Use the steps above to verify delivery with a SendMQ worker.

### Docker Compose

Run the receiver on the same network as the SendMQ worker. From the Toolkit root, with the default SendMQ Compose project running:

```sh
docker run --rm --name sendmq-retry-receiver --network sendmq_default \
  --mount "type=bind,source=$PWD/examples/retry-and-deduplication/receiver.mjs,target=/receiver.mjs,readonly" \
  node:22 node /receiver.mjs 8787 --docker
```

From a second terminal, set `SENDMQ_API_URL=http://127.0.0.1:8080` and use a local workspace key before running:

```sh
node examples/retry-and-deduplication/run.mjs http://sendmq-retry-receiver:8787/delivery
```

Use the worker's network name in place of `sendmq_default` if you changed the Compose project name. The receiver is reachable on the Docker network, with no published host port.
