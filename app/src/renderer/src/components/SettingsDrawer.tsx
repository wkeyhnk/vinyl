import { t as __t, tTpl as __tTpl, setLanguage } from '../i18n'
import React, { useEffect, useRef, useState } from 'react'
import {
  AlignHorizontalJustifyCenter,
  Globe,
  Monitor,
  Moon,
  MoveHorizontal,
  MoveVertical,
  Play,
  Sparkles,
  Sun,
  Undo2,
  X
} from 'lucide-react'
import type {
  AudioQuality,
  CacheStats,
  CollageDriftDirection,
  GlassColorMode,
  ThemeMode,
  VinylMaterial
} from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import {
  BUTTON_MATERIAL_TIERS,
  GLASS_COLOR_MODES,
  GLASS_TINT_PRESETS,
  clampMaterialLevel,
  computeButtonMaterialVars,
  resolveButtonMaterialLevel,
  resolveButtonMaterialTier
} from '../utils/buttonMaterial'
import { formatBytes } from '../utils/formatTime'

const THEME_OPTIONS: Array<{ id: ThemeMode; label: string; desc: string }> = [
  { id: 'dark', label: __t("Dark"), desc: __t("Deep obsidian") },
  { id: 'light', label: __t("Light"), desc: __t("Bright gallery") },
  { id: 'system', label: __t("System"), desc: __t("Match system") }
]

const QUALITY_OPTIONS: Array<{ id: AudioQuality; label: string; desc: string }> = [
  { id: 'standard', label: __t("Standard"), desc: '128 kbps' },
  { id: 'high', label: __t("Extremely high"), desc: '320 kbps' },
  { id: 'lossless', label: __t("Lossless"), desc: 'FLAC' },
  { id: 'hires', label: 'Hi-Res', desc: __t("High resolution master tape") }
]

const MATERIAL_OPTIONS: Array<{ id: VinylMaterial; label: string }> = [
  { id: 'tinted', label: __t("Cover-tinted vinyl") },
  { id: 'splatter', label: __t("Multicolor vinyl") },
  { id: 'classic', label: __t("Classic black vinyl") },
  { id: 'frosted', label: __t("Crystal CD") }
]

function shortcut(value: string): string {
  if (!window.vinylAPI?.isMac) return value
  return value.replace('CommandOrControl+', '⌘').replace('Control+', '⌃').replace('Command+', '⌘')
    .replace('Alt+', '⌥').replace('Space', __t("Space")).replace('Right', '→').replace('Left', '←')
}

