import {
  DEFAULT_DANMAKU_CONFIG,
  type DanmakuItem,
  type DanmakuMode,
  type DanmakuRenderConfig
} from "../types"
import { clamp } from "../utils/format"

interface ActiveDanmaku {
  item: DanmakuItem
  mode: DanmakuMode
  color: string
  fontSize: number
  textWidth: number
  lane: number
  x: number
  y: number
  speed: number // px/sec for scroll
  remainingMs: number // for top/bottom
}

const WHITE_HEX = new Set(["#fff", "#ffffff", "white", "rgb(255,255,255)"])

function hashScore(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 10) + 1
}

export class DanmakuEngine {
  private container: HTMLElement
  private video: HTMLVideoElement
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D | null
  private resizeObserver: ResizeObserver | null = null

  private width = 0
  private height = 0
  private dpr = 1

  private config: DanmakuRenderConfig
  private items: DanmakuItem[] = []
  private cursorIndex = 0
  private active: ActiveDanmaku[] = []

  private playing = false
  private rafId: number | null = null
  private lastFrameTs = 0
  private lastVideoTimeMs = 0
  private destroyed = false

  constructor(
    container: HTMLElement,
    video: HTMLVideoElement,
    initialConfig?: Partial<DanmakuRenderConfig>
  ) {
    this.container = container
    this.video = video
    this.config = {
      ...DEFAULT_DANMAKU_CONFIG,
      ...initialConfig,
      blockTypes: [...(initialConfig?.blockTypes ?? DEFAULT_DANMAKU_CONFIG.blockTypes)],
      shieldWords: [...(initialConfig?.shieldWords ?? DEFAULT_DANMAKU_CONFIG.shieldWords)]
    }

    this.canvas = document.createElement("canvas")
    this.canvas.className = "bp-danmaku-canvas"
    this.canvas.setAttribute("aria-hidden", "true")
    this.container.appendChild(this.canvas)
    this.ctx = this.canvas.getContext("2d")

    this.resize()
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.resize())
      this.resizeObserver.observe(this.container)
    }
  }

  getCanvas(): HTMLCanvasElement {
    return this.canvas
  }

  getConfig(): DanmakuRenderConfig {
    return {
      ...this.config,
      blockTypes: [...this.config.blockTypes],
      shieldWords: [...this.config.shieldWords]
    }
  }

  setConfig(partial: Partial<DanmakuRenderConfig>): void {
    this.config = {
      ...this.config,
      ...partial,
      opacity: clamp(partial.opacity ?? this.config.opacity, 0.1, 1),
      area: clamp(partial.area ?? this.config.area, 0.25, 1),
      speed: clamp(partial.speed ?? this.config.speed, 50, 200),
      fontScale: clamp(partial.fontScale ?? this.config.fontScale, 0.6, 1.6),
      shieldGrade: Math.round(clamp(partial.shieldGrade ?? this.config.shieldGrade, 1, 10)),
      blockTypes: partial.blockTypes ? [...partial.blockTypes] : this.config.blockTypes,
      shieldWords: partial.shieldWords ? [...partial.shieldWords] : this.config.shieldWords
    }

    if (!this.config.enabled) {
      this.active = []
      this.clearCanvas()
      this.stopLoop()
    } else {
      // Remove any active danmaku that now violates updated filter rules
      this.active = this.active.filter((entry) => !this.shouldFilter(entry.item))
      this.renderFrame()
      if (this.playing) {
        this.startLoop()
      }
    }
  }

  setEnabled(enabled: boolean): void {
    this.setConfig({ enabled })
  }

  setItems(items: DanmakuItem[]): void {
    this.items = [...items].sort((a, b) => a.time - b.time)
    const nowMs = (this.video.currentTime || 0) * 1000
    this.cursorIndex = this.findCursorIndex(nowMs)
    this.lastVideoTimeMs = nowMs
  }

  appendItems(newItems: DanmakuItem[]): void {
    if (!newItems.length) return
    const existingIds = new Set(this.items.map((item) => item.id))
    const merged = [...this.items]
    for (const item of newItems) {
      if (!existingIds.has(item.id)) {
        existingIds.add(item.id)
        merged.push(item)
      }
    }
    this.items = merged.sort((a, b) => a.time - b.time)
    const nowMs = (this.video.currentTime || 0) * 1000
    this.cursorIndex = this.findCursorIndex(nowMs)
  }

  send(item: DanmakuItem): void {
    if (this.destroyed) return
    // Insert into timeline for future replays
    const existingIdx = this.items.findIndex((i) => i.id === item.id)
    if (existingIdx === -1) {
      this.items.push(item)
      this.items.sort((a, b) => a.time - b.time)
      const nowMs = (this.video.currentTime || 0) * 1000
      this.cursorIndex = this.findCursorIndex(nowMs + 50)
    }

    if (!this.config.enabled) return
    if (this.shouldFilter(item) && !item.prior) return
    this.spawn(item)
    this.renderFrame()
  }

  clear(): void {
    this.items = []
    this.active = []
    this.cursorIndex = 0
    this.clearCanvas()
  }

  seek(timeMs: number): void {
    this.active = []
    this.cursorIndex = this.findCursorIndex(Math.max(0, timeMs))
    this.lastVideoTimeMs = Math.max(0, timeMs)
    this.clearCanvas()
  }

  play(): void {
    if (this.destroyed) return
    this.playing = true
    this.lastFrameTs = performance.now()
    this.lastVideoTimeMs = (this.video.currentTime || 0) * 1000
    if (this.config.enabled) {
      this.startLoop()
    }
  }

  pause(): void {
    this.playing = false
    this.stopLoop()
    this.renderFrame()
  }

  resize(): void {
    if (this.destroyed) return
    const rect = this.container.getBoundingClientRect()
    const w = Math.max(1, Math.round(rect.width))
    const h = Math.max(1, Math.round(rect.height))
    const dpr = Math.min(window.devicePixelRatio || 1, 2)

    if (w === this.width && h === this.height && dpr === this.dpr) return

    this.width = w
    this.height = h
    this.dpr = dpr

    this.canvas.width = Math.round(w * dpr)
    this.canvas.height = Math.round(h * dpr)

    if (this.ctx) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    // Re-center fixed top/bottom items on resize
    for (const entry of this.active) {
      if (entry.mode === "top" || entry.mode === "bottom") {
        entry.x = (this.width - entry.textWidth) / 2
      }
    }
    this.renderFrame()
  }

  renderFrame(): void {
    const ctx = this.ctx
    if (!ctx || this.destroyed) return

    ctx.clearRect(0, 0, this.width, this.height)
    if (!this.config.enabled || this.active.length === 0) return

    ctx.save()
    ctx.globalAlpha = this.config.opacity
    ctx.textBaseline = "top"
    ctx.lineJoin = "round"
    ctx.shadowColor = "rgba(0, 0, 0, 0.5)"
    ctx.shadowBlur = 2
    ctx.shadowOffsetX = 0
    ctx.shadowOffsetY = 1

    for (const entry of this.active) {
      ctx.font = `600 ${entry.fontSize}px "PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif`
      ctx.lineWidth = Math.max(2, entry.fontSize * 0.1)
      ctx.strokeStyle = "rgba(0, 0, 0, 0.85)"
      ctx.fillStyle = entry.color

      ctx.strokeText(entry.item.text, entry.x, entry.y)
      ctx.fillText(entry.item.text, entry.x, entry.y)

      if (entry.item.prior) {
        ctx.save()
        ctx.shadowBlur = 0
        ctx.shadowOffsetY = 0
        ctx.strokeStyle = "rgba(0, 174, 236, 0.92)"
        ctx.lineWidth = 1.5
        const padX = 5
        const padY = 2
        ctx.strokeRect(
          entry.x - padX,
          entry.y - padY,
          entry.textWidth + padX * 2,
          entry.fontSize * 1.18 + padY * 2
        )
        ctx.restore()
      }
    }

    ctx.restore()
  }

  destroy(): void {
    this.destroyed = true
    this.stopLoop()
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
    this.active = []
    this.items = []
    this.canvas.remove()
  }

  private startLoop(): void {
    if (this.rafId !== null || this.destroyed) return
    this.lastFrameTs = performance.now()
    const tick = (now: number) => {
      if (this.destroyed || !this.playing || !this.config.enabled) {
        this.rafId = null
        return
      }

      const rawDtMs = Math.min(100, Math.max(0, now - this.lastFrameTs))
      this.lastFrameTs = now

      const videoTimeMs = (this.video.currentTime || 0) * 1000
      const playbackRate = this.video.playbackRate || 1
      const dtSec = (rawDtMs / 1000) * playbackRate

      // Detect unexpected jumps (e.g. external seek)
      if (Math.abs(videoTimeMs - this.lastVideoTimeMs) > 2500) {
        this.seek(videoTimeMs)
      }
      this.lastVideoTimeMs = videoTimeMs

      // Pull newly due items from sorted timeline
      this.emitDueItems(videoTimeMs)

      // Advance active items
      const nextActive: ActiveDanmaku[] = []
      for (const entry of this.active) {
        if (entry.mode === "scroll") {
          entry.x -= entry.speed * dtSec
          if (entry.x + entry.textWidth > -20) {
            nextActive.push(entry)
          }
        } else {
          entry.remainingMs -= rawDtMs * playbackRate
          if (entry.remainingMs > 0) {
            nextActive.push(entry)
          }
        }
      }
      this.active = nextActive

      this.renderFrame()
      this.rafId = requestAnimationFrame(tick)
    }
    this.rafId = requestAnimationFrame(tick)
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
  }

  private clearCanvas(): void {
    if (!this.ctx) return
    this.ctx.clearRect(0, 0, this.width, this.height)
  }

  private findCursorIndex(timeMs: number): number {
    let lo = 0
    let hi = this.items.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.items[mid].time < timeMs) {
        lo = mid + 1
      } else {
        hi = mid
      }
    }
    return lo
  }

  private emitDueItems(videoTimeMs: number): void {
    const maxBatchPerFrame = 18
    let spawned = 0
    while (this.cursorIndex < this.items.length) {
      const item = this.items[this.cursorIndex]
      if (item.time > videoTimeMs) break
      this.cursorIndex++

      // Skip stale danmaku older than 1.5s behind playhead
      if (videoTimeMs - item.time > 1500) continue
      if (this.shouldFilter(item) && !item.prior) continue
      if (spawned >= maxBatchPerFrame && !item.prior) continue

      this.spawn(item)
      spawned++
    }
  }

  private shouldFilter(item: DanmakuItem): boolean {
    const mode: DanmakuMode = item.mode || "scroll"
    if (this.config.blockTypes.includes(mode)) return true

    const color = (item.color || "#FFFFFF").trim().toLowerCase()
    if (this.config.blockTypes.includes("color") && !WHITE_HEX.has(color)) {
      return true
    }

    if (this.config.shieldWords.length > 0) {
      const lower = item.text.toLowerCase()
      for (const word of this.config.shieldWords) {
        const trimmed = word.trim().toLowerCase()
        if (trimmed && lower.includes(trimmed)) return true
      }
    }

    if (this.config.shieldGrade > 1) {
      const score = item.weight ?? hashScore(`${item.id}:${item.text}`)
      if (score < this.config.shieldGrade) return true
    }

    return false
  }

  private spawn(item: DanmakuItem): void {
    const ctx = this.ctx
    if (!ctx || this.width <= 0 || this.height <= 0) return

    const mode: DanmakuMode = item.mode || "scroll"
    const color = item.color || "#FFFFFF"
    const baseSize = clamp(item.fontSize ?? 25, 14, 48)
    // Adapt font size nicely to viewport width (slightly scaled down on mobile)
    const widthScale = this.width < 520 ? 0.78 : this.width < 800 ? 0.9 : 1
    const fontSize = Math.round(clamp(baseSize * this.config.fontScale * widthScale, 13, 52))

    ctx.font = `600 ${fontSize}px "PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif`
    const textWidth = Math.ceil(ctx.measureText(item.text).width)

    const lineHeight = Math.round(fontSize * 1.32)
    const topMargin = 10
    const bottomSafeMargin = 42
    const usableHeight = Math.max(
      lineHeight,
      Math.floor((this.height - bottomSafeMargin) * this.config.area) - topMargin
    )
    const maxLanes = Math.max(1, Math.floor(usableHeight / lineHeight))

    if (mode === "scroll") {
      // Base duration ~7.5s at speed=100 for standard container, scaled by speed factor
      const speedFactor = this.config.speed / 100
      const baseSpeed = ((this.width + 260) / 7.5) * speedFactor
      const speed = clamp(baseSpeed + Math.min(textWidth * 0.14, 75), 65, 520)

      const lane = this.allocateScrollLane(maxLanes, textWidth, speed, Boolean(item.prior))
      if (lane === -1) return

      this.active.push({
        item,
        mode,
        color,
        fontSize,
        textWidth,
        lane,
        x: this.width + 6,
        y: topMargin + lane * lineHeight,
        speed,
        remainingMs: 0
      })
      return
    }

    const durationMs = clamp(item.duration ?? 4500, 1500, 12000)
    const lane = this.allocateFixedLane(mode, maxLanes, Boolean(item.prior))
    if (lane === -1) return

    const y =
      mode === "top"
        ? topMargin + lane * lineHeight
        : Math.max(topMargin, this.height - bottomSafeMargin - (lane + 1) * lineHeight)

    this.active.push({
      item,
      mode,
      color,
      fontSize,
      textWidth,
      lane,
      x: Math.max(8, (this.width - textWidth) / 2),
      y,
      speed: 0,
      remainingMs: durationMs
    })
  }

  private allocateScrollLane(
    maxLanes: number,
    newWidth: number,
    newSpeed: number,
    isPrior: boolean
  ): number {
    const gap = 28
    let fallbackLane = 0
    let bestRightmost = Infinity

    for (let lane = 0; lane < maxLanes; lane++) {
      // Find the rightmost active scroll item in this lane
      let lastInLane: ActiveDanmaku | null = null
      for (const entry of this.active) {
        if (entry.mode === "scroll" && entry.lane === lane) {
          if (!lastInLane || entry.x + entry.textWidth > lastInLane.x + lastInLane.textWidth) {
            lastInLane = entry
          }
        }
      }

      if (!lastInLane) return lane

      const lastRight = lastInLane.x + lastInLane.textWidth
      if (lastRight < bestRightmost) {
        bestRightmost = lastRight
        fallbackLane = lane
      }

      // Must have fully entered viewport + gap
      if (lastRight + gap > this.width) continue

      // Check catch-up collision before lastInLane leaves left edge
      const lastRemainingTime =
        (lastInLane.x + lastInLane.textWidth) / Math.max(1, lastInLane.speed)
      const newReachLeftTime = this.width / Math.max(1, newSpeed)
      const minGapSafe = newReachLeftTime >= lastRemainingTime && this.width - lastRight >= gap

      if (minGapSafe) {
        // Also ensure trailing width doesn't collide mid-screen
        if (newSpeed <= lastInLane.speed) return lane
        const catchupTime = (this.width - lastRight - gap) / (newSpeed - lastInLane.speed)
        if (catchupTime >= lastRemainingTime) return lane
      }
    }

    if (this.config.avoidOverlap && !isPrior) {
      return -1
    }
    // Slight preference to distribute across lanes rather than piling only on lane 0
    void newWidth
    return fallbackLane
  }

  private allocateFixedLane(mode: "top" | "bottom", maxLanes: number, isPrior: boolean): number {
    const occupied = new Set<number>()
    for (const entry of this.active) {
      if (entry.mode === mode) {
        occupied.add(entry.lane)
      }
    }
    for (let lane = 0; lane < maxLanes; lane++) {
      if (!occupied.has(lane)) return lane
    }
    if (this.config.avoidOverlap && !isPrior) return -1
    return 0
  }
}
