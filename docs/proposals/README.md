# Toolkit proposals

Use a GitHub issue to discuss a new package, integration, shared runtime module, or breaking schema change before committing to a layout. If the decision needs a durable record, add `docs/proposals/<topic>.md` and link to the issue.

Cover the use case, intended users, proposed repository and paths, API scopes, compatibility, testing, and who will maintain and release the package.

| Proposed work | Starting layout |
| --- | --- |
| New integration distributed from Toolkit | `integrations/<platform>/` with a README, platform entry point, tests, and applicable packaging metadata and license. |
| New SDK distributed from Toolkit | `sdk/<language>/` with a README, idiomatic source and test directories, and applicable packaging metadata and license. Check the existing SDK repositories first. |
| New supported configuration version | `schemas/sendmq.v<N>.json` with CLI loader and validation changes, compatibility tests for supported versions, and migration instructions. |
| Shared runtime code across published packages | Agree on distribution and ownership before creating a shared package. Verify consumers work after installing the tarballs outside the checkout. |
| New example for an existing capability | `examples/<recipe>/` with inputs and a README. A recipe can be added directly with a normal pull request. |

For a new distributable package, also update the root package table, the [contributor map](../../CONTRIBUTING.md), and the [testing and release guide](../testing.md). Add the package's checks to CI and verify its published artifact format.
