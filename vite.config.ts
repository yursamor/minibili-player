import { createReadStream, existsSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { defineConfig, type Plugin } from "vite"
import dts from "vite-plugin-dts"

function localSampleMp4Plugin(): Plugin {
  const samplePath = resolve(__dirname, "../minibili-architecture.mp4")
  return {
    name: "local-sample-mp4",
    configureServer(server) {
      server.middlewares.use("/sample.mp4", (req, res, next) => {
        if (!existsSync(samplePath)) return next()
        const stat = statSync(samplePath)
        const total = stat.size
        const range = req.headers.range
        res.setHeader("Accept-Ranges", "bytes")
        res.setHeader("Content-Type", "video/mp4")
        res.setHeader("Access-Control-Allow-Origin", "*")
        res.setHeader("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges")

        if (range) {
          const m = range.match(/bytes=(\d+)-(\d*)/)
          if (!m) {
            res.statusCode = 416
            res.end()
            return
          }
          const start = Number(m[1])
          const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1
          if (start >= total || start > end) {
            res.statusCode = 416
            res.setHeader("Content-Range", `bytes */${total}`)
            res.end()
            return
          }
          res.statusCode = 206
          res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`)
          res.setHeader("Content-Length", String(end - start + 1))
          createReadStream(samplePath, { start, end }).pipe(res)
        } else {
          res.statusCode = 200
          res.setHeader("Content-Length", String(total))
          createReadStream(samplePath).pipe(res)
        }
      })
    }
  }
}

export default defineConfig(({ command }) => {
  if (command === "serve" && !process.env.VITEST) {
    return {
      root: resolve(__dirname, "demo"),
      plugins: [localSampleMp4Plugin()],
      server: {
        port: 4173,
        host: "127.0.0.1"
      }
    }
  }

  return {
    plugins: [
      dts({
        include: ["src/**/*.ts"],
        outDir: "dist",
        insertTypesEntry: true
      })
    ],
    build: {
      lib: {
        entry: {
          index: resolve(__dirname, "src/index.ts"),
          vue: resolve(__dirname, "src/vue.ts")
        },
        formats: ["es", "cjs"],
        fileName: (format, entryName) => `${entryName}.${format === "es" ? "js" : "cjs"}`,
        cssFileName: "style"
      },
      cssCodeSplit: false,
      sourcemap: true,
      rollupOptions: {
        external: ["vue", "mp4box"],
        output: {
          exports: "named"
        }
      }
    }
  }
})
