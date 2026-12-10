import { DanmakuEngine } from "../core/DanmakuEngine"
import { MseMp4Loader } from "../core/MseMp4Loader"
import {
  DEFAULT_DANMAKU_COLORS,
  DEFAULT_DANMAKU_COMPOSE,
  DEFAULT_DANMAKU_CONFIG,
  DEFAULT_DANMAKU_FONT_SIZES,
  type AspectRatio,
  type BiliPlayerEventMap,
  type BiliPlayerOptions,
  type DanmakuBlockType,
  type DanmakuComposeStyle,
  type DanmakuFontSizeOption,
  type DanmakuItem,
  type DanmakuMode,
  type DanmakuOptions,
  type DanmakuRenderConfig,
  type MseOptions,
  type PlayerStats,
  type QualityOption
} from "../types"
import { TypedEventEmitter } from "../utils/events"
import {
  clamp,
  createId,
  escapeHtml,
  formatBytes,
  formatTime,
  isEditableElement,
  readStorage,
  writeStorage
} from "../utils/format"
import { ICONS } from "./icons"

const PKG_VERSION = "0.1.0"
const HOVER_CLOSE_DELAY_MS = 140
const HOVER_CLICK_GRACE_MS = 400
const LONG_PRESS_DELAY_MS = 380

interface PopoverController {
  wrap: HTMLElement
  close: () => void
}

interface DanmakuBarRefs {
  toggleBtn: HTMLButtonElement
  inputWrap: HTMLElement
  inputEl: HTMLInputElement | null
  guestEl: HTMLElement | null
  sendBtn: HTMLButtonElement
  settingsPop: HTMLElement
  stylePop: HTMLElement
  sync: () => void
}

const BLOCK_TYPE_ITEMS: Array<{ key: DanmakuBlockType; label: string }> = [
  { key: "scroll", label: "滚动" },
  { key: "top", label: "顶部" },
  { key: "bottom", label: "底部" },
  { key: "color", label: "彩色" }
]

const AREA_OPTIONS = [
  { label: "1/4屏", value: 0.25 },
  { label: "半屏", value: 0.5 },
  { label: "3/4屏", value: 0.75 },
  { label: "全屏", value: 1 }
]

const SPEED_OPTIONS = [
  { label: "极慢", value: 50 },
  { label: "慢速", value: 75 },
  { label: "标准", value: 100 },
  { label: "快速", value: 150 },
  { label: "极快", value: 200 }
]

const MODE_OPTIONS: Array<{ label: string; value: DanmakuMode }> = [
  { label: "滚动", value: "scroll" },
  { label: "顶部", value: "top" },
  { label: "底部", value: "bottom" }
]

const ASPECT_OPTIONS: Array<{ label: string; value: AspectRatio }> = [
  { label: "默认", value: "auto" },
  { label: "16:9", value: "16:9" },
  { label: "4:3", value: "4:3" },
  { label: "铺满", value: "cover" }
]

export class BiliPlayer extends TypedEventEmitter<BiliPlayerEventMap> {
  private host: HTMLElement
  private root: HTMLDivElement
  private stage: HTMLDivElement
  private video: HTMLVideoElement
  private clickLayer: HTMLDivElement
  private stateBadgeBtn: HTMLButtonElement
  private speedPill: HTMLDivElement
  private osdEl: HTMLDivElement
  private statsPanel: HTMLDivElement
  private statsGrid: HTMLDivElement
  private contextMenu: HTMLDivElement
  private endedNextBtn: HTMLButtonElement
  private errorMsgEl: HTMLDivElement
  private errorFallbackBtn: HTMLButtonElement

  private miniProgressBar: HTMLDivElement
  private ctrlWrap: HTMLDivElement
  private progressHit: HTMLDivElement
  private progressBuffered: HTMLDivElement
  private progressPlayed: HTMLDivElement
  private progressThumb: HTMLDivElement
  private progressTooltip: HTMLDivElement

  private playBtn: HTMLButtonElement
  private nextBtn: HTMLButtonElement
  private timeCurrentEl: HTMLSpanElement
  private timeDurationEl: HTMLSpanElement
  private fsDanmuSlot: HTMLDivElement
  private qualityWrap: HTMLDivElement
  private qualityBtn: HTMLButtonElement
  private qualityMenu: HTMLDivElement
  private rateBtn: HTMLButtonElement
  private rateMenu: HTMLDivElement
  private volumeBtn: HTMLButtonElement
  private volumeNumEl: HTMLDivElement
  private volumeHit: HTMLDivElement
  private volumeFill: HTMLDivElement
  private volumeThumb: HTMLDivElement
  private settingsPop: HTMLDivElement
  private pipBtn: HTMLButtonElement
  private widescreenBtn: HTMLButtonElement
  private webFullBtn: HTMLButtonElement
  private fullscreenBtn: HTMLButtonElement

  private sendingBar: HTMLDivElement
  private onlineCountEl: HTMLElement
  private totalCountEl: HTMLElement

  private danmuBars: DanmakuBarRefs[] = []
  private popovers: PopoverController[] = []
  private cleanups: Array<() => void> = []

  private mseLoader: MseMp4Loader | null = null
  private danmakuEngine: DanmakuEngine | null = null
  private containerResizeObserver: ResizeObserver | null = null

  private options: BiliPlayerOptions
  private mseConfig: MseOptions
  private danmakuOpts: Required<
    Pick<
      DanmakuOptions,
      "mode" | "showSendingBar" | "showFullscreenBar" | "canSend" | "placeholder" | "renderOnSend"
    >
  > & {
    fontSizes: DanmakuFontSizeOption[]
    colors: string[]
  }

  private currentSrc = ""
  private qualities: QualityOption[] = []
  private currentQualityIndex = 0
  private playbackRates: number[]
  private storagePrefix: string
  private rememberSettings: boolean

  private danmakuConfig: DanmakuRenderConfig
  private danmakuCompose: DanmakuComposeStyle
  private onlineCount = 0
  private totalCount = 0
  private canSend = true

  private isDraggingProgress = false
  private isDraggingVolume = false
  private isWidescreen = false
  private isWebFullscreen = false
  private isFullscreen = false
  private isMirrored = false
  private isAutoNext = false
  private hasNext = false
  private aspectRatio: AspectRatio = "auto"
  private statsVisible = false
  private lastVolumeBeforeMute = 0.8

  private autoHideTimer: ReturnType<typeof setTimeout> | null = null
  private osdTimer: ReturnType<typeof setTimeout> | null = null
  private statsTimer: ReturnType<typeof setInterval> | null = null
  private clickTimer: ReturnType<typeof setTimeout> | null = null
  private longPressTimer: ReturnType<typeof setTimeout> | null = null
  private longPressActive = false
  private rateBeforeLongPress = 1
  private isPointerOverControls = false
  private isInputFocused = false
  private destroyed = false

