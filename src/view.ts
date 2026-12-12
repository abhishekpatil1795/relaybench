import {
  Activity, ArrowDownToLine, ArrowRight, ChevronDown, CircleCheck, CircleHelp, Clock3,
  Copy, GitFork, Inbox, Layers3, ListFilter, Pause, Play, RotateCcw,
  SkipForward, TriangleAlert, X, Zap, createIcons,
} from 'lucide'
import type { EventKind, Job, Queue, QueueEvent } from './engine.ts'
import { policy, scenarios } from './scenarios.ts'

const icons = {
  Activity, ArrowDownToLine, ArrowRight, ChevronDown, CircleCheck, CircleHelp, Clock3,
  Copy, GitFork, Inbox, Layers3, ListFilter, Pause, Play, RotateCcw, SkipForward, TriangleAlert, X, Zap,
}

export const icon = (name: string, size = 18) =>
  `<i data-lucide="${name}" aria-hidden="true" width="${size}" height="${size}"></i>`
export const drawIcons = (root: HTMLElement | Document = document) => createIcons({ icons, root })
export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`

export function clock(ms: number) {
  const tenths = Math.floor(ms / 100)
  const minutes = String(Math.floor(tenths / 600)).padStart(2, '0')
  const remainder = ((tenths % 600) / 10).toFixed(1).padStart(4, '0')
  return `${minutes}:${remainder}`
}

const metric = (id: string, label: string, description: string, glyph: string, tone: string) => `
  <article class="metric">
    <span class="metric-icon ${tone}">${icon(glyph, 19)}</span>
    <p>${label}</p>
    <strong id="${id}">0</strong>
    <span class="metric-note" id="${id}-note">${description}</span>
  </article>`

export const filters = {
  all: 'All jobs', running: 'Running', retrying: 'Retrying', completed: 'Completed', dead: 'Dead letter',
} as const
export type Filter = keyof typeof filters

const events: Record<EventKind, [string, string]> = {
  queued: ['Job queued', 'muted'],
  started: ['Attempt started', 'indigo'],
  effect: ['Effect applied', 'green'],
  deduplicated: ['Duplicate suppressed', 'teal'],
  completed: ['Job completed', 'green'],
  timeout: ['Upstream timed out', 'amber'],
  crash: ['Worker crashed', 'red'],
  'lease-expired': ['Lease expired', 'amber'],
  'lost-ack': ['Acknowledgment lost', 'amber'],
  retrying: ['Retry scheduled', 'amber'],
  dead: ['Moved to dead letter', 'red'],
  replayed: ['Replayed from dead letter', 'indigo'],
}

const statuses = {
  scheduled: ['Scheduled', 'muted'],
  queued: ['Queued', 'muted'],
  running: ['Running', 'indigo'],
  retrying: ['Retrying', 'amber'],
  completed: ['Completed', 'green'],
  dead: ['Dead letter', 'red'],
}

type Snapshot = ReturnType<Queue['snapshot']>

function chip(status: Job['status']) {
  const [label, tone] = statuses[status]
  return `<span class="chip ${tone}"><span class="dot"></span>${label}</span>`
}

export const shell = `
  <header class="topbar">
    <div class="topbar-inner">
      <a class="brand" href="./" aria-label="Relaybench home">
        <span class="brand-mark">${icon('activity', 23)}</span>Relaybench
      </a>
      <nav class="top-actions" aria-label="Resources">
        <button class="link-button" type="button" data-action="help">${icon('circle-help', 17)}<span>How it works</span></button>
        <a class="link-button source" href="https://github.com/abhishekpatil1795/relaybench" target="_blank" rel="noopener noreferrer">${icon('git-fork', 17)}<span>GitHub</span></a>
      </nav>
    </div>
  </header>
  <main class="container" id="main">
    <section class="hero" aria-labelledby="title">
      <div class="hero-copy">
        <div class="hero-kicker"><span></span> Distributed systems lab</div>
        <h1 id="title">Queue reliability lab</h1>
        <p>See how background jobs recover from failures, one event at a time.</p>
      </div>
      <div class="scenario-field">
        <label for="scenario">${icon('layers-3', 16)} Simulation scenario</label>
        <div class="select-wrap">
          <select id="scenario" aria-describedby="scenario-description">
            ${Object.entries(scenarios).map(([id, scenario]) => `<option value="${id}">${scenario.name}</option>`).join('')}
          </select>
          ${icon('chevron-down', 16)}
        </div>
        <p id="scenario-description"></p>
      </div>
    </section>
    <section class="toolbar panel" aria-label="Simulation controls">
      <div class="playback">
        <button class="button primary" type="button" data-action="toggle" id="toggle"></button>
        <button class="button secondary" type="button" data-action="step" title="Advance by one simulation second">${icon('skip-forward', 16)}<span>Step</span></button>
        <button class="button secondary" type="button" data-action="reset" title="Reset simulation to zero">${icon('rotate-ccw', 15)}<span>Reset</span></button>
        <div class="select-wrap speed">
          <select id="speed" aria-label="Playback speed"><option value="1">1×</option><option value="2">2×</option><option value="4">4×</option></select>
          ${icon('chevron-down', 14)}
        </div>
      </div>
      <div class="run-meta">
        <div id="run-state" class="run-state"><span class="dot"></span><span></span></div>
        <div class="clock" aria-label="Simulation time">${icon('clock-3', 17)}<span id="clock"></span></div>
      </div>
    </section>
    <section class="metrics" aria-label="Queue metrics">
      ${metric('completed', 'Completed jobs', '', 'circle-check', 'green')}
      ${metric('active', 'Workers active', '', 'activity', 'indigo')}
      ${metric('retries', 'Retries scheduled', 'Across all attempts', 'rotate-ccw', 'amber')}
      ${metric('dead', 'Dead-letter jobs', 'Available to replay', 'inbox', 'red')}
    </section>
    <div class="dashboard-grid">
      <section class="panel chart-panel" aria-labelledby="throughput-title">
        <div class="panel-header">
          <div><h2 id="throughput-title">Queue activity</h2><p>Completions and retries per 4 simulated seconds</p></div>
          <div class="legend"><span><b class="dot completed-key"></b>Completed</span><span><b class="dot retry-key"></b>Retries</span></div>
        </div>
        <div class="chart-area"><canvas id="activity" role="img" aria-label="Queue activity chart"></canvas></div>
      </section>
      <section class="panel stream-panel" aria-labelledby="stream-title">
        <div class="panel-header">
          <div><h2 id="stream-title">Event stream</h2><p>Latest queue transitions</p></div>
          <button id="export" class="button icon-button" type="button" data-action="export" aria-label="Export simulation as JSON" title="Export as JSON">${icon('arrow-down-to-line', 17)}</button>
        </div>
        <ol class="events" id="events"></ol>
      </section>
      <section class="panel jobs-panel" aria-labelledby="jobs-title">
        <div class="panel-header">
          <div><h2 id="jobs-title">Job queue</h2><p id="job-summary"></p></div>
          <div class="select-wrap filter">
            ${icon('list-filter', 16)}
            <select id="filter" aria-label="Filter jobs by status">
              ${Object.entries(filters).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}
            </select>
            ${icon('chevron-down', 14)}
          </div>
        </div>
        <div class="table-scroll" tabindex="0" role="region" aria-label="Job list">
          <table><caption class="sr-only">Jobs with attempt counts and current state</caption>
            <thead><tr><th scope="col">Job</th><th scope="col">Status</th><th scope="col">Attempts</th><th scope="col">Updated</th></tr></thead>
            <tbody id="jobs"></tbody>
          </table>
        </div>
        <div class="table-footer">
          <span id="page-range"></span>
          <div class="pagination">
            <button class="button secondary" id="prev" type="button" data-action="prev">Previous</button>
            <button class="button secondary" id="next" type="button" data-action="next">Next</button>
          </div>
        </div>
      </section>
      <section class="panel faults-panel" aria-labelledby="faults-title">
        <div class="panel-header"><div><h2 id="faults-title">Inject a fault</h2><p>Add a job to the current simulation.</p></div></div>
        <div class="faults">
          <button class="fault" type="button" data-action="timeout">
            <span class="fault-icon amber">${icon('clock-3', 18)}</span>
            <span><strong>Upstream timeout</strong><small>Fail once, then recover.</small></span>${icon('arrow-right', 16)}
          </button>
          <button class="fault" type="button" data-action="crash">
            <span class="fault-icon red">${icon('zap', 18)}</span>
            <span><strong>Worker crash</strong><small>Hold a slot until its lease expires.</small></span>${icon('arrow-right', 16)}
          </button>
          <button class="fault" type="button" data-action="duplicate">
            <span class="fault-icon indigo">${icon('copy', 18)}</span>
            <span><strong>Duplicate delivery</strong><small>Send two jobs with one operation key.</small></span>${icon('arrow-right', 16)}
          </button>
        </div>
        <div class="policy">
          <div><span>Worker lease</span><strong>${seconds(policy.lease)}</strong></div>
          <div><span>Base retry delay</span><strong>${seconds(policy.backoff)}</strong></div>
          <div><span>Attempt limit</span><strong>${policy.maxAttempts}</strong></div>
        </div>
      </section>
    </div>
    <footer><span>Relaybench</span><span>Deterministic simulation · runs in your browser</span></footer>
  </main>
  <dialog id="details" aria-labelledby="details-title">
    <div class="dialog-head"><div><h2 id="details-title"></h2><p id="details-subtitle"></p></div>
      <form method="dialog"><button class="button icon-button" aria-label="Close details">${icon('x', 20)}</button></form>
    </div>
    <div class="dialog-body" id="details-body"></div>
  </dialog>
  <dialog id="help" aria-labelledby="help-title">
    <div class="dialog-head"><div><h2 id="help-title">How Relaybench works</h2><p>Follow a job from delivery to acknowledgement.</p></div>
      <form method="dialog"><button class="button icon-button" aria-label="Close help">${icon('x', 20)}</button></form>
    </div>
    <div class="dialog-body help-body">
      <p><strong>Claim and lease.</strong> An available worker claims a ready job. If the worker crashes, its slot remains occupied for the rest of the lease.</p>
      <p><strong>Retry and dead letter.</strong> Failed attempts wait for capped exponential backoff. After three failed attempts, the job moves to dead letter. Open the job and replay it to simulate a repair.</p>
      <p><strong>Idempotency.</strong> The queue may deliver the same operation more than once. The effect ledger applies an operation key once, even if its first acknowledgment was lost.</p>
      <p><strong>Reproduce a run.</strong> Reset to time zero, step the clock, or export the full event log as JSON. The same inputs and logical times produce the same transitions.</p>
    </div>
  </dialog>
  <div id="notice" class="notice" role="status"></div>`

export function eventItems(items: QueueEvent[], showJob: boolean) {
  return items.map(event => {
    const [label, tone] = events[event.kind]
    const details = [
      showJob ? event.job : '',
      event.attempt ? `Attempt ${event.attempt}` : '',
      event.worker ? `Worker ${event.worker}` : '',
      event.delay ? `+${seconds(event.delay)}` : '',
    ].filter(Boolean)
    return `<li><span class="event-marker ${tone}"><span></span></span>
      <div class="event-text"><strong>${label}</strong><small>${details.join(' · ') || 'Waiting for a worker'}</small></div>
      <time>${clock(event.at)}</time></li>`
  }).join('')
}

export function jobRows(jobs: Job[]) {
  if (!jobs.length) return '<tr><td colspan="4" class="empty-cell">No jobs match this view.</td></tr>'
  return jobs.map(job => `<tr>
    <th scope="row"><button type="button" class="job-link" data-job="${job.id}"><strong>${job.name}</strong><small>${job.id}</small></button></th>
    <td>${chip(job.status)}</td><td class="numeric">${job.attempts}</td>
    <td class="numeric">${clock(job.updatedAt)}</td>
  </tr>`).join('')
}

export function jobDetails(job: Job, snapshot: Snapshot) {
  const history = snapshot.events.filter(event => event.job === job.id).reverse()
  const replay = job.status === 'dead'
    ? `<div class="replay-box"><p>Replay simulates a repaired handler and retains the operation key.</p>
        <button type="button" class="button primary" data-replay="${job.id}">Replay job</button></div>`
    : ''
  return `
    <dl class="detail-stats">
      <div><dt>Status</dt><dd>${chip(job.status)}</dd></div>
      <div><dt>Total attempts</dt><dd>${job.attempts}</dd></div>
      <div><dt>Operation key</dt><dd class="numeric">${job.key}</dd></div>
    </dl>
    ${replay}
    <h3>Attempt history</h3>
    <ol class="events detail-events">${eventItems(history, false)}</ol>`
}
