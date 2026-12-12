# Relaybench

[Live demo](https://abhishekpatil1795.github.io/relaybench/) · [Verification runs](https://github.com/abhishekpatil1795/relaybench/actions/workflows/ci.yml)

Relaybench is an interactive job queue simulator. It makes retries, worker crashes, and duplicate deliveries visible through a shared simulation clock, a job inspector, and an exportable event log. The demo opens on a populated run and executes entirely in the browser.

![Relaybench dashboard showing a paused retry storm, queue metrics, an activity chart, and recent events](docs/dashboard.png)

## Try a scenario

| Scenario | What to look for |
| --- | --- |
| [Retry storm](https://abhishekpatil1795.github.io/relaybench/?scenario=retry-storm) | Filter by **Dead letter**, open a job, and select **Replay job**. The inspector retains the earlier attempts and the original operation key. |
| [Worker crash](https://abhishekpatil1795.github.io/relaybench/?scenario=worker-crash) | Step the clock until the first lease expires. A waiting job takes the free slot while the failed attempt backs off. |
| [Duplicate delivery](https://abhishekpatil1795.github.io/relaybench/?scenario=duplicate-delivery) | Select **Run simulation**. Inspect the two `payment.capture` jobs to follow the lost acknowledgment and see the effect ledger suppress a repeat. |

Use **Reset** to start any scenario at time zero. Inject faults while a run is paused or playing. The download button in the event stream exports the full run as JSON, including the scenario, queue policy, scheduled jobs, event sequence, and applied operation keys.

## How it works

```mermaid
flowchart LR
  Intake[Scheduled arrival] --> Ready[Ready queue]
  Ready --> Claim[Worker claims a lease]
  Claim -->|Key is new| Effect[Apply effect]
  Claim -->|Key already applied| Skip[Suppress duplicate]
  Effect --> Ack[Acknowledge]
  Skip --> Ack
  Ack --> Done[Completed]
  Claim -->|Timeout or lease expiry| Fail[Failed attempt]
  Ack -->|Acknowledgment lost| Fail
  Fail -->|Attempts remain| Backoff[Exponential backoff]
  Backoff --> Ready
  Fail -->|Budget exhausted| Dead[Dead letter]
  Dead -->|Operator replay| Ready
```

- **Logical time.** The TypeScript engine advances directly between arrivals, attempt completions, retries, and lease expirations. Given the same scenario and injections at the same logical times, stepping and fast-forwarding produce identical event histories.
- **Worker leases.** Three worker slots claim ready jobs in eligible-time order, with submission order breaking ties. A crash holds its slot until the six-second lease expires. Expiry wins when a completion lands on the lease boundary.
- **Retries and repair.** Backoff doubles from a two-second base up to an eight-second cap. The shipped policy allows three attempts per run. Replay simulates a repaired handler, resets the current attempt budget, and preserves the job ID, operation key, and history.
- **Idempotency.** A successful side effect and its acknowledgment are distinct events. The in-memory ledger records the effect by operation key, so a redelivery can succeed without applying it twice.

The simulation uses scripted outcomes and in-memory state. A refresh reloads the scenario preview. The simplified worker pool and effect ledger make the reliability model easy to inspect.

| File | Responsibility |
| --- | --- |
| [`src/engine.ts`](src/engine.ts) | Clock, dispatch, leases, retries, replay, and the effect ledger |
| [`src/scenarios.ts`](src/scenarios.ts) | Repeatable workloads, failure scripts, and policy |
| [`src/main.ts`](src/main.ts) | Playback, faults, filters, inspection, and export |
| [`src/chart.ts`](src/chart.ts) | Event aggregation and chart rendering |

## Run locally

Use Node.js 24 or later.

```sh
npm ci
npm run dev
```

```sh
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Engine tests cover deterministic playback, worker capacity, lease boundaries, backoff, duplicate effects, and replay. Browser tests cover the queue inspector, playback, fault injection, JSON export, and mobile keyboard access with automated accessibility checks. GitHub Actions runs both suites and deploys the verified build to GitHub Pages.

Released under the [MIT License](LICENSE).
