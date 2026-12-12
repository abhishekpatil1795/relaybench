import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Queue } from './engine.ts'
import type { JobSpec } from './engine.ts'
import { scenarios, setup } from './scenarios.ts'
import type { ScenarioId } from './scenarios.ts'

const policy = { workers: 1, lease: 50, backoff: 5, maxBackoff: 12, maxAttempts: 5 }
const job = (overrides: Partial<JobSpec> = {}): JobSpec =>
  ({ key: 'operation', name: 'job', at: 0, duration: 2, ...overrides })

test('advancing in chunks and jumping ahead produce identical transitions', () => {
  for (const id of Object.keys(scenarios) as ScenarioId[]) {
    const ticked = setup(id, false)
    const jumped = setup(id, false)
    for (let step = 0; step < 340; step++) ticked.advance(200)
    jumped.advance(68_000)
    assert.deepEqual(ticked.snapshot(), jumped.snapshot(), id)
    assert.equal(jumped.idle, true)
  }
})

test('capacity and readiness determine dispatch order', () => {
  const queue = new Queue({ ...policy, workers: 2 })
  queue.submit(job({ key: 'a', duration: 10 }))
  queue.submit(job({ key: 'b', duration: 8 }))
  const firstWaiting = queue.submit(job({ key: 'c', at: 1 }))
  const secondWaiting = queue.submit(job({ key: 'd', at: 3 }))
  queue.advance(7)
  assert.equal(queue.snapshot().jobs.filter(item => item.status === 'running').length, 2)
  queue.advance(4)
  const starts = queue.snapshot().events.filter(event => event.kind === 'started')
  assert.deepEqual(starts.slice(2).map(event => [event.job, event.at, event.worker]), [
    [firstWaiting, 8, 2], [secondWaiting, 10, 1],
  ])
})

test('backoff doubles to its cap before dead lettering at the attempt limit', () => {
  const queue = new Queue(policy)
  queue.submit(job({ outcomes: ['timeout'] }))
  queue.advance(100)
  const { jobs, events, appliedKeys } = queue.snapshot()
  assert.deepEqual(events.filter(event => event.kind === 'retrying').map(event => event.delay), [5, 10, 12, 12])
  assert.equal(events.at(-1)?.kind, 'dead')
  assert.equal(jobs[0].attempts, 5)
  assert.equal(jobs[0].status, 'dead')
  assert.deepEqual(appliedKeys, [])
})

test('a crashed worker holds its slot until the lease expires', () => {
  const queue = new Queue(policy)
  const crashed = queue.submit(job({ outcomes: ['crash', 'ok'] }))
  const waiting = queue.submit(job({ key: 'waiting' }))
  queue.advance(49)
  assert.deepEqual(queue.snapshot().jobs.map(item => item.status), ['running', 'queued'])
  queue.advance(1)
  const { jobs, events } = queue.snapshot()
  assert.deepEqual(jobs.map(item => item.status), ['retrying', 'running'])
  assert.ok(events.some(event => event.kind === 'lease-expired' && event.job === crashed && event.at === 50))
  assert.ok(events.some(event => event.kind === 'started' && event.job === waiting && event.at === 50))
  queue.advance(10)
  assert.equal(queue.idle, true)
})

test('an attempt cannot apply an effect at or after its lease deadline', () => {
  const queue = new Queue({ ...policy, maxAttempts: 1 })
  queue.submit(job({ duration: 50 }))
  queue.advance(50)
  assert.deepEqual(queue.snapshot().events.map(event => event.kind), ['queued', 'started', 'lease-expired', 'dead'])
  assert.deepEqual(queue.snapshot().appliedKeys, [])
})

test('lost acknowledgments and concurrent deliveries apply one effect per key', () => {
  const queue = new Queue({ ...policy, workers: 2 })
  queue.submit(job({ outcomes: ['lost-ack', 'ok'] }))
  queue.submit(job())
  queue.advance(20)
  const { events, appliedKeys, jobs } = queue.snapshot()
  assert.deepEqual(appliedKeys, ['operation'])
  assert.equal(events.filter(event => event.kind === 'deduplicated').length, 2)
  assert.equal(events.filter(event => event.kind === 'effect').length, 1)
  assert.ok(jobs.every(item => item.status === 'completed'))
})

test('replay keeps the history and operation key after an effect was applied', () => {
  const queue = new Queue({ ...policy, maxAttempts: 1 })
  const id = queue.submit(job({ outcomes: ['lost-ack'] }))
  assert.equal(queue.replay(id), false)
  queue.advance(2)
  assert.equal(queue.snapshot().jobs[0].status, 'dead')
  assert.equal(queue.replay(id), true)
  assert.equal(queue.replay(id), false)
  queue.advance(2)
  const { jobs, events, appliedKeys } = queue.snapshot()
  assert.equal(jobs[0].id, id)
  assert.equal(jobs[0].status, 'completed')
  assert.equal(jobs[0].attempts, 2)
  assert.equal(jobs[0].cycleAttempts, 1)
  assert.equal(jobs[0].generation, 1)
  assert.deepEqual(appliedKeys, ['operation'])
  assert.deepEqual(events.slice(-4).map(event => event.kind), ['replayed', 'started', 'deduplicated', 'completed'])
})

test('snapshots cannot mutate the queue or its attempt scripts', () => {
  const queue = new Queue(policy)
  const outcomes: JobSpec['outcomes'] = ['ok']
  queue.submit(job({ outcomes }))
  const snapshot = queue.snapshot()
  snapshot.jobs[0].status = 'dead'
  snapshot.jobs[0].outcomes?.push('crash')
  snapshot.appliedKeys.push('operation')
  queue.advance(2)
  assert.equal(queue.snapshot().jobs[0].status, 'completed')
  assert.equal(queue.snapshot().events.find(event => event.kind === 'deduplicated'), undefined)
})

test('invalid inputs do not move the clock or create jobs', () => {
  assert.throws(() => new Queue({ ...policy, workers: 0 }), RangeError)
  const queue = new Queue(policy)
  queue.advance(10)
  assert.throws(() => queue.advance(-1), RangeError)
  assert.throws(() => queue.submit(job()), RangeError)
  assert.equal(queue.now, 10)
  assert.equal(queue.snapshot().jobs.length, 0)
})
