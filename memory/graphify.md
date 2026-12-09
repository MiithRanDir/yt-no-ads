# Graphify yt-no-ads

- Entry: src/App.tsx -> SearchBar -> youtube.ts -> VideoCard list -> Player (nocookie)
- Media keys (2026-12-09): Player.tsx ตั้ง `navigator.mediaSession` handlers + metadata + playbackState แต่ YouTube เล่นใน **iframe ข้าม origin → media session เป็นของ iframe** (docs web.dev) → OS hardware keys (Fn+Prev/Next) ไม่เรียก handler ของ parent → เพิ่ม `src/lib/silentAudio.ts` เปิด `<audio>` WAV เงียบ (data URI, 800B zero samples) loop ใน parent ให้ parent เป็น active media session → keys route มาถูก; `ensureSilentAudio()` เรียกตอน Player mount + ทุกครั้งที่ playing=true, `stopSilentAudio()` ตอน unmount; **ข้อจำกัด: hardware-key routing จริงทดสอบไม่ได้ใน CLI —ต้องยืนยันบนเบราว์เซอร์จริง**
- Service: src/lib/youtube.ts (searchVideos/getTrending/fetchPlaylistItems cache via videoCache.ts)
- Mix/Radio 🎲 (2026-12-09): **single source = `api/radio.ts`** (self-contained — ห้าม import จากนอก api/ เพราะ Vercel zero-config ไม่ bundle import ข้ามโฟลเดอร์ → 500 ตัวเปล่า) `fetchRadioQueue(videoId)` ยิง Innertube `youtubei/v1/next` (ไม่ต้อง login, ไม่กิน Data API quota) → recursive หา `lockupViewModel` (หลัก) fallback `playlistVideoRenderer`/`videoRenderer` → map {id,title,channel,thumb} → dedupe/drop seed/cap 50; ลอง client WEB→MWEB→ANDROID เผื่อ datacenter IP โดนบล็อก | ผู้ใช้ core เดียวกัน: Vercel function (default export) + vite `radioDev()` middleware (vite.config.ts import จาก ./api/radio) + unit test `scripts/radio-test.ts` | client `fetchRadio()` (youtube.ts) เรียก `/api/radio` เท่านั้น (Innertube ไม่มี CORS) | App: `startMix(v)` → queue=[v,...radio] + state `isMix`; `extendMix(seed?)` append เมื่อใกล้หมด (endless) เรียกจาก `next()` ตอน `n>=len-4`; `next/prev` ใช้ sequential ตอน isMix (ข้าม smart shuffle, ซ่อนปุ่ม 🔀); resume จำ mix ผ่าน `session.ts` field `mix?:boolean` | เทส: `node --experimental-strip-types scripts/radio-test.ts` (pure parse + live) ผ่าน 2026-12-09
- Cache: src/lib/videoCache.ts (per-video + array cache, MAX 1000/100, quota-evict 10%, localStorage)
- Proxy: api/search.ts (GET only, 400 missing q, YT_API_KEY server)
- Hook: useHistory localStorage 20
- Playlist: src/lib/playlists.ts (pure, cap 20x200, listId regex) + usePlaylists ↔ App PlaylistBar/queue → Player IFrame API auto-next
- Shuffle (smart): `src/lib/shuffle.ts` = pure (buildOrder/newRound/advance/retreat/playId/repairOrder) — ลำดับสุ่ม 1 รอบ = permutation, `done` = ประวัติที่ฟังแล้วของรอบ, `recent` = rolling window ครึ่งplaylist (ส่งต่อข้ามรอบ), `resume` = เพลงที่เพิ่งกด ⏮ ทิ้งไว้
  - state อยู่ใน localStorage `yt-shuffle-round-<pid>` = {order,pos,done,recent,resume} → ปิดจอ/เปิดแอปใหม่/สลับ playlist ต่อรอบเดิมได้ (ของเก่าล้าง session บ่อย = เพลงวนซ้ำ; migrate จาก `yt-shuffle-played-*`)
  - App glue: `ensureRound()` ใน App.tsx ถูกเรียกจาก playQueue/next/prev/toggleShuffle/resume-effect — ห้ามสร้าง round ใหม่ ยกเว้น `restartRound()` (ปุ่ม "🔀 สุ่มเล่น")
  - next/prev เดินบน `done` (ประวัติกดเล่นจริง) ไม่ใช่ index ของ queue → prev = inverse ของ next
  - smart: `ARTIST_GAP=2` กัน channel เดิมติดกัน + `recencyWindow(n)=n/2` กันเพลงที่เพิ่งฟังต้นรอบใหม่
  - เทส: `node scripts/shuffle-sim.ts` (seeded RNG, 9 กลุ่ม property) — เกณฑ์: ไม่มีซ้ำภายในรอบ, min gap ≥ window
- Proxy: api/search.ts + type=playlist (loop 4 หน้า, filter private/deleted, cache 1 ชม.)
- Deploy: Vercel + vercel.json
