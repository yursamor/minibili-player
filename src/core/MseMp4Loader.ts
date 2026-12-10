import { createFile, MP4BoxBuffer, type ISOFile, type Movie, type Track } from "mp4box"
import type { MseOptions, PlayerStats } from "../types"
import { clamp } from "../utils/format"

type QueueOp =
  { type: "append"; data: ArrayBuffer } | { type: "remove"; start: number; end: number }

interface TrackBufferState {
  trackId: number
  kind: "video" | "audio"
  mime: string
  codec: string
  sourceBuffer: SourceBuffer
  queue: QueueOp[]
  initAppended: boolean
}

export interface MseLoaderCallbacks {
  onModeChange?: (mode: "mse" | "native", reason?: string) => void
  onStats?: (stats: PlayerStats) => void
  onError?: (code: string, message: string, cause?: unknown) => void
}

const DEFAULT_MSE_OPTIONS: Required<Omit<MseOptions, "fetchHeaders" | "credentials">> = {
  enabled: true,
  chunkSize: 512 * 1024, // 512 KB
  maxBufferLength: 30,
  minBufferLength: 10,
  backBufferLength: 30
}

const MAX_MOOV_PROBES = 16

function getMediaSourceCtor(): typeof MediaSource | null {
  if (typeof window === "undefined") return null
  if (typeof window.MediaSource !== "undefined") return window.MediaSource
  const managed = (window as unknown as { ManagedMediaSource?: typeof MediaSource })
    .ManagedMediaSource
  return managed ?? null
}

function parseContentRange(header: string | null): {
  start: number
  end: number
  total: number
} | null {
  if (!header) return null
  const match = header.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i)
  if (!match) return null
  const start = Number(match[1])
  const end = Number(match[2])
  const total = match[3] === "*" ? -1 : Number(match[3])
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  return { start, end, total }
}

export class MseMp4Loader {
  private video: HTMLVideoElement
  private url: string
  private options: Required<Omit<MseOptions, "fetchHeaders" | "credentials">> &
    Pick<MseOptions, "fetchHeaders" | "credentials">
  private callbacks: MseLoaderCallbacks

  private mode: "mse" | "native" = "native"
  private fallbackReason?: string

  private mediaSource: MediaSource | null = null
  private objectUrl: string | null = null
  private mp4boxfile: ISOFile | null = null
  private trackBuffers = new Map<number, TrackBufferState>()
  private codecs: string[] = []

  private abortController: AbortController | null = null
  private schedulerTimer: ReturnType<typeof setInterval> | null = null

  private totalFileSize = 0
  private totalBytesLoaded = 0
  private nextFetchOffset = 0
  private moovReady = false
  private isFetching = false
  private fetchingPaused = false
  private eofReached = false
  private endOfStreamCalled = false
  private alignedStart = false
  private seekEpoch = 0
  private destroyed = false

  private boundOnTimeUpdate: () => void
  private boundOnSeeking: () => void

  constructor(
    video: HTMLVideoElement,
    url: string,
    options?: MseOptions,
    callbacks: MseLoaderCallbacks = {}
  ) {
    this.video = video
    this.url = url
    this.options = {
      ...DEFAULT_MSE_OPTIONS,
      ...options
    }
    this.callbacks = callbacks

    this.boundOnTimeUpdate = () => this.checkBufferWindow()
    this.boundOnSeeking = () => this.handleSeeking()
  }

  start(): void {
    if (this.destroyed) return

    if (!this.options.enabled) {
      this.activateNative("disabled")
      return
    }

    const MediaSourceCtor = getMediaSourceCtor()
    if (!MediaSourceCtor || typeof fetch === "undefined") {
      this.activateNative("mse-unsupported")
      return
    }

    // Only attempt MSE MP4 segmentation on HTTP(S) URLs (not blob/data/m3u8)
    if (!/^https?:\/\//i.test(this.url) || /\.m3u8(\?|$)/i.test(this.url)) {
      this.activateNative("non-mp4-url")
      return
    }

    try {
      this.mode = "mse"
      this.mediaSource = new MediaSourceCtor()
      this.objectUrl = URL.createObjectURL(this.mediaSource)

      this.mediaSource.addEventListener("sourceopen", () => {
        if (this.destroyed || this.mode !== "mse") return
        void this.initializeMsePipeline()
      })

      this.video.addEventListener("timeupdate", this.boundOnTimeUpdate)
      this.video.addEventListener("seeking", this.boundOnSeeking)
      this.video.src = this.objectUrl
      this.callbacks.onModeChange?.("mse")

      this.schedulerTimer = setInterval(() => {
        if (this.destroyed || this.mode !== "mse") return
        this.checkBufferWindow()
        this.emitStats()
      }, 600)
    } catch (err) {
      this.fallbackToNative("mse-init-error", err)
    }
  }

