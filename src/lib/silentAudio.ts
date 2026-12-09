// ponytail: YouTube เล่นใน iframe ข้าม origin → media session เป็นของ iframe ไม่ใช่ parent (ตาม docs Chrome/web.dev)
// ผล: OS hardware media keys (Fn+Prev/Next) route ไปที่ iframe → setActionHandler บน parent ไม่ถูกเรียก
// ทางแก้: เปิด <audio> เงียบวนซ้ำใน top document ให้ parent กลายเป็น "active media session"
// → Chrome ส่ง media keys มาที่ parent แล้ว handler ของเรา (next/prev/play/pause/seek) ทำงานจริง
// (เทคนิค silent keep-alive แรงพอ override media app อื่น — อ้างอิงงานจริงที่ "breaks Spotify")
//
// WAV = 16-bit PCM mono 8kHz, 400 samples ทั้งหมด = 0 (digital silence ล้วน) → ไม่มีเสียงรั่ว
const SILENT_WAV =
  'data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YSADAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=='

let el: HTMLAudioElement | null = null
let retrying = false

function tryPlay(): void {
  if (!el) return
  el.play().catch(() => {
    // autoplay ถูกบล็อก (ยังไม่มี user gesture) → ลองใหม่ตอน interaction ถัดไปครั้งเดียว
    if (retrying || typeof window === 'undefined') return
    retrying = true
    const again = () => {
      retrying = false
      window.removeEventListener('pointerdown', again)
      window.removeEventListener('keydown', again)
      tryPlay()
    }
    window.addEventListener('pointerdown', again)
    window.addEventListener('keydown', again)
  })
}

// เรียกตอน Player mount / ตอนเริ่ม playing — ให้ parent ถือ media session ไว้ตลอด
export function ensureSilentAudio(): void {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return
  if (!el) {
    el = new Audio(SILENT_WAV)
    el.loop = true
    el.volume = 1 // samples เป็น 0 ทั้งหมด → เงียบจริง ไม่มีเสียงออก
    el.setAttribute('aria-hidden', 'true')
  }
  if (el.paused) tryPlay()
}

// เรียกตอน Player unmount — ปล่อย media session คืน (กันแท็บขึ้นไอคอน "กำลังเล่น" ตอนไม่มีเพลง)
export function stopSilentAudio(): void {
  if (!el) return
  try { el.pause() } catch { /* ข้าม */ }
  try { el.currentTime = 0 } catch { /* ข้าม */ }
}
