import { Queue } from './engine.ts'
import type { JobSpec, Outcome, Policy } from './engine.ts'

export const policy: Policy = { workers: 3, lease: 6_000, backoff: 2_000, maxBackoff: 8_000, maxAttempts: 3 }

interface Scenario {
  name: string
  description: string
  preview: number
  workload: JobSpec[]
}

type Seed = [number, string, number, Outcome[]?, string?]
function workload(seeds: Seed[]) {
  return seeds.map(([at, name, duration, outcomes, key], index) =>
    ({ key: key ?? `op-${index + 1}`, name, at, duration, outcomes }))
}

export const scenarios = {
  'retry-storm': {
    name: 'Retry storm',
    description: 'A webhook burst hits an unreliable upstream. Follow retries, dropped acknowledgments, and jobs that run out of attempts.',
    preview: 32_000,
    workload: workload([
      [500, 'invoice.created', 2_000], [800, 'receipt.send', 1_900, ['timeout', 'ok']],
      [1_000, 'customer.sync', 2_000], [2_000, 'invoice.finalize', 1_200, ['timeout', 'timeout', 'ok']],
      [3_900, 'digest.compile', 1_400], [4_200, 'webhook.deliver', 1_300, ['timeout']],
      [6_400, 'shipment.notify', 1_900], [8_000, 'ledger.export', 2_800, ['lost-ack', 'ok']],
      [8_600, 'customer.refresh', 1_100], [10_000, 'report.generate', 1_400, ['timeout', 'ok']],
      [10_700, 'invoice.sync', 1_900], [12_800, 'subscription.renew', 1_500],
      [13_000, 'webhook.deliver', 1_800, ['crash', 'ok']], [15_400, 'receipt.send', 1_400],
      [17_000, 'customer.sync', 2_300], [18_100, 'refund.post', 1_100, ['timeout']],
      [19_200, 'invoice.created', 1_300], [20_300, 'email.dispatch', 1_700, ['timeout', 'ok']],
      [22_600, 'summary.build', 1_200], [27_000, 'webhook.deliver', 3_100, ['timeout', 'ok']],
      [29_400, 'report.generate', 3_600], [30_100, 'receipt.send', 2_200, ['timeout', 'ok']],
      [30_300, 'customer.sync', 4_200], [31_600, 'invoice.created', 1_650],
    ]),
  },
  'worker-crash': {
    name: 'Worker crash',
    description: 'A worker disappears mid-attempt. Its slot stays occupied until the lease expires, then another attempt can claim the job.',
    preview: 3_500,
    workload: workload([
      [0, 'image.resize', 1_200, ['crash', 'ok']], [0, 'thumbnail.render', 2_100],
      [0, 'archive.bundle', 1_000, ['crash']], [750, 'metadata.extract', 2_100],
      [1_600, 'asset.index', 1_700], [2_000, 'image.resize', 1_900], [3_100, 'cdn.invalidate', 1_000],
    ]),
  },
  'duplicate-delivery': {
    name: 'Duplicate delivery',
    description: 'Two deliveries share one operation key. A lost acknowledgment forces a redelivery while the effect ledger suppresses duplicates.',
    preview: 2_500,
    workload: workload([
      [0, 'payment.capture', 1_600, ['lost-ack', 'ok'], 'payment-42'],
      [400, 'payment.capture', 2_400, ['ok'], 'payment-42'],
      [1_800, 'invoice.issue', 1_400], [2_200, 'email.receipt', 1_000],
    ]),
  },
} satisfies Record<string, Scenario>

export type ScenarioId = keyof typeof scenarios
export const defaultScenario: ScenarioId = 'retry-storm'

export function isScenario(value: string): value is ScenarioId {
  return Object.hasOwn(scenarios, value)
}

export function setup(id: ScenarioId, preview: boolean) {
  const queue = new Queue(policy)
  const scenario = scenarios[id]
  for (const job of scenario.workload) queue.submit(job)
  queue.advance(preview ? scenario.preview : 0)
  return queue
}