  getMode(): "mse" | "native" {
    return this.mode
  }

  getStats(): PlayerStats {
    const currentTime = this.video.currentTime || 0
    const duration = Number.isFinite(this.video.duration) ? this.video.duration : 0
    const ranges: Array<[number, number]> = []
    for (let i = 0; i < this.video.buffered.length; i++) {
      ranges.push([this.video.buffered.start(i), this.video.buffered.end(i)])
    }
    const bufferedEnd = this.getBufferedEndAt(currentTime)
    const bufferedAhead = Math.max(0, bufferedEnd - currentTime)

    let droppedFrames = 0
    let totalFrames = 0
    if (typeof this.video.getVideoPlaybackQuality === "function") {
      const q = this.video.getVideoPlaybackQuality()
      droppedFrames = q.droppedVideoFrames
      totalFrames = q.totalVideoFrames
    }

    return {
      mode: this.mode,
      src: this.url,
      videoWidth: this.video.videoWidth || 0,
      videoHeight: this.video.videoHeight || 0,
      duration,
      currentTime,
      bufferedAhead,
      bufferedRanges: ranges,
      playbackRate: this.video.playbackRate || 1,
      codecs: [...this.codecs],
      totalBytesLoaded: this.totalBytesLoaded,
      totalFileSize: this.totalFileSize,
      droppedFrames,
      totalFrames,
      fallbackReason: this.fallbackReason
    }
  }

