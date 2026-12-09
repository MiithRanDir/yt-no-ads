import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { fetchRadioQueue } from './src/lib/radioCore'

// ponytail: dev middleware ให้ /api/radio ทำงานตอน `npm run dev` (Vercel proxy มีแค่ตอน deploy/vercel dev)
// logic เดียวกับ api/radio.ts — ใช้ shared fetchRadioQueue
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function radioDev(): Plugin {
  return {
    name: 'radio-dev',
    configureServer(server) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      server.middlewares.use(async (req: any, res: any, next: () => void) => {
        const u = new URL(req.url ?? '', 'http://localhost')
        if (u.pathname !== '/api/radio') return next()
        const videoId = u.searchParams.get('videoId') ?? ''
        if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
          res.statusCode = 400
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'invalid videoId' }))
          return
        }
        try {
          const items = await fetchRadioQueue(videoId)
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ items }))
        } catch (e) {
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: e instanceof Error ? e.message : 'radio failed' }))
        }
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), radioDev()],
})
