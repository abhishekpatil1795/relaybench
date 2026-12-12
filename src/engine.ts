export type Outcome = 'ok' | 'timeout' | 'crash' | 'lost-ack'
export type Status = 'scheduled' | 'queued' | 'running' | 'retrying' | 'completed' | 'dead'
export type EventKind =
  | 'queued' | 'started' | 'effect' | 'deduplicated' | 'completed'
  | 'timeout' | 'crash' | 'lease-expired' | 'lost-ack' | 'retrying' | 'dead' | 'replayed'

export interface JobSpec {
  key: string
  name: string
  at: number
  duration: number
  outcomes?: readonly Outcome[]
}

export interface Policy {
  workers: number
  lease: number
  backoff: number
  maxBackoff: number
  maxAttempts: number
}

export interface Job extends JobSpec {
  id: string
  status: Status
  attempts: number
  cycleAttempts: number
  generation: number
  readyAt: number
  updatedAt: number
  worker?: number
}

export interface QueueEvent {
  sequence: number
  at: number
  kind: EventKind
  job: string
  attempt: number
  worker?: number
  delay?: number
}

interface Attempt {
  job: Job
  outcome: Outcome
  finishAt: number
  expiresAt: number
}

export class Queue {
  #now = 0
  #jobs: Job[] = []
  #events: QueueEvent[] = []
  #effects = new Set<string>()
  #running = new Map<number, Attempt>()
  readonly policy: Readonly<Policy>

  constructor(policy: Policy) {
    const values = [policy.workers, policy.lease, policy.backoff, policy.maxBackoff, policy.maxAttempts]
    if (values.some(value => !Number.isSafeInteger(value) || value <= 0) ||
        policy.maxBackoff < policy.backoff) {
      throw new RangeError('Queue policy requires positive integers and a cap at or above base backoff')
    }
    this.policy = Object.freeze({ ...policy })
  }

  get now() { return this.#now }

  get idle() {
    return this.#jobs.every(job => job.status === 'completed' || job.status === 'dead')
  }

  submit(spec: JobSpec) {
    if (!Number.isSafeInteger(spec.at) || spec.at < this.#now ||
        !Number.isSafeInteger(spec.duration) || spec.duration <= 0 || !spec.key) {
      throw new RangeError('A job requires a key, positive duration, and arrival at or after the queue clock')
    }
    const id = `JOB-${String(this.#jobs.length + 1).padStart(3, '0')}`
    this.#jobs.push({
      ...spec, outcomes: spec.outcomes?.slice(), id,
      status: 'scheduled', attempts: 0, cycleAttempts: 0, generation: 0,
      readyAt: spec.at, updatedAt: spec.at,
    })
    return id
  }

  replay(id: string) {
    const job = this.#jobs.find(candidate => candidate.id === id)
    if (!job || job.status !== 'dead') return false
    job.generation++
    job.cycleAttempts = 0
    job.readyAt = this.#now
    job.status = 'queued'
    this.#record('replayed', job)
    return true
  }

  /** Advance by logical milliseconds, processing every transition through the target time. */
  advance(milliseconds: number) {
    const target = this.#now + milliseconds
    if (!Number.isSafeInteger(milliseconds) || milliseconds < 0 || !Number.isSafeInteger(target)) {
      throw new RangeError('Clock increments must be nonnegative safe integers')
    }
    this.#settle()
    while (this.#now < target) {
      this.#now = this.#nextTime(target)
      this.#settle()
    }
  }

  snapshot() {
    return {
      now: this.#now,
      policy: this.policy,
      jobs: this.#jobs.map(job => ({ ...job, outcomes: job.outcomes?.slice() })),
      events: this.#events.map(event => ({ ...event })),
      appliedKeys: [...this.#effects],
    }
  }

  #record(kind: EventKind, job: Job, fields?: { worker?: number, delay?: number }) {
    job.updatedAt = this.#now
    this.#events.push({
      sequence: this.#events.length + 1, at: this.#now, kind, job: job.id,
      attempt: job.attempts, ...fields,
    })
  }

  #nextTime(target: number) {
    let next = target
    for (const attempt of this.#running.values()) {
      next = Math.min(next, attempt.finishAt, attempt.expiresAt)
    }
    for (const job of this.#jobs) {
      if ((job.status === 'scheduled' || job.status === 'retrying') && job.readyAt > this.#now) {
        next = Math.min(next, job.readyAt)
      }
    }
    return next
  }

  #settle() {
    // Process completion and expiry before dispatch. An expired lease cannot acknowledge.
    for (const [worker, attempt] of this.#running) {
      if (attempt.expiresAt <= this.#now) {
        this.#finish(worker, attempt, 'lease-expired')
      } else if (attempt.finishAt <= this.#now) {
        this.#completeAttempt(worker, attempt)
      }
    }
    for (const job of this.#jobs) {
      if (job.status === 'scheduled' && job.readyAt <= this.#now) {
        job.status = 'queued'
        this.#record('queued', job)
      }
    }
    const ready = this.#jobs.filter(job =>
      job.status === 'queued' || (job.status === 'retrying' && job.readyAt <= this.#now),
    ).sort((left, right) => left.readyAt - right.readyAt)
    for (let worker = 1; worker <= this.policy.workers && ready.length; worker++) {
      if (!this.#running.has(worker)) this.#start(worker, ready.shift()!)
    }
  }

  #start(worker: number, job: Job) {
    const script = job.outcomes ?? []
    // Replay models an operator fixing the cause while keeping the original operation key.
    const outcome = job.generation ? 'ok' : script[Math.min(job.cycleAttempts, script.length - 1)] ?? 'ok'
    job.status = 'running'
    job.worker = worker
    job.attempts++
    job.cycleAttempts++
    this.#running.set(worker, {
      job, outcome, finishAt: this.#now + job.duration, expiresAt: this.#now + this.policy.lease,
    })
    this.#record('started', job, { worker })
  }

  #completeAttempt(worker: number, attempt: Attempt) {
    const { job, outcome } = attempt
    if (outcome === 'crash') {
      attempt.finishAt = Infinity
      this.#record('crash', job, { worker })
      return
    }
    if (outcome === 'ok' || outcome === 'lost-ack') {
      const duplicate = this.#effects.has(job.key)
      this.#effects.add(job.key)
      this.#record(duplicate ? 'deduplicated' : 'effect', job, { worker })
    }
    this.#finish(worker, attempt, outcome === 'ok' ? 'completed' : outcome)
  }

  #finish(worker: number, { job }: Attempt, kind: 'completed' | 'timeout' | 'lease-expired' | 'lost-ack') {
    this.#running.delete(worker)
    delete job.worker
    this.#record(kind, job, { worker })
    if (kind === 'completed') {
      job.status = 'completed'
    } else if (job.cycleAttempts >= this.policy.maxAttempts) {
      job.status = 'dead'
      this.#record('dead', job)
    } else {
      const delay = Math.min(this.policy.maxBackoff, this.policy.backoff * 2 ** (job.cycleAttempts - 1))
      job.status = 'retrying'
      job.readyAt = this.#now + delay
      this.#record('retrying', job, { delay })
    }
  }
}
