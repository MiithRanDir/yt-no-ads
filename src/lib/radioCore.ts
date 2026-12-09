// ponytail: "Mix" แบบ YouTube = radio/autoplay queue ของคลิป seed 1 ตัว
// ดึงจาก Innertube (internal API ของ YouTube) ผ่าน endpoint `youtubei/v1/next` — ไม่ต้อง login, ไม่กิน Data API quota
// ข้อจำกัด: เป็น API ภายใน (unofficial) โครง JSON อาจเปลี่ยนได้ → parse แบบ recursive หา lockupViewModel
// (YouTube รุ่นใหม่เลิกใช้ videoRenderer/playlistVideoRenderer แล้ว เปลี่ยนเป็น lockupViewModel)

export interface RadioItem {
  id: string
  title: string
  channel: string
  thumb: string
}

const INERTUBE_NEXT = 'https://www.youtube.com/youtubei/v1/next?prettyPrint=false'
// clientVersion เก่ายังใช้ได้จริง (ทดสอบ 2026-12-09) → hardcode ได้ ไม่ต้อง scrape ทุก request
const CLIENT_VERSION = '2.20240101.00.00'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36'
const MAX = 50

const VID = /^[A-Za-z0-9_-]{11}$/

// เดิน JSON ทั้งต้นไม้ เก็บเฉพาะ object ที่อยู่ใน key `lockupViewModel`
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function collectLockups(node: unknown, acc: any[]): void {
  if (Array.isArray(node)) {
    for (const x of node) collectLockups(x, acc)
    return
  }
  if (node && typeof node === 'object') {
    const o = node as Record<string, unknown>
    for (const k of Object.keys(o)) {
      const v = o[k]
      if (k === 'lockupViewModel' && v && typeof v === 'object') acc.push(v)
      else collectLockups(v, acc)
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
function parseRadio(json: unknown, seedId: string): RadioItem[] {
  const acc: any[] = []
  collectLockups(json, acc)
  const seen = new Set<string>([seedId])
  const out: RadioItem[] = []
  for (const lk of acc) {
    const item = mapLockup(lk)
    if (!item || seen.has(item.id)) continue
    seen.add(item.id)
    out.push(item)
    if (out.length >= MAX) break
  }
  return out
}

export async function fetchRadioQueue(
  videoId: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<RadioItem[]> {
  if (!VID.test(videoId)) throw new Error('videoId ไม่ถูกต้อง')
  const body = JSON.stringify({
    context: { client: { clientName: 'WEB', clientVersion: CLIENT_VERSION, hl: 'th', gl: 'TH' } },
    videoId,
  })
  const r = await fetchImpl(INERTUBE_NEXT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': UA },
    body,
  })
  if (!r.ok) throw new Error(`innertube HTTP ${r.status}`)
  const json = (await r.json()) as unknown
  return parseRadio(json, videoId)
}

// expose ไว้เทส pure logic (ไม่ต้องยิงเน็ต)
export const __test = { parseRadio, collectLockups, mapLockup }
