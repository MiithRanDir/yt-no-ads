import { fetchRadioQueue } from '../src/lib/radioCore'

// Vercel serverless proxy — radio/autoplay queue ของคลิป seed (Innertube `next`)
// GET /api/radio?videoId=XXXXXXXXXXX → { items: RadioItem[] }
// ไม่ต้องมี YT_API_KEY (คนละ endpoint กับ Data API) และไม่กิน Data API quota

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
    // mix เปลี่ยนตามเวลาแต่ไม่ถี่มาก — cache สั้นกันบึม
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=120')
    res.status(200).json({ items })
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? `ดึง Mix ไม่สำเร็จ: ${e.message}` : 'ดึง Mix ไม่สำเร็จ' })
  }
}
