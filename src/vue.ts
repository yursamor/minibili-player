import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch, type PropType } from "vue"
import { BiliPlayer } from "./ui/BiliPlayer"
import type {
  DanmakuComposeStyle,
  DanmakuItem,
  DanmakuOptions,
  DanmakuRenderConfig,
  DanmakuSendPayload,
  MseOptions,
  PlayerStats,
  QualityOption
} from "./types"

export const BiliPlayerVue = defineComponent({
  name: "BiliPlayer",
  props: {
    src: { type: String, default: "" },
    poster: { type: String, default: "" },
    title: { type: String, default: "" },
    autoplay: { type: Boolean, default: false },
    muted: { type: Boolean, default: undefined as boolean | undefined },
    loop: { type: Boolean, default: false },
    autoNext: { type: Boolean, default: false },
    hasNext: { type: Boolean, default: false },
    volume: { type: Number, default: undefined as number | undefined },
    playbackRates: { type: Array as PropType<number[]>, default: undefined },
    playbackRate: { type: Number, default: 1 },
    qualities: { type: Array as PropType<QualityOption[]>, default: undefined },
    themeColor: { type: String, default: "#00aeec" },
    autoHideDelay: { type: Number, default: 3000 },
    rememberSettings: { type: Boolean, default: true },
    shortcuts: { type: Boolean, default: true },
    contextMenu: { type: Boolean, default: true },
    showWidescreen: { type: Boolean, default: true },
    showWebFullscreen: { type: Boolean, default: true },
    showPip: { type: Boolean, default: true },
    mse: { type: [Boolean, Object] as PropType<boolean | MseOptions>, default: true },
    danmaku: { type: [Boolean, Object] as PropType<boolean | DanmakuOptions>, default: true },
    onlineCount: { type: Number, default: 0 },
    totalDanmakuCount: { type: Number, default: 0 },
    canSendDanmaku: { type: Boolean, default: true }
  },
  emits: [
    "ready",
    "play",
    "pause",
    "ended",
    "timeupdate",
    "seeking",
    "seeked",
    "waiting",
    "canplay",
    "volumechange",
    "ratechange",
    "qualitychange",
    "next",
    "widescreenchange",
    "webfullscreenchange",
    "fullscreenchange",
    "pipchange",
    "loopchange",
    "autonextchange",
    "mirrorchange",
    "mse-mode",
    "mse-stats",
    "danmaku-toggle",
    "danmaku-send",
    "danmaku-config",
    "danmaku-style",
    "auth-login",
    "auth-register",
    "error"
  ],
  setup(props, { emit, expose }) {
    const containerRef = ref<HTMLElement | null>(null)
    let instance: BiliPlayer | null = null

    onMounted(() => {
      if (!containerRef.value) return

      const baseDm: boolean | DanmakuOptions =
        typeof props.danmaku === "boolean"
          ? props.danmaku
            ? {
                onlineCount: props.onlineCount,
                totalCount: props.totalDanmakuCount,
                canSend: props.canSendDanmaku
              }
            : false
          : {
              ...props.danmaku,
              onlineCount: props.danmaku.onlineCount ?? props.onlineCount,
              totalCount: props.danmaku.totalCount ?? props.totalDanmakuCount,
              canSend: props.danmaku.canSend ?? props.canSendDanmaku
            }

      instance = new BiliPlayer({
        container: containerRef.value,
        src: props.src || undefined,
        poster: props.poster || undefined,
        title: props.title || undefined,
        autoplay: props.autoplay,
        muted: props.muted,
        loop: props.loop,
        autoNext: props.autoNext,
        hasNext: props.hasNext,
        volume: props.volume,
        playbackRates: props.playbackRates,
        playbackRate: props.playbackRate,
        qualities: props.qualities,
        themeColor: props.themeColor,
        autoHideDelay: props.autoHideDelay,
        rememberSettings: props.rememberSettings,
        shortcuts: props.shortcuts,
        contextMenu: props.contextMenu,
        showWidescreen: props.showWidescreen,
        showWebFullscreen: props.showWebFullscreen,
        showPip: props.showPip,
        mse: props.mse,
        danmaku: baseDm
      })

      instance.on("ready", (p) => emit("ready", p))
      instance.on("play", () => emit("play"))
      instance.on("pause", () => emit("pause"))
      instance.on("ended", () => emit("ended"))
      instance.on("timeupdate", (p) => emit("timeupdate", p))
      instance.on("seeking", (p) => emit("seeking", p))
      instance.on("seeked", (p) => emit("seeked", p))
      instance.on("waiting", () => emit("waiting"))
      instance.on("canplay", () => emit("canplay"))
      instance.on("volumechange", (p) => emit("volumechange", p))
      instance.on("ratechange", (p) => emit("ratechange", p))
      instance.on("qualitychange", (p) => emit("qualitychange", p))
      instance.on("next", () => emit("next"))
      instance.on("widescreenchange", (p) => emit("widescreenchange", p))
      instance.on("webfullscreenchange", (p) => emit("webfullscreenchange", p))
      instance.on("fullscreenchange", (p) => emit("fullscreenchange", p))
      instance.on("pipchange", (p) => emit("pipchange", p))
      instance.on("loopchange", (p) => emit("loopchange", p))
      instance.on("autonextchange", (p) => emit("autonextchange", p))
      instance.on("mirrorchange", (p) => emit("mirrorchange", p))
      instance.on("mse:mode", (p) => emit("mse-mode", p))
      instance.on("mse:stats", (p: PlayerStats) => emit("mse-stats", p))
      instance.on("danmaku:toggle", (p) => emit("danmaku-toggle", p))
      instance.on("danmaku:send", (p: DanmakuSendPayload) => emit("danmaku-send", p))
      instance.on("danmaku:config", (p: DanmakuRenderConfig) => emit("danmaku-config", p))
      instance.on("danmaku:style", (p: DanmakuComposeStyle) => emit("danmaku-style", p))
      instance.on("auth:login", () => emit("auth-login"))
      instance.on("auth:register", () => emit("auth-register"))
      instance.on("error", (p) => emit("error", p))
    })

    watch(
      () => props.src,
      (nextSrc) => {
        if (instance && nextSrc) {
          instance.setSrc(nextSrc, { autoplay: props.autoplay, poster: props.poster })
        }
      }
    )

    watch(
      () => props.poster,
      (nextPoster) => {
        if (instance && nextPoster !== undefined) {
          instance.setPoster(nextPoster)
        }
      }
    )

    watch(
      () => props.hasNext,
      (val) => {
        instance?.setHasNext(val)
      }
    )

    watch(
      () => props.autoNext,
      (val) => {
        instance?.setAutoNext(val)
      }
    )

    watch(
      () => [props.onlineCount, props.totalDanmakuCount] as const,
      ([onlineCount, totalCount]) => {
        instance?.setDanmakuCounts({ onlineCount, totalCount })
      }
    )

    watch(
      () => props.canSendDanmaku,
      (val) => {
        instance?.setCanSendDanmaku(val)
      }
    )

    onBeforeUnmount(() => {
      instance?.destroy()
      instance = null
    })

    expose({
      getPlayer: () => instance,
      play: () => instance?.play(),
      pause: () => instance?.pause(),
      seek: (sec: number) => instance?.seek(sec),
      setDanmaku: (items: DanmakuItem[]) => instance?.setDanmaku(items),
      appendDanmaku: (items: DanmakuItem[]) => instance?.appendDanmaku(items),
      sendDanmaku: (item: DanmakuItem) => instance?.sendDanmaku(item),
      clearDanmaku: () => instance?.clearDanmaku(),
      setDanmakuEnabled: (enabled: boolean) => instance?.setDanmakuEnabled(enabled),
      updateDanmakuConfig: (cfg: Partial<DanmakuRenderConfig>) =>
        instance?.updateDanmakuConfig(cfg),
      getCurrentTime: () => instance?.getCurrentTime() ?? 0,
      getDuration: () => instance?.getDuration() ?? 0,
      getStats: () => instance?.getStats()
    })

    return () => h("div", { ref: containerRef, style: { width: "100%" } })
  }
})

export { BiliPlayerVue as BiliPlayer }
export default BiliPlayerVue