  constructor(options: BiliPlayerOptions) {
    super()

    const host =
      typeof options.container === "string"
        ? document.querySelector<HTMLElement>(options.container)
        : options.container

    if (!host) {
      throw new Error("[BiliPlayer] Container element not found.")
    }

    this.host = host
    this.options = options
    this.storagePrefix = options.storageKeyPrefix ?? "bp_"
    this.rememberSettings = options.rememberSettings !== false
    this.playbackRates =
      options.playbackRates && options.playbackRates.length > 0
        ? options.playbackRates
        : [2, 1.5, 1.25, 1, 0.75, 0.5]
    this.qualities = options.qualities ? [...options.qualities] : []
    this.hasNext = Boolean(options.hasNext)
    this.isAutoNext = Boolean(options.autoNext)

    // Normalize MSE options
    if (options.mse === false) {
      this.mseConfig = { enabled: false }
    } else if (options.mse === true || options.mse === undefined) {
      this.mseConfig = {
        enabled: true,
        chunkSize: 512 * 1024,
        maxBufferLength: 30,
        minBufferLength: 10,
        backBufferLength: 30
      }
    } else {
      this.mseConfig = {
        enabled: options.mse.enabled !== false,
        chunkSize: options.mse.chunkSize ?? 512 * 1024,
        maxBufferLength: options.mse.maxBufferLength ?? 30,
        minBufferLength: options.mse.minBufferLength ?? 10,
        backBufferLength: options.mse.backBufferLength ?? 30,
        fetchHeaders: options.mse.fetchHeaders,
        credentials: options.mse.credentials
      }
    }

    // Normalize Danmaku options
    const dmOpt: DanmakuOptions =
      options.danmaku === false
        ? { mode: "none", showSendingBar: false, showFullscreenBar: false }
        : options.danmaku === true || options.danmaku === undefined
          ? {}
          : options.danmaku

    this.danmakuOpts = {
      mode: dmOpt.mode ?? "builtin",
      showSendingBar: dmOpt.showSendingBar !== false && dmOpt.mode !== "none",
      showFullscreenBar: dmOpt.showFullscreenBar !== false && dmOpt.mode !== "none",
      canSend: dmOpt.canSend !== false,
      placeholder: dmOpt.placeholder ?? "发个友善的弹幕见证当下",
      renderOnSend: dmOpt.renderOnSend !== false,
      fontSizes: dmOpt.fontSizes?.length ? dmOpt.fontSizes : DEFAULT_DANMAKU_FONT_SIZES,
      colors: dmOpt.colors?.length ? dmOpt.colors : DEFAULT_DANMAKU_COLORS
    }

    this.canSend = this.danmakuOpts.canSend
    this.onlineCount = dmOpt.onlineCount ?? 0
    this.totalCount = dmOpt.totalCount ?? dmOpt.items?.length ?? 0

    this.danmakuConfig = {
      ...DEFAULT_DANMAKU_CONFIG,
      enabled: dmOpt.enabled !== false,
      ...(dmOpt.config ?? {}),
      blockTypes: [...(dmOpt.config?.blockTypes ?? DEFAULT_DANMAKU_CONFIG.blockTypes)],
      shieldWords: [...(dmOpt.config?.shieldWords ?? DEFAULT_DANMAKU_CONFIG.shieldWords)]
    }

    this.danmakuCompose = {
      ...DEFAULT_DANMAKU_COMPOSE,
      fontSize:
        dmOpt.compose?.fontSize ??
        this.danmakuOpts.fontSizes[this.danmakuOpts.fontSizes.length - 1]?.value ??
        25,
      mode: dmOpt.compose?.mode ?? DEFAULT_DANMAKU_COMPOSE.mode,
      color: dmOpt.compose?.color ?? DEFAULT_DANMAKU_COMPOSE.color
    }

    // Build DOM skeleton
    this.root = document.createElement("div")
    this.root.className = "bp-root bp-is-paused"
    this.root.tabIndex = 0
    if (options.themeColor) {
      this.root.style.setProperty("--bp-theme", options.themeColor)
    }

    this.stage = document.createElement("div")
    this.stage.className = "bp-stage"

    this.video = document.createElement("video")
    this.video.className = "bp-video"
    this.video.playsInline = true
    this.video.setAttribute("playsinline", "")
    this.video.setAttribute("webkit-playsinline", "")
    this.video.preload = "metadata"
    if (options.poster) this.video.poster = options.poster
    this.video.loop = Boolean(options.loop)

    // Restore persisted volume/muted
    const savedVol = this.rememberSettings ? readStorage<number>(this.sKey("volume"), 0.8) : 0.8
    const savedMuted = this.rememberSettings
      ? readStorage<boolean>(this.sKey("muted"), false)
      : false
    const initialVol = clamp(options.volume ?? savedVol, 0, 1)
    this.lastVolumeBeforeMute = initialVol > 0 ? initialVol : 0.8
    this.video.volume = initialVol
    this.video.muted = options.muted ?? savedMuted

    const initialRate = options.playbackRate ?? 1
    this.video.playbackRate = initialRate

    this.stage.appendChild(this.video)

    // Built-in Canvas Danmaku Engine
    if (this.danmakuOpts.mode === "builtin") {
      this.danmakuEngine = new DanmakuEngine(this.stage, this.video, this.danmakuConfig)
      if (dmOpt.items && dmOpt.items.length > 0) {
        this.danmakuEngine.setItems(dmOpt.items)
      }
    }

    // Stage interactive click/gesture layer
    this.clickLayer = document.createElement("div")
    this.clickLayer.className = "bp-click-layer"
    this.stage.appendChild(this.clickLayer)

    // Paused bottom-right Bilibili badge
    this.stateBadgeBtn = document.createElement("button")
    this.stateBadgeBtn.type = "button"
    this.stateBadgeBtn.className = "bp-state-badge"
    this.stateBadgeBtn.setAttribute("aria-label", "播放")
    this.stateBadgeBtn.innerHTML = ICONS.statePlayBadge
    this.stage.appendChild(this.stateBadgeBtn)

    // Loading spinner
    const loadingEl = document.createElement("div")
    loadingEl.className = "bp-loading"
    loadingEl.innerHTML = `<div class="bp-spinner"></div><div class="bp-loading-text">正在缓冲...</div>`
    this.stage.appendChild(loadingEl)

    // Long-press 2x pill
    this.speedPill = document.createElement("div")
    this.speedPill.className = "bp-speed-pill"
    this.speedPill.innerHTML = `<span class="bp-speed-arrows">▸▸</span><span>倍速播放中</span>`
    this.stage.appendChild(this.speedPill)

    // OSD Toast
    this.osdEl = document.createElement("div")
    this.osdEl.className = "bp-osd"
    this.stage.appendChild(this.osdEl)

    // Ended overlay
    const endedOverlay = document.createElement("div")
    endedOverlay.className = "bp-ended-overlay"
    const endedTitle = document.createElement("div")
    endedTitle.textContent = "播放完毕"
    const endedActions = document.createElement("div")
    endedActions.className = "bp-overlay-actions"
    const replayBtn = document.createElement("button")
    replayBtn.type = "button"
    replayBtn.className = "bp-overlay-btn"
    replayBtn.innerHTML = `${ICONS.replay}<span>重播</span>`
    replayBtn.addEventListener("click", () => {
      this.seek(0)
      void this.play()
    })
    this.endedNextBtn = document.createElement("button")
    this.endedNextBtn.type = "button"
    this.endedNextBtn.className = "bp-overlay-btn bp-secondary"
    this.endedNextBtn.textContent = "播放下一个"
    this.endedNextBtn.style.display = this.hasNext ? "" : "none"
    this.endedNextBtn.addEventListener("click", () => this.emit("next"))
    endedActions.append(replayBtn, this.endedNextBtn)
    endedOverlay.append(endedTitle, endedActions)
    this.stage.appendChild(endedOverlay)

    // Error overlay
    const errorOverlay = document.createElement("div")
    errorOverlay.className = "bp-error-overlay"
    this.errorMsgEl = document.createElement("div")
    this.errorMsgEl.textContent = "视频加载失败"
    const errActions = document.createElement("div")
    errActions.className = "bp-overlay-actions"
    const retryBtn = document.createElement("button")
    retryBtn.type = "button"
    retryBtn.className = "bp-overlay-btn"
    retryBtn.textContent = "点击重试"
    retryBtn.addEventListener("click", () => {
      if (this.currentSrc) {
        this.loadSource(this.currentSrc, { autoplay: true })
      }
    })
    this.errorFallbackBtn = document.createElement("button")
    this.errorFallbackBtn.type = "button"
    this.errorFallbackBtn.className = "bp-overlay-btn bp-secondary"
    this.errorFallbackBtn.textContent = "切换原生播放"
    this.errorFallbackBtn.addEventListener("click", () => {
      this.setMseEnabled(false)
    })
    errActions.append(retryBtn, this.errorFallbackBtn)
    errorOverlay.append(this.errorMsgEl, errActions)
    this.stage.appendChild(errorOverlay)

    // Geek video stats panel
    this.statsPanel = document.createElement("div")
    this.statsPanel.className = "bp-stats-panel"
    const statsHeader = document.createElement("div")
    statsHeader.className = "bp-stats-header"
    const statsTitle = document.createElement("span")
    statsTitle.textContent = "视频统计信息"
    const statsClose = document.createElement("button")
    statsClose.type = "button"
    statsClose.className = "bp-stats-close"
    statsClose.setAttribute("aria-label", "关闭统计信息")
    statsClose.innerHTML = ICONS.close
    statsClose.addEventListener("click", () => this.toggleStats(false))
    statsHeader.append(statsTitle, statsClose)
    this.statsGrid = document.createElement("div")
    this.statsGrid.className = "bp-stats-grid"
    this.statsPanel.append(statsHeader, this.statsGrid)
    this.stage.appendChild(this.statsPanel)

    // Right-click context menu
    this.contextMenu = document.createElement("div")
    this.contextMenu.className = "bp-context-menu"
    this.stage.appendChild(this.contextMenu)

    // Mini bottom progress bar
    const miniProgress = document.createElement("div")
    miniProgress.className = "bp-mini-progress"
    this.miniProgressBar = document.createElement("div")
    this.miniProgressBar.className = "bp-mini-progress-bar"
    miniProgress.appendChild(this.miniProgressBar)
    this.stage.appendChild(miniProgress)

    // Bottom Controls Overlay
    this.ctrlWrap = document.createElement("div")
    this.ctrlWrap.className = "bp-ctrl-wrap"

    // Progress Bar
    const progressWrap = document.createElement("div")
    progressWrap.className = "bp-progress-wrap"
    this.progressHit = document.createElement("div")
    this.progressHit.className = "bp-progress-hit"
    const progressTrack = document.createElement("div")
    progressTrack.className = "bp-progress-track"
    this.progressBuffered = document.createElement("div")
    this.progressBuffered.className = "bp-progress-buffered"
    this.progressPlayed = document.createElement("div")
    this.progressPlayed.className = "bp-progress-played"
    this.progressThumb = document.createElement("div")
    this.progressThumb.className = "bp-progress-thumb"
    this.progressTooltip = document.createElement("div")
    this.progressTooltip.className = "bp-progress-tooltip"
    progressTrack.append(this.progressBuffered, this.progressPlayed, this.progressThumb)
    this.progressHit.append(progressTrack, this.progressTooltip)
    progressWrap.appendChild(this.progressHit)

    // Controls Row
    const ctrlRow = document.createElement("div")
    ctrlRow.className = "bp-ctrl-row"

    const ctrlLeft = document.createElement("div")
    ctrlLeft.className = "bp-ctrl-left"

    this.playBtn = this.createIconBtn("播放", ICONS.play)
    this.nextBtn = this.createIconBtn("下一个视频", ICONS.next)
    this.nextBtn.style.display = this.hasNext ? "" : "none"

    const timeDisplay = document.createElement("div")
    timeDisplay.className = "bp-time-display"
    this.timeCurrentEl = document.createElement("span")
    this.timeCurrentEl.textContent = "00:00"
    const timeSep = document.createElement("span")
    timeSep.className = "bp-time-sep"
    timeSep.textContent = "/"
    this.timeDurationEl = document.createElement("span")
    this.timeDurationEl.textContent = "00:00"
    timeDisplay.append(this.timeCurrentEl, timeSep, this.timeDurationEl)
    ctrlLeft.append(this.playBtn, this.nextBtn, timeDisplay)

    // Fullscreen inline danmaku slot (center)
    this.fsDanmuSlot = document.createElement("div")
    this.fsDanmuSlot.className = `bp-fs-danmu-slot${this.danmakuOpts.showFullscreenBar ? " bp-enabled" : ""}`
    if (this.danmakuOpts.mode !== "none") {
      const fsBar = this.buildDanmakuControls(true)
      this.fsDanmuSlot.append(...fsBar.elements)
      this.danmuBars.push(fsBar.refs)
    }

    // Right controls
    const ctrlRight = document.createElement("div")
    ctrlRight.className = "bp-ctrl-right"

    // Quality menu
    this.qualityWrap = document.createElement("div")
    this.qualityWrap.className = "bp-pop-wrap"
    this.qualityBtn = document.createElement("button")
    this.qualityBtn.type = "button"
    this.qualityBtn.className = "bp-ctrl-btn bp-ctrl-btn-text"
    this.qualityMenu = document.createElement("div")
    this.qualityMenu.className = "bp-popover bp-menu-list"
    this.qualityWrap.append(this.qualityBtn, this.qualityMenu)
    this.bindPopover(this.qualityWrap, this.qualityBtn)
    this.renderQualityMenu()

    // Playback rate menu
    const rateWrap = document.createElement("div")
    rateWrap.className = "bp-pop-wrap"
    this.rateBtn = document.createElement("button")
    this.rateBtn.type = "button"
    this.rateBtn.className = "bp-ctrl-btn bp-ctrl-btn-text"
    this.rateBtn.textContent = initialRate === 1 ? "倍速" : `${initialRate}x`
    this.rateMenu = document.createElement("div")
    this.rateMenu.className = "bp-popover bp-menu-list"
    rateWrap.append(this.rateBtn, this.rateMenu)
    this.bindPopover(rateWrap, this.rateBtn)
    this.renderRateMenu()

    // Volume popover
    const volumeWrap = document.createElement("div")
    volumeWrap.className = "bp-pop-wrap"
    this.volumeBtn = this.createIconBtn("静音", ICONS.volumeHigh)
    const volumePop = document.createElement("div")
    volumePop.className = "bp-popover bp-volume-pop"
    this.volumeNumEl = document.createElement("div")
    this.volumeNumEl.className = "bp-volume-num"
    this.volumeHit = document.createElement("div")
    this.volumeHit.className = "bp-volume-hit"
    const volumeTrack = document.createElement("div")
    volumeTrack.className = "bp-volume-track"
    this.volumeFill = document.createElement("div")
    this.volumeFill.className = "bp-volume-fill"
    this.volumeThumb = document.createElement("div")
    this.volumeThumb.className = "bp-volume-thumb"
    volumeTrack.append(this.volumeFill, this.volumeThumb)
    this.volumeHit.appendChild(volumeTrack)
    volumePop.append(this.volumeNumEl, this.volumeHit)
    volumeWrap.append(this.volumeBtn, volumePop)
    this.bindPopover(volumeWrap, this.volumeBtn, { toggleOnClick: false })

    // Settings popover
    const settingsWrap = document.createElement("div")
    settingsWrap.className = "bp-pop-wrap"
    const settingsBtn = this.createIconBtn("更多设置", ICONS.settings)
    this.settingsPop = document.createElement("div")
    this.settingsPop.className = "bp-popover bp-pop-align-right bp-settings-pop"
    settingsWrap.append(settingsBtn, this.settingsPop)
    this.bindPopover(settingsWrap, settingsBtn)
    this.renderSettingsPopover()

    // PiP / Widescreen / WebFullscreen / Fullscreen
    this.pipBtn = this.createIconBtn("画中画", ICONS.pip, "bp-ctrl-btn-pip")
    const pipSupported =
      typeof document !== "undefined" &&
      Boolean(document.pictureInPictureEnabled) &&
      typeof this.video.requestPictureInPicture === "function"
    if (!pipSupported || options.showPip === false) {
      this.pipBtn.style.display = "none"
    }

    this.widescreenBtn = this.createIconBtn("宽屏模式", ICONS.widescreen, "bp-ctrl-btn-widescreen")
    if (options.showWidescreen === false) {
      this.widescreenBtn.style.display = "none"
    }

    this.webFullBtn = this.createIconBtn("网页全屏 (W)", ICONS.webFullscreen)
    if (options.showWebFullscreen === false) {
      this.webFullBtn.style.display = "none"
    }

    this.fullscreenBtn = this.createIconBtn("进入全屏 (F)", ICONS.fullscreen)

    ctrlRight.append(
      this.qualityWrap,
      rateWrap,
      volumeWrap,
      settingsWrap,
      this.pipBtn,
      this.widescreenBtn,
      this.webFullBtn,
      this.fullscreenBtn
    )

    ctrlRow.append(ctrlLeft, this.fsDanmuSlot, ctrlRight)
    this.ctrlWrap.append(progressWrap, ctrlRow)
    this.stage.appendChild(this.ctrlWrap)

    // Bottom 46px Bilibili Sending Bar
    this.sendingBar = document.createElement("div")
    this.sendingBar.className = `bp-sending-bar${this.danmakuOpts.showSendingBar ? "" : " bp-hidden"}`

    const infoEl = document.createElement("div")
    infoEl.className = "bp-sending-info"
    this.onlineCountEl = document.createElement("strong")
    this.onlineCountEl.textContent = String(this.onlineCount)
    this.totalCountEl = document.createElement("strong")
    this.totalCountEl.textContent = String(this.totalCount)
    infoEl.append(
      this.onlineCountEl,
      document.createTextNode(" 人正在看，已装填 "),
      this.totalCountEl,
      document.createTextNode(" 条弹幕")
    )

    const sendingControls = document.createElement("div")
    sendingControls.className = "bp-sending-controls"
    if (this.danmakuOpts.mode !== "none") {
      const mainBar = this.buildDanmakuControls(false)
      sendingControls.append(...mainBar.elements)
      this.danmuBars.push(mainBar.refs)
    }

    this.sendingBar.append(infoEl, sendingControls)

    this.root.append(this.stage, this.sendingBar)
    this.host.innerHTML = ""
    this.host.appendChild(this.root)

    // Bind all interactions
    this.bindVideoEvents()
    this.bindControlEvents()
    this.bindStageGestures()
    this.bindKeyboardAndGlobalEvents()
    this.bindResizeCompactObserver()
    this.syncVolumeUI()
    this.renderContextMenu()

    // Determine initial media source
    let initialSrc = options.src || ""
    if (!initialSrc && this.qualities.length > 0) {
      const defIdx = Math.max(
        0,
        this.qualities.findIndex((q) => q.default)
      )
      this.currentQualityIndex = defIdx
      initialSrc = this.qualities[defIdx].src
      this.renderQualityMenu()
    }

    if (initialSrc) {
      this.loadSource(initialSrc, { autoplay: Boolean(options.autoplay) })
    }
  }

