# SendMQ node for self-hosted n8n

The package adds **Enqueue Job** and **Get Job**. Enqueue accepts the destination URL, method, JSON body, logical queue, priority, and idempotency key. Get retrieves job status by ID. Use an API key with `jobs:write` to enqueue and `jobs:read` to inspect jobs. A destination-restricted key is suitable when the workflow uses a fixed set of hosts.

The Toolkit source also includes **Get Job Attempts**. Build or install a package from a checkout containing this operation to use it. Pass the job ID from Enqueue Job or Get Job and read the `attempts` array in the output. The operation uses `jobs:read`.

Install the [npm package](https://www.npmjs.com/package/n8n-nodes-sendmq) into the n8n node package directory:

```sh
mkdir -p ~/.n8n/nodes
cd ~/.n8n/nodes
npm install n8n-nodes-sendmq@0.1.0
```

Restart n8n and create a **SendMQ API** credential. The node calls `https://sendmq.com`. Install the package on every n8n worker that runs the workflow. In a container, apply the installation to the n8n user’s persistent directory or image.

Set a stable idempotency key from your input event if a workflow can be run again. Enqueue returns the job ID as soon as SendMQ accepts the job. Use Get Job with that ID to inspect whether delivery has finished. A workflow can enable n8n’s retry behavior for transient API errors and reuse the same idempotency key on each execution.
