import { describe, expect, it, vi } from "vitest"
import { TypedEventEmitter } from "../src/utils/events"
import { clamp, escapeHtml, formatBytes, formatTime } from "../src/utils/format"

describe("format utilities", () => {
  it("formats seconds cleanly", () => {
    expect(formatTime(0)).toBe("00:00")
    expect(formatTime(6)).toBe("00:06")
    expect(formatTime(255)).toBe("04:15")
    expect(formatTime(3661)).toBe("01:01:01")
    expect(formatTime(-5)).toBe("00:00")
    expect(formatTime(Number.NaN)).toBe("00:00")
  })

  it("formats bytes cleanly", () => {
    expect(formatBytes(0)).toBe("0 B")
    expect(formatBytes(512)).toBe("512 B")
    expect(formatBytes(1024 * 1024)).toBe("1.00 MB")
  })

  it("clamps values safely", () => {
    expect(clamp(5, 0, 10)).toBe(5)
    expect(clamp(-3, 0, 10)).toBe(0)
    expect(clamp(99, 0, 10)).toBe(10)
    expect(clamp(Number.NaN, 1, 10)).toBe(1)
  })

  it("escapes HTML special characters", () => {
    expect(escapeHtml(`<script>"a"&'b'</script>`)).toBe(
      "&lt;script&gt;&quot;a&quot;&amp;&#39;b&#39;&lt;/script&gt;"
    )
  })
})

describe("TypedEventEmitter", () => {
  it("subscribes, emits, unsubscribes, and supports once", () => {
    const emitter = new TypedEventEmitter<{
      ping: { n: number }
      empty: void
    }>()

    const fn = vi.fn()
    const onceFn = vi.fn()
    const off = emitter.on("ping", fn)
    emitter.once("ping", onceFn)

    emitter.emit("ping", { n: 1 })
    emitter.emit("ping", { n: 2 })
    expect(fn).toHaveBeenCalledTimes(2)
    expect(onceFn).toHaveBeenCalledTimes(1)

    off()
    emitter.emit("ping", { n: 3 })
    expect(fn).toHaveBeenCalledTimes(2)

    const emptyFn = vi.fn()
    emitter.on("empty", emptyFn)
    emitter.emit("empty")
    expect(emptyFn).toHaveBeenCalledTimes(1)
  })
})