export const SettingsDrawer: React.FC = () => {
  const show = useAppStore((s) => s.showSettings)
  const settings = useAppStore((s) => s.settings)

  const setShowSettings = useAppStore((s) => s.setShowSettings)
  const setAudioQuality = useAppStore((s) => s.setAudioQuality)
  const setVinylMaterial = useAppStore((s) => s.setVinylMaterial)
  const previewSettings = useAppStore((s) => s.previewSettings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const replayOnboarding = useAppStore((s) => s.replayOnboarding)
  const hiddenItems = useAppStore((s) => s.hiddenItems)
  const refreshHiddenItems = useAppStore((s) => s.refreshHiddenItems)
  const restoreHiddenItem = useAppStore((s) => s.restoreHiddenItem)
  const showToast = useAppStore((s) => s.showToast)

  const [proxyModeDraft, setProxyModeDraft] = useState(settings.networkProxyMode ?? 'system')
  const [proxyUrlDraft, setProxyUrlDraft] = useState(settings.networkProxyUrl ?? '')
  const [proxyBypassDraft, setProxyBypassDraft] = useState(
    settings.networkProxyBypass ?? 'localhost, 127.0.0.1, ::1'
  )
  const [proxyUrlError, setProxyUrlError] = useState<string | null>(null)
  const [proxyStatus, setProxyStatus] = useState<string | null>(null)
  const [proxyChecking, setProxyChecking] = useState(false)

  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null)
  const [appInfo, setAppInfo] = useState<{
    version: string
    electron: string
    chrome: string
    platform: string
  } | null>(null)
  const [mounted, setMounted] = useState(show)
  const [visible, setVisible] = useState(false)
  const materialSaveTimerRef = useRef<number | null>(null)
  const pendingMaterialPatchRef = useRef<Record<string, unknown> | null>(null)

  const flushMaterialPatch = () => {
    if (materialSaveTimerRef.current) {
      window.clearTimeout(materialSaveTimerRef.current)
      materialSaveTimerRef.current = null
    }
    const pending = pendingMaterialPatchRef.current
    pendingMaterialPatchRef.current = null
    if (pending) void updateSettings(pending as never)
  }

  useEffect(() => {
    return () => {
      if (materialSaveTimerRef.current) {
        window.clearTimeout(materialSaveTimerRef.current)
        materialSaveTimerRef.current = null
      }
      const pending = pendingMaterialPatchRef.current
      pendingMaterialPatchRef.current = null
      if (pending) void updateSettings(pending as never)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (show) {
      setMounted(true)
      const raf1 = requestAnimationFrame(() => {
        requestAnimationFrame(() => setVisible(true))
      })
      return () => cancelAnimationFrame(raf1)
    } else {
      flushMaterialPatch()
      setVisible(false)
      const timer = setTimeout(() => setMounted(false), 320)
      return () => clearTimeout(timer)
    }
  }, [show])

  useEffect(() => {
    if (!show || !window.vinylAPI) return
    void window.vinylAPI.getCacheStats().then(setCacheStats)
    void window.vinylAPI.getAppVersionInfo?.().then(setAppInfo)
    void refreshHiddenItems()
    setProxyModeDraft(settings.networkProxyMode ?? 'system')
    setProxyUrlDraft(settings.networkProxyUrl ?? '')
    setProxyBypassDraft(settings.networkProxyBypass ?? 'localhost, 127.0.0.1, ::1')
    setProxyUrlError(null)
    setProxyStatus(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show])

  if (!mounted) return null

  const validateProxyDraft = (): boolean => {
    const raw = proxyUrlDraft.trim()
    if (!raw) {
      setProxyUrlError(__t("Enter a proxy address"))
      return false
    }
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`
    try {
      const u = new URL(withScheme)
      if (!['http:', 'https:', 'socks:', 'socks4:', 'socks5:'].includes(u.protocol)) {
        setProxyUrlError(__t("Unsupported proxy protocol"))
        return false
      }
      if (!u.hostname || (!u.port && u.protocol !== 'https:' && !u.protocol.startsWith('socks'))) {
        setProxyUrlError(__t("Invalid proxy address"))
        return false
      }
    } catch {
      setProxyUrlError(__t("Invalid proxy address"))
      return false
    }
    setProxyUrlError(null)
    return true
  }

  const saveProxyDraft = async (): Promise<boolean> => {
    if (!validateProxyDraft()) return false
    await updateSettings({
      networkProxyMode: 'manual',
      networkProxyUrl: proxyUrlDraft.trim(),
      networkProxyBypass: proxyBypassDraft.trim()
    })
    setProxyStatus(null)
    return true
  }

  const checkProxy = async () => {
    if (!window.vinylAPI) return
    if (proxyModeDraft === 'manual' && !(await saveProxyDraft())) return
    setProxyChecking(true)
    try {
      const res = await window.vinylAPI.getProxyStatus()
      setProxyStatus(
        !res.resolved || /^DIRECT$/i.test(res.resolved.trim())
          ? __t("Direct connection (no proxy)")
          : __tTpl("Proxy for music.yandex.ru: {0}", [res.resolved.trim()])
      )
    } catch {
      setProxyStatus(__t("Proxy check failed"))
    } finally {
      setProxyChecking(false)
    }
  }

  const handleClearCache = async () => {
    if (!window.vinylAPI) return
    const next = await window.vinylAPI.clearMetadataCache()
    setCacheStats(next)
    showToast(__t("Saved covers and lyrics cleared"))
  }

  const handleClearAudioCache = async () => {
    if (!window.vinylAPI) return
    const next = await window.vinylAPI.clearAudioCache()
    setCacheStats(next)
    showToast(__t("Saved music cleared"))
  }

  return (
    <div
      className={`drawer-backdrop settings-drawer-backdrop ${visible ? 'open' : ''}`}
      onClick={() => setShowSettings(false)}
    >
      <div className={`settings-drawer ${visible ? 'open' : ''}`} onClick={(e) => e.stopPropagation()}>
        <div className="settings-drawer-scroll">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h2 style={{ fontSize: 18, fontWeight: 600 }}>{__t("Settings & Sources")}</h2>
          <button className="tb-icon-btn" onClick={() => setShowSettings(false)}>
            <X size={17} />
          </button>
        </div>

        {/* 0. Interface language (Russian / English) */}
        <section>
          <div className="settings-section-head">
            <h4 className="settings-section-title">{__t("Interface language")}</h4>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
            {(['ru', 'en'] as const).map((lang) => {
              const active = (settings.appLanguage ?? 'ru') === lang
              return (
                <button
                  key={lang}
                  type="button"
                  className={`btn-mat-tier-chip ${active ? 'active' : ''}`}
                  onClick={() => {
                    if (active) return
                    void (async () => {
                      await updateSettings({ appLanguage: lang })
                      setLanguage(lang)
                      window.location.reload()
                    })()
                  }}
                >
                  {lang === 'ru' ? 'Русский' : 'English'}
                </button>
              )
            })}
          </div>
        </section>

        {/* 0. Global Appearance Theme (Dark / Light / Follow System) */}
        <section>
          {(() => {
            const themeMode: ThemeMode = settings.themeMode ?? 'dark'
            const sysLight =
              typeof window !== 'undefined' &&
              typeof window.matchMedia === 'function' &&
              window.matchMedia('(prefers-color-scheme: light)').matches
            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">{__t("Appearance")}</h4>
                  {themeMode === 'system' && (
                    <span className="settings-pill-badge">
                      {__t("Current system:")}{sysLight ? __t("Light") : __t("Dark")}
                    </span>
                  )}
                </div>
                <div className="settings-theme-grid">
                  {THEME_OPTIONS.map((opt) => {
                    const active = themeMode === opt.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`settings-theme-btn ${active ? 'active' : ''}`}
                        onClick={() => void updateSettings({ themeMode: opt.id })}
                        title={opt.desc}
                      >
                        {opt.id === 'dark' ? (
                          <Moon size={15} />
                        ) : opt.id === 'light' ? (
                          <Sun size={15} />
                        ) : (
                          <Monitor size={15} />
                        )}
                        <span>{opt.label}</span>
                      </button>
                    )
                  })}
                </div>
              </>
            )
          })()}
        </section>

        {/* 3. Custom Online Audio Quality */}
        <section>
          <h4 className="settings-section-title" style={{ marginBottom: 10 }}>
            {__t("Online audio quality (falls back automatically if unavailable)")}</h4>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {QUALITY_OPTIONS.map((q) => {
              const active = settings.audioQuality === q.id
              return (
                <button
                  key={q.id}
                  onClick={() => void setAudioQuality(q.id)}
                  className={`settings-opt-card ${active ? 'active' : ''}`}
                >
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{q.label}</div>
                  <div className="settings-sub-meta">{q.desc}</div>
                </button>
              )
            })}
          </div>
        </section>

        {/* 4. Default Vinyl Material */}
        <section>
          <h4 className="settings-section-title" style={{ marginBottom: 10 }}>
            {__t("Default vinyl record material")}</h4>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {MATERIAL_OPTIONS.map((m) => {
              const active = settings.vinylMaterial === m.id
              return (
                <button
                  key={m.id}
                  onClick={() => void setVinylMaterial(m.id)}
                  className={`settings-opt-chip ${active ? 'active' : ''}`}
                >
                  {m.label}
                </button>
              )
            })}
          </div>
        </section>

        {/* 4.2 Global Button & Liquid Glass Material (0..100 + Color Mode) */}
        <section>
          {(() => {
            const level = resolveButtonMaterialLevel(settings)
            const activeTier = resolveButtonMaterialTier(level)
            const glassColorMode: GlassColorMode = settings.glassColorMode ?? 'ambient'
            const glassTintColor = settings.glassTintColor ?? '#4f9cf9'
            const resolvedTheme: 'dark' | 'light' =
              document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
            const previewStyle = computeButtonMaterialVars(level, {
              colorMode: glassColorMode,
              tintColor: glassTintColor,
              resolvedTheme
            })
            const activeColorMeta =
              GLASS_COLOR_MODES.find((m) => m.id === glassColorMode) ?? GLASS_COLOR_MODES[1]

            const applyMaterialLevel = (nextRaw: number, immediatePersist: boolean) => {
              const clamped = clampMaterialLevel(nextRaw)
              const tier = resolveButtonMaterialTier(clamped)
              const patch = { buttonMaterialLevel: clamped, buttonMaterial: tier.id }
              if (materialSaveTimerRef.current) {
                window.clearTimeout(materialSaveTimerRef.current)
                materialSaveTimerRef.current = null
              }
              if (immediatePersist) {
                pendingMaterialPatchRef.current = null
                void updateSettings(patch)
              } else {
                pendingMaterialPatchRef.current = patch
                previewSettings(patch)
                materialSaveTimerRef.current = window.setTimeout(() => {
                  materialSaveTimerRef.current = null
                  const pending = pendingMaterialPatchRef.current
                  pendingMaterialPatchRef.current = null
                  if (pending) void updateSettings(pending as never)
                }, 140)
              }
            }

            const applyTintColor = (nextHex: string, immediatePersist: boolean) => {
              const patch = { glassColorMode: 'tinted' as GlassColorMode, glassTintColor: nextHex }
              if (materialSaveTimerRef.current) {
                window.clearTimeout(materialSaveTimerRef.current)
                materialSaveTimerRef.current = null
              }
              if (immediatePersist) {
                pendingMaterialPatchRef.current = null
                void updateSettings(patch)
              } else {
                pendingMaterialPatchRef.current = patch
                previewSettings(patch)
                materialSaveTimerRef.current = window.setTimeout(() => {
                  materialSaveTimerRef.current = null
                  const pending = pendingMaterialPatchRef.current
                  pendingMaterialPatchRef.current = null
                  if (pending) void updateSettings(pending as never)
                }, 140)
              }
            }

            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">{__t("Global buttons and liquid glass material")}</h4>
                  <span className="settings-pill-badge">
                    {activeTier.label} · {level}
                  </span>
                </div>

                <div className="btn-mat-panel">
                  {/* Live Optical Swatch Stage */}
                  <div
                    className="btn-mat-preview-stage"
                    data-btn-material={activeTier.id}
                    data-glass-color={glassColorMode}
                    style={previewStyle}
                  >
                    <div className="btn-mat-orb orb-a" aria-hidden="true" />
                    <div className="btn-mat-orb orb-b" aria-hidden="true" />
                    <div className="btn-mat-orb orb-c" aria-hidden="true" />
                    <div className="btn-mat-grid-lines" aria-hidden="true" />
                    <div className="btn-mat-preview-row">
                      <button
                        type="button"
                        className="glass-circle-btn btn-mat-sample-circle"
                        title={__t("Hover or press to experience the refraction of liquid glass and the rebound of water droplets")}
                      >
                        <Sparkles size={15} />
                      </button>
                      <button
                        type="button"
                        className="shelf-collage-btn btn-mat-sample-pill"
                        title={__t("Hover or press to experience the refraction of liquid glass and the rebound of water droplets")}
                      >
                        {__t("Album Wall")}</button>
                      <button
                        type="button"
                        className="detail-action-pill btn-mat-sample-play"
                        title={__t("Hover or press to experience the refraction of liquid glass and the rebound of water droplets")}
                      >
                        <Play size={12} fill="currentColor" />
                        <span>{__t("Play")}</span>
                      </button>
                    </div>
                  </div>

                  {/* Continuous 0-100 Material Slider (Opaque -> High-Clarity Glass) */}
                  <div className="btn-mat-slider-wrap">
                    <div className="btn-mat-slider-ends">
                      <span>{__t("0 · Impervious to entities")}</span>
                      <span>{__t("Highly transparent glass · 100")}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={level}
                      onChange={(e) => applyMaterialLevel(Number(e.target.value), false)}
                      onPointerUp={(e) =>
                        applyMaterialLevel(Number((e.target as HTMLInputElement).value), true)
                      }
                      onKeyUp={(e) =>
                        applyMaterialLevel(Number((e.target as HTMLInputElement).value), true)
                      }
                      className="btn-mat-range is-aligned-5"
                      aria-label={__t("Global button material gear (0-100)")}
                    />
                  </div>

                  {/* 5 Quick Preset Chips (0 / 25 / 50 / 75 / 100) */}
                  <div className="btn-mat-tier-grid">
                    {BUTTON_MATERIAL_TIERS.map((tier) => {
                      const isSel = tier.id === activeTier.id
                      return (
                        <button
                          key={tier.id}
                          type="button"
                          className={`btn-mat-tier-chip ${isSel ? 'active' : ''}`}
                          onClick={() => applyMaterialLevel(tier.level, true)}
                          title={__tTpl("{0} (position {1})", [tier.desc, tier.level])}
                        >
                          {tier.short}
                        </button>
                      )
                    })}
                  </div>

                  {/* Liquid Glass Color Transmission Mode (Pure Clear vs Ambient Refract vs Custom Tint) */}
                  <div className="btn-mat-color-block">
                    <div className="btn-mat-color-head">
                      <span>{__t("Glass transparent mode")}</span>
                      <span className="btn-mat-color-cur">{activeColorMeta.label}</span>
                    </div>
                    <div className="btn-mat-color-grid">
                      {GLASS_COLOR_MODES.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={`btn-mat-tier-chip ${glassColorMode === m.id ? 'active' : ''}`}
                          onClick={() => void updateSettings({ glassColorMode: m.id })}
                          title={m.desc}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    {glassColorMode === 'tinted' && (
                      <div className="btn-mat-tint-row">
                        {GLASS_TINT_PRESETS.map((swatch) => {
                          const isCur = glassTintColor.toLowerCase() === swatch.hex.toLowerCase()
                          return (
                            <button
                              key={swatch.hex}
                              type="button"
                              className={`btn-mat-swatch ${isCur ? 'active' : ''}`}
                              style={{ background: swatch.hex }}
                              onClick={() => applyTintColor(swatch.hex, true)}
                              title={swatch.label}
                              aria-label={__tTpl("Glass tint: {0}", [swatch.label])}
                            />
                          )
                        })}
                        <label
                          className="btn-mat-swatch-custom"
                          title={__t("Custom glass tint")}
                          style={{ borderColor: glassTintColor }}
                        >
                          <span style={{ background: glassTintColor }} />
                          <input
                            type="color"
                            value={glassTintColor}
                            onChange={(e) => applyTintColor(e.target.value, false)}
                            onBlur={(e) => applyTintColor(e.target.value, true)}
                            aria-label={__t("Custom glass tint")}
                          />
                        </label>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )
          })()}
        </section>

        {/* 4.45 Album / Playlist Detail & Search Play Auto-Jump Behavior */}
        <section>
          {(() => {
            const autoOpen = settings.detailPlayAutoOpenPlayer !== false
            const jumpOptions = [
              { id: true, label: __t("Open player") },
              { id: false, label: __t("Stay on current view") }
            ] as const
            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">{__t("Open on play/select")}</h4>
                  <span className="settings-pill-badge">
                    {autoOpen ? __t("Auto-open player") : __t("Stay on page")}
                  </span>
                </div>
                <div className="btn-mat-panel">
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                      gap: 8
                    }}
                  >
                    {jumpOptions.map((opt) => {
                      const active = autoOpen === opt.id
                      return (
                        <button
                          key={String(opt.id)}
                          type="button"
                          onClick={() =>
                            void updateSettings({ detailPlayAutoOpenPlayer: opt.id })
                          }
                          className={`btn-mat-tier-chip ${active ? 'active' : ''}`}
                        >
                          {opt.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </>
            )
          })()}
        </section>

        {/* 4.5 Player Lyrics Display Settings */}
        <section>
          <h4 className="settings-section-title" style={{ marginBottom: 10 }}>
            {__t("Player page lyrics")}</h4>
          <div className="settings-group-box">
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>{__t("Real-time lyrics below the album and turntable")}</span>
              <input
                type="checkbox"
                checked={settings.showStageLyrics}
                onChange={(e) => void updateSettings({ showStageLyrics: e.target.checked })}
              />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>{__t("Auto-translate foreign lyrics")}</span>
              <input
                type="checkbox"
                checked={settings.showLyricTranslation}
                onChange={(e) => void updateSettings({ showLyricTranslation: e.target.checked })}
              />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>{__t("Always expand bottom control dock")}</span>
              <input
                type="checkbox"
                checked={settings.pinPlayerDockExpanded}
                onChange={(e) => void updateSettings({ pinPlayerDockExpanded: e.target.checked })}
              />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>{__t("Show full-screen clip when available (V)")}</span>
              <input
                type="checkbox"
                checked={settings.clipBackgroundEnabled !== false}
                onChange={(e) => void updateSettings({ clipBackgroundEnabled: e.target.checked })}
              />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>{__t("Large clip subtitles (T)")}</span>
              <input
                type="checkbox"
                checked={settings.clipLyricsVisible !== false}
                onChange={(e) => void updateSettings({ clipLyricsVisible: e.target.checked })}
              />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>{__t("Subtitle translation in clips (R)")}</span>
              <input
                type="checkbox"
                checked={settings.clipLyricsLanguage === 'ru'}
                onChange={(e) => void updateSettings({ clipLyricsLanguage: e.target.checked ? 'ru' : 'original' })}
              />
            </label>
            <div style={{ paddingTop: 10, borderTop: '1px solid rgba(255,255,255,0.09)', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
                <span>{__t("Lyric sync offset")}</span>
                <span style={{ fontVariantNumeric: 'tabular-nums', opacity: 0.82 }}>
                  {(settings.lyricSyncOffsetSec || 0) > 0 ? '+' : ''}
                  {(settings.lyricSyncOffsetSec || 0).toFixed(2)} {__t("s")}
                </span>
              </div>
              <input
                type="range"
                min={-2}
                max={2}
                step={0.05}
                value={settings.lyricSyncOffsetSec || 0}
                onChange={(e) => void updateSettings({ lyricSyncOffsetSec: Number(e.target.value) })}
                className="btn-mat-range"
                aria-label={__t("Lyric sync offset")}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 11, opacity: 0.65, lineHeight: 1.35 }}>
                  {__t("If lyrics lag behind, nudge forward; if they run ahead, nudge back.")}
                </span>
                <button
                  type="button"
                  className="btn-mat-tier-chip"
                  onClick={() => void updateSettings({ lyricSyncOffsetSec: 0 })}
                >
                  {__t("Reset")}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* 4.55 Album Wall Background Auto-Scroll Direction & Speed (0–100 aligned scale) */}
        <section>
          {(() => {
            const rawSpeed = settings.collageDriftSpeed ?? 50
            const speedLevel = Math.max(0, Math.min(100, Math.round(rawSpeed)))
            const driftDirection: CollageDriftDirection =
              settings.collageDriftDirection === 'vertical' ? 'vertical' : 'horizontal'
            const speedPresets = [
              { label: __t("Still"), value: 0 },
              { label: __t("Breeze"), value: 25 },
              { label: __t("Standard"), value: 50 },
              { label: __t("Brisk"), value: 75 },
              { label: __t("Extreme speed"), value: 100 }
            ]
            const nearestPreset = speedPresets.reduce((best, item) =>
              Math.abs(item.value - speedLevel) < Math.abs(best.value - speedLevel) ? item : best
            )
            const directionOptions: Array<{
              id: CollageDriftDirection
              label: string
              icon: React.ReactNode
            }> = [
              { id: 'horizontal', label: __t("Horizontal scroll"), icon: <MoveHorizontal size={14} /> },
              { id: 'vertical', label: __t("Vertical scroll"), icon: <MoveVertical size={14} /> }
            ]
            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">{__t("Album wall background scroll")}</h4>
                  <span className="settings-pill-badge">
                    {speedLevel === 0
                      ? __t("Still · 0")
                      : `${driftDirection === 'vertical' ? __t('Vertical') : __t('Horizontal')} · ${nearestPreset.label} ${speedLevel}`}
                  </span>
                </div>
                <div className="btn-mat-panel">
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                      gap: 8,
                      marginBottom: 10
                    }}
                  >
                    {directionOptions.map((opt) => {
                      const active = driftDirection === opt.id
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => void updateSettings({ collageDriftDirection: opt.id })}
                          className={`btn-mat-tier-chip ${active ? 'active' : ''}`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 6,
                            padding: '8px 10px'
                          }}
                          title={
                            opt.id === 'vertical'
                              ? __t("Switch to vertical scrolling from bottom to top")
                              : __t("Switch to parallel scrolling from left to right")
                          }
                        >
                          {opt.icon}
                          <span>{opt.label}</span>
                        </button>
                      )
                    })}
                  </div>
                  <div className="btn-mat-slider-wrap">
                    <div className="btn-mat-slider-ends">
                      <span>{__t("0 · Still")}</span>
                      <span>{__t("Extreme speed · 100")}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={speedLevel}
                      onChange={(e) => {
                        const val = Number(e.target.value)
                        previewSettings({ collageDriftSpeed: val })
                      }}
                      onPointerUp={(e) =>
                        void updateSettings({
                          collageDriftSpeed: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      onKeyUp={(e) =>
                        void updateSettings({
                          collageDriftSpeed: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      className="btn-mat-range is-aligned-5"
                      aria-label={__t("Album wall background scrolling speed (0-100)")}
                    />
                  </div>
                  <div className="btn-mat-tier-grid">
                    {speedPresets.map((preset) => {
                      const active =
                        speedLevel === preset.value ||
                        (preset.value > 0 && nearestPreset.value === preset.value && speedLevel > 0)
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          onClick={() => void updateSettings({ collageDriftSpeed: preset.value })}
                          className={`btn-mat-tier-chip ${active ? 'active' : ''}`}
                          title={__tTpl("Scroll speed {0}", [preset.value])}
                        >
                          {preset.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </>
            )
          })()}
        </section>

        {/* 4.58 Album Wall Idle Mouse Cursor Auto-Hide */}
        <section>
          {(() => {
            const autoHideEnabled = settings.collageCursorAutoHide !== false
            const hideSec = Math.max(1, Math.min(13, Math.round(settings.collageCursorHideSec ?? 4)))
            const hidePresets = [1, 4, 7, 10, 13]
            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">{__t("Album wall automatically hides mouse cursor")}</h4>
                  <span className="settings-pill-badge">
                    {autoHideEnabled ? __tTpl("Hide after {0} seconds", [hideSec]) : __t("Closed")}
                  </span>
                </div>
                <div className="btn-mat-panel">
                  <label
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: 13
                    }}
                  >
                    <span>{__t("Automatically hide the cursor after a period of time")}</span>
                    <input
                      type="checkbox"
                      checked={autoHideEnabled}
                      onChange={(e) =>
                        void updateSettings({ collageCursorAutoHide: e.target.checked })
                      }
                    />
                  </label>
                  <div
                    className="btn-mat-slider-wrap"
                    style={{ opacity: autoHideEnabled ? 1 : 0.45, transition: 'opacity 0.18s ease' }}
                  >
                    <div className="btn-mat-slider-ends">
                      <span>{__t("1 second")}</span>
                      <span>{__t("13 seconds")}</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={13}
                      step={1}
                      disabled={!autoHideEnabled}
                      value={hideSec}
                      onChange={(e) => {
                        previewSettings({ collageCursorHideSec: Number(e.target.value) })
                      }}
                      onPointerUp={(e) =>
                        void updateSettings({
                          collageCursorHideSec: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      onKeyUp={(e) =>
                        void updateSettings({
                          collageCursorHideSec: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      className="btn-mat-range is-aligned-5"
                      aria-label={__t("Album wall automatically hides mouse cursor delay (seconds)")}
                    />
                  </div>
                  <div
                    className="btn-mat-tier-grid"
                    style={{ opacity: autoHideEnabled ? 1 : 0.45, transition: 'opacity 0.18s ease' }}
                  >
                    {hidePresets.map((sec) => {
                      const active = autoHideEnabled && hideSec === sec
                      return (
                        <button
                          key={sec}
                          type="button"
                          disabled={!autoHideEnabled}
                          onClick={() => void updateSettings({ collageCursorHideSec: sec })}
                          className={`btn-mat-tier-chip ${active ? 'active' : ''}`}
                        >
                          {sec} {" "}{__t("Seconds")}</button>
                      )
                    })}
                  </div>
                </div>
              </>
            )
          })()}
        </section>

        {/* 4.595 Lyrics font weight */}
        <section>
          {(() => {
            const weight = Math.max(
              300,
              Math.min(700, Math.round((settings.lyricFontWeight ?? 600) / 100) * 100)
            )
            const weightPresets = [
              { label: __t("Fine body"), value: 300 },
              { label: __t("Regular"), value: 400 },
              { label: __t("Medium"), value: 500 },
              { label: __t("Semi-thick"), value: 600 },
              { label: __t("Bold"), value: 700 }
            ]
            const activeWeightLabel =
              weightPresets.find((p) => p.value === weight)?.label ?? `${weight}`

            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">{__t("Lyrics font weight")}</h4>
                  <span className="settings-pill-badge">
                    {activeWeightLabel} · {weight}
                  </span>
                </div>
                <div className="btn-mat-panel">
                  <div className="btn-mat-slider-wrap">
                    <div className="btn-mat-slider-ends">
                      <span>{__t("Fine body · 300")}</span>
                      <span>{__t("Bold · 700")}</span>
                    </div>
                    <input
                      type="range"
                      min={300}
                      max={700}
                      step={100}
                      value={weight}
                      onChange={(e) => {
                        const val = Number(e.target.value)
                        previewSettings({ lyricFontWeight: val })
                      }}
                      onPointerUp={(e) =>
                        void updateSettings({
                          lyricFontWeight: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      onKeyUp={(e) =>
                        void updateSettings({
                          lyricFontWeight: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      className="btn-mat-range is-aligned-5"
                      aria-label={__t("Lyrics font weight (300-700)")}
                    />
                  </div>
                  <div className="btn-mat-tier-grid">
                    {weightPresets.map((preset) => {
                      const active = weight === preset.value
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          onClick={() => void updateSettings({ lyricFontWeight: preset.value })}
                          className={`btn-mat-tier-chip ${active ? 'active' : ''}`}
                          style={{ fontWeight: preset.value }}
                        >
                          {preset.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </>
            )
          })()}
        </section>

        {/* 4.6 Player Corner Buttons Idle Auto-Hide Delay */}
        <section>
          {(() => {
            const rawSec = Number(settings.zenAutoFadeSec ?? 3)
            const fadeSec = Math.max(0, Math.min(12, Math.round(rawSec)))
            const fadePresets = [
              { label: __t("Always"), value: 0 },
              { label: __t("3 seconds"), value: 3 },
              { label: __t("6 seconds"), value: 6 },
              { label: __t("9 seconds"), value: 9 },
              { label: __t("12 seconds"), value: 12 }
            ]
            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">{__t("Auto-hide player page buttons")}</h4>
                  <span className="settings-pill-badge">
                    {fadeSec <= 0 ? __t("Always show") : __tTpl("Hide after {0} seconds", [fadeSec])}
                  </span>
                </div>
                <div className="btn-mat-panel">
                  <div className="btn-mat-slider-wrap">
                    <div className="btn-mat-slider-ends">
                      <span>{__t("0·Resident")}</span>
                      <span>{__t("12 seconds")}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={12}
                      step={1}
                      value={fadeSec}
                      onChange={(e) => {
                        previewSettings({ zenAutoFadeSec: Number(e.target.value) })
                      }}
                      onPointerUp={(e) =>
                        void updateSettings({
                          zenAutoFadeSec: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      onKeyUp={(e) =>
                        void updateSettings({
                          zenAutoFadeSec: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      className="btn-mat-range is-aligned-5"
                      aria-label={__t("Auto-hide player buttons after idle (sec)")}
                    />
                  </div>
                  <div className="btn-mat-tier-grid">
                    {fadePresets.map((preset) => {
                      const active = fadeSec === preset.value
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          onClick={() => void updateSettings({ zenAutoFadeSec: preset.value })}
                          className={`btn-mat-tier-chip ${active ? 'active' : ''}`}
                        >
                          {preset.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </>
            )
          })()}
        </section>

        {/* 4.65 Gallery Depth Clock Screensaver Idle Auto-Enter */}
        <section>
          {(() => {
            const idleSec = Math.max(0, Math.round(settings.clockScreensaverIdleSec ?? 0))
            const presets = [
              { label: __t("Manual only"), value: 0 },
              { label: __t("1 minute"), value: 60 },
              { label: __t("3 minutes"), value: 180 },
              { label: __t("5 minutes"), value: 300 }
            ]
            const activeLabel =
              presets.find((p) => p.value === idleSec)?.label ?? __tTpl("{0} seconds", [idleSec])
            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">{__t("Depth of field large clock standby screensaver")}</h4>
                  <span className="settings-pill-badge">{activeLabel}</span>
                </div>
                <div className="btn-mat-panel">
                  <div className="settings-sub-head" style={{ marginBottom: 4 }}>
                    <span>{__t("Auto screensaver after idle")}</span>
                    <span className="settings-sub-value">{__t("You can also enter the appearance workshop with one click")}</span>
                  </div>
                  <div className="btn-mat-tier-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
                    {presets.map((p) => (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => void updateSettings({ clockScreensaverIdleSec: p.value })}
                        className={`btn-mat-tier-chip ${idleSec === p.value ? 'active' : ''}`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )
          })()}
        </section>

        {/* 5. Vinyl Analog SFX */}
        <section>
          <h4 className="settings-section-title" style={{ marginBottom: 10 }}>
            {__t("Skeuomorphic vinyl sound effects")}</h4>
          <div className="settings-group-box">
            <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
              <span>{__t("Slight black glue fried beans background noise")}</span>
              <input
                type="checkbox"
                checked={settings.sfx.crackleEnabled}
                onChange={(e) =>
                  void updateSettings({ sfx: { ...settings.sfx, crackleEnabled: e.target.checked } })
                }
              />
            </label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.sfx.crackleVolume}
              disabled={!settings.sfx.crackleEnabled}
              onChange={(e) =>
                void updateSettings({
                  sfx: { ...settings.sfx, crackleVolume: Number(e.target.value) }
                })
              }
            />
            <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
              <span>{__t("Tone arm needle click sound")}</span>
              <input
                type="checkbox"
                checked={settings.sfx.needleDropEnabled}
                onChange={(e) =>
                  void updateSettings({
                    sfx: { ...settings.sfx, needleDropEnabled: e.target.checked }
                  })
                }
              />
            </label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.sfx.needleDropVolume}
              disabled={!settings.sfx.needleDropEnabled}
              onChange={(e) =>
                void updateSettings({
                  sfx: { ...settings.sfx, needleDropVolume: Number(e.target.value) }
                })
              }
            />
          </div>
        </section>

        {/* 6. Desktop & Tray & Cache */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h4 className="settings-section-title">{__t("Desktop behavior and caching")}</h4>

          <label className="settings-list-card" style={{ fontSize: 13 }}>
            <span>{window.vinylAPI?.isMac ? __t("Continue running in the background after closing the main window (⌘Q to exit)") : __t("Minimize to system tray when closing window")}</span>
            <input
              type="checkbox"
              checked={settings.minimizeToTray}
              onChange={(e) => void updateSettings({ minimizeToTray: e.target.checked })}
            />
          </label>

          {window.vinylAPI?.isMac && (
            <label className="settings-list-card" style={{ fontSize: 13 }}>
              <div>
                <div>{__t("Matching dynamic covers and translations for local music networking")}</div>
                <div className="settings-sub-meta" style={{ marginTop: 4 }}>
                  {__t("When enabled, the player fetches track metadata from the active source and translates lyrics.")}</div>
              </div>
              <input
                type="checkbox"
                checked={Boolean(settings.localOnlineLookup)}
                onChange={(e) => void updateSettings({ localOnlineLookup: e.target.checked })}
              />
            </label>
          )}

          <div className="settings-group-box settings-hotkey-box">
            <div>{__t("Global play/pause:")}{shortcut(settings.hotkeys.playPause)}</div>
            <div>{__t("Global next/previous song:")}{shortcut(settings.hotkeys.nextTrack)} / {shortcut(settings.hotkeys.prevTrack)}</div>
          </div>

          <div className="settings-list-card">
            <div style={{ fontSize: 12 }}>
              <div>{__t("Saved data")}</div>
              <div className="settings-sub-meta" style={{ marginTop: 2 }}>
                {cacheStats
                  ? `${__t("Covers")}: ${cacheStats.coverCount} · ${__t("Lyrics")}: ${cacheStats.lyricCount} · ${__t("Saved music")}: ${cacheStats.audioCount} (${formatBytes(cacheStats.audioBytes ?? 0)}) · ${__t("Total")}: ${formatBytes(cacheStats.totalBytes)}`
                  : __t("Statistical...")}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <button
                className="secondary-pill-btn"
                style={{ padding: '6px 12px', fontSize: 12 }}
                onClick={() => void handleClearAudioCache()}
                disabled={!cacheStats?.audioCount}
              >
                {__t("Clear saved music")}
              </button>
              <button
                className="secondary-pill-btn"
                style={{ padding: '6px 12px', fontSize: 12 }}
                onClick={() => void handleClearCache()}
              >
                {__t("Clear covers and lyrics")}
              </button>
            </div>
          </div>
        </section>

        {/* Hidden library items */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h4 className="settings-section-title">{__t("Hidden albums and playlists")}</h4>
          <div className="settings-sub-meta">
            {hiddenItems.length === 0
              ? __t("Nothing is hidden. Removed albums appear here and can be restored.")
              : __t("Restore anything you removed from the library.")}
          </div>
          {hiddenItems.map((item) => (
            <div className="settings-list-card settings-hidden-item" key={item.key}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {item.title}
                </div>
                <div className="settings-sub-meta" style={{ marginTop: 2 }}>
                  {item.kind === 'album' ? __t("Album") : __t("Playlist")}
                  {item.artist ? ` · ${item.artist}` : ''}
                </div>
              </div>
              <button
                type="button"
                className="secondary-pill-btn settings-restore-btn"
                onClick={() => void restoreHiddenItem(item.key)}
              >
                <Undo2 size={13} />
                {__t("Restore")}
              </button>
            </div>
          ))}
        </section>

        {/* Network proxy */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="settings-section-head">
            <h4 className="settings-section-title">{__t("Network and proxy")}</h4>
            <Globe size={15} style={{ opacity: 0.6 }} />
          </div>
          <div className="settings-sub-meta">
            {__t("Used for provider requests, search, covers and audio streams. A manual proxy can help on slow or restricted networks.")}
          </div>
          <div className="proxy-mode-grid">
            {([
              ['system', __t("System proxy")],
              ['direct', __t("Direct connection")],
              ['manual', __t("Manual proxy")]
            ] as const).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                className={`settings-opt-chip ${proxyModeDraft === mode ? 'active' : ''}`}
                onClick={() => {
                  setProxyModeDraft(mode)
                  setProxyStatus(null)
                  if (mode === 'manual') {
                    if (validateProxyDraft()) void saveProxyDraft()
                  } else {
                    setProxyUrlError(null)
                    void updateSettings({ networkProxyMode: mode })
                  }
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {proxyModeDraft === 'manual' && (
            <>
              <input
                type="text"
                className="playlist-create-input proxy-url-input"
                value={proxyUrlDraft}
                onChange={(e) => {
                  setProxyUrlDraft(e.target.value)
                  if (proxyUrlError) setProxyUrlError(null)
                }}
                onBlur={() => void saveProxyDraft()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                }}
                placeholder="http://127.0.0.1:8080 or socks5://127.0.0.1:1080"
                aria-label={__t("Proxy URL")}
                aria-invalid={Boolean(proxyUrlError)}
              />
              {proxyUrlError && (
                <div className="proxy-error-hint" role="alert">
                  {proxyUrlError}
                </div>
              )}
              <input
                type="text"
                className="playlist-create-input proxy-url-input"
                value={proxyBypassDraft}
                onChange={(e) => setProxyBypassDraft(e.target.value)}
                onBlur={() => {
                  if (proxyModeDraft === 'manual') void saveProxyDraft()
                }}
                placeholder="localhost, 127.0.0.1"
                aria-label={__t("Proxy bypass list")}
              />
            </>
          )}
          <div className="proxy-diagnostics-row">
            <button
              type="button"
              className="secondary-pill-btn settings-restore-btn"
              disabled={proxyChecking}
              onClick={() => void checkProxy()}
            >
              <Globe size={13} />
              {proxyChecking ? __t("Checking…") : __t("Check connection")}
            </button>
            {proxyStatus && <span className="proxy-status-text">{proxyStatus}</span>}
          </div>
        </section>

        {/* 7. About & Version Info */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h4 className="settings-section-title">{__t("Version information")}</h4>
          <button
            type="button"
            className="secondary-pill-btn settings-replay-onboarding"
            onClick={() => void replayOnboarding()}
          >
            <Sparkles size={14} />
            {__t("Replay setup")}
          </button>
          <div className="settings-list-card settings-version-card">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              <div style={{ fontSize: 13.5, fontWeight: 650, letterSpacing: '0.01em' }}>
                {__t("Vinyl desktop player")}</div>
              <div className="settings-sub-meta">
                {appInfo
                  ? `Electron ${appInfo.electron} · Chromium ${appInfo.chrome}`
                  : __t("Desktop-level immersive vinyl music client")}
              </div>
            </div>
            <span className="settings-version-pill">
              v{appInfo?.version ?? '1.0.0'}
            </span>
          </div>
        </section>
        </div>
      </div>
    </div>
  )
}
