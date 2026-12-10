# @yursamor/bili-player

A Bilibili (`bpx-player`) inspired HTML5 video player with a built-in high-DPI Canvas 2D danmaku engine and an `mp4box`-powered MSE segmented MP4 loader.

## Features

- **Bilibili `bpx-player` UI & UX**: 100px gradient bottom mask, 36px compact control bar, `#00AEEC` 2px→4px hover-expanding progress bar with floating time preview & 2px auto-hidden mini progress bar, playback speed menu, vertical `#00AEEC` volume popover with `localStorage` persistence, settings popover (loop, auto-next, mirror flip, aspect ratio, MSE toggle, live video stats), Picture-in-Picture, widescreen mode, web fullscreen, native fullscreen (with iOS Safari fallback), right-click menu, long-press 2x speed pill, and full keyboard shortcuts.
- **Built-in MSE MP4 Segmented Loader (`mp4box`)**: Progressive HTTP `Range` probing (supports both faststart and tail-`moov` MP4s), real-time MP4 → fMP4 transmuxing, configurable `maxBufferLength` / `minBufferLength` / `backBufferLength` window control, RAP keyframe seeking, memory eviction, and automatic fallback to native `<video>` when MSE/Range/CORS is unavailable.
- **Built-in High-DPI Canvas 2D Danmaku Engine**: Scroll, top, and bottom modes with anti-overlap lane allocation, opacity/area/speed/type blocking/keyword shielding/smart shield grade, 46px unified sending bar + fullscreen inline sending bar, guest login prompt mode, and `"external"` mode for third-party renderers (e.g. `fly-barrage`).
- **Framework-Agnostic Core + Vue 3 Wrapper**: Ships ESM, CJS, full TypeScript definitions, and an optional `@yursamor/bili-player/vue` wrapper.

## Installation

```bash
npm install @yursamor/bili-player
```

## Quick Start (Vanilla JS / TypeScript)

```ts
import { BiliPlayer } from "@yursamor/bili-player"
import "@yursamor/bili-player/style.css"

const player = new BiliPlayer({
  container: "#player",
  src: "https://example.com/video.mp4",
  mse: {
    enabled: true,
    maxBufferLength: 30,
    minBufferLength: 10
  },
  danmaku: {
    mode: "builtin",
    onlineCount: 128,
    totalCount: 42,
    items: [
      { id: "1", text: "前方高能！", time: 1500, mode: "scroll", color: "#FFFFFF" },
      { id: "2", text: "B站同款播放器", time: 3000, mode: "top", color: "#00AEEC" }
    ]
  }
})

player.on("danmaku:send", ({ text, time, mode, color, fontSize }) => {
  console.log("Send danmaku:", { text, time, mode, color, fontSize })
})
```

## Quick Start (Vue 3 / Nuxt 3)

```vue
<script setup lang="ts">
import { BiliPlayer } from "@yursamor/bili-player/vue"
import "@yursamor/bili-player/style.css"
</script>

<template>
  <BiliPlayer
    src="https://example.com/video.mp4"
    :online-count="12"
    :total-danmaku-count="88"
    :mse="{ enabled: true, maxBufferLength: 30, minBufferLength: 10 }"
    @danmaku-send="onDanmakuSend"
    @widescreenchange="onWidescreenChange"
  />
</template>
```

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `Space` / `K` | Play / Pause |
| `←` / `→` | Seek -5s / +5s |
| `↑` / `↓` | Volume +10% / -10% |
| `F` | Toggle Fullscreen |
| `W` | Toggle Web Fullscreen |
| `M` | Toggle Mute |
| `D` | Toggle Danmaku |
| Hold mouse on stage | 2.0x Fast Forward |

## License

MIT
