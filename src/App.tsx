import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import SearchBar from './components/SearchBar'
import InstallButton from './components/InstallButton'
import VideoCard from './components/VideoCard'
import Player from './components/Player'
import PlaylistPicker from './components/PlaylistPicker'
import { useHistory } from './hooks/useHistory'
import { usePlaylists } from './hooks/usePlaylists'
import { debounce, fetchPlaylistItems, fetchRadio, getTrending, searchVideos, type VideoItem } from './lib/youtube'
import { COST_PLAYLIST, getQuota, DAILY_LIMIT } from './lib/quota'
import { parseYoutubeListId, exportJSON as playlistsToJSON } from './lib/playlists'
import { advance, currentId, newRound, playId, repairOrder, retreat, type ShuffleRound, type ShuffleTrack } from './lib/shuffle'
import { loadSession, saveSession } from './lib/session'
import { syncLogin, syncLogout, syncPull, syncPush } from './lib/sync'

type Menu = 'home' | 'playlists'

export default function App() {
  const [videos, setVideos] = useState<VideoItem[]>([])
  const [trending, setTrending] = useState<VideoItem[]>([])
  const [current, setCurrent] = useState<VideoItem | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [searched, setSearched] = useState(false)
  const [liveOnly, setLiveOnly] = useState(false)
  // ponytail: โหมดเสียงอย่างเดียว (ย่อจอ+240p) จำไว้ข้าม session — ช่วยเครื่องเก่าไม่ lag
  const [audioOnly, setAudioOnly] = useState(() => { try { return localStorage.getItem('yt-audio-mode') === '1' } catch { return false } })
  // ponytail: โหมดรถ — ขยายจอ Now Playing + ปุ่มให้กดง่ายบนจอรถ
  const [carMode, setCarMode] = useState(() => { try { return localStorage.getItem('yt-car-mode') === '1' } catch { return false } })
  // ponytail: loop เพลงเดียวซ้ำ จำไว้ข้าม session
  const [loopOne, setLoopOne] = useState(() => { try { return localStorage.getItem('yt-loop-one') === '1' } catch { return false } })
  function toggleLoop() {
    setLoopOne((v) => { const n = !v; try { localStorage.setItem('yt-loop-one', n ? '1' : '0') } catch { /* ข้าม */ } return n })
  }
  // ponytail: smart shuffle — ตรึงลำดับสุ่มทั้งรอบ (permutation) ต่อ playlist แล้วเดินตามลำดับนั้น
  // เก็บ {order, pos} ใน localStorage = ปิดจอ/เปิดแอปใหม่/สลับ playlist แล้วต่อรอบเดิมได้ (ของเดิมล้าง session ทุกครั้ง = เพลงวนซ้ำ)
  const [shuffleOn, setShuffleOn] = useState(() => { try { return localStorage.getItem('yt-shuffle') === '1' } catch { return false } })
  const roundRef = useRef<ShuffleRound | null>(null)
  const roundPidRef = useRef<string | null>(null)
  function roundKey(pid: string | null) {
    return `yt-shuffle-round-${pid ?? 'anon'}`
  }
  function saveRound(pid: string | null) {
    try { if (roundRef.current) localStorage.setItem(roundKey(pid), JSON.stringify(roundRef.current)) } catch { /* ข้าม */ }
  }
  function readRound(pid: string | null): ShuffleRound | null {
    try {
      const raw = localStorage.getItem(roundKey(pid))
      if (!raw) return null
      const r = JSON.parse(raw) as Partial<ShuffleRound>
      if (!Array.isArray(r.order) || typeof r.pos !== 'number') return null
      return { order: r.order, pos: r.pos, recent: Array.isArray(r.recent) ? r.recent : [], done: Array.isArray(r.done) ? r.done : [], resume: typeof r.resume === 'string' ? r.resume : undefined }
    } catch { return null }
  }
  // ข้อมูลจากเวอร์ชันก่อน (yt-shuffle-played-*) → ใช้กันเพลงที่เพิ่งเล่นรอบเก่าไม่ให้กลับมาเปิดเร็ว
  function legacyPlayed(pid: string | null): string[] {
    try { return JSON.parse(localStorage.getItem(`yt-shuffle-played-${pid ?? 'anon'}`) ?? '[]') as string[] } catch { return [] }
  }
  function tracksOf(items: VideoItem[]): ShuffleTrack[] {
    return items.map((v) => ({ id: v.id, channel: v.channel }))
  }
  // คืนลำดับรอบของ playlist นี้เสมอ: หน่วยความจำ → localStorage → สร้างใหม่ แล้วชี้ไปที่เพลงปัจจุบัน
  function ensureRound(items: VideoItem[], pid: string | null, playing?: string): ShuffleRound {
    const t = tracksOf(items)
    const stored = roundPidRef.current === pid && roundRef.current ? roundRef.current : readRound(pid)
    roundPidRef.current = pid
    const legacy = legacyPlayed(pid)
    let r = stored ?? newRound(t, { avoidFirst: legacy, recent: legacy })
    r = repairOrder(r, t)
    // only จิ้มเพลงใหม่เมื่อรอบยังไม่ได้ชี้อยู่ — ไม่งั้น next() จะมาล้าง resume ของปุ่ม ⏮
    if (playing && currentId(r) !== playing) r = playId(r, playing)
    roundRef.current = r
    saveRound(pid)
    return r
  }
  // เริ่มรอบใหม่ทั้งรอบ (ปุ่ม "🔀 สุ่มเล่น") — เพลงที่กดคือจุดเริ่ม
  function restartRound(items: VideoItem[], pid: string | null, playing: string) {
    roundPidRef.current = pid
    roundRef.current = playId(newRound(tracksOf(items)), playing)
    saveRound(pid)
  }
  function setShuffle(on: boolean) {
    setShuffleOn(on)
    try { localStorage.setItem('yt-shuffle', on ? '1' : '0') } catch { /* ข้าม */ }
  }
  function toggleShuffle() {
    if (shuffleOn) { setShuffle(false); return } // ปิดโหมด = จำรอบไว้ต่อครั้งหน้า ห้ามล้าง
    setShuffle(true)
    if (queue.length > 1) ensureRound(queue, queuePid, current?.id ?? queue[qi].id)
  }
  // ponytail: ปุ่มลัด PiP — เว็บสั่ง PiP ข้าม iframe ไม่ได้ เลยพากลับจอวิดีโอ + ชี้ปุ่ม PiP ของตัวเล่นให้
  const [pipHint, setPipHint] = useState(false)
  function pipHelp() {
    setAudioOnly(false)
    try { localStorage.setItem('yt-audio-mode', '0') } catch { /* ข้าม */ }
    setPipHint(true)
    window.scrollTo({ top: 0 })
    window.setTimeout(() => setPipHint(false), 9000)
  }
  function toggleCar() {
    setCarMode((v) => { const n = !v; try { localStorage.setItem('yt-car-mode', n ? '1' : '0') } catch { /* ข้าม */ } return n })
  }
  const lastQ = useRef('')
  const [quotaTick, setQuotaTick] = useState(0)
  // ponytail: อ่าน quota ใหม่ทุก render ที่ tick เปลี่ยน ไม่ต้อง subscribe
  const quota = getQuota()
  void quotaTick
  const { history, push, clear } = useHistory()
  const { playlists, create, remove, rename, addItem, removeItem, reorderItem, importItems, replaceAll, exportAll, importAll } = usePlaylists()
  const [menu, setMenu] = useState<Menu>('home')
  const [activeId, setActiveId] = useState<string | null>(null)
  // ponytail: drag state สำหรับ reorder ใน playlist detail — ลากการ์ด หรือใช้ ▲▼ (มือถือ/remote)
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [overIdx, setOverIdx] = useState<number | null>(null)
  // ponytail: candidate = ตำแหน่ง pointer ตอนกด handle (ยังไม่ activate drag จนกว่าจะเลื่อน > threshold)
  // ใช้เพราะ iOS/Android เวลาแตะสั้นๆ ต้องไม่กลายเป็นลาก
  const dragCandidate = useRef<{ idx: number; x: number; y: number; id: number } | null>(null)
  const [queue, setQueue] = useState<VideoItem[]>([])
  const [qi, setQi] = useState(0)
  const [queuePid, setQueuePid] = useState<string | null>(null)
  // ponytail: Mix (radio) — ต่อ queue อัตโนมัติเมื่อใกล้หมด ไม่กิน Data API quota
  const [isMix, setIsMix] = useState(false)
  const extendingRef = useRef(false)
  const [picker, setPicker] = useState<VideoItem | null>(null)
  const [notice, setNotice] = useState('')
  const [importUrl, setImportUrl] = useState('')
  const [importing, setImporting] = useState(false)
  const [importMsg, setImportMsg] = useState('')
  const [renameVal, setRenameVal] = useState('')
  // ponytail: server sync — รหัสสั้นครั้งเดียวได้ cookie 1 ปี, lastSynced กัน loop push หลัง pull
  const [needLogin, setNeedLogin] = useState(true) // เริ่มจากล็อกก่อน พิสูจน์ cookie ผ่านค่อยเปิด
  const [pw, setPw] = useState('')
  const [syncStatus, setSyncStatus] = useState('')
  const [syncBusy, setSyncBusy] = useState(false)
  const lastSynced = useRef<string | null>(null)
  const pushTimer = useRef<number | null>(null)
  function stamp(): string {
    return new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
  }

  async function doSyncPull(silent = false) {
    setSyncBusy(true)
    if (!silent) setSyncStatus('กำลังดึงข้อมูล…')
    try {
      const remote = await syncPull()
      const remoteJson = playlistsToJSON(remote)
      lastSynced.current = remoteJson
      const localJson = playlistsToJSON(playlists)
      if (remote.length === 0 && playlists.length > 0) {
        // ไฟล์กลางว่าง → อัปโหลดของเครื่องนี้ขึ้นไป ห้ามล้างเครื่อง
        await syncPush(playlists)
        lastSynced.current = localJson
        setSyncStatus(`อัปโหลดของเครื่องนี้แล้ว ${stamp()}`)
      } else if (remoteJson !== localJson) {
        replaceAll(remote)
        const first = remote[0]
        if (first && !playlists.some((p) => p.id === activeId)) { setActiveId(first.id); setRenameVal(first.name) }
        setSyncStatus(`ดึงล่าสุดแล้ว ${stamp()} (${remote.length} ลิสต์)`)
      } else {
        setSyncStatus(`ตรงกันแล้ว ${stamp()}`)
      }
      setNeedLogin(false)
    } catch (e) {
      if (e instanceof Error && e.message === 'NEED_LOGIN') {
        setNeedLogin(true)
        setSyncStatus('ใส่รหัสครั้งเดียวเพื่อซิงค์ข้ามเครื่อง')
      } else {
        setSyncStatus(e instanceof Error ? e.message : 'ซิงค์ไม่สำเร็จ')
      }
    } finally {
      setSyncBusy(false)
    }
  }

  async function doLogin() {
    if (!pw.trim()) return
    setSyncBusy(true)
    try {
      await syncLogin(pw)
      setPw('')
      setNeedLogin(false)
      await doSyncPull()
    } catch (e) {
      setSyncStatus(e instanceof Error ? e.message : 'เข้าสู่ระบบไม่สำเร็จ')
    } finally {
      setSyncBusy(false)
    }
  }

  // เปิดแอป: resume จาก session ล่าสุด (ไม่ autoplay — browser บล็อกเสียง ให้กดเล่นเอง)
  useEffect(() => {
    try {
      const s = loadSession()
      if (!s) return
      if (s.pid) {
        const p = playlists.find((x) => x.id === s.pid)
        if (!p || p.items.length === 0) return
        let i = s.qi
        if (p.items[i]?.id !== s.item.id) {
          const f = p.items.findIndex((x) => x.id === s.item.id)
          i = f >= 0 ? f : 0
        }
        setQueue(p.items)
        setQi(i)
        setQueuePid(p.id)
        ensureRound(p.items, p.id, p.items[i].id) // เปิดแอปใหม่ → ต่อรอบสุ่มเดิม ไม่เริ่มนับหนึ่งใหม่
        setCurrent(p.items[i])
        flash(`▶ ต่อจากเดิม: “${p.name}” เพลงที่ ${i + 1}/${p.items.length}`)
      } else {
        setQueue([])
        setQi(0)
        setQueuePid(null)
        setCurrent(s.item)
        if (s.mix) { setIsMix(true); void extendMix(s.item) }
        flash(s.mix ? '🎲 ต่อ Mix จากเพลงล่าสุด' : '▶ ต่อจากเพลงล่าสุด')
      }
    } catch { /* ข้าม */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    void doSyncPull(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // แก้ playlist: รอ 4 วิแล้วอัปโหลด (ข้ามถ้าเพิ่ง pull มา / ยังไม่ login ไม่ยิงซ้ำ)
  useEffect(() => {
    if (needLogin) return
    const cur = playlistsToJSON(playlists)
    if (cur === lastSynced.current) return
    if (pushTimer.current) window.clearTimeout(pushTimer.current)
    pushTimer.current = window.setTimeout(() => {
      syncPush(playlists)
        .then(() => { lastSynced.current = playlistsToJSON(playlists); setSyncStatus(`อัปโหลดแล้ว ${stamp()}`) })
        .catch((e: unknown) => {
          if (e instanceof Error && e.message === 'NEED_LOGIN') setNeedLogin(true)
          else setSyncStatus(e instanceof Error ? e.message : 'อัปโหลดไม่สำเร็จ')
        })
    }, 4000)
    return () => { if (pushTimer.current) window.clearTimeout(pushTimer.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlists, needLogin])

  const fileRef = useRef<HTMLInputElement>(null)
  const active = playlists.find((p) => p.id === activeId) ?? null

  useEffect(() => {
    getTrending().then((t) => { setTrending(t); setQuotaTick((n) => n + 1) }).catch(() => {})
  }, [])

  const doSearch = useCallback(async (q: string, live?: boolean) => {
    if (!q.trim()) return
    setLoading(true)
    setError('')
    setSearched(true)
    try {
      setVideos(await searchVideos(q, { liveOnly: live ?? liveOnly }))
      setQuotaTick((n) => n + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ค้นหาไม่สำเร็จ')
    } finally {
      setLoading(false)
    }
  }, [liveOnly])

  // ponytail: debounce 500ms ชั้นเดียวขณะพิมพ์ ไม่แยก hook
  const debounced = useMemo(() => debounce(doSearch, 500), [doSearch])

  function flash(msg: string) {
    setNotice(msg)
    window.setTimeout(() => setNotice((m) => (m === msg ? '' : m)), 2500)
  }

  function play(v: VideoItem) {
    setCurrent(v)
    setQueue([])
    setQueuePid(null)
    setIsMix(false)
    saveSession({ pid: null, qi: 0, item: v })
    push(v)
    window.scrollTo({ top: 0 })
  }

  function playQueue(items: VideoItem[], start: number, pid: string | null = null) {
    if (!items[start]) return
    // กดเพลงไหนก็ต่อรอบสุ่มเดิม (round เก็บไว้ต่อ playlist) — เพลงที่กดถูกนับว่าฟังแล้วของรอบนี้ โดยไม่สลับลำดับเพลงอื่น
    if (shuffleOn) ensureRound(items, pid, items[start].id)
    setQueue(items)
    setQi(start)
    setQueuePid(pid)
    setIsMix(false)
    setCurrent(items[start])
    saveSession({ pid, qi: start, item: items[start] })
    push(items[start])
    window.scrollTo({ top: 0 })
  }

  // 🎲 Mix: radio/autoplay จากคลิป seed — queue เติบโตเองเมื่อใกล้หมด (endless)
  async function startMix(v: VideoItem) {
    setLoading(true)
    setError('')
    try {
      const radio = await fetchRadio(v.id)
      setQueue([v, ...radio])
      setQi(0)
      setQueuePid(null)
      setIsMix(true)
      setCurrent(v)
      saveSession({ pid: null, qi: 0, item: v, mix: true })
      push(v)
      window.scrollTo({ top: 0 })
      flash(radio.length ? `🎲 Mix — ต่อให้อีก ${radio.length} เพลง (เติมเองอัตโนมัติ)` : '🎲 เริ่ม Mix')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'สร้าง Mix ไม่สำเร็จ')
      play(v) // fallback: ยังเล่นเพลงที่กดได้แม้ดึง mix ไม่สำเร็จ
    } finally {
      setLoading(false)
    }
  }

  // ดึง radio เพิ่มจากเพลงที่กำลังจะเล่น แล้ว append เฉพาะเพลงที่ยังไม่มีใน queue
  async function extendMix(seed?: VideoItem) {
    const base = seed ?? current
    if (!base || extendingRef.current) return
    extendingRef.current = true
    try {
      const more = await fetchRadio(base.id)
      if (more.length === 0) return
      setQueue((prev) => {
        const have = new Set(prev.map((x) => x.id))
        const add = more.filter((x) => !have.has(x.id))
        return add.length ? [...prev, ...add] : prev
      })
    } catch { /* รอบหน้ากด next ค่อยลองใหม่ */ }
    finally { extendingRef.current = false }
  }

  // id จากรอบสุ่ม → ตำแหน่งใน queue (ไม่เจอ = เพลงเพิ่งถูกลบออกไป → ถอยกลับไปไล่ลำดับปกติ)
  function trackIndex(id: string | undefined, fallback: number) {
    const at = id ? queue.findIndex((v) => v.id === id) : -1
    return at >= 0 ? at : fallback
  }

  function next() {
    if (queue.length === 0) return
    let n: number
    if (isMix) {
      n = (qi + 1) % queue.length // Mix = ไล่ตามลำดับ radio ของ YouTube (ไม่ใช้ smart shuffle)
    } else if (shuffleOn && queue.length > 1) {
      const r = advance(ensureRound(queue, queuePid, current?.id ?? queue[qi].id), tracksOf(queue))
      roundRef.current = r
      saveRound(queuePid)
      n = trackIndex(currentId(r), (qi + 1) % queue.length)
    } else {
      n = (qi + 1) % queue.length
    }
    setQi(n)
    setCurrent(queue[n])
    saveSession({ pid: queuePid, qi: n, item: queue[n], ...(isMix ? { mix: true } : {}) })
    push(queue[n])
    // ponytail: ใกล้หมด queue → ดึง radio เพิ่ม (endless) seed จากเพลงที่กำลังจะไป
    if (isMix && n >= queue.length - 4) void extendMix(queue[n])
  }

  function prev() {
    if (queue.length === 0) return
    let n: number
    if (isMix) {
      n = (qi - 1 + queue.length) % queue.length
    } else if (shuffleOn && queue.length > 1) {
      const r = retreat(ensureRound(queue, queuePid, current?.id ?? queue[qi].id), tracksOf(queue))
      roundRef.current = r
      saveRound(queuePid)
      n = trackIndex(currentId(r), (qi - 1 + queue.length) % queue.length)
    } else {
      n = (qi - 1 + queue.length) % queue.length
    }
    setQi(n)
    setCurrent(queue[n])
    saveSession({ pid: queuePid, qi: n, item: queue[n], ...(isMix ? { mix: true } : {}) })
    push(queue[n])
  }

  // ponytail: คีย์ลัดทั้งชุด (Space/K, M, ←/→, ↑/↓, L/A/C/F/X/Esc, Shift+N/P) ย้ายไป Player หมดแล้ว
  function pickAdd(pid: string) {
    if (!picker) return
    const p = playlists.find((x) => x.id === pid)
    addItem(pid, picker)
    flash(`เพิ่มลง “${p?.name ?? ''}” แล้ว`)
    setPicker(null)
  }

  function pickCreate(name: string) {
    if (!picker) return
    const p = create(name)
    addItem(p.id, picker)
    flash(`สร้าง “${p.name}” + เพิ่มเพลงแล้ว`)
    setPicker(null)
  }

  function openDetail(id: string) {
    const p = playlists.find((x) => x.id === id)
    setActiveId(id)
    setRenameVal(p?.name ?? '')
    setImportMsg('')
  }

  async function doImport() {
    const listId = parseYoutubeListId(importUrl)
    if (!listId) { setImportMsg('ลิงก์ไม่ถูกต้อง: หา list= ไม่เจอ'); return }
    setImporting(true)
    setImportMsg('')
    try {
      const items = await fetchPlaylistItems(listId)
      const cost = Math.max(1, Math.ceil(items.length / 50)) * COST_PLAYLIST
      const p = create(`YT ${listId.slice(0, 8)}`, 'youtube')
      importItems(p.id, items)
      setActiveId(p.id)
      setRenameVal(p.name)
      setQuotaTick((n) => n + 1)
      setImportMsg(`นำเข้า ${items.length} คลิป (~${cost} units) สำเร็จ`)
      setImportUrl('')
    } catch (e) {
      setImportMsg(e instanceof Error ? e.message : 'นำเข้าไม่สำเร็จ')
    } finally {
      setImporting(false)
    }
  }

  function doExport() {
    const blob = new Blob([exportAll()], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'playlists.json'
    a.click()
    URL.revokeObjectURL(a.href)
  }

  async function doImportFile(f: File | undefined) {
    if (!f) return
    try {
      const pls = importAll(await f.text())
      setActiveId(pls[0]?.id ?? null)
      setRenameVal(pls[0]?.name ?? '')
      setImportMsg(`โหลดไฟล์ ${pls.length} เพลย์ลิสต์สำเร็จ`)
    } catch (e) {
      setImportMsg(e instanceof Error ? e.message : 'ไฟล์ไม่ถูกต้อง')
    }
  }

  const list = searched ? videos : trending

  return (
    <div className={['app', audioOnly && 'audiomode', carMode && 'carmode'].filter(Boolean).join(' ')}>
      <div className="header">
        <div className="logo">
          <span>▶</span> YT No Ads
        </div>
        <nav className="tabs">
          <button className={menu === 'home' ? 'on' : ''} onClick={() => setMenu('home')}>🏠 หน้าแรก</button>
          <button className={menu === 'playlists' ? 'on' : ''} onClick={() => { setMenu('playlists'); setActiveId(null) }}>
            🎵 เพลย์ลิสต์ ({playlists.length})
          </button>
        </nav>
        <InstallButton />
        {menu === 'home' && (
          <>
            <div className="searchrow">
              <SearchBar onSearch={(q) => { lastQ.current = q; void doSearch(q) }} onType={(q) => { lastQ.current = q; if (q.trim().length >= 3) debounced(q) }} />
            </div>
            <div className="controlsrow">
              <button
                className={audioOnly ? 'audiotoggle on' : 'audiotoggle'}
                title="โหมดเสียงอย่างเดียว (ซ่อนจอ+144p ประหยัดเครื่อง)"
                onClick={() => { const v = !audioOnly; setAudioOnly(v); try { localStorage.setItem('yt-audio-mode', v ? '1' : '0') } catch { /* ข้าม */ } }}
              >
                🎧 เสียงอย่างเดียว
              </button>
              <button
                className={carMode ? 'audiotoggle on' : 'audiotoggle'}
                title="โหมดรถ — ขยายจอเพลง + ปุ่มใหญ่"
                onClick={toggleCar}
              >
                🚗 โหมดรถ
              </button>
              <label className="livecheck" title="ติ๊กแล้วค้นหาเฉพาะวิดีโอที่กำลังไลฟ์สด (eventType=live, cost เท่าเดิม 100 units)">
              <input type="checkbox" checked={liveOnly} onChange={(e) => { const v = e.target.checked; setLiveOnly(v); if (searched && lastQ.current.trim()) void doSearch(lastQ.current, v) }} />
              🔴 ไลฟ์สดอย่างเดียว
            </label>
            </div>
          </>
        )}
        <div className="quota" title={`ใช้ไป ${quota.used}/${DAILY_LIMIT} units รีเซ็ตเที่ยงคืน Pacific (search=100 trending=1 playlist=1/หน้า ไม่นับ cache hit)`}>
          quota เหลือ ~{quota.remaining}/{DAILY_LIMIT}
        </div>
      </div>

      {notice && <div className="notice">{notice}</div>}

      {pipHint && current && (
        <div className="notice">📺 กดปุ่ม PiP (สี่เหลี่ยมมีลูกศร) มุมล่างของตัวเล่น → แล้วล็อกจอฟังต่อได้เลย</div>
      )}

      {current && (
        <Player
          id={current.id}
          track={current}
          audioOnly={audioOnly}
          context={queuePid ? (playlists.find((p) => p.id === queuePid)?.name) : undefined}
          loopOne={loopOne}
          onToggleLoop={toggleLoop}
          onToggleAudio={() => { const v = !audioOnly; setAudioOnly(v); try { localStorage.setItem('yt-audio-mode', v ? '1' : '0') } catch { /* ข้าม */ } }}
          onPip={pipHelp}
          onToggleCar={toggleCar}
          onClose={() => { setCurrent(null); setQueue([]); setQi(0); setQueuePid(null); setIsMix(false) }}
          onEnded={queue.length > 1 ? next : undefined}
          onNext={queue.length > 1 ? next : undefined}
          onPrev={queue.length > 1 ? prev : undefined}
          shuffleOn={shuffleOn}
          onToggleShuffle={!isMix && queue.length > 1 ? toggleShuffle : undefined}
          hasNext={queue.length > 1}
          hasPrev={queue.length > 1}
          onMix={current ? () => void startMix(current) : undefined}
        />
      )}

      {menu === 'home' && (
        <>
          {history.length > 0 && (
            <>
              <div className="section">
                ประวัติ <button className="clear" onClick={clear}>ล้าง</button>
              </div>
              <div className="history">
                {history.map((v) => (
                  <button key={v.id} onClick={() => play(v)}>{v.title.slice(0, 30)}…</button>
                ))}
              </div>
            </>
          )}

          {error && <div className="error">{error}</div>}
          {loading && <div className="loading">กำลังค้นหา…</div>}

          <div className="section">{searched ? (liveOnly ? 'ผลการค้นหา 🔴 ไลฟ์สด' : 'ผลการค้นหา') : '🔥 Trending ไทย'}</div>
          <div className="grid">
            {list.map((v) => (
              <VideoCard key={v.id} v={v} onPlay={play} onAdd={setPicker} onMix={startMix} />
            ))}
          </div>
          {!loading && searched && videos.length === 0 && !error && (
            <div className="loading">ไม่พบผลลัพธ์</div>
          )}
        </>
      )}

      {menu === 'playlists' && !active && (
        <>
          <div className="section">🎵 เพลย์ลิสต์ทั้งหมด</div>
          <div className="syncbox">
            {needLogin ? (
              <>
                <div className="prow import" style={{ margin: 0 }}>
                  <input
                    type="password"
                    inputMode="text"
                    value={pw}
                    onChange={(e) => setPw(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void doLogin() }}
                    placeholder="รหัสซิงค์…"
                    aria-label="รหัสซิงค์ข้ามเครื่อง"
                  />
                  <button disabled={syncBusy || !pw.trim()} onClick={() => { void doLogin() }}>
                    เข้าสู่ระบบ
                  </button>
                </div>
                <div className="muted">ใส่รหัสสั้นๆ ครั้งเดียว (ตั้งใน Vercel env APP_PASSWORD) จำยาว 1 ปี — ใช้ซิงค์ playlist ข้าม browser/TV</div>
              </>
            ) : (
              <>
                <div className="prow import" style={{ margin: 0 }}>
                  <button disabled={syncBusy} onClick={() => { void doSyncPull() }}>
                    {syncBusy ? 'กำลังซิงค์…' : '⬇ ซิงค์ตอนนี้'}
                  </button>
                  <button className="clear" onClick={() => { void syncLogout().finally(() => { setNeedLogin(true); setSyncStatus(''); lastSynced.current = null }) }}>ออกจากระบบ</button>
                </div>
                {syncStatus && <div className="muted">☁ {syncStatus}</div>}
              </>
            )}
          </div>
          <div className="prow import">
            <input value={importUrl} onChange={(e) => setImportUrl(e.target.value)} placeholder="วางลิงก์ playlist YouTube… (…?list=XXXX)" aria-label="ลิงก์เพลย์ลิสต์" />
            <button onClick={() => { void doImport() }} disabled={importing || !importUrl.trim()}>{importing ? 'กำลังดึง…' : 'ดึงจาก YouTube'}</button>
            <button className="clear" onClick={doExport} disabled={playlists.length === 0}>⤓ export</button>
            <button className="clear" onClick={() => fileRef.current?.click()}>⤒ import ไฟล์</button>
            <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { void doImportFile(e.target.files?.[0]); e.target.value = '' }} />
          </div>
          {importMsg && <div className="loading">{importMsg}</div>}
          <div className="plistcards">
            <button className="pcard new" onClick={() => { const p = create(`เพลย์ลิสต์ ${playlists.length + 1}`); openDetail(p.id) }}>
              <div className="noart">＋</div>
              <div className="pname">+ สร้างใหม่</div>
            </button>
            {playlists.map((p) => (
              <button key={p.id} className="pcard" onClick={() => openDetail(p.id)}>
                {p.items[0] ? <img src={p.items[0].thumb} alt="" loading="lazy" /> : <div className="noart">🎵</div>}
                <div className="pname">{p.name}</div>
                <div className="muted">{p.items.length} เพลง{p.source === 'youtube' ? ' • YT' : ''}</div>
              </button>
            ))}
          </div>
          {playlists.length === 0 && <div className="loading">ยังไม่มี — สร้างใหม่หรือวางลิงก์ YouTube ด้านบนได้เลย</div>}
        </>
      )}

      {menu === 'playlists' && active && (
        <>
          <div className="section">
            <button className="clear" onClick={() => setActiveId(null)}>‹ กลับ</button>
            {' '}🎵 {active.name} ({active.items.length})
          </div>
          <div className="prow rename">
            <input value={renameVal} onChange={(e) => setRenameVal(e.target.value)} placeholder="ชื่อเพลย์ลิสต์…" aria-label="ชื่อเพลย์ลิสต์" />
            <button onClick={() => { rename(active.id, renameVal) }} disabled={!renameVal.trim() || renameVal.trim() === active.name}>บันทึกชื่อ</button>
            <button className="clear" onClick={() => { if (active.items.length > 0) { const start = Math.floor(Math.random() * active.items.length); setShuffle(true); restartRound(active.items, active.id, active.items[start].id); playQueue(active.items, start, active.id) } }} disabled={active.items.length === 0}>🔀 สุ่มเล่น</button>
            <button className="clear" onClick={() => { if (active.items.length > 0) playQueue(active.items, 0, active.id) }} disabled={active.items.length === 0}>▶ เล่นทั้งหมด</button>
            <button className="clear danger" onClick={() => { remove(active.id); setActiveId(null) }}>ลบเพลย์ลิสต์</button>
          </div>
          <div className="grid">
            {active.items.map((v, i) => (
              <div
                key={v.id}
                data-qidx={i}
                className={['qwrap', dragIdx === i && 'dragging', overIdx === i && dragIdx !== null && dragIdx !== i && 'drop-target'].filter(Boolean).join(' ')}
              >
                <span
                  className="drag-handle"
                  role="button"
                  tabIndex={0}
                  aria-label={`จับลากเพื่อจัดลำดับเพลงที่ ${i + 1}`}
                  title="จับที่นี่แล้วลากเพื่อจัดลำดับ"
                  onPointerDown={(e) => {
                    // ponytail: จด candidate ก่อน — ถ้าผู้ใช้แค่แตะสั้นๆ จะไม่กลายเป็นลาก
                    if (e.button !== 0 && e.pointerType === 'mouse') return
                    e.preventDefault()
                    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
                    dragCandidate.current = { idx: i, x: e.clientX, y: e.clientY, id: e.pointerId }
                  }}
                  onPointerMove={(e) => {
                    const c = dragCandidate.current
                    if (!c || c.id !== e.pointerId || c.idx !== i) return
                    const dx = e.clientX - c.x, dy = e.clientY - c.y
                    if (dragIdx === null) {
                      if (Math.hypot(dx, dy) < 6) return
                      setDragIdx(i)
                      document.body.classList.add('reorder-dragging')
                    }
                    e.preventDefault()
                    const hit = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null
                    const wrap = hit?.closest('.qwrap') as HTMLElement | null
                    const idxRaw = wrap?.dataset.qidx
                    const idx = idxRaw != null ? Number(idxRaw) : null
                    if (idx != null && Number.isFinite(idx) && idx !== overIdx) setOverIdx(idx)
                  }}
                  onPointerUp={(e) => {
                    const c = dragCandidate.current
                    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId) } catch { /* Safari เก่า */ }
                    if (c && c.id === e.pointerId && dragIdx !== null && overIdx !== null && dragIdx !== overIdx) {
                      reorderItem(active.id, dragIdx, overIdx)
                      flash(`ย้าย ${v.title.slice(0, 20)}… → ${overIdx + 1}`)
                    }
                    dragCandidate.current = null
                    setDragIdx(null); setOverIdx(null)
                    document.body.classList.remove('reorder-dragging')
                  }}
                  onPointerCancel={() => {
                    dragCandidate.current = null
                    setDragIdx(null); setOverIdx(null)
                    document.body.classList.remove('reorder-dragging')
                  }}
                >⠿</span>
                <VideoCard v={v} onPlay={(vv) => playQueue(active.items, active.items.findIndex((x) => x.id === vv.id), active.id)} onAdd={setPicker} onMix={startMix} />
                <div className="qbtns">
                  <button className="clear tiny" onClick={() => reorderItem(active.id, i, Math.max(0, i - 1))} disabled={i === 0} title="เลื่อนขึ้น">▲</button>
                  <button className="clear tiny" onClick={() => reorderItem(active.id, i, Math.min(active.items.length - 1, i + 1))} disabled={i === active.items.length - 1} title="เลื่อนลง">▼</button>
                  <button className="clear" onClick={() => removeItem(active.id, v.id)} title="ลบออกจากเพลย์ลิสต์">ลบ ({i + 1})</button>
                </div>
              </div>
            ))}
          </div>
          {active.items.length === 0 && <div className="loading">ยังไม่มีเพลง — กลับหน้าแรกกด + ที่การ์ดเพื่อเพิ่มได้เลย</div>}
        </>
      )}

      {picker && (
        <PlaylistPicker
          video={picker}
          playlists={playlists}
          onPick={pickAdd}
          onCreate={pickCreate}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  )
}
