// 🎲 Mix/Radio — single source of truth (Vercel-safe: ห้าม import จากนอก api/)
// ดึง radio/autoplay queue ของคลิป seed ผ่าน Innertube `youtubei/v1/next` (ไม่ต้อง login, ไม่กิน Data API quota)
// ใช้ได้ 3 ทาง: Vercel function (default export) · vite dev middleware · unit test — ทั้งหมดเรียก fetchRadioQueue ตัวนี้
//
// ทำไม self-contained: Vercel zero-config ไม่ bundle import ที่ชี้ไปนอกโฟลเดอร์ api/ → 500 ตัวเปล่าตอนรัน
// (ยืนยัน 2026-12-09: /api/search ที่ไม่ import จาก src = 200, /api/radio ที่ import ../src = 500)

export interface RadioItem {
  id: string
  title: string
  channel: string
  thumb: string
}

const INERTUBE_NEXT = 'https://www.youtube.com/youtubei/v1/next?prettyPrint=false'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36'
const MAX = 50
const VID = /^[A-Za-z0-9_-]{11}$/

// clients ที่ลองตามลำดับ — WEB คืน lockupViewModel; ANDROID/MWEB เป็น fallback เผื่อ IP datacenter โดนบล็อก
const CLIENTS: Array<[string, string]> = [
  ['WEB', '2.20240101.00.00'],
  ['MWEB', '2.20240101.00.00'],
  ['ANDROID', '20.10.38'],
]

// เดิน JSON ทั้งต้นไม้ เก็บค่าทุก object ที่อยู่ใต้ property ชื่อ `key`
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function deepFind(node: unknown, key: string, acc: any[]): void {
  if (Array.isArray(node)) {
    for (const x of node) deepFind(x, key, acc)
    return
  }
  if (node && typeof node === 'object') {
    const o = node as Record<string, unknown>
    for (const k of Object.keys(o)) {
      const v = o[k]
      if (k === key && v && typeof v === 'object') acc.push(v)
      else deepFind(v, key, acc)
    }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function str(o: any, path: (string | number)[]): string {
  let c = o
  for (const p of path) {
    if (c == null || typeof c !== 'object') return ''
    c = c[p]
  }
  return typeof c === 'string' ? c : ''
}

// title ของ renderer เก่าเป็นได้ทั้ง {simpleText} และ {runs:[{text}]}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function legacyText(o: any): string {
  if (!o || typeof o !== 'object') return ''
  if (typeof o.simpleText === 'string') return o.simpleText
  if (Array.isArray(o.runs)) return o.runs.map((r: { text?: string }) => r?.text ?? '').join('')
  return ''
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapLockup(lk: any): RadioItem | null {
  const id = typeof lk?.contentId === 'string' ? lk.contentId : ''
  if (!VID.test(id)) return null
  const title = str(lk, ['metadata', 'lockupMetadataViewModel', 'title', 'content'])
  if (!title) return null
  const channel = str(lk, ['metadata', 'lockupMetadataViewModel', 'metadata', 'contentMetadataViewModel', 'metadataRows', 0, 'metadataParts', 0, 'text', 'content'])
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const srcs: any[] = lk?.contentImage?.thumbnailViewModel?.image?.sources ?? []
  const thumb = (srcs.length ? srcs[srcs.length - 1]?.url : '') || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`
  return { id, title, channel, thumb }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapLegacy(v: any): RadioItem | null {
  const id = typeof v?.videoId === 'string' ? v.videoId : ''
  if (!VID.test(id)) return null
  const title = legacyText(v?.title)
  if (!title) return null
  const channel = legacyText(v?.ownerText) || legacyText(v?.longBylineText) || (typeof v?.author === 'string' ? v.author : '')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ths: any[] = v?.thumbnail?.thumbnails ?? []
  const thumb = (ths.length ? ths[ths.length - 1]?.url : '') || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`
  return { id, title, channel, thumb }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parseRadio(json: unknown, seedId: string): RadioItem[] {
  const out: RadioItem[] = []
  const seen = new Set<string>([seedId])
  const push = (it: RadioItem | null) => {
    if (!it || seen.has(it.id) || out.length >= MAX) return
    seen.add(it.id)
    out.push(it)
  }
  // ใช้ lockupViewModel ก่อน (autoplay queue ของ WEB) ถ้าไม่มีค่อย fallback renderer เก่า
  const lockups: any[] = []
  deepFind(json, 'lockupViewModel', lockups)
  if (lockups.length) {
    for (const lk of lockups) push(mapLockup(lk))
  } else {
    const legacy: any[] = []
    deepFind(json, 'playlistVideoRenderer', legacy)
    deepFind(json, 'videoRenderer', legacy)
    for (const v of legacy) push(mapLegacy(v))
  }
  return out
}

async function nextOnce(videoId: string, name: string, version: string, fetchImpl: typeof fetch): Promise<unknown> {
  const body = JSON.stringify({ context: { client: { clientName: name, clientVersion: version, hl: 'th', gl: 'TH' } }, videoId })
  const r = await fetchImpl(INERTUBE_NEXT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': UA },
    body,
  })
  if (!r.ok) throw new Error(`innertube ${name} HTTP ${r.status}`)
  return r.json()
}

export async function fetchRadioQueue(videoId: string, fetchImpl: typeof fetch = globalThis.fetch): Promise<RadioItem[]> {
  if (!VID.test(videoId)) throw new Error('videoId ไม่ถูกต้อง')
  let lastErr: unknown
  for (const [name, version] of CLIENTS) {
    try {
      const json = await nextOnce(videoId, name, version, fetchImpl)
      const items = parseRadio(json, videoId)
      if (items.length) return items // client นี้ให้ผล → จบ
      lastErr = new Error(`${name}: 0 รายการ`)
    } catch (e) {
      lastErr = e // ลอง clientถัดไป
    }
  }
  if (lastErr instanceof Error && lastErr.message.includes('HTTP')) throw lastErr
  return [] // ทุก client คืนว่าง (ไม่ใช่ error) → ผู้เรียกตัดสินใจ fallback เอง
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'method not allowed' })
    return
  }
  const videoId = String(req.query?.videoId ?? '')
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    res.status(400).json({ error: 'missing or invalid videoId' })
    return
  }
  try {
    const items = await fetchRadioQueue(videoId)
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=120')
    res.status(200).json({ items })
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? `ดึง Mix ไม่สำเร็จ: ${e.message}` : 'ดึง Mix ไม่สำเร็จ' })
  }
}

export const __test = { parseRadio, mapLockup, mapLegacy }
