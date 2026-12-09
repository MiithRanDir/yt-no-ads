// เทส radioCore: (1) pure parse — ทดสอบ seed-drop / dedupe / cap / map field
//                 (2) live — ยิง Innertube จริง ต้องได้ queue ที่ videoId ถูก format
// รัน: node --experimental-strip-types scripts/radio-test.ts
import { fetchRadioQueue, __test } from '../src/lib/radioCore.ts'

let failed = 0
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error('FAIL:', msg) } else console.log('ok  :', msg)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mkLockup(id: string, title: string, channel: string, thumb: string): any {
  return {
    lockupViewModel: {
      contentId: id,
      metadata: {
        lockupMetadataViewModel: {
          title: { content: title },
          metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: channel } }] }] } },
        },
      },
      contentImage: { thumbnailViewModel: { image: { sources: [{ url: thumb }] } } },
    },
  }
}

const seed = 'SEED0000001'
const tree = {
  contents: [
    mkLockup(seed, 'Seed Song', 'SeedChan', 'seed.jpg'), // ต้องถูกตัดออก (seed)
    mkLockup('AAAAAAAAAAA', 'Song A', 'ChanA', 'a.jpg'),
    mkLockup('AAAAAAAAAAA', 'Song A dup', 'ChanA', 'a.jpg'), // ต้องถูก dedupe
    mkLockup('BADID', 'Too Short', 'X', 'x.jpg'), // id ไม่ 11 ตัว → ตก
    mkLockup('BBBBBBBBBBB', '', 'NoTitle', 'b.jpg'), // ไม่มี title → ตก
    ...Array.from({ length: 70 }, (_, i) => mkLockup(('C' + i).padEnd(11, 'X'), 'T' + i, 'C' + i, 'u' + i)),
  ],
}
const parsed = __test.parseRadio(tree, seed)
assert(parsed.every((p) => /^[A-Za-z0-9_-]{11}$/.test(p.id)), 'ทุก id ต้อง 11 ตัวอักษรที่ถูกต้อง')
assert(!parsed.some((p) => p.id === seed), 'ต้องตัดคลิป seed ออก')
assert(parsed.filter((p) => p.id === 'AAAAAAAAAAA').length === 1, 'ต้อง dedupe เพลงซ้ำ')
assert(!parsed.some((p) => p.id === 'BBBBBBBBBBB'), 'ต้องตัดรายการที่ไม่มี title')
assert(parsed.length === 50, `ต้อง cap ที่ 50 (ได้จริง ${parsed.length})`)
assert(parsed[0].id === 'AAAAAAAAAAA' && parsed[0].channel === 'ChanA' && parsed[0].thumb === 'a.jpg', 'map field ตรง (id/channel/thumb)')

// live
;(async () => {
  try {
    const live = await fetchRadioQueue('dQw4w9WgXcQ')
    assert(live.length > 0, `live: ต้องได้ queue (>0) — ได้ ${live.length}`)
    assert(live.every((x) => /^[A-Za-z0-9_-]{11}$/.test(x.id)), 'live: ทุก id format ถูก')
    assert(live.every((x) => x.title && x.thumb), 'live: ทุกตัวมี title + thumb')
    assert(!live.some((x) => x.id === 'dQw4w9WgXcQ'), 'live: ต้องไม่มีคลิป seed ปนมา')
    if (live[0]) console.log('     ตัวอย่าง:', live[0].id, '|', live[0].title.slice(0, 40), '|', live[0].channel)
  } catch (e) {
    failed++
    console.error('FAIL: live error', e instanceof Error ? e.message : e)
  }
  console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
})()