  destroy(): void {
    this.destroyed = true
    this.seekEpoch++
    this.abortInFlight()
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer)
      this.schedulerTimer = null
    }
    this.video.removeEventListener("timeupdate", this.boundOnTimeUpdate)
    this.video.removeEventListener("seeking", this.boundOnSeeking)

    for (const tb of this.trackBuffers.values()) {
      tb.queue = []
    }
    this.trackBuffers.clear()

    if (this.mp4boxfile) {
      try {
        this.mp4boxfile.stop()
      } catch {
        // Ignore teardown errors
      }
      this.mp4boxfile = null
    }

    if (this.mediaSource && this.mediaSource.readyState === "open") {
      try {
        this.mediaSource.endOfStream()
      } catch {
        // Ignore teardown errors
      }
    }
    this.mediaSource = null

    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl)
      this.objectUrl = null
    }
  }

  private activateNative(reason: string): void {
    this.mode = "native"
    this.fallbackReason = reason
    this.video.src = this.url
    this.callbacks.onModeChange?.("native", reason)
  }

  private fallbackToNative(reason: string, cause?: unknown): void {
    if (this.destroyed || this.mode === "native") return
    const wasPlaying = !this.video.paused
    const resumeTime = this.video.currentTime || 0
    const rate = this.video.playbackRate || 1

    this.abortInFlight()
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer)
      this.schedulerTimer = null
    }
    this.video.removeEventListener("timeupdate", this.boundOnTimeUpdate)
    this.video.removeEventListener("seeking", this.boundOnSeeking)
    this.trackBuffers.clear()
    this.mp4boxfile = null
    this.mediaSource = null
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl)
      this.objectUrl = null
    }

    this.mode = "native"
    this.fallbackReason = reason
    this.video.src = this.url
    this.video.playbackRate = rate
    if (resumeTime > 0) {
      const onMeta = () => {
        this.video.removeEventListener("loadedmetadata", onMeta)
        if (!this.destroyed && resumeTime < (this.video.duration || Infinity)) {
          this.video.currentTime = resumeTime
        }
      }
      this.video.addEventListener("loadedmetadata", onMeta)
    }
    if (wasPlaying) {
      void this.video.play().catch(() => {
        // Ignore autoplay rejection
      })
    }

    this.callbacks.onModeChange?.("native", reason)
    if (cause) {
      console.warn(`[BiliPlayer][MSE] Fallback to native <video> (${reason}):`, cause)
    }
  }

  private async initializeMsePipeline(): Promise<void> {
    const epoch = this.seekEpoch
    const file = createFile()
    this.mp4boxfile = file

    file.onError = (mod, msg) => {
      if (this.destroyed || epoch !== this.seekEpoch) return
      if (!this.moovReady) {
        this.fallbackToNative(`mp4box-${mod}`, msg)
      } else {
        this.callbacks.onError?.("MSE_PARSE_ERROR", `${mod}: ${msg}`)
      }
    }

    file.onReady = (info: Movie) => {
      if (this.destroyed || epoch !== this.seekEpoch || this.moovReady) return
      this.handleMoovReady(info)
    }

    file.onSegment = (
      id: number,
      _user: unknown,
      buffer: ArrayBuffer,
      nextSample: number,
      last: boolean
    ) => {
      if (this.destroyed || this.mode !== "mse") return
      const tb = this.trackBuffers.get(id)
      if (!tb) return
      this.enqueueTrackOp(tb, { type: "append", data: buffer })
      // Free parsed sample memory in mp4box immediately
      try {
        file.releaseUsedSamples(id, nextSample)
      } catch {
        // Safe to ignore if track was reset
      }
      if (last) {
        this.tryEndOfStream()
      }
    }

    // Discover and parse the moov atom via progressive HTTP Range requests
    let probeOffset = 0
    let probeCount = 0
    let moovWasTail = false

    while (!this.moovReady && probeCount < MAX_MOOV_PROBES) {
      if (this.destroyed || epoch !== this.seekEpoch || this.mode !== "mse") return
      probeCount++

      const endOffset =
        this.totalFileSize > 0
          ? Math.min(probeOffset + this.options.chunkSize - 1, this.totalFileSize - 1)
          : probeOffset + this.options.chunkSize - 1

      const chunk = await this.fetchRange(probeOffset, endOffset, epoch)
      if (!chunk) return // Fallback or aborted

      const isLast = this.totalFileSize > 0 && chunk.end >= this.totalFileSize - 1
      const mp4buf = MP4BoxBuffer.fromArrayBuffer(chunk.buffer, chunk.start)
      const nextExpected = file.appendBuffer(mp4buf, isLast)

      if (this.moovReady) {
        if (moovWasTail) {
          // moov lived at the end of the file; jump back to first keyframe byte offset for media
          const startSeek = file.seek(0, true)
          this.nextFetchOffset = startSeek.offset
          this.eofReached = false
        } else {
          this.nextFetchOffset = chunk.end + 1
          if (isLast) this.eofReached = true
        }
        break
      }

      if (isLast) {
        this.fallbackToNative("moov-not-found")
        return
      }

      if (Number.isFinite(nextExpected) && nextExpected > chunk.end + 1) {
        // Non-faststart MP4: mp4box wants to skip mdat and jump directly to moov near EOF
        moovWasTail = true
        probeOffset = nextExpected
      } else {
        probeOffset = chunk.end + 1
      }
    }

    if (!this.moovReady) {
      this.fallbackToNative("moov-probe-limit")
      return
    }

    // Start controlled segment fetching up to maxBufferLength
    void this.pumpNetworkBuffer()
  }

  private handleMoovReady(info: Movie): void {
    const ms = this.mediaSource
    const file = this.mp4boxfile
    if (!ms || !file || ms.readyState !== "open") {
      this.fallbackToNative("mediasource-not-open")
      return
    }

    const selectedTracks: Array<{ track: Track; kind: "video" | "audio" }> = []
    if (info.videoTracks.length > 0) {
      selectedTracks.push({ track: info.videoTracks[0], kind: "video" })
    }
    if (info.audioTracks.length > 0) {
      selectedTracks.push({ track: info.audioTracks[0], kind: "audio" })
    }

    if (selectedTracks.length === 0) {
      this.fallbackToNative("no-av-tracks")
      return
    }

    const MediaSourceCtor = getMediaSourceCtor()!
    this.codecs = []

    for (const { track, kind } of selectedTracks) {
      const mime = `${kind}/mp4; codecs="${track.codec}"`
      if (!MediaSourceCtor.isTypeSupported(mime)) {
        this.fallbackToNative(`unsupported-codec:${track.codec}`)
        return
      }
      this.codecs.push(track.codec)
    }

    // Set duration cleanly on MediaSource
    if (info.timescale > 0 && info.duration > 0) {
      const durSec = info.duration / info.timescale
      if (Number.isFinite(durSec) && durSec > 0) {
        try {
          ms.duration = durSec
        } catch {
          // Some browsers restrict duration updates while updating
        }
      }
    }

    try {
      // mp4box 2.x enforces an identical nbSamples value across all segmented tracks
      const primaryVideo = selectedTracks.find((t) => t.kind === "video")?.track
      const videoDurSec =
        primaryVideo && primaryVideo.timescale > 0
          ? primaryVideo.duration / primaryVideo.timescale
          : 0
      const videoFps =
        primaryVideo && videoDurSec > 0 && primaryVideo.nb_samples > 0
          ? primaryVideo.nb_samples / videoDurSec
          : 30
      const sharedNbSamples = clamp(Math.round(videoFps * 3), 60, 180)

      for (const { track, kind } of selectedTracks) {
        const mime = `${kind}/mp4; codecs="${track.codec}"`
        const sb = ms.addSourceBuffer(mime)
        const tb: TrackBufferState = {
          trackId: track.id,
          kind,
          mime,
          codec: track.codec,
          sourceBuffer: sb,
          queue: [],
          initAppended: false
        }
        sb.addEventListener("updateend", () => this.onSourceBufferUpdateEnd(tb))
        sb.addEventListener("error", () => {
          if (!this.alignedStart) {
            this.fallbackToNative("sourcebuffer-error")
          }
        })
        this.trackBuffers.set(track.id, tb)

        file.setSegmentOptions(track.id, track.id, {
          nbSamples: sharedNbSamples,
          rapAlignement: kind === "video",
          normalizeAudioSampleEntriesForMSE: kind === "audio"
        })
      }

      const initSegments = file.initializeSegmentation("per-track")
      for (const seg of initSegments) {
        const tb = this.trackBuffers.get(seg.id)
        if (tb && seg.buffer) {
          this.enqueueTrackOp(tb, { type: "append", data: seg.buffer })
          tb.initAppended = true
        }
      }

      this.moovReady = true
      file.start()
      this.emitStats()
    } catch (err) {
      this.fallbackToNative("sourcebuffer-setup-failed", err)
    }
  }

  private enqueueTrackOp(tb: TrackBufferState, op: QueueOp): void {
    tb.queue.push(op)
    this.drainTrackQueue(tb)
  }

  private drainTrackQueue(tb: TrackBufferState): void {
    if (this.destroyed || this.mode !== "mse") return
    const ms = this.mediaSource
    if (!ms || ms.readyState === "closed") return
    if (tb.sourceBuffer.updating || tb.queue.length === 0) return

    const op = tb.queue[0]
    try {
      if (op.type === "append") {
        tb.sourceBuffer.appendBuffer(op.data)
      } else {
        tb.sourceBuffer.remove(op.start, op.end)
      }
      tb.queue.shift()
    } catch (err) {
      if (err instanceof DOMException && err.name === "QuotaExceededError") {
        // Free played buffer aggressively and retry on next updateend
        const safeCut = Math.max(0, (this.video.currentTime || 0) - 5)
        if (safeCut > 1 && tb.sourceBuffer.buffered.length > 0) {
          const firstStart = tb.sourceBuffer.buffered.start(0)
          if (firstStart < safeCut) {
            tb.queue.unshift({ type: "remove", start: firstStart, end: safeCut })
            this.drainTrackQueue(tb)
            return
          }
        }
      }
      console.warn("[BiliPlayer][MSE] SourceBuffer op failed:", err)
      tb.queue.shift()
    }
  }

  private onSourceBufferUpdateEnd(tb: TrackBufferState): void {
    if (this.destroyed || this.mode !== "mse") return

    // Align initial start time or tiny post-seek keyframe/audio gap (e.g. <= 0.5s)
    if (this.video.buffered.length > 0) {
      const cur = this.video.currentTime || 0
      if (!this.alignedStart) {
        const start0 = this.video.buffered.start(0)
        this.alignedStart = true
        if (cur === 0 && start0 > 0.01 && start0 <= 0.6) {
          this.video.currentTime = start0
        }
      } else if (this.video.seeking && !this.isTimeBuffered(cur)) {
        for (let i = 0; i < this.video.buffered.length; i++) {
          const s = this.video.buffered.start(i)
          if (s > cur && s - cur <= 0.5) {
            this.video.currentTime = s + 0.01
            break
          }
        }
      }
    }

    if (tb.queue.length > 0) {
      this.drainTrackQueue(tb)
      return
    }

    if (this.eofReached) {
      this.tryEndOfStream()
    } else {
      this.checkBufferWindow()
    }
  }

  private tryEndOfStream(): void {
    if (this.destroyed || this.endOfStreamCalled || !this.eofReached) return
    const ms = this.mediaSource
    if (!ms || ms.readyState !== "open") return

    for (const tb of this.trackBuffers.values()) {
      if (tb.sourceBuffer.updating || tb.queue.length > 0) return
    }

    try {
      this.endOfStreamCalled = true
      ms.endOfStream()
    } catch {
      this.endOfStreamCalled = false
    }
  }

  private getBufferedEndAt(time: number): number {
    const ranges = this.video.buffered
    for (let i = 0; i < ranges.length; i++) {
      const start = ranges.start(i)
      const end = ranges.end(i)
      if (time >= start - 0.5 && time <= end + 0.1) {
        return end
      }
    }
    return time
  }

  private isTimeBuffered(time: number): boolean {
    const ranges = this.video.buffered
    for (let i = 0; i < ranges.length; i++) {
      if (time >= ranges.start(i) - 0.15 && time <= ranges.end(i) - 0.15) {
        return true
      }
    }
    return false
  }

  private checkBufferWindow(): void {
    if (this.destroyed || this.mode !== "mse" || !this.moovReady) return

    const currentTime = this.video.currentTime || 0
    const bufferedEnd = this.getBufferedEndAt(currentTime)
    const bufferedAhead = Math.max(0, bufferedEnd - currentTime)

    // Evict stale played buffer behind backBufferLength
    const evictBefore = currentTime - this.options.backBufferLength
    if (evictBefore > 5) {
      for (const tb of this.trackBuffers.values()) {
        if (tb.sourceBuffer.buffered.length > 0 && tb.queue.length === 0) {
          const start = tb.sourceBuffer.buffered.start(0)
          if (start < evictBefore - 4) {
            this.enqueueTrackOp(tb, { type: "remove", start, end: evictBefore })
          }
        }
      }
    }

    if (this.eofReached) {
      this.tryEndOfStream()
      return
    }

    if (bufferedAhead >= this.options.maxBufferLength) {
      this.fetchingPaused = true
      return
    }

    if (this.fetchingPaused && bufferedAhead >= this.options.minBufferLength) {
      return
    }

    this.fetchingPaused = false
    if (!this.isFetching) {
      void this.pumpNetworkBuffer()
    }
  }

  private async pumpNetworkBuffer(): Promise<void> {
    if (
      this.destroyed ||
      this.mode !== "mse" ||
      !this.moovReady ||
      this.isFetching ||
      this.eofReached ||
      this.fetchingPaused
    ) {
      return
    }

    const epoch = this.seekEpoch
    const file = this.mp4boxfile
    if (!file) return

    this.isFetching = true
    try {
      while (
        !this.destroyed &&
        epoch === this.seekEpoch &&
        this.mode === "mse" &&
        !this.eofReached &&
        !this.fetchingPaused
      ) {
        // Wait briefly if SourceBuffer queues have accumulated too many pending segments
        const pendingTotal = Array.from(this.trackBuffers.values()).reduce(
          (sum, tb) => sum + tb.queue.length,
          0
        )
        if (pendingTotal >= 8) {
          break
        }

        const currentTime = this.video.currentTime || 0
        const bufferedAhead = Math.max(0, this.getBufferedEndAt(currentTime) - currentTime)
        if (bufferedAhead >= this.options.maxBufferLength) {
          this.fetchingPaused = true
          break
        }

        if (this.totalFileSize > 0 && this.nextFetchOffset >= this.totalFileSize) {
          this.eofReached = true
          file.flush()
          this.tryEndOfStream()
          break
        }

        const start = this.nextFetchOffset
        const end =
          this.totalFileSize > 0
            ? Math.min(start + this.options.chunkSize - 1, this.totalFileSize - 1)
            : start + this.options.chunkSize - 1

        const chunk = await this.fetchRange(start, end, epoch)
        if (!chunk || this.destroyed || epoch !== this.seekEpoch) {
          break
        }

        const isLast = this.totalFileSize > 0 && chunk.end >= this.totalFileSize - 1
        const mp4buf = MP4BoxBuffer.fromArrayBuffer(chunk.buffer, chunk.start)
        const nextPos = file.appendBuffer(mp4buf, isLast)

        this.nextFetchOffset =
          Number.isFinite(nextPos) && nextPos > chunk.end + 1 ? nextPos : chunk.end + 1

        if (isLast || (this.totalFileSize > 0 && this.nextFetchOffset >= this.totalFileSize)) {
          this.eofReached = true
          file.flush()
          this.tryEndOfStream()
          break
        }
      }
    } finally {
      this.isFetching = false
    }
  }

  private handleSeeking(): void {
    if (this.destroyed || this.mode !== "mse" || !this.moovReady || !this.mp4boxfile) return

    const targetTime = this.video.currentTime || 0
    if (this.isTimeBuffered(targetTime)) {
      this.checkBufferWindow()
      return
    }

    // Out-of-buffer seek: cancel in-flight fetch and jump mp4box to nearest RAP keyframe
    this.seekEpoch++
    this.abortInFlight()
    this.isFetching = false
    this.eofReached = false
    this.endOfStreamCalled = false
    this.fetchingPaused = false

    for (const tb of this.trackBuffers.values()) {
      tb.queue = []
      if (this.mediaSource?.readyState === "open" && tb.sourceBuffer.updating) {
        try {
          tb.sourceBuffer.abort()
        } catch {
          // Ignore abort errors
        }
      }
    }

    try {
      const seekResult = this.mp4boxfile.seek(targetTime, true)
      this.nextFetchOffset = Math.max(0, seekResult.offset || 0)
      void this.pumpNetworkBuffer()
    } catch (err) {
      console.warn("[BiliPlayer][MSE] Seek error:", err)
    }
  }

  private async fetchRange(
    start: number,
    end: number,
    epoch: number
  ): Promise<{ buffer: ArrayBuffer; start: number; end: number } | null> {
    this.abortInFlight()
    const controller = new AbortController()
    this.abortController = controller

    try {
      const headers: Record<string, string> = {
        ...(this.options.fetchHeaders ?? {}),
        Range: `bytes=${start}-${end}`
      }

      const res = await fetch(this.url, {
        method: "GET",
        headers,
        credentials: this.options.credentials,
        signal: controller.signal
      })

      if (this.destroyed || epoch !== this.seekEpoch) return null

      if (res.status === 200) {
        // Server ignored Range header; fall back to native <video> for efficiency
        if (!this.moovReady) {
          this.fallbackToNative("range-not-supported")
        }
        return null
      }

      if (res.status === 416) {
        this.eofReached = true
        this.mp4boxfile?.flush()
        this.tryEndOfStream()
        return null
      }

      if (!res.ok) {
        if (!this.moovReady) {
          this.fallbackToNative(`http-${res.status}`)
        } else {
          this.callbacks.onError?.("MSE_NETWORK_ERROR", `HTTP ${res.status}`)
        }
        return null
      }

      const parsedRange = parseContentRange(res.headers.get("Content-Range"))
      const buffer = await res.arrayBuffer()
      if (this.destroyed || epoch !== this.seekEpoch) return null

      const actualStart = parsedRange?.start ?? start
      const actualEnd = parsedRange?.end ?? actualStart + buffer.byteLength - 1
      if (parsedRange && parsedRange.total > 0) {
        this.totalFileSize = parsedRange.total
      }

      this.totalBytesLoaded += buffer.byteLength
      return { buffer, start: actualStart, end: actualEnd }
    } catch (err) {
      if (controller.signal.aborted || this.destroyed || epoch !== this.seekEpoch) {
        return null
      }
      if (!this.moovReady) {
        this.fallbackToNative("fetch-failed", err)
      } else {
        this.callbacks.onError?.("MSE_NETWORK_ERROR", "网络分片加载失败", err)
      }
      return null
    } finally {
      if (this.abortController === controller) {
        this.abortController = null
      }
    }
  }

  private abortInFlight(): void {
    if (this.abortController) {
      try {
        this.abortController.abort()
      } catch {
        // Ignore
      }
      this.abortController = null
    }
  }

  private emitStats(): void {
    if (this.destroyed) return
    this.callbacks.onStats?.(this.getStats())
  }
}
