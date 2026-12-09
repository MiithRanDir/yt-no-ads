# YT No Ads

เว็บเล่น YouTube แบบไม่มี banner/โฆษณารอบข้าง — ค้นหาเหมือน YouTube กดเล่นผ่าน `youtube-nocookie.com`

## ขอ API Key (ฟรี)

1. ไป https://console.cloud.google.com → สร้าง project
2. Enable **YouTube Data API v3**
3. Credentials → Create API key → copy key

## รัน local

```bash
cp .env.example .env   # ใส่ VITE_YT_API_KEY=xxx
npm install
npm run dev            # http://localhost:5173
npm run build          # ตรวจ build ผ่าน
```

## Deploy Vercel

```bash
npx vercel
# หรือ push ขึ้น GitHub → Import ใน vercel.com
# ตั้ง Env: YT_API_KEY = <key เดียวกัน> (ห้ามใช้ VITE_ นำหน้าใน prod — proxy อ่านฝั่ง server)
```

## คีย์ลัด (ตอนมีเพลงเล่น)

| คีย์ | ทำอะไร |
|---|---|
| `Space` / `K` | เล่น / หยุด |
| `M` | ปิด/เปิดเสียง |
| `←` / `→` | ถอย / ไป 5 วิ (Shift = 10 วิ) |
| `↑` / `↓` | เสียง +10 / −10 |
| `Shift+N` / `Shift+P` | เพลงถัดไป / ก่อนหน้า |
| `L` | เล่นเพลงเดิมซ้ำ (loop) |
| `A` | สลับโหมด 🎧 เสียงอย่างเดียว |
| `C` | สลับ 🚗 โหมดรถ |
| `F` | เต็มจอ (ถ้าย่ออยู่ = ขยายก่อน) |
| `🗕` / `Esc` | ย่อลงแถบล่าง / ปิด player |

กดข้ามได้ตอน focus ไม่ได้อยู่ในช่องพิมพ์ — ไม่ดักคีย์ใน SearchBar

## Media Session

รองรับ `play / pause / previoustrack / nexttrack / seekbackward / seekforward / seekto / toggleplaypause` + อัปเดต `positionState` ทุกวิ — ใช้งานได้กับหน้าจอล็อก iOS/Android, หูฟังบลูทูธ, CarPlay/Android Auto และปุ่มมีเดียบนคีย์บอร์ด

**ปุ่ม media hardware (Fn+Prev/Next) ตอนอยู่เบื้องหลัง:** YouTube เล่นใน iframe ข้าม origin → media session เป็นของ iframe ไม่ใช่ parent ทำให้ handler บน parent ไม่ถูกเรียก (Spotify ใช้งานได้เพราะเล่นใน top document เอง) — แก้โดยเปิด `<audio>` เงียบวนซ้ำใน parent (`src/lib/silentAudio.ts`) ให้ parent เป็น active media session → media keys route มาที่ parent แล้ว handler ทำงานจริง

## Mix / Radio 🎲

กดปุ่ม **🎲** บนการ์ดเพลง (หรือปุ่ม **🎲 Mix** ในหน้า player) เพื่อเริ่ม "Mix" แบบ YouTube — เว็บจะดึง **radio/autoplay queue** ของคลิปนั้น (~20 เพลง) มาเล่นต่ออัตโนมัติ และ **เติม queue ให้เองเรื่อยๆ เมื่อใกล้หมด (endless)** โดย seed รอบถัดไปจากเพลงที่กำลังจะเล่น

- ไม่ต้อง login Gmail — ใช้ **Innertube** (`youtubei/v1/next`) endpoint ภายในของ YouTube ผ่าน proxy `/api/radio`
- **ไม่กิน Data API quota** (คนละ endpoint กับ search/trending) กด Mix ได้ไม่จำกัดโควตา
 - ทำงานทั้งตอน `npm run dev` (มี vite middleware) และตอน deploy บน Vercel (`api/radio.ts`)
- ข้อจำกัด: เป็น API ภายใน (unofficial) — ถ้า YouTube เปลี่ยนโครง JSON วันหนึ่ง ฝั่ง parser เดินหา `lockupViewModel` แบบ recursive + fallback renderer เก่า + ลอง client WEB→MWEB→ANDROID (ทน datacenter IP) แต่ควรเทสซ้ำทุก 1-2 เดือน เทส: `node --experimental-strip-types scripts/radio-test.ts`
- ⚠️ `api/radio.ts` ต้อง **self-contained** (ห้าม import จาก `src/`) — Vercel zero-config ไม่ bundle import ข้ามโฟลเดอร์ `api/` จะ 500 ตัวเปล่า
- Mix ใช้ลำดับที่ YouTube แนะนำตรงๆ (ไม่ผ่าน smart shuffle) — ปุ่ม 🔀 จะซ่อนตอนเป็น Mix

## หมายเหตุ

- ไม่มี key → หน้า Trending จะว่าง แต่ code ไม่พัง; ช่อง search จะแจ้งเตือนให้ใส่ key
- History เก็บใน localStorage สูงสุด 20 รายการ
- ใช้ plain CSS แทน Tailwind (ตั้งใจลด dep — ใส่ Tailwind ทีหลังได้ถ้าดีไซน์ซับซ้อน)
