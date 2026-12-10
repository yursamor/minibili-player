import { BiliPlayer, type DanmakuItem } from "../src/index"

const demoLog = document.getElementById("demoLog")!
const demoPage = document.getElementById("demoPage")!

function log(msg: string) {
  const ts = new Date().toLocaleTimeString()
  demoLog.textContent = `[${ts}] ${msg}\n${demoLog.textContent}`
}

const localMseSample = `${window.location.origin}/sample.mp4`
const liveR2Sample =
  "https://minibili-r2-1.20033999.xyz/video/chunk/2026/12/05/8135e0c2bfb4996a392a3a7a58fcf03179962c8b57cf88dbc17506768af8170e.mp4"

const sampleVideo =
  new URLSearchParams(window.location.search).get("src") === "r2" ? liveR2Sample : localMseSample

const sampleDanmaku: DanmakuItem[] = [
  { id: "d1", text: "前方高能！！Minibili 架构解析", time: 500, mode: "scroll", color: "#FFFFFF" },
  { id: "d2", text: "这播放器跟 B 站几乎一模一样啊", time: 1200, mode: "top", color: "#00AEEC" },
  {
    id: "d3",
    text: "支持 mp4box MSE Range 分片预加载",
    time: 2000,
    mode: "scroll",
    color: "#FFD302"
  },
  { id: "d4", text: "666666666666", time: 2800, mode: "scroll", color: "#A0EE00" },
  { id: "d5", text: "底部固定弹幕测试", time: 3500, mode: "bottom", color: "#89D5FF" },
  { id: "d6", text: "长按画面试试 2.0x 倍速播放", time: 4500, mode: "scroll", color: "#FFFFFF" }
]

let loggedIn = true

const player = new BiliPlayer({
  container: "#playerHost",
  src: sampleVideo,
  hasNext: true,
  mse: {
    enabled: true,
    maxBufferLength: 30,
    minBufferLength: 10
  },
  danmaku: {
    mode: "builtin",
    onlineCount: 42,
    totalCount: sampleDanmaku.length,
    canSend: loggedIn,
    items: sampleDanmaku
  }
})

player.on("ready", ({ mode }) => log(`ready (engine=${mode})`))
player.on("mse:mode", ({ mode, reason }) =>
  log(`mse:mode -> ${mode}${reason ? ` (${reason})` : ""}`)
)
player.on("widescreenchange", ({ widescreen }) => {
  demoPage.classList.toggle("is-wide", widescreen)
  log(`widescreen -> ${widescreen}`)
})
player.on("danmaku:send", (p) =>
  log(`danmaku:send -> "${p.text}" @ ${p.time}ms (${p.mode}, ${p.color})`)
)
player.on("next", () => log("next video requested"))
player.on("auth:login", () => log("auth:login clicked"))
player.on("auth:register", () => log("auth:register clicked"))
player.on("error", (err) => log(`error: ${err.code} ${err.message}`))

document.getElementById("btnToggleAuth")?.addEventListener("click", () => {
  loggedIn = !loggedIn
  player.setCanSendDanmaku(loggedIn)
  log(`canSendDanmaku -> ${loggedIn}`)
})

document.getElementById("btnToggleStats")?.addEventListener("click", () => {
  player.toggleStats()
})

document.getElementById("btnFireDanmu")?.addEventListener("click", () => {
  player.sendDanmaku({
    id: `live_${Date.now()}`,
    text: `实时测试弹幕 ${new Date().toLocaleTimeString()}`,
    time: Math.floor(player.getCurrentTime() * 1000),
    mode: "scroll",
    color: "#00AEEC",
    prior: true
  })
})

;(window as unknown as { __player?: BiliPlayer }).__player = player
