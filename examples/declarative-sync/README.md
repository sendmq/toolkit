# Validate a declarative schedule

From the repository root, use Node.js 22 or newer and run:

```sh
node cli/bin/sendmq.mjs validate -f examples/declarative-sync/sendmq.yaml
```

The CLI reports one valid schedule and zero webhook endpoints. Validation runs locally with no API key. The sample declares a paused schedule and uses an example URL.

To preview the declaration in a test workspace, set `APP_BASE_URL` to an HTTPS origin you control, load a test workspace API key with schedule read access into `SENDMQ_API_KEY`, then run:

```sh
node cli/bin/sendmq.mjs diff -f examples/declarative-sync/sendmq.yaml
```

The plan shows whether a schedule would be created or matched. See the [CLI reference](../../cli/README.md) for apply and prune behavior.

## Run a validation check in CI

After checking out the repository, point CI at the configuration and run `node examples/declarative-sync/check.mjs path/to/sendmq.yaml`. Invalid configuration fails the check before any network request. In a trusted job with a read-only SendMQ key, append `--preview` to also print the plan from `sendmq diff`. The script does not apply the plan.
