export type DanmakuMode = "scroll" | "top" | "bottom"

export type DanmakuBlockType = "scroll" | "top" | "bottom" | "color"

export type AspectRatio = "auto" | "16:9" | "4:3" | "cover"

export interface DanmakuItem {
  id: string
  text: string
  /** Timestamp in milliseconds */
  time: number
  mode?: DanmakuMode
  color?: string
  fontSize?: number
  /** Duration in milliseconds for top/bottom fixed danmaku (default 4500ms) */
  duration?: number
  /** Highlights the danmaku with a subtle outline box (e.g. sent by current user) */
  prior?: boolean
  /** Optional weight 1-10 for smart cloud shield filtering */
  weight?: number
  createTime?: number | string | number[]
}

export interface DanmakuRenderConfig {
  enabled: boolean
  /** 0.1 to 1.0 */
  opacity: number
  /** Screen height ratio: 0.25 | 0.5 | 0.75 | 1 */
  area: number
  /** Speed factor: 50 | 75 | 100 | 150 | 200 */
  speed: number
  /** Font scale multiplier: 0.75 to 1.5 */
  fontScale: number
  avoidOverlap: boolean
  blockTypes: DanmakuBlockType[]
  shieldWords: string[]
  /** 1 to 10 */
  shieldGrade: number
}

export interface DanmakuComposeStyle {
  fontSize: number
  mode: DanmakuMode
  color: string
}

export interface DanmakuFontSizeOption {
  label: string
  value: number
}

export interface DanmakuOptions {
  /**
   * "builtin": renders danmaku using the built-in Canvas 2D engine.
   * "external": hides built-in canvas so external engines (like fly-barrage) can mount onto getStageElement().
   * "none": disables danmaku layer and controls.
   */
  mode?: "builtin" | "external" | "none"
  showSendingBar?: boolean
  showFullscreenBar?: boolean
  enabled?: boolean
  items?: DanmakuItem[]
  onlineCount?: number
  totalCount?: number
  /** When false, input bar shows Bilibili-style "请先 登录 或 注册" prompt */
  canSend?: boolean
  placeholder?: string
  config?: Partial<DanmakuRenderConfig>
  compose?: Partial<DanmakuComposeStyle>
  fontSizes?: DanmakuFontSizeOption[]
  colors?: string[]
  /**
   * When true (default), sending a danmaku immediately renders it locally on screen.
   * Set false if your WebSocket server echoes your own sent danmaku back to avoid duplicate display.
   */
  renderOnSend?: boolean
}

export interface MseOptions {
  enabled?: boolean
  /** HTTP Range chunk size in bytes (default 512KB) */
  chunkSize?: number
  /** Stop prefetching once buffered ahead reaches this many seconds (default 30) */
  maxBufferLength?: number
  /** Resume prefetching once buffered ahead drops below this many seconds (default 10) */
  minBufferLength?: number
  /** Evict already-played buffer older than this many seconds behind currentTime (default 30) */
  backBufferLength?: number
  fetchHeaders?: Record<string, string>
  credentials?: RequestCredentials
}

export interface QualityOption {
  label: string
  src: string
  badge?: string
  default?: boolean
}

export interface PlayerStats {
  mode: "mse" | "native"
  src: string
  videoWidth: number
  videoHeight: number
  duration: number
  currentTime: number
  bufferedAhead: number
  bufferedRanges: Array<[number, number]>
  playbackRate: number
  codecs: string[]
  totalBytesLoaded: number
  totalFileSize: number
  droppedFrames: number
  totalFrames: number
  fallbackReason?: string
}

export interface BiliPlayerOptions {
  container: HTMLElement | string
  src?: string
  poster?: string
  title?: string
  autoplay?: boolean
  muted?: boolean
  loop?: boolean
  autoNext?: boolean
  hasNext?: boolean
  volume?: number
  playbackRates?: number[]
  playbackRate?: number
  qualities?: QualityOption[]
  themeColor?: string
  autoHideDelay?: number
  rememberSettings?: boolean
  storageKeyPrefix?: string
  shortcuts?: boolean
  contextMenu?: boolean
  showWidescreen?: boolean
  showWebFullscreen?: boolean
  showPip?: boolean
  mse?: boolean | MseOptions
  danmaku?: boolean | DanmakuOptions
}

export interface DanmakuSendPayload {
  item: DanmakuItem
  text: string
  /** Video timestamp in milliseconds */
  time: number
  mode: DanmakuMode
  color: string
  fontSize: number
}

export interface BiliPlayerEventMap {
  ready: { video: HTMLVideoElement; mode: "mse" | "native" }
  play: void
  pause: void
  ended: void
  timeupdate: { currentTime: number; duration: number }
  seeking: { currentTime: number }
  seeked: { currentTime: number }
  waiting: void
  canplay: void
  volumechange: { volume: number; muted: boolean }
  ratechange: { playbackRate: number }
  qualitychange: { quality: QualityOption; index: number }
  next: void
  widescreenchange: { widescreen: boolean }
  webfullscreenchange: { webFullscreen: boolean }
  fullscreenchange: { fullscreen: boolean }
  pipchange: { pip: boolean }
  loopchange: { loop: boolean }
  autonextchange: { autoNext: boolean }
  mirrorchange: { mirror: boolean }
  "mse:mode": { mode: "mse" | "native"; reason?: string }
  "mse:stats": PlayerStats
  "danmaku:toggle": { enabled: boolean }
  "danmaku:send": DanmakuSendPayload
  "danmaku:config": DanmakuRenderConfig
  "danmaku:style": DanmakuComposeStyle
  "auth:login": void
  "auth:register": void
  error: { code: string; message: string; cause?: unknown }
  destroy: void
}

export const DEFAULT_DANMAKU_COLORS: string[] = [
  "#FE0302",
  "#FF7204",
  "#FFAA02",
  "#FFD302",
  "#FFFF00",
  "#A0EE00",
  "#00CD00",
  "#019899",
  "#4266BE",
  "#89D5FF",
  "#CC0273",
  "#222222",
  "#9B9B9B",
  "#FFFFFF"
]

export const DEFAULT_DANMAKU_FONT_SIZES: DanmakuFontSizeOption[] = [
  { label: "小", value: 18 },
  { label: "标准", value: 25 }
]

export const DEFAULT_DANMAKU_CONFIG: DanmakuRenderConfig = {
  enabled: true,
  opacity: 0.9,
  area: 0.75,
  speed: 100,
  fontScale: 1,
  avoidOverlap: false,
  blockTypes: [],
  shieldWords: [],
  shieldGrade: 1
}

export const DEFAULT_DANMAKU_COMPOSE: DanmakuComposeStyle = {
  fontSize: 25,
  mode: "scroll",
  color: "#FFFFFF"
}
