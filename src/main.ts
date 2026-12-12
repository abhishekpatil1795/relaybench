import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import './styles.css'
import { ActivityChart } from './chart.ts'
import type { JobSpec } from './engine.ts'
import { defaultScenario, isScenario, scenarios, setup } from './scenarios.ts'
import { clock, drawIcons, eventItems, filters, icon, jobDetails, jobRows, shell } from './view.ts'
import type { Filter } from './view.ts'

function byId<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T
}

byId('app').innerHTML = shell
drawIcons()

const scenarioInput = byId<HTMLSelectElement>('scenario')
const speedInput = byId<HTMLSelectElement>('speed')
const filterInput = byId<HTMLSelectElement>('filter')
const toggle = byId<HTMLButtonElement>('toggle')
const details = byId<HTMLDialogElement>('details')
const help = byId<HTMLDialogElement>('help')
const chart = new ActivityChart(byId<HTMLCanvasElement>('activity'))
const notice = byId('notice')
const pageSize = 5
const maxInjections = 30
const requested = new URL(location.href).searchParams.get('scenario') ?? ''
let scenario = isScenario(requested) ? requested : defaultScenario
let queue = setup(scenario, true)
let timer: number | undefined
let noticeTimer: number | undefined
let filter: Filter = 'all'
let page = 0
let injections = 0
let inspected: string | undefined
let lastEventCount = -1

function assign(id: string, content: string | number) {
  byId(id).textContent = String(content)
}

function announce(message: string) {
  notice.textContent = message
  notice.dataset.visible = 'true'
  window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => { notice.dataset.visible = 'false' }, 3_500)
}

function renderPlayback() {
  const playing = timer !== undefined
  const idle = queue.idle
  toggle.innerHTML = playing ? `${icon('pause', 17)} Pause` : `${icon('play', 17)} Run simulation`
  drawIcons(toggle)
  toggle.disabled = idle
  document.querySelector<HTMLButtonElement>('[data-action="step"]')!.disabled = idle
  const runState = byId('run-state')
  runState.dataset.state = playing ? 'playing' : idle ? 'done' : 'paused'
  runState.lastElementChild!.textContent = playing ? 'Running' : idle ? 'Run complete' : 'Paused'
}

function render() {
  const snapshot = queue.snapshot()
  assign('clock', clock(snapshot.now))
  chart.update(snapshot.events, snapshot.now)
  if (snapshot.events.length === lastEventCount) return
  lastEventCount = snapshot.events.length
  const visible = snapshot.jobs.filter(job => job.status !== 'scheduled')
  const counts = Object.groupBy(visible, job => job.status)
  const completed = counts.completed?.length ?? 0
  const active = counts.running?.length ?? 0
  const dead = counts.dead?.length ?? 0
  const retries = snapshot.events.filter(event => event.kind === 'retrying').length
  const deduplicated = snapshot.events.filter(event => event.kind === 'deduplicated').length
  assign('completed', completed)
  assign('completed-note', `${snapshot.appliedKeys.length} unique effects applied`)
  assign('active', active)
  assign('active-note', `of ${snapshot.policy.workers} worker slots`)
  assign('retries', retries)
  assign('dead', dead)
  assign('job-summary', `${visible.length} ${visible.length === 1 ? 'job' : 'jobs'} received · ${deduplicated} duplicate ${deduplicated === 1 ? 'effect' : 'effects'} suppressed`)
  const newest = snapshot.events.slice(-5).reverse()
  byId('events').innerHTML = newest.length
    ? eventItems(newest, true) : '<li class="empty-cell">Run or step to see queue events.</li>'
  renderJobs(visible)
  const job = snapshot.jobs.find(candidate => candidate.id === inspected)
  if (details.open && job) renderDetails(job.id)
}

function renderJobs(list = queue.snapshot().jobs.filter(job => job.status !== 'scheduled')) {
  const matching = list.filter(job => filter === 'all' || job.status === filter)
    .sort((a, b) => b.updatedAt - a.updatedAt || b.id.localeCompare(a.id, 'en', { numeric: true }))
  const jobs = byId('jobs')
  const focused = (document.activeElement as HTMLElement | null)?.dataset.job
  page = Math.min(page, Math.max(0, Math.ceil(matching.length / pageSize) - 1))
  const start = page * pageSize
  jobs.innerHTML = jobRows(matching.slice(start, start + pageSize))
  if (focused) {
    const nextFocus = jobs.querySelector<HTMLButtonElement>(`[data-job="${focused}"]`) ?? filterInput
    nextFocus.focus({ preventScroll: true })
  }
  assign('page-range', matching.length
    ? `${start + 1}–${Math.min(start + pageSize, matching.length)} of ${matching.length} jobs` : '0 jobs')
  byId<HTMLButtonElement>('prev').disabled = page === 0
  byId<HTMLButtonElement>('next').disabled = start + pageSize >= matching.length
}

