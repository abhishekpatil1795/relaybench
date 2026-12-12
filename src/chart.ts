import type { QueueEvent } from './engine.ts'

const bucketMs = 4_000
const bucketCount = 10

export class ActivityChart {
  #canvas: HTMLCanvasElement
  #events: QueueEvent[] = []
  #now = 0

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas
    new ResizeObserver(() => this.#draw()).observe(canvas)
    void document.fonts.ready.then(() => this.#draw())
  }

  update(events: QueueEvent[], now: number) {
    this.#events = events
    this.#now = now
    this.#draw()
  }

  #draw() {
    const canvas = this.#canvas
    const { width, height } = canvas.getBoundingClientRect()
    if (!width || !height) return
    const context = canvas.getContext('2d')
    if (!context) return
    const dpr = window.devicePixelRatio
    const pixelWidth = Math.round(width * dpr)
    const pixelHeight = Math.round(height * dpr)
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    context.clearRect(0, 0, width, height)

    const start = Math.max(0, Math.floor(this.#now / bucketMs) - bucketCount + 1) * bucketMs
    const buckets = Array.from({ length: bucketCount }, () => ({ completed: 0, retrying: 0 }))
    for (const event of this.#events) {
      const kind = event.kind
      if (kind !== 'completed' && kind !== 'retrying') continue
      const bucket = buckets[Math.floor((event.at - start) / bucketMs)]
      if (bucket) bucket[kind]++
    }
    const highest = Math.max(4, ...buckets.flatMap(bucket => [bucket.completed, bucket.retrying]))
    const gridStep = Math.ceil(highest / 4)
    const top = 12
    const left = 26
    const right = width - 10
    const baseline = height - 28
    const y = (count: number) => baseline - (baseline - top) * count / (gridStep * 4)
    const stride = (right - left) / bucketCount

    context.font = '11px "JetBrains Mono Variable", monospace'
    context.textBaseline = 'middle'
    context.textAlign = 'right'
    context.lineWidth = 1
    for (let index = 0; index <= 4; index++) {
      const tick = index * gridStep
      context.beginPath()
      context.moveTo(left, y(tick))
      context.lineTo(right, y(tick))
      context.strokeStyle = '#e6e8f0'
      context.stroke()
      context.fillStyle = '#60687d'
      context.fillText(String(tick), left - 9, y(tick))
    }
    const barWidth = Math.min(19, stride * 0.29)
    context.textAlign = 'center'
    buckets.forEach((bucket, index) => {
      const center = left + stride * (index + 0.5)
      const drawBar = (count: number, offset: number, color: string) => {
        if (!count) return
        context.beginPath()
        context.roundRect(center + offset, y(count), barWidth, baseline - y(count), [3, 3, 0, 0])
        context.fillStyle = color
        context.fill()
      }
      drawBar(bucket.completed, -barWidth - 1.5, '#6750df')
      drawBar(bucket.retrying, 1.5, '#e9a44b')
      if (width > 520 || index % 2 === 0) {
        context.fillStyle = '#60687d'
        context.fillText(`${(start + index * bucketMs) / 1000}s`, center, height - 10)
      }
    })
    const summary = buckets.map(({ completed, retrying }, index) =>
      `At ${(start + index * bucketMs) / 1000} seconds, ${completed} completed and ${retrying} scheduled retries`)
    canvas.setAttribute('aria-label', `Queue activity by four-second interval. ${summary.join('. ')}.`)
  }
}