  // ==================== Public Playback API ====================

  async play(): Promise<void> {
    if (this.destroyed) return
    try {
      await this.video.play()
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        // Autoplay blocked by browser policy; remain cleanly paused
        return
      }
      console.warn("[BiliPlayer] play() failed:", err)
    }
  }

  pause(): void {
    if (this.destroyed) return
    this.video.pause()
  }

  togglePlay(): void {
    if (this.video.paused || this.video.ended) {
      if (this.video.ended) {
        this.video.currentTime = 0
      }
      void this.play()
    } else {
      this.pause()
    }
  }

  seek(seconds: number): void {
    if (this.destroyed) return
    const dur = Number.isFinite(this.video.duration) ? this.video.duration : 0
    const next = dur > 0 ? clamp(seconds, 0, dur) : Math.max(0, seconds)
    this.video.currentTime = next
    this.danmakuEngine?.seek(next * 1000)
    this.updateProgressUI()
  }

  setSrc(src: string, opts?: { autoplay?: boolean; resumeTime?: number; poster?: string }): void {
    if (this.destroyed) return
    if (opts?.poster !== undefined) {
      this.video.poster = opts.poster
    }
    this.loadSource(src, opts)
  }

  setPoster(poster: string): void {
    if (this.destroyed) return
    this.video.poster = poster
  }

  setQualities(qualities: QualityOption[], activeIndex = 0): void {
    this.qualities = [...qualities]
    this.currentQualityIndex = clamp(activeIndex, 0, Math.max(0, qualities.length - 1))
    this.renderQualityMenu()
  }

  setVolume(volume: number, showToast = false): void {
    const v = clamp(volume, 0, 1)
    this.video.volume = v
    this.video.muted = v === 0
    if (v > 0) this.lastVolumeBeforeMute = v
    if (this.rememberSettings) {
      writeStorage(this.sKey("volume"), v)
      writeStorage(this.sKey("muted"), this.video.muted)
    }
    this.syncVolumeUI()
    if (showToast) {
      this.showOsd(this.video.muted ? "已静音" : `音量 ${Math.round(v * 100)}%`)
    }
  }

  setMuted(muted: boolean, showToast = false): void {
    this.video.muted = muted
    if (!muted && this.video.volume === 0) {
      this.video.volume = this.lastVolumeBeforeMute || 0.8
    }
    if (this.rememberSettings) {
      writeStorage(this.sKey("muted"), this.video.muted)
    }
    this.syncVolumeUI()
    if (showToast) {
      this.showOsd(muted ? "已静音" : `音量 ${Math.round(this.video.volume * 100)}%`)
    }
  }

  toggleMute(showToast = false): void {
    this.setMuted(!this.video.muted, showToast)
  }

  setPlaybackRate(rate: number, showToast = false): void {
    const next = clamp(rate, 0.25, 4)
    this.video.playbackRate = next
    this.rateBtn.textContent = next === 1 ? "倍速" : `${next}x`
    this.renderRateMenu()
    this.emit("ratechange", { playbackRate: next })
    if (showToast) {
      this.showOsd(`倍速 ${next}x`)
    }
  }

  setLoop(loop: boolean): void {
    this.video.loop = loop
    this.renderSettingsPopover()
    this.renderContextMenu()
    this.emit("loopchange", { loop })
    this.showOsd(loop ? "已开启洗脑循环" : "已关闭洗脑循环")
  }

  setAutoNext(autoNext: boolean): void {
    this.isAutoNext = autoNext
    this.renderSettingsPopover()
    this.emit("autonextchange", { autoNext })
  }

  setHasNext(hasNext: boolean): void {
    this.hasNext = hasNext
    this.nextBtn.style.display = hasNext ? "" : "none"
    this.endedNextBtn.style.display = hasNext ? "" : "none"
  }

  setMirror(mirror: boolean): void {
    this.isMirrored = mirror
    this.video.classList.toggle("bp-is-mirrored", mirror)
    this.renderSettingsPopover()
    this.renderContextMenu()
    this.emit("mirrorchange", { mirror })
    this.showOsd(mirror ? "已开启画面镜像" : "已关闭画面镜像")
  }

  setAspectRatio(ratio: AspectRatio): void {
    this.aspectRatio = ratio
    this.video.classList.remove("bp-aspect-16-9", "bp-aspect-4-3", "bp-aspect-cover")
    if (ratio === "16:9") this.video.classList.add("bp-aspect-16-9")
    else if (ratio === "4:3") this.video.classList.add("bp-aspect-4-3")
    else if (ratio === "cover") this.video.classList.add("bp-aspect-cover")
    this.renderSettingsPopover()
  }

  setWidescreen(widescreen: boolean): void {
    if (this.isWidescreen === widescreen) return
    this.isWidescreen = widescreen
    this.root.classList.toggle("bp-is-widescreen", widescreen)
    this.widescreenBtn.innerHTML = widescreen ? ICONS.widescreenExit : ICONS.widescreen
    this.widescreenBtn.setAttribute("aria-label", widescreen ? "退出宽屏" : "宽屏模式")
    this.widescreenBtn.classList.toggle("bp-active", widescreen)
    this.emit("widescreenchange", { widescreen })
    this.danmakuEngine?.resize()
  }

  setWebFullscreen(webFullscreen: boolean): void {
    if (this.isWebFullscreen === webFullscreen) return
    if (webFullscreen && this.isFullscreen) {
      void this.exitFullscreen()
    }
    this.isWebFullscreen = webFullscreen
    this.root.classList.toggle("bp-is-webfull", webFullscreen)
    this.webFullBtn.innerHTML = webFullscreen ? ICONS.webFullscreenExit : ICONS.webFullscreen
    this.webFullBtn.setAttribute("aria-label", webFullscreen ? "退出网页全屏 (W)" : "网页全屏 (W)")
    this.webFullBtn.classList.toggle("bp-active", webFullscreen)
    document.body.style.overflow = webFullscreen ? "hidden" : ""
    this.emit("webfullscreenchange", { webFullscreen })
    this.danmakuEngine?.resize()
  }

  async toggleFullscreen(): Promise<void> {
    if (this.isFullscreen) {
      await this.exitFullscreen()
      return
    }
    if (this.isWebFullscreen) {
      this.setWebFullscreen(false)
    }
    try {
      if (this.root.requestFullscreen) {
        await this.root.requestFullscreen()
      } else {
        const webkitVideo = this.video as HTMLVideoElement & {
          webkitEnterFullscreen?: () => void
        }
        if (typeof webkitVideo.webkitEnterFullscreen === "function") {
          webkitVideo.webkitEnterFullscreen()
        } else {
          this.setWebFullscreen(true)
        }
      }
    } catch {
      this.setWebFullscreen(true)
    }
  }

  async exitFullscreen(): Promise<void> {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen()
      } catch {
        // Ignore
      }
    }
  }

  async togglePip(): Promise<void> {
    try {
      if (document.pictureInPictureElement === this.video) {
        await document.exitPictureInPicture()
      } else if (typeof this.video.requestPictureInPicture === "function") {
        await this.video.requestPictureInPicture()
      }
    } catch (err) {
      console.warn("[BiliPlayer] PiP toggle failed:", err)
    }
  }

  setMseEnabled(enabled: boolean): void {
    const resumeTime = this.video.currentTime || 0
    const wasPlaying = !this.video.paused
    this.mseConfig.enabled = enabled
    this.renderSettingsPopover()
    this.renderContextMenu()
    if (this.currentSrc) {
      this.loadSource(this.currentSrc, { autoplay: wasPlaying, resumeTime })
      this.showOsd(enabled ? "已切换至 MSE 分片模式" : "已切换至原生播放模式")
    }
  }

  toggleStats(show?: boolean): void {
    const next = show ?? !this.statsVisible
    this.statsVisible = next
    this.statsPanel.classList.toggle("bp-show", next)
    if (next) {
      this.renderStatsPanel()
      if (!this.statsTimer) {
        this.statsTimer = setInterval(() => this.renderStatsPanel(), 800)
      }
    } else if (this.statsTimer) {
      clearInterval(this.statsTimer)
      this.statsTimer = null
    }
    this.renderSettingsPopover()
    this.renderContextMenu()
  }

  // ==================== Public Danmaku API ====================

  setDanmaku(items: DanmakuItem[]): void {
    this.danmakuEngine?.setItems(items)
  }

  appendDanmaku(items: DanmakuItem[]): void {
    this.danmakuEngine?.appendItems(items)
  }

  sendDanmaku(item: DanmakuItem): void {
    this.danmakuEngine?.send(item)
  }

  clearDanmaku(): void {
    this.danmakuEngine?.clear()
  }

  setDanmakuEnabled(enabled: boolean, showToast = false): void {
    if (this.danmakuConfig.enabled === enabled) return
    this.danmakuConfig.enabled = enabled
    this.danmakuEngine?.setEnabled(enabled)
    this.syncAllDanmuBars()
    this.emit("danmaku:toggle", { enabled })
    this.emit("danmaku:config", this.getDanmakuConfig())
    if (showToast) {
      this.showOsd(enabled ? "弹幕已开启" : "弹幕已关闭")
    }
  }

  updateDanmakuConfig(partial: Partial<DanmakuRenderConfig>): void {
    this.danmakuConfig = {
      ...this.danmakuConfig,
      ...partial,
      blockTypes: partial.blockTypes ? [...partial.blockTypes] : this.danmakuConfig.blockTypes,
      shieldWords: partial.shieldWords ? [...partial.shieldWords] : this.danmakuConfig.shieldWords
    }
    this.danmakuEngine?.setConfig(this.danmakuConfig)
    this.syncAllDanmuBars()
    this.emit("danmaku:config", this.getDanmakuConfig())
  }

  getDanmakuConfig(): DanmakuRenderConfig {
    return {
      ...this.danmakuConfig,
      blockTypes: [...this.danmakuConfig.blockTypes],
      shieldWords: [...this.danmakuConfig.shieldWords]
    }
  }

  setDanmakuCounts(counts: { onlineCount?: number; totalCount?: number }): void {
    if (counts.onlineCount !== undefined) {
      this.onlineCount = Math.max(0, Math.floor(counts.onlineCount))
      this.onlineCountEl.textContent = String(this.onlineCount)
    }
    if (counts.totalCount !== undefined) {
      this.totalCount = Math.max(0, Math.floor(counts.totalCount))
      this.totalCountEl.textContent = String(this.totalCount)
    }
  }

  setCanSendDanmaku(canSend: boolean): void {
    if (this.canSend === canSend) return
    this.canSend = canSend
    this.syncAllDanmuBars()
  }

  // ==================== Inspection & Teardown ====================

  getVideoElement(): HTMLVideoElement {
    return this.video
  }

  getStageElement(): HTMLDivElement {
    return this.stage
  }

  getCurrentTime(): number {
    return this.video.currentTime || 0
  }

  getDuration(): number {
    return Number.isFinite(this.video.duration) ? this.video.duration : 0
  }

  isPaused(): boolean {
    return this.video.paused
  }

  getStats(): PlayerStats {
    if (this.mseLoader) {
      return this.mseLoader.getStats()
    }
    return {
      mode: "native",
      src: this.currentSrc,
      videoWidth: this.video.videoWidth || 0,
      videoHeight: this.video.videoHeight || 0,
      duration: this.getDuration(),
      currentTime: this.getCurrentTime(),
      bufferedAhead: 0,
      bufferedRanges: [],
      playbackRate: this.video.playbackRate || 1,
      codecs: [],
      totalBytesLoaded: 0,
      totalFileSize: 0,
      droppedFrames: 0,
      totalFrames: 0
    }
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true

    if (this.isWebFullscreen) {
      document.body.style.overflow = ""
    }

    if (this.autoHideTimer) clearTimeout(this.autoHideTimer)
    if (this.osdTimer) clearTimeout(this.osdTimer)
    if (this.statsTimer) clearInterval(this.statsTimer)
    if (this.clickTimer) clearTimeout(this.clickTimer)
    if (this.longPressTimer) clearTimeout(this.longPressTimer)

    this.mseLoader?.destroy()
    this.mseLoader = null
    this.danmakuEngine?.destroy()
    this.danmakuEngine = null
    this.containerResizeObserver?.disconnect()
    this.containerResizeObserver = null

    for (const fn of this.cleanups) {
      try {
        fn()
      } catch {
        // Ignore cleanup errors
      }
    }
    this.cleanups = []

    this.video.pause()
    this.video.removeAttribute("src")
    this.video.load()

    this.emit("destroy")
    this.clear()
    this.root.remove()
  }

  // ==================== Internal Source Loading ====================

  private loadSource(src: string, opts?: { autoplay?: boolean; resumeTime?: number }): void {
    this.currentSrc = src
    this.root.classList.remove("bp-has-error", "bp-is-ended")
    this.root.classList.add("bp-is-loading")

    this.mseLoader?.destroy()
    this.mseLoader = null

    this.video.pause()
    this.danmakuEngine?.seek((opts?.resumeTime ?? 0) * 1000)

    this.mseLoader = new MseMp4Loader(this.video, src, this.mseConfig, {
      onModeChange: (mode, reason) => {
        if (this.destroyed) return
        this.errorFallbackBtn.style.display = mode === "mse" ? "" : "none"
        this.renderSettingsPopover()
        this.renderContextMenu()
        this.emit("mse:mode", { mode, reason })
      },
      onStats: (stats) => {
        if (this.destroyed) return
        this.emit("mse:stats", stats)
        if (this.statsVisible) this.renderStatsPanel()
      },
      onError: (code, message, cause) => {
        if (this.destroyed) return
        this.emit("error", { code, message, cause })
      }
    })

    const resumeTime = opts?.resumeTime ?? 0
    if (resumeTime > 0) {
      const onLoaded = () => {
        this.video.removeEventListener("loadedmetadata", onLoaded)
        if (!this.destroyed && resumeTime < (this.video.duration || Infinity)) {
          this.video.currentTime = resumeTime
        }
      }
      this.video.addEventListener("loadedmetadata", onLoaded)
    }

    const onCanPlayReady = () => {
      this.video.removeEventListener("loadedmetadata", onCanPlayReady)
      if (this.destroyed) return
      this.emit("ready", {
        video: this.video,
        mode: this.mseLoader?.getMode() ?? "native"
      })
    }
    this.video.addEventListener("loadedmetadata", onCanPlayReady)

    this.mseLoader.start()
    if (opts?.autoplay) {
      void this.play()
    }
  }

  // ==================== Internal UI Builders ====================

  private createIconBtn(label: string, svg: string, extraClass = ""): HTMLButtonElement {
    const btn = document.createElement("button")
    btn.type = "button"
    btn.className = `bp-ctrl-btn${extraClass ? ` ${extraClass}` : ""}`
    btn.setAttribute("aria-label", label)
    btn.title = label
    btn.innerHTML = svg
    return btn
  }

  private bindPopover(
    wrap: HTMLElement,
    trigger: HTMLElement,
    opts: { toggleOnClick?: boolean } = {}
  ): void {
    const toggleOnClick = opts.toggleOnClick !== false
    let hoverOpen = false
    let pinnedOpen = false
    let openedByHoverAt = 0
    let closeTimer: ReturnType<typeof setTimeout> | null = null

    const syncClass = () => {
      wrap.classList.toggle("bp-pop-open", hoverOpen || pinnedOpen)
    }

    const close = () => {
      if (closeTimer) {
        clearTimeout(closeTimer)
        closeTimer = null
      }
      hoverOpen = false
      pinnedOpen = false
      syncClass()
    }

    const onPointerEnter = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return
      if (closeTimer) {
        clearTimeout(closeTimer)
        closeTimer = null
      }
      if (!hoverOpen && !pinnedOpen) {
        openedByHoverAt = Date.now()
      }
      this.closeAllPopoversExcept(wrap)
      hoverOpen = true
      syncClass()
    }

    const onPointerLeave = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return
      if (closeTimer) clearTimeout(closeTimer)
      closeTimer = setTimeout(() => {
        hoverOpen = false
        syncClass()
      }, HOVER_CLOSE_DELAY_MS)
    }

    const onTriggerClick = (e: MouseEvent) => {
      if (!toggleOnClick) return
      e.stopPropagation()
      const recentlyHovered = hoverOpen && Date.now() - openedByHoverAt < HOVER_CLICK_GRACE_MS
      if (recentlyHovered && !pinnedOpen) {
        pinnedOpen = true
        syncClass()
        return
      }
      const next = !pinnedOpen
      this.closeAllPopoversExcept(wrap)
      pinnedOpen = next
      if (!next) hoverOpen = false
      syncClass()
    }

    wrap.addEventListener("pointerenter", onPointerEnter)
    wrap.addEventListener("pointerleave", onPointerLeave)
    trigger.addEventListener("click", onTriggerClick)

    this.popovers.push({ wrap, close })
    this.cleanups.push(() => {
      if (closeTimer) clearTimeout(closeTimer)
      wrap.removeEventListener("pointerenter", onPointerEnter)
      wrap.removeEventListener("pointerleave", onPointerLeave)
      trigger.removeEventListener("click", onTriggerClick)
    })
  }

  private closeAllPopoversExcept(exceptWrap?: HTMLElement): void {
    for (const p of this.popovers) {
      if (p.wrap !== exceptWrap) p.close()
    }
  }

  private renderQualityMenu(): void {
    if (this.qualities.length === 0) {
      this.qualityWrap.style.display = "none"
      return
    }
    this.qualityWrap.style.display = ""
    const current = this.qualities[this.currentQualityIndex] ?? this.qualities[0]
    this.qualityBtn.textContent = current.label
    this.qualityMenu.innerHTML = ""
    this.qualities.forEach((q, idx) => {
      const btn = document.createElement("button")
      btn.type = "button"
      btn.className = `bp-menu-item${idx === this.currentQualityIndex ? " bp-selected" : ""}`
      btn.textContent = q.badge ? `${q.label} ${q.badge}` : q.label
      btn.addEventListener("click", () => {
        if (idx === this.currentQualityIndex) return
        const resumeTime = this.video.currentTime || 0
        const wasPlaying = !this.video.paused
        this.currentQualityIndex = idx
        this.renderQualityMenu()
        this.closeAllPopoversExcept()
        this.loadSource(q.src, { autoplay: wasPlaying, resumeTime })
        this.emit("qualitychange", { quality: q, index: idx })
        this.showOsd(`已切换至 ${q.label}`)
      })
      this.qualityMenu.appendChild(btn)
    })
  }

  private renderRateMenu(): void {
    this.rateMenu.innerHTML = ""
    const currentRate = this.video.playbackRate || 1
    for (const r of this.playbackRates) {
      const btn = document.createElement("button")
      btn.type = "button"
      btn.className = `bp-menu-item${Math.abs(currentRate - r) < 0.01 ? " bp-selected" : ""}`
      btn.textContent = `${r.toFixed(r % 1 === 0 ? 1 : (r * 10) % 1 === 0 ? 1 : 2)}x`
      btn.addEventListener("click", () => {
        this.setPlaybackRate(r, true)
        this.closeAllPopoversExcept()
      })
      this.rateMenu.appendChild(btn)
    }
  }

  private renderSettingsPopover(): void {
    this.settingsPop.innerHTML = ""

    const addSwitchRow = (label: string, on: boolean, onToggle: () => void) => {
      const row = document.createElement("div")
      row.className = "bp-setting-row"
      const lbl = document.createElement("span")
      lbl.className = "bp-setting-label"
      lbl.textContent = label
      const sw = document.createElement("button")
      sw.type = "button"
      sw.role = "switch"
      sw.setAttribute("aria-checked", String(on))
      sw.className = `bp-switch${on ? " bp-on" : ""}`
      sw.addEventListener("click", onToggle)
      row.append(lbl, sw)
      this.settingsPop.appendChild(row)
    }

    addSwitchRow("洗脑循环", this.video.loop, () => this.setLoop(!this.video.loop))
    addSwitchRow("自动连播", this.isAutoNext, () => this.setAutoNext(!this.isAutoNext))
    addSwitchRow("镜像画面", this.isMirrored, () => this.setMirror(!this.isMirrored))
    addSwitchRow("MSE 分片缓冲", this.mseConfig.enabled !== false, () =>
      this.setMseEnabled(this.mseConfig.enabled === false)
    )
    addSwitchRow("视频统计信息", this.statsVisible, () => this.toggleStats(!this.statsVisible))

    // Aspect ratio selector
    const ratioRow = document.createElement("div")
    ratioRow.className = "bp-setting-row"
    ratioRow.style.flexDirection = "column"
    ratioRow.style.alignItems = "stretch"
    ratioRow.style.gap = "6px"
    const ratioLabel = document.createElement("span")
    ratioLabel.className = "bp-setting-label"
    ratioLabel.textContent = "画面比例"
    const ratioGroup = document.createElement("div")
    ratioGroup.className = "bp-segment-group"
    for (const opt of ASPECT_OPTIONS) {
      const b = document.createElement("button")
      b.type = "button"
      b.className = `bp-seg-btn${this.aspectRatio === opt.value ? " bp-active" : ""}`
      b.textContent = opt.label
      b.addEventListener("click", () => this.setAspectRatio(opt.value))
      ratioGroup.appendChild(b)
    }
    ratioRow.append(ratioLabel, ratioGroup)
    this.settingsPop.appendChild(ratioRow)
  }

  private buildDanmakuControls(isFullscreen: boolean): {
    elements: HTMLElement[]
    refs: DanmakuBarRefs
  } {
    // 1. Toggle button
    const toggleBtn = document.createElement("button")
    toggleBtn.type = "button"
    toggleBtn.className = "bp-danmu-icon-btn"
    toggleBtn.addEventListener("click", () => {
      this.setDanmakuEnabled(!this.danmakuConfig.enabled, true)
    })

    // 2. Danmaku Settings popover
    const settingWrap = document.createElement("div")
    settingWrap.className = "bp-pop-wrap"
    const settingBtn = document.createElement("button")
    settingBtn.type = "button"
    settingBtn.className = "bp-danmu-icon-btn"
    settingBtn.setAttribute("aria-label", "弹幕显示设置")
    settingBtn.title = "弹幕显示设置"
    settingBtn.innerHTML = ICONS.danmuSettings
    const settingsPop = document.createElement("div")
    settingsPop.className = `bp-popover bp-danmu-settings-pop${isFullscreen ? "" : " bp-pop-align-left"}`
    settingWrap.append(settingBtn, settingsPop)
    this.bindPopover(settingWrap, settingBtn)

    // 3. Input pill
    const pill = document.createElement("div")
    pill.className = "bp-danmu-pill"

    // 3a. Font/Style popover
    const styleWrap = document.createElement("div")
    styleWrap.className = "bp-pop-wrap"
    const styleBtn = document.createElement("button")
    styleBtn.type = "button"
    styleBtn.className = "bp-style-btn"
    styleBtn.setAttribute("aria-label", "弹幕样式")
    styleBtn.title = "弹幕字号、模式与颜色"
    styleBtn.innerHTML = ICONS.danmuStyle
    const stylePop = document.createElement("div")
    stylePop.className = "bp-popover bp-pop-align-left bp-danmu-style-pop"
    styleWrap.append(styleBtn, stylePop)
    this.bindPopover(styleWrap, styleBtn)

    // 3b. Center input or guest prompt slot
    const inputWrap = document.createElement("div")
    inputWrap.style.cssText =
      "flex:1 1 auto;min-width:0;height:100%;display:flex;align-items:center;"

    // 3c. Send button
    const sendBtn = document.createElement("button")
    sendBtn.type = "button"
    sendBtn.className = "bp-danmu-send"
    sendBtn.textContent = "发送"

    pill.append(styleWrap, inputWrap, sendBtn)

    const refs: DanmakuBarRefs = {
      toggleBtn,
      inputWrap,
      inputEl: null,
      guestEl: null,
      sendBtn,
      settingsPop,
      stylePop,
      sync: () => {}
    }

    const submitText = () => {
      if (!this.canSend || !refs.inputEl) return
      const text = refs.inputEl.value.trim()
      if (!text) {
        this.showOsd("请输入弹幕内容")
        return
      }
      const timeMs = Math.floor((this.video.currentTime || 0) * 1000)
      const item: DanmakuItem = {
        id: createId("dm"),
        text,
        time: timeMs,
        mode: this.danmakuCompose.mode,
        color: this.danmakuCompose.color,
        fontSize: this.danmakuCompose.fontSize,
        duration: this.danmakuCompose.mode === "scroll" ? undefined : 4500,
        prior: true
      }

      if (this.danmakuOpts.renderOnSend) {
        if (!this.danmakuConfig.enabled) {
          this.setDanmakuEnabled(true)
        }
        this.danmakuEngine?.send(item)
      }

      this.emit("danmaku:send", {
        item,
        text,
        time: timeMs,
        mode: this.danmakuCompose.mode,
        color: this.danmakuCompose.color,
        fontSize: this.danmakuCompose.fontSize
      })

      for (const bar of this.danmuBars) {
        if (bar.inputEl) bar.inputEl.value = ""
      }
    }

    sendBtn.addEventListener("click", submitText)

    const rebuildInputArea = () => {
      inputWrap.innerHTML = ""
      if (this.canSend) {
        const input = document.createElement("input")
        input.type = "text"
        input.className = "bp-danmu-input"
        input.placeholder = this.danmakuOpts.placeholder
        input.maxLength = 100
        input.addEventListener("focus", () => {
          this.isInputFocused = true
          this.showControls()
        })
        input.addEventListener("blur", () => {
          this.isInputFocused = false
          this.scheduleAutoHide()
        })
        input.addEventListener("keydown", (e) => {
          e.stopPropagation()
          if (e.key === "Enter" && !e.isComposing) {
            e.preventDefault()
            submitText()
          }
        })
        refs.inputEl = input
        refs.guestEl = null
        sendBtn.disabled = false
        inputWrap.appendChild(input)
      } else {
        const guest = document.createElement("div")
        guest.className = "bp-danmu-guest"
        const loginBtn = document.createElement("button")
        loginBtn.type = "button"
        loginBtn.className = "bp-danmu-guest-link"
        loginBtn.textContent = "登录"
        loginBtn.addEventListener("click", () => this.emit("auth:login"))
        const regBtn = document.createElement("button")
        regBtn.type = "button"
        regBtn.className = "bp-danmu-guest-link"
        regBtn.textContent = "注册"
        regBtn.addEventListener("click", () => this.emit("auth:register"))
        guest.append(
          document.createTextNode("请先 "),
          loginBtn,
          document.createTextNode(" 或 "),
          regBtn,
          document.createTextNode(" 后发送弹幕")
        )
        refs.inputEl = null
        refs.guestEl = guest
        sendBtn.disabled = true
        inputWrap.appendChild(guest)
      }
    }

    const renderDanmuSettings = () => {
      settingsPop.innerHTML = ""
      const cfg = this.danmakuConfig

      // 1. Block types
      const secBlock = document.createElement("div")
      secBlock.className = "bp-pop-section"
      secBlock.innerHTML = `<div class="bp-pop-title"><span>按类型屏蔽</span></div>`
      const blockGroup = document.createElement("div")
      blockGroup.className = "bp-segment-group"
      for (const item of BLOCK_TYPE_ITEMS) {
        const blocked = cfg.blockTypes.includes(item.key)
        const b = document.createElement("button")
        b.type = "button"
        b.className = `bp-seg-btn${blocked ? " bp-active" : ""}`
        b.textContent = blocked ? `已屏蔽${item.label}` : item.label
        b.addEventListener("click", () => {
          const next = blocked
            ? cfg.blockTypes.filter((k) => k !== item.key)
            : [...cfg.blockTypes, item.key]
          this.updateDanmakuConfig({ blockTypes: next })
        })
        blockGroup.appendChild(b)
      }
      secBlock.appendChild(blockGroup)
      settingsPop.appendChild(secBlock)

      // 2. Smart cloud shield grade
      const secGrade = document.createElement("div")
      secGrade.className = "bp-pop-section"
      const gradeHeader = document.createElement("div")
      gradeHeader.className = "bp-pop-title"
      gradeHeader.innerHTML = `<span>智能云屏蔽</span><span class="bp-pop-val">${cfg.shieldGrade} 级</span>`
      const gradeInput = document.createElement("input")
      gradeInput.type = "range"
      gradeInput.className = "bp-range"
      gradeInput.min = "1"
      gradeInput.max = "10"
      gradeInput.step = "1"
      gradeInput.value = String(cfg.shieldGrade)
      gradeInput.addEventListener("input", () => {
        this.updateDanmakuConfig({ shieldGrade: Number(gradeInput.value) })
      })
      secGrade.append(gradeHeader, gradeInput)
      settingsPop.appendChild(secGrade)

      // 3. Shield words inline manager
      const secWords = document.createElement("div")
      secWords.className = "bp-pop-section"
      secWords.innerHTML = `<div class="bp-pop-title"><span>屏蔽词管理</span><span class="bp-pop-val">${cfg.shieldWords.length} 个</span></div>`
      const wordRow = document.createElement("div")
      wordRow.className = "bp-shield-row"
      const wordInput = document.createElement("input")
      wordInput.type = "text"
      wordInput.className = "bp-shield-input"
      wordInput.placeholder = "输入要屏蔽的关键词"
      const addWord = () => {
        const w = wordInput.value.trim()
        if (!w) return
        if (!cfg.shieldWords.includes(w)) {
          this.updateDanmakuConfig({ shieldWords: [...cfg.shieldWords, w] })
        }
        wordInput.value = ""
      }
      wordInput.addEventListener("keydown", (e) => {
        e.stopPropagation()
        if (e.key === "Enter" && !e.isComposing) {
          e.preventDefault()
          addWord()
        }
      })
      const wordAddBtn = document.createElement("button")
      wordAddBtn.type = "button"
      wordAddBtn.className = "bp-shield-add"
      wordAddBtn.textContent = "添加"
      wordAddBtn.addEventListener("click", addWord)
      wordRow.append(wordInput, wordAddBtn)
      secWords.appendChild(wordRow)

      if (cfg.shieldWords.length > 0) {
        const tagsWrap = document.createElement("div")
        tagsWrap.className = "bp-shield-tags"
        for (const w of cfg.shieldWords) {
          const tag = document.createElement("span")
          tag.className = "bp-shield-tag"
          const txt = document.createElement("span")
          txt.textContent = w
          const del = document.createElement("button")
          del.type = "button"
          del.className = "bp-shield-tag-del"
          del.textContent = "×"
          del.setAttribute("aria-label", `移除屏蔽词 ${w}`)
          del.addEventListener("click", () => {
            this.updateDanmakuConfig({
              shieldWords: cfg.shieldWords.filter((item) => item !== w)
            })
          })
          tag.append(txt, del)
          tagsWrap.appendChild(tag)
        }
        secWords.appendChild(tagsWrap)
      }
      settingsPop.appendChild(secWords)

      // 4. Opacity
      const secOp = document.createElement("div")
      secOp.className = "bp-pop-section"
      const opHeader = document.createElement("div")
      opHeader.className = "bp-pop-title"
      opHeader.innerHTML = `<span>不透明度</span><span class="bp-pop-val">${Math.round(cfg.opacity * 100)}%</span>`
      const opRange = document.createElement("input")
      opRange.type = "range"
      opRange.className = "bp-range"
      opRange.min = "10"
      opRange.max = "100"
      opRange.step = "5"
      opRange.value = String(Math.round(cfg.opacity * 100))
      opRange.addEventListener("input", () => {
        this.updateDanmakuConfig({ opacity: Number(opRange.value) / 100 })
      })
      secOp.append(opHeader, opRange)
      settingsPop.appendChild(secOp)

      // 5. Display area
      const secArea = document.createElement("div")
      secArea.className = "bp-pop-section"
      secArea.innerHTML = `<div class="bp-pop-title"><span>显示区域</span></div>`
      const areaGroup = document.createElement("div")
      areaGroup.className = "bp-segment-group"
      for (const opt of AREA_OPTIONS) {
        const b = document.createElement("button")
        b.type = "button"
        b.className = `bp-seg-btn${Math.abs(cfg.area - opt.value) < 0.05 ? " bp-active" : ""}`
        b.textContent = opt.label
        b.addEventListener("click", () => this.updateDanmakuConfig({ area: opt.value }))
        areaGroup.appendChild(b)
      }
      secArea.appendChild(areaGroup)
      settingsPop.appendChild(secArea)

      // 6. Speed
      const secSpeed = document.createElement("div")
      secSpeed.className = "bp-pop-section"
      secSpeed.innerHTML = `<div class="bp-pop-title"><span>弹幕速度</span></div>`
      const speedGroup = document.createElement("div")
      speedGroup.className = "bp-segment-group"
      for (const opt of SPEED_OPTIONS) {
        const b = document.createElement("button")
        b.type = "button"
        b.className = `bp-seg-btn${cfg.speed === opt.value ? " bp-active" : ""}`
        b.textContent = opt.label
        b.addEventListener("click", () => this.updateDanmakuConfig({ speed: opt.value }))
        speedGroup.appendChild(b)
      }
      secSpeed.appendChild(speedGroup)
      settingsPop.appendChild(secSpeed)

      // 7. Avoid overlap
      const overlapRow = document.createElement("div")
      overlapRow.className = "bp-setting-row"
      overlapRow.style.marginTop = "8px"
      const overlapLbl = document.createElement("span")
      overlapLbl.className = "bp-setting-label"
      overlapLbl.textContent = "弹幕防重叠"
      const overlapSw = document.createElement("button")
      overlapSw.type = "button"
      overlapSw.role = "switch"
      overlapSw.setAttribute("aria-checked", String(cfg.avoidOverlap))
      overlapSw.className = `bp-switch${cfg.avoidOverlap ? " bp-on" : ""}`
      overlapSw.addEventListener("click", () =>
        this.updateDanmakuConfig({ avoidOverlap: !cfg.avoidOverlap })
      )
      overlapRow.append(overlapLbl, overlapSw)
      settingsPop.appendChild(overlapRow)
    }

    const renderDanmuStyle = () => {
      stylePop.innerHTML = ""
      const style = this.danmakuCompose

      // Font sizes
      const secSize = document.createElement("div")
      secSize.className = "bp-pop-section"
      secSize.innerHTML = `<div class="bp-pop-title"><span>字号</span></div>`
      const sizeGroup = document.createElement("div")
      sizeGroup.className = "bp-segment-group"
      for (const opt of this.danmakuOpts.fontSizes) {
        const b = document.createElement("button")
        b.type = "button"
        b.className = `bp-seg-btn${style.fontSize === opt.value ? " bp-active" : ""}`
        b.textContent = opt.label
        b.addEventListener("click", () => {
          this.danmakuCompose.fontSize = opt.value
          this.syncAllDanmuBars()
          this.emit("danmaku:style", { ...this.danmakuCompose })
        })
        sizeGroup.appendChild(b)
      }
      secSize.appendChild(sizeGroup)
      stylePop.appendChild(secSize)

      // Mode
      const secMode = document.createElement("div")
      secMode.className = "bp-pop-section"
      secMode.innerHTML = `<div class="bp-pop-title"><span>模式</span></div>`
      const modeGroup = document.createElement("div")
      modeGroup.className = "bp-segment-group"
      for (const opt of MODE_OPTIONS) {
        const b = document.createElement("button")
        b.type = "button"
        b.className = `bp-seg-btn${style.mode === opt.value ? " bp-active" : ""}`
        b.textContent = opt.label
        b.addEventListener("click", () => {
          this.danmakuCompose.mode = opt.value
          this.syncAllDanmuBars()
          this.emit("danmaku:style", { ...this.danmakuCompose })
        })
        modeGroup.appendChild(b)
      }
      secMode.appendChild(modeGroup)
      stylePop.appendChild(secMode)

      // Colors
      const secColor = document.createElement("div")
      secColor.className = "bp-pop-section"
      secColor.innerHTML = `<div class="bp-pop-title"><span>颜色</span><span class="bp-pop-val">${escapeHtml(style.color)}</span></div>`
      const colorGrid = document.createElement("div")
      colorGrid.className = "bp-color-grid"
      for (const c of this.danmakuOpts.colors) {
        const dot = document.createElement("button")
        dot.type = "button"
        dot.className = `bp-color-dot${style.color.toUpperCase() === c.toUpperCase() ? " bp-active" : ""}`
        dot.style.background = c
        dot.setAttribute("aria-label", `颜色 ${c}`)
        dot.addEventListener("click", () => {
          this.danmakuCompose.color = c
          this.syncAllDanmuBars()
          this.emit("danmaku:style", { ...this.danmakuCompose })
        })
        colorGrid.appendChild(dot)
      }
      secColor.appendChild(colorGrid)
      stylePop.appendChild(secColor)
    }

    let lastCanSend: boolean | null = null
    refs.sync = () => {
      toggleBtn.innerHTML = this.danmakuConfig.enabled ? ICONS.danmuOn : ICONS.danmuOff
      toggleBtn.setAttribute(
        "aria-label",
        this.danmakuConfig.enabled ? "关闭弹幕 (D)" : "开启弹幕 (D)"
      )
      toggleBtn.title = this.danmakuConfig.enabled ? "关闭弹幕 (D)" : "开启弹幕 (D)"
      if (lastCanSend !== this.canSend) {
        lastCanSend = this.canSend
        rebuildInputArea()
      }
      renderDanmuSettings()
      renderDanmuStyle()
    }

    refs.sync()
    return {
      elements: [toggleBtn, settingWrap, pill],
      refs
    }
  }

  private syncAllDanmuBars(): void {
    for (const bar of this.danmuBars) {
      bar.sync()
    }
  }

  private renderContextMenu(): void {
    this.contextMenu.innerHTML = ""

    const addItem = (label: string, rightText: string, onClick?: () => void) => {
      const btn = document.createElement("button")
      btn.type = "button"
      btn.className = `bp-context-item${onClick ? "" : " bp-muted"}`
      const left = document.createElement("span")
      left.textContent = label
      const right = document.createElement("span")
      right.textContent = rightText
      btn.append(left, right)
      if (onClick) {
        btn.addEventListener("click", () => {
          this.hideContextMenu()
          onClick()
        })
      }
      this.contextMenu.appendChild(btn)
    }

    const addSep = () => {
      const sep = document.createElement("div")
      sep.className = "bp-context-sep"
      this.contextMenu.appendChild(sep)
    }

    addItem("视频统计信息", this.statsVisible ? "✓" : "", () =>
      this.toggleStats(!this.statsVisible)
    )
    addItem("洗脑循环", this.video.loop ? "✓" : "", () => this.setLoop(!this.video.loop))
    addItem("镜像画面", this.isMirrored ? "✓" : "", () => this.setMirror(!this.isMirrored))
    addItem("MSE 分片模式", this.mseConfig.enabled !== false ? "开" : "关", () =>
      this.setMseEnabled(this.mseConfig.enabled === false)
    )
    addSep()
    addItem("复制视频地址", "", () => {
      if (this.currentSrc && navigator.clipboard) {
        void navigator.clipboard
          .writeText(this.currentSrc)
          .then(() => this.showOsd("已复制视频地址"))
          .catch(() => this.showOsd("复制失败"))
      }
    })
    addSep()
    addItem(`@yursamor/bili-player`, `v${PKG_VERSION}`)
  }

  private hideContextMenu(): void {
    this.contextMenu.classList.remove("bp-show")
  }

  private renderStatsPanel(): void {
    const s = this.getStats()
    const modeHtml =
      s.mode === "mse"
        ? `<span class="bp-stats-badge">MSE 分片 (mp4box)</span>`
        : `<span class="bp-stats-badge">原生 &lt;video&gt;${s.fallbackReason ? ` (${escapeHtml(s.fallbackReason)})` : ""}</span>`

    const loadedStr =
      s.totalFileSize > 0
        ? `${formatBytes(s.totalBytesLoaded)} / ${formatBytes(s.totalFileSize)}`
        : s.mode === "mse"
          ? formatBytes(s.totalBytesLoaded)
          : "浏览器原生管理"

    const rows: Array<[string, string]> = [
      ["播放引擎", modeHtml],
      ["分辨率", s.videoWidth ? `${s.videoWidth} × ${s.videoHeight}` : "加载中"],
      ["编码格式", s.codecs.length ? escapeHtml(s.codecs.join(", ")) : "自动"],
      ["前方缓冲", `${s.bufferedAhead.toFixed(1)} s`],
      ["已拉取分片", escapeHtml(loadedStr)],
      ["丢帧 / 总帧", `${s.droppedFrames} / ${s.totalFrames}`],
      ["当前倍速", `${s.playbackRate}x`]
    ]

    this.statsGrid.innerHTML = rows
      .map(([k, v]) => `<div class="bp-stats-key">${k}</div><div class="bp-stats-val">${v}</div>`)
      .join("")
  }

  // ==================== Event Bindings ====================

  private bindVideoEvents(): void {
    const v = this.video

    const onPlay = () => {
      this.root.classList.remove("bp-is-paused", "bp-is-ended")
      this.root.classList.add("bp-is-playing")
      this.playBtn.innerHTML = ICONS.pause
      this.playBtn.setAttribute("aria-label", "暂停")
      this.playBtn.title = "暂停 (Space)"
      this.danmakuEngine?.play()
      this.scheduleAutoHide()
      this.emit("play")
    }

    const onPause = () => {
      this.root.classList.remove("bp-is-playing")
      this.root.classList.add("bp-is-paused")
      this.playBtn.innerHTML = ICONS.play
      this.playBtn.setAttribute("aria-label", "播放")
      this.playBtn.title = "播放 (Space)"
      this.danmakuEngine?.pause()
      this.showControls(false)
      this.emit("pause")
    }

    const onEnded = () => {
      this.danmakuEngine?.pause()
      if (!v.loop) {
        this.root.classList.add("bp-is-ended")
        this.showControls(false)
      }
      this.emit("ended")
      if (!v.loop && this.isAutoNext && this.hasNext) {
        this.emit("next")
      }
    }

    const onTimeUpdate = () => {
      if (!this.isDraggingProgress) {
        this.updateProgressUI()
      }
      this.emit("timeupdate", {
        currentTime: v.currentTime || 0,
        duration: this.getDuration()
      })
    }

    const onProgress = () => {
      this.updateBufferedUI()
    }

    const onLoadedMetadata = () => {
      this.timeDurationEl.textContent = formatTime(this.getDuration())
      this.updateProgressUI()
      this.updateBufferedUI()
    }

    const onWaiting = () => {
      this.root.classList.add("bp-is-loading")
      this.emit("waiting")
    }

    const onCanPlay = () => {
      this.root.classList.remove("bp-is-loading", "bp-has-error")
      this.emit("canplay")
    }

    const onSeeking = () => {
      this.danmakuEngine?.seek((v.currentTime || 0) * 1000)
      this.emit("seeking", { currentTime: v.currentTime || 0 })
    }

    const onSeeked = () => {
      this.root.classList.remove("bp-is-loading")
      this.emit("seeked", { currentTime: v.currentTime || 0 })
    }

    const onVolumeChange = () => {
      this.syncVolumeUI()
      this.emit("volumechange", { volume: v.volume, muted: v.muted })
    }

    const onError = () => {
      if (this.mseLoader?.getMode() === "mse") {
        // Let MseMp4Loader handle fallback first if before playback
        if (!v.readyState) return
      }
      this.root.classList.remove("bp-is-loading")
      this.root.classList.add("bp-has-error")
      const mediaErr = v.error
      const msg = mediaErr?.message || "视频资源加载失败，请重试"
      this.errorMsgEl.textContent = msg
      this.emit("error", {
        code: `MEDIA_ERR_${mediaErr?.code ?? 0}`,
        message: msg,
        cause: mediaErr
      })
    }

    const onEnterPip = () => {
      this.pipBtn.classList.add("bp-active")
      this.emit("pipchange", { pip: true })
    }
    const onLeavePip = () => {
      this.pipBtn.classList.remove("bp-active")
      this.emit("pipchange", { pip: false })
    }

    v.addEventListener("play", onPlay)
    v.addEventListener("pause", onPause)
    v.addEventListener("ended", onEnded)
    v.addEventListener("timeupdate", onTimeUpdate)
    v.addEventListener("progress", onProgress)
    v.addEventListener("loadedmetadata", onLoadedMetadata)
    v.addEventListener("waiting", onWaiting)
    v.addEventListener("canplay", onCanPlay)
    v.addEventListener("playing", onCanPlay)
    v.addEventListener("seeking", onSeeking)
    v.addEventListener("seeked", onSeeked)
    v.addEventListener("volumechange", onVolumeChange)
    v.addEventListener("error", onError)
    v.addEventListener("enterpictureinpicture", onEnterPip)
    v.addEventListener("leavepictureinpicture", onLeavePip)

    this.cleanups.push(() => {
      v.removeEventListener("play", onPlay)
      v.removeEventListener("pause", onPause)
      v.removeEventListener("ended", onEnded)
      v.removeEventListener("timeupdate", onTimeUpdate)
      v.removeEventListener("progress", onProgress)
      v.removeEventListener("loadedmetadata", onLoadedMetadata)
      v.removeEventListener("waiting", onWaiting)
      v.removeEventListener("canplay", onCanPlay)
      v.removeEventListener("playing", onCanPlay)
      v.removeEventListener("seeking", onSeeking)
      v.removeEventListener("seeked", onSeeked)
      v.removeEventListener("volumechange", onVolumeChange)
      v.removeEventListener("error", onError)
      v.removeEventListener("enterpictureinpicture", onEnterPip)
      v.removeEventListener("leavepictureinpicture", onLeavePip)
    })
  }

  private bindControlEvents(): void {
    this.playBtn.addEventListener("click", () => this.togglePlay())
    this.stateBadgeBtn.addEventListener("click", () => this.togglePlay())
    this.nextBtn.addEventListener("click", () => this.emit("next"))
    this.volumeBtn.addEventListener("click", () => this.toggleMute(true))
    this.pipBtn.addEventListener("click", () => void this.togglePip())
    this.widescreenBtn.addEventListener("click", () => this.setWidescreen(!this.isWidescreen))
    this.webFullBtn.addEventListener("click", () => this.setWebFullscreen(!this.isWebFullscreen))
    this.fullscreenBtn.addEventListener("click", () => void this.toggleFullscreen())

    // Keep controls visible while pointer hovers controls bar
    this.ctrlWrap.addEventListener("pointerenter", () => {
      this.isPointerOverControls = true
      this.showControls(false)
    })
    this.ctrlWrap.addEventListener("pointerleave", () => {
      this.isPointerOverControls = false
      this.scheduleAutoHide()
    })

    // Progress bar hover + PointerEvent drag scrubbing
    const getRatioFromClientX = (clientX: number) => {
      const rect = this.progressHit.getBoundingClientRect()
      if (rect.width <= 0) return 0
      return clamp((clientX - rect.left) / rect.width, 0, 1)
    }

    const updateTooltip = (clientX: number) => {
      const dur = this.getDuration()
      if (dur <= 0) return
      const rect = this.progressHit.getBoundingClientRect()
      const ratio = getRatioFromClientX(clientX)
      const timeSec = ratio * dur
      this.progressTooltip.textContent = formatTime(timeSec)
      const px = clamp(ratio * rect.width, 28, Math.max(28, rect.width - 28))
      this.progressTooltip.style.left = `${px}px`
      this.progressTooltip.classList.add("bp-show")
    }

    this.progressHit.addEventListener("pointermove", (e) => {
      updateTooltip(e.clientX)
      if (this.isDraggingProgress) {
        const ratio = getRatioFromClientX(e.clientX)
        const dur = this.getDuration()
        this.applyProgressPercent(ratio * 100)
        this.timeCurrentEl.textContent = formatTime(ratio * dur)
      }
    })

    this.progressHit.addEventListener("pointerleave", () => {
      if (!this.isDraggingProgress) {
        this.progressTooltip.classList.remove("bp-show")
      }
    })

    this.progressHit.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return
      e.preventDefault()
      this.isDraggingProgress = true
      this.progressHit.classList.add("bp-is-dragging")
      this.progressHit.setPointerCapture(e.pointerId)
      const ratio = getRatioFromClientX(e.clientX)
      const dur = this.getDuration()
      this.applyProgressPercent(ratio * 100)
      this.timeCurrentEl.textContent = formatTime(ratio * dur)
      updateTooltip(e.clientX)
    })

    const finishProgressDrag = (e: PointerEvent) => {
      if (!this.isDraggingProgress) return
      this.isDraggingProgress = false
      this.progressHit.classList.remove("bp-is-dragging")
      this.progressTooltip.classList.remove("bp-show")
      try {
        this.progressHit.releasePointerCapture(e.pointerId)
      } catch {
        // Ignore
      }
      const ratio = getRatioFromClientX(e.clientX)
      const dur = this.getDuration()
      if (dur > 0) {
        this.seek(ratio * dur)
      }
    }

    this.progressHit.addEventListener("pointerup", finishProgressDrag)
    this.progressHit.addEventListener("pointercancel", finishProgressDrag)

    // Volume vertical slider PointerEvent drag
    const applyVolumeFromClientY = (clientY: number) => {
      const rect = this.volumeHit.getBoundingClientRect()
      if (rect.height <= 0) return
      const ratio = 1 - clamp((clientY - rect.top) / rect.height, 0, 1)
      this.setVolume(ratio, false)
    }

    this.volumeHit.addEventListener("pointerdown", (e) => {
      e.preventDefault()
      e.stopPropagation()
      this.isDraggingVolume = true
      this.volumeHit.setPointerCapture(e.pointerId)
      applyVolumeFromClientY(e.clientY)
    })

    this.volumeHit.addEventListener("pointermove", (e) => {
      if (!this.isDraggingVolume) return
      applyVolumeFromClientY(e.clientY)
    })

    const finishVolumeDrag = (e: PointerEvent) => {
      if (!this.isDraggingVolume) return
      this.isDraggingVolume = false
      try {
        this.volumeHit.releasePointerCapture(e.pointerId)
      } catch {
        // Ignore
      }
    }

    this.volumeHit.addEventListener("pointerup", finishVolumeDrag)
    this.volumeHit.addEventListener("pointercancel", finishVolumeDrag)
  }

  private bindStageGestures(): void {
    // Mouse move reveals controls cleanly
    this.stage.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse") {
        this.showControls(true)
      }
    })

    this.stage.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse" && !this.video.paused) {
        this.scheduleAutoHide(600)
      }
    })

    // Click, double-click, and long-press 2x speed
    let lastTapTs = 0
    this.clickLayer.addEventListener("pointerdown", (e) => {
      if (e.button === 2) return
      this.hideContextMenu()
      this.closeAllPopoversExcept()
      this.longPressActive = false

      if (!this.video.paused) {
        if (this.longPressTimer) clearTimeout(this.longPressTimer)
        this.longPressTimer = setTimeout(() => {
          this.longPressActive = true
          this.rateBeforeLongPress = this.video.playbackRate || 1
          this.video.playbackRate = 2
          this.speedPill.classList.add("bp-show")
        }, LONG_PRESS_DELAY_MS)
      }
    })

    const cancelLongPress = () => {
      if (this.longPressTimer) {
        clearTimeout(this.longPressTimer)
        this.longPressTimer = null
      }
      if (this.longPressActive) {
        this.video.playbackRate = this.rateBeforeLongPress
        this.speedPill.classList.remove("bp-show")
        // Delay clearing flag slightly so subsequent click event is swallowed
        setTimeout(() => {
          this.longPressActive = false
        }, 40)
      }
    }

    this.clickLayer.addEventListener("pointerup", cancelLongPress)
    this.clickLayer.addEventListener("pointercancel", cancelLongPress)
    this.clickLayer.addEventListener("pointerleave", cancelLongPress)

    this.clickLayer.addEventListener("click", (e) => {
      if (this.longPressActive) return
      const isTouch =
        typeof window !== "undefined" &&
        window.matchMedia?.("(hover: none), (pointer: coarse)")?.matches

      if (isTouch) {
        const now = Date.now()
        if (now - lastTapTs < 280) {
          lastTapTs = 0
          if (this.clickTimer) {
            clearTimeout(this.clickTimer)
            this.clickTimer = null
          }
          this.togglePlay()
          return
        }
        lastTapTs = now
        this.clickTimer = setTimeout(() => {
          const isHidden = this.root.classList.contains("bp-ctrl-hidden")
          if (isHidden) {
            this.showControls(true)
          } else if (!this.video.paused) {
            this.root.classList.add("bp-ctrl-hidden")
          }
        }, 280)
        return
      }

      // Desktop: single click play/pause, double click fullscreen
      if (e.detail >= 2) {
        if (this.clickTimer) {
          clearTimeout(this.clickTimer)
          this.clickTimer = null
        }
        void this.toggleFullscreen()
      } else {
        if (this.clickTimer) clearTimeout(this.clickTimer)
        this.clickTimer = setTimeout(() => {
          this.clickTimer = null
          this.togglePlay()
        }, 200)
      }
    })

    // Right-click custom context menu
    if (this.options.contextMenu !== false) {
      this.stage.addEventListener("contextmenu", (e) => {
        e.preventDefault()
        this.closeAllPopoversExcept()
        this.renderContextMenu()
        const rect = this.stage.getBoundingClientRect()
        const menuW = 180
        const menuH = 220
        const x = clamp(e.clientX - rect.left, 6, Math.max(6, rect.width - menuW - 6))
        const y = clamp(e.clientY - rect.top, 6, Math.max(6, rect.height - menuH - 6))
        this.contextMenu.style.left = `${x}px`
        this.contextMenu.style.top = `${y}px`
        this.contextMenu.classList.add("bp-show")
      })
    }
  }

  private bindKeyboardAndGlobalEvents(): void {
    const onFullscreenChange = () => {
      const fs = document.fullscreenElement === this.root
      this.isFullscreen = fs
      this.root.classList.toggle("bp-is-fullscreen", fs)
      this.fullscreenBtn.innerHTML = fs ? ICONS.fullscreenExit : ICONS.fullscreen
      this.fullscreenBtn.setAttribute("aria-label", fs ? "退出全屏 (F)" : "进入全屏 (F)")
      this.fullscreenBtn.classList.toggle("bp-active", fs)
      this.emit("fullscreenchange", { fullscreen: fs })
      this.danmakuEngine?.resize()
    }

    const onDocPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (!this.contextMenu.contains(target)) {
        this.hideContextMenu()
      }
      for (const p of this.popovers) {
        if (!p.wrap.contains(target)) {
          p.close()
        }
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (this.options.shortcuts === false || this.destroyed) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (isEditableElement(e.target)) return

      // Respond when player is focused, hovered, fullscreen, or web-fullscreen
      const playerActive =
        this.isFullscreen ||
        this.isWebFullscreen ||
        this.root.contains(document.activeElement) ||
        this.root.matches(":hover") ||
        document.activeElement === document.body
      if (!playerActive) return

      switch (e.key) {
        case " ":
        case "k":
        case "K":
          e.preventDefault()
          this.togglePlay()
          break
        case "ArrowRight":
          e.preventDefault()
          this.seek(this.getCurrentTime() + 5)
          this.showOsd("快进 5 秒")
          this.showControls(true)
          break
        case "ArrowLeft":
          e.preventDefault()
          this.seek(this.getCurrentTime() - 5)
          this.showOsd("快退 5 秒")
          this.showControls(true)
          break
        case "ArrowUp":
          e.preventDefault()
          this.setVolume(this.video.volume + 0.1, true)
          break
        case "ArrowDown":
          e.preventDefault()
          this.setVolume(this.video.volume - 0.1, true)
          break
        case "f":
        case "F":
          e.preventDefault()
          void this.toggleFullscreen()
          break
        case "w":
        case "W":
          e.preventDefault()
          this.setWebFullscreen(!this.isWebFullscreen)
          break
        case "m":
        case "M":
          e.preventDefault()
          this.toggleMute(true)
          break
        case "d":
        case "D":
          e.preventDefault()
          this.setDanmakuEnabled(!this.danmakuConfig.enabled, true)
          break
        case "Escape":
          this.hideContextMenu()
          this.closeAllPopoversExcept()
          if (this.isWebFullscreen) {
            this.setWebFullscreen(false)
          }
          break
      }
    }

    document.addEventListener("fullscreenchange", onFullscreenChange)
    document.addEventListener("pointerdown", onDocPointerDown)
    document.addEventListener("keydown", onKeyDown)

    this.cleanups.push(() => {
      document.removeEventListener("fullscreenchange", onFullscreenChange)
      document.removeEventListener("pointerdown", onDocPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    })
  }

  private bindResizeCompactObserver(): void {
    const syncCompact = () => {
      const w = this.root.getBoundingClientRect().width
      if (w > 0) {
        this.root.classList.toggle("bp-compact", w < 620)
      }
    }
    syncCompact()
    if (typeof ResizeObserver !== "undefined") {
      this.containerResizeObserver = new ResizeObserver(syncCompact)
      this.containerResizeObserver.observe(this.root)
    }
  }

  // ==================== UI Sync Helpers ====================

  private updateProgressUI(): void {
    const cur = this.getCurrentTime()
    const dur = this.getDuration()
    this.timeCurrentEl.textContent = formatTime(cur)
    if (dur > 0) {
      this.timeDurationEl.textContent = formatTime(dur)
      this.applyProgressPercent(clamp((cur / dur) * 100, 0, 100))
    } else {
      this.applyProgressPercent(0)
    }
  }

  private applyProgressPercent(pct: number): void {
    const p = `${pct.toFixed(3)}%`
    this.progressPlayed.style.width = p
    this.progressThumb.style.left = p
    this.miniProgressBar.style.width = p
  }

  private updateBufferedUI(): void {
    const dur = this.getDuration()
    if (dur <= 0 || this.video.buffered.length === 0) {
      this.progressBuffered.style.width = "0%"
      return
    }
    const cur = this.getCurrentTime()
    let end = 0
    for (let i = 0; i < this.video.buffered.length; i++) {
      const s = this.video.buffered.start(i)
      const e = this.video.buffered.end(i)
      if (cur >= s - 0.5 && cur <= e + 0.5) {
        end = e
        break
      }
      if (e > end) end = e
    }
    const pct = clamp((end / dur) * 100, 0, 100)
    this.progressBuffered.style.width = `${pct.toFixed(2)}%`
  }

  private syncVolumeUI(): void {
    const vol = this.video.muted ? 0 : this.video.volume
    const pct = Math.round(clamp(vol, 0, 1) * 100)
    this.volumeNumEl.textContent = String(pct)
    this.volumeFill.style.height = `${pct}%`
    this.volumeThumb.style.bottom = `${pct}%`

    if (pct === 0) {
      this.volumeBtn.innerHTML = ICONS.volumeMute
      this.volumeBtn.setAttribute("aria-label", "取消静音 (M)")
    } else if (pct < 50) {
      this.volumeBtn.innerHTML = ICONS.volumeLow
      this.volumeBtn.setAttribute("aria-label", "静音 (M)")
    } else {
      this.volumeBtn.innerHTML = ICONS.volumeHigh
      this.volumeBtn.setAttribute("aria-label", "静音 (M)")
    }
  }

  private showControls(autoHideAfter = true): void {
    this.root.classList.remove("bp-ctrl-hidden")
    if (this.autoHideTimer) {
      clearTimeout(this.autoHideTimer)
      this.autoHideTimer = null
    }
    if (autoHideAfter) {
      this.scheduleAutoHide()
    }
  }

  private scheduleAutoHide(delayMs?: number): void {
    if (this.autoHideTimer) {
      clearTimeout(this.autoHideTimer)
      this.autoHideTimer = null
    }
    if (
      this.video.paused ||
      this.isPointerOverControls ||
      this.isDraggingProgress ||
      this.isDraggingVolume ||
      this.isInputFocused
    ) {
      return
    }
    const delay = delayMs ?? this.options.autoHideDelay ?? 3000
    this.autoHideTimer = setTimeout(() => {
      if (
        !this.destroyed &&
        !this.video.paused &&
        !this.isPointerOverControls &&
        !this.isDraggingProgress &&
        !this.isInputFocused
      ) {
        this.root.classList.add("bp-ctrl-hidden")
      }
    }, delay)
  }

  private showOsd(message: string): void {
    this.osdEl.textContent = message
    this.osdEl.classList.add("bp-show")
    if (this.osdTimer) clearTimeout(this.osdTimer)
    this.osdTimer = setTimeout(() => {
      this.osdEl.classList.remove("bp-show")
    }, 1400)
  }

  private sKey(name: string): string {
    return `${this.storagePrefix}${name}`
  }
}