function renderDetails(id: string) {
  const snapshot = queue.snapshot()
  const job = snapshot.jobs.find(candidate => candidate.id === id)
  if (!job) return
  assign('details-title', job.name)
  assign('details-subtitle', `${id} · Job details`)
  const body = byId('details-body')
  const markup = jobDetails(job, snapshot)
  if (body.innerHTML !== markup) {
    const restoreReplay = (document.activeElement as HTMLElement | null)?.dataset.replay
    body.innerHTML = markup
    if (restoreReplay) {
      const focusTarget = body.querySelector<HTMLButtonElement>('[data-replay]') ?? details.querySelector('button')
      focusTarget?.focus({ preventScroll: true })
    }
  }
}

function stop() {
  window.clearInterval(timer)
  timer = undefined
}

function tick(ms: number) {
  queue.advance(ms)
  render()
  if (queue.idle) {
    stop()
    renderPlayback()
    announce('Simulation finished.')
  }
}

function reset(preview: boolean) {
  stop()
  queue = setup(scenario, preview)
  scenarioInput.value = scenario
  assign('scenario-description', scenarios[scenario].description)
  filter = 'all'
  filterInput.value = filter
  injections = 0
  for (const button of document.querySelectorAll<HTMLButtonElement>('.fault')) button.disabled = false
  page = 0
  lastEventCount = -1
  render()
  renderPlayback()
}

function inject(type: 'timeout' | 'crash' | 'duplicate') {
  if (injections >= maxInjections) return
  const spec: JobSpec = {
    name: 'webhook.deliver', key: `injected-${++injections}`, at: queue.now, duration: 1_500,
    outcomes: [type === 'duplicate' ? 'lost-ack' : type, 'ok'],
  }
  const id = queue.submit(spec)
  if (type === 'duplicate') queue.submit({ ...spec, outcomes: ['ok'] })
  queue.advance(0)
  render()
  renderPlayback()
  if (injections === maxInjections) {
    for (const button of document.querySelectorAll<HTMLButtonElement>('.fault')) button.disabled = true
  }
  announce(injections === maxInjections ? `${id} added. Reset to inject more faults.` : `${id} added to the queue.`)
}

function exportRun() {
  const content = JSON.stringify({ schemaVersion: 1, scenario, ...queue.snapshot() }, null, 2)
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `relaybench-${scenario}.json`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
  announce('Simulation exported.')
}

scenarioInput.addEventListener('change', () => {
  if (!isScenario(scenarioInput.value)) return
  scenario = scenarioInput.value
  const url = new URL(location.href)
  url.searchParams.set('scenario', scenario)
  history.replaceState(null, '', url)
  reset(true)
})

filterInput.addEventListener('change', () => {
  if (!Object.hasOwn(filters, filterInput.value)) return
  filter = filterInput.value as Filter
  page = 0
  renderJobs()
})

details.addEventListener('close', () => {
  const nextFocus = document.querySelector<HTMLButtonElement>(`[data-job="${inspected}"]`) ?? filterInput
  nextFocus.focus({ preventScroll: true })
  inspected = undefined
})

document.addEventListener('click', event => {
  const button = (event.target as Element).closest('button')
  if (!button || button.disabled) return
  if (button.dataset.job) {
    inspected = button.dataset.job
    renderDetails(inspected)
    details.showModal()
    return
  }
  if (button.dataset.replay && queue.replay(button.dataset.replay)) {
    queue.advance(0)
    render()
    renderPlayback()
    announce(`${button.dataset.replay} replayed.`)
    return
  }
  switch (button.dataset.action) {
    case 'toggle':
      if (timer === undefined) {
        timer = window.setInterval(() => tick(250 * Number(speedInput.value)), 250)
      } else {
        stop()
      }
      renderPlayback()
      break
    case 'step':
      stop()
      tick(1_000)
      renderPlayback()
      break
    case 'reset': reset(false); announce('Simulation reset to time zero.'); break
    case 'prev': page--; renderJobs(); break
    case 'next': page++; renderJobs(); break
    case 'help': help.showModal(); break
    case 'export': exportRun(); break
    case 'timeout': case 'crash': case 'duplicate': inject(button.dataset.action); break
  }
})

reset(true)
