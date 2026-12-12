# Every workshop has a room. Can they all run at once?

At a fictional print fair, a coordinator has five workshops and five rooms for the same hour. Every workshop fits somewhere. One chair decides whether the whole programme can go ahead.

| Search | Hits | What the host can conclude |
| --- | ---: | --- |
| [lantern](proof/lantern.result.json) | 3 | **Yes.** Inks takes Cove, Marbling takes Bay, Stencils takes Atrium, Zines takes Dome and Binding takes East. |
| [harbor](proof/harbor.result.json) | 3 | **No.** Cove drops from 18 seats to 17. Inks, Marbling and Stencils all need a sink and can now use only Atrium or Bay. |
| [harbor with limit 2](proof/short.result.json) | 2 | **Abstain.** The receipt verifies, but one required record is missing. |
| [harbor with a 365-byte excerpt cap](proof/clipped.result.json) | 3 | **Abstain.** The last byte of the scope is missing. |

The [full receipt](proof/harbor.receipt.json) and [clipped receipt](proof/clipped.receipt.json) have **identical query results**, including the same plan root, result root, three object IDs and authorization decision. Compare their `returned` ranges. The scope ends at byte 366 in one and byte 365 in the other. The host refuses to fill in the missing byte from the image. An agent caching an answer by result root alone would miss this distinction.

### Check the result by hand

At 10 am, three classes need sinks. The other two rooms have none. Only one cell changes between the two schedules.

| Class | Atrium · 24 seats | Bay · 22 seats | Cove · 18 → 17 seats |
| --- | :---: | :---: | :---: |
| Inks · 18 people | ✓ | ✓ | **✓ → ×** |
| Marbling · 20 people | ✓ | ✓ | × |
| Stencils · 22 people | ✓ | ✓ | × |

In Harbor the three classes have just two rooms between them. You can confirm this directly in the [room list](data/harbor-rooms.json) and [workshop list](data/harbor-workshops.json). The [scope](data/harbor-scope.json) rules out sharing. A host given just two of those three records cannot safely make the same decision.

## Run locally

Use Node 22+ with npm on a filesystem that supports hard links. Only installation needs a package registry or a warm cache.

~~~sh
npm ci --ignore-scripts --no-fund --no-audit
npm run verify
npm test
~~~

`verify` replays the four shipped bundles and recomputes the answers from the returned byte ranges. Each `*.result.json` contains the CLI verify and cite output alongside the host's decision. To inspect one pair directly, run

~~~sh
node node_modules/@knolo/cli/bin/knolo.mjs receipt verify proof/harbor.receipt.json --pack proof/workshops.v5
node node_modules/@knolo/cli/bin/knolo.mjs receipt cite proof/harbor.receipt.json --pack proof/workshops.v5
~~~

`npm test` also builds a fresh image from [six records](data), mounts it over stdio, calls `knolo_verify` and `knolo_search`, exports caller-redacted receipts, verifies and cites each one, and checks that a modified query hit fails verification. It compares the new pin with [the shipped pin](proof/pin.json). Receipt IDs, timestamps and bundle digests can change on a new run.

| [workshops.v5](proof/workshops.v5) | Pin |
| --- | --- |
| sha256 | `ce4678d68c8e1aa455865f48b0aba2cd2982a35015a95832fc3950e39d778335` |
| stateRoot | `sha256-68bf562743029c1a6887971de4eaff9913cfe08729c6b9b49960bd23f140a4d1` |

## Try a different fair

Copy the three `lantern-*.json` files into a new folder called `fair`. Remove one seat from Cove in `lantern-rooms.json`. Try both hit limits.

~~~sh
npm run plan -- fair lantern 3
npm run plan -- fair lantern 2
~~~

Replay a saved directory with `npm run verify -- DIR`, replacing `DIR` with the path printed by the planner. Replay needs no source files. It checks the receipt against the supplied pin and image, recomputes the answer and compares it with the saved result.

To try the one-byte boundary yourself, keep the hit limit at three and change the optional fourth argument, the MCP excerpt cap per hit.

~~~sh
npm run plan -- data harbor 3 366
npm run plan -- data harbor 3 365
~~~

Each run creates a separate `plan-lantern-*` directory with its own single-case image, pin, policy, receipt and result. Keep the case name consistent across filenames and records. Use a searchable lowercase word. The scope lists every room and workshop. A room must seat the group and provide every requested feature. Each workshop gets one room for the entire slot, and rooms cannot be shared. Only this model is supported. A partial record triggers abstention. The default excerpt cap is 1,600 bytes including the source header. Use public data only. Redaction retains the search text.

## Where verification ends

Knolo checks the pinned bytes, query replay and policy decision. It cannot establish that a room has a sink. [The host](match.mjs) checks that scope, room and workshop records are complete and agree. It uses only chunks returned by that query, even when other chunks exist in the image.

An augmenting-path search can move a flexible workshop to make room for another one. If it fails, the visited workshops form a Hall witness. The checker independently enumerates **all** rooms available to that set and requires fewer rooms than workshops. For a successful assignment it checks capacity, equipment, coverage and exclusivity. [Tests](test/match.test.mjs) compare all 512 possible three-by-three graphs against an exhaustive permutation oracle.

Built with Knolo Box 0.1.2, MCP 0.2.4 and CLI 6.2.11 following [pack sharing](https://github.com/HiveForensics-AI/knolo-core/blob/main/docs/guides/pack-share-mount.md) and [portable receipts](https://github.com/HiveForensics-AI/knolo-core/blob/main/docs/guides/receipt-bundle.md). Only the generated skills scope is exported from a temporary home.

[Apache-2.0](LICENSE) covers the original fictional records, image and demo code. Codex assisted with the design, implementation, tests and documentation.
