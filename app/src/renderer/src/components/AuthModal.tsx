import { t as __t, tTpl as __tTpl } from '../i18n'
import React, { useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronRight,
  Copy,
  Disc3,
  ExternalLink,
  FolderPlus,
  Globe,
  HardDrive,
  Loader2,
  LogIn,
  LogOut,
  Power,
  RefreshCw,
  Server,
  Settings2,
  Trash2,
  X
} from 'lucide-react'
import type { CustomSourceProtocol, DeviceLoginSession, LibrarySource, MusicSource, OnlineSource } from '../../../shared/types'
import { ALL_ONLINE_SOURCES } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { SOURCE_META } from './SourceSwitcherBar'
import { SourceClusterLogo, SourceLogo } from './SourceLogo'

const ORDERED_SOURCES: MusicSource[] = [
  'yandex',
  'youtube',
  'spotify',
  'soundcloud',
  'vk',
  'custom',
  'local'
]

const ANON_SOURCES: OnlineSource[] = ['youtube', 'soundcloud']

const HUB_ORDER: LibrarySource[] = ['all', ...ORDERED_SOURCES]

export const AuthModal: React.FC = () => {
  const showSourceHub = useAppStore((s) => s.showSourceHub)
  const selectedSource = useAppStore((s) => s.sourceHubTab)
  const activeSource = useAppStore((s) => s.activeSource)
  const authStatuses = useAppStore((s) => s.authStatuses)
  const localFolders = useAppStore((s) => s.localFolders)
  const settings = useAppStore((s) => s.settings)
  const setSourceEnabled = useAppStore((s) => s.setSourceEnabled)

  const closeSourceHub = useAppStore((s) => s.closeSourceHub)
  const setSourceHubTab = useAppStore((s) => s.setSourceHubTab)
  const setActiveSource = useAppStore((s) => s.setActiveSource)
  const refreshAuthStatuses = useAppStore((s) => s.refreshAuthStatuses)
  const refreshSource = useAppStore((s) => s.refreshSource)
  const pickAndAddLocalFolder = useAppStore((s) => s.pickAndAddLocalFolder)
  const removeLocalFolder = useAppStore((s) => s.removeLocalFolder)
  const rescanLocalFolders = useAppStore((s) => s.rescanLocalFolders)
  const showToast = useAppStore((s) => s.showToast)

  const [busy, setBusy] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [tokenInput, setTokenInput] = useState('')
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)
  const [yandexDevice, setYandexDevice] = useState<DeviceLoginSession | null>(null)
  const yandexPollRef = useRef('')
  const [hubMounted, setHubMounted] = useState(showSourceHub)
  const [hubVisible, setHubVisible] = useState(false)
  const [panelDir, setPanelDir] = useState<'left' | 'right'>('right')
  const prevPanelIdxRef = useRef(-1)
  const panelRef = useRef<HTMLDivElement | null>(null)

  // Custom source form
  const [editingCustom, setEditingCustom] = useState(false)
  const [customName, setCustomName] = useState('')
  const [customProtocol, setCustomProtocol] = useState<CustomSourceProtocol>('subsonic')
  const [customBaseUrl, setCustomBaseUrl] = useState('')
  const [customUsername, setCustomUsername] = useState('')
  const [customPassword, setCustomPassword] = useState('')
  const [customApiKey, setCustomApiKey] = useState('')
  const [customHeadersJson, setCustomHeadersJson] = useState('')
  const [customBusy, setCustomBusy] = useState(false)

  useEffect(() => {
    if (showSourceHub) {
      setHubMounted(true)
      let raf2 = 0
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setHubVisible(true))
      })
      return () => {
        cancelAnimationFrame(raf1)
        cancelAnimationFrame(raf2)
      }
    }
    setHubVisible(false)
    const timer = window.setTimeout(() => setHubMounted(false), 360)
    return () => window.clearTimeout(timer)
  }, [showSourceHub])

  useEffect(() => {
    if (!showSourceHub) return
    const idx = Math.max(0, HUB_ORDER.indexOf(selectedSource))
    const prev = prevPanelIdxRef.current
    if (prev >= 0 && idx !== prev) {
      setPanelDir(idx < prev ? 'left' : 'right')
    }
    prevPanelIdxRef.current = idx
    if (panelRef.current) panelRef.current.scrollTop = 0
  }, [selectedSource, showSourceHub])

  useEffect(() => {
    if (!showSourceHub || selectedSource !== 'custom') return
    let active = true
    setFeedback(null)
    void window.vinylAPI
      .getCustomSourceConfig()
      .then((cfg) => {
        if (!active) return
        if (!cfg) {
          setEditingCustom(true)
          return
        }
        setEditingCustom(false)
        setCustomName(cfg.name || '')
        setCustomProtocol(cfg.protocol === 'custom-json' ? 'custom-json' : 'subsonic')
        setCustomBaseUrl(cfg.baseUrl || '')
        setCustomUsername(cfg.username || '')
        setCustomPassword(cfg.password || '')
        setCustomApiKey(cfg.apiKey || '')
        setCustomHeadersJson(cfg.headersJson || '')
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [showSourceHub, selectedSource])

  const isAllSelected = selectedSource === 'all'
  const meta = isAllSelected
    ? {
        label: __t("All sources"),
        englishCode: 'ALL SOURCES',
        badgeText: '',
        badgeBg: '',
        badgeColor: '',
        glowColor: 'rgba(245, 196, 107, 0.26)',
        ringColor: 'rgba(245, 196, 107, 0.46)'
      }
    : SOURCE_META[selectedSource as MusicSource]
  const isOnline = selectedSource !== 'local' && selectedSource !== 'all'
  const onlineSource = isOnline ? (selectedSource as OnlineSource) : null
  const onlineAuth = onlineSource ? authStatuses[onlineSource] : null
  const isCustom = selectedSource === 'custom'
  const isAnon = onlineSource ? ANON_SOURCES.includes(onlineSource) : false
  const isAnonymous = onlineAuth?.loginMethod === 'anonymous'
  const isLoggedIn = Boolean(onlineAuth?.loggedIn)
  const disabledSources = new Set<MusicSource>(settings.disabledSources ?? [])
  const selectedSourceDisabled = selectedSource !== 'all' && disabledSources.has(selectedSource as MusicSource)

  const selectSource = (src: MusicSource) => {
    setSourceHubTab(src)
    setEditingCustom(false)
    setFeedback(null)
    setTokenInput('')
    const connected =
      !disabledSources.has(src) &&
      (src === 'local' || Boolean(authStatuses[src as OnlineSource]?.loggedIn))
    if (connected && src !== activeSource) {
      void setActiveSource(src)
    }
  }

  const activateAndRefresh = async (src: MusicSource) => {
    try {
      if (activeSource === 'all') {
        await Promise.all([refreshSource(src), refreshSource('all')])
      } else if (src !== activeSource) {
        await setActiveSource(src)
      } else {
        await refreshSource(src)
      }
    } catch {
      // ignore
    }
  }

  const handleSaveCustom = async (e: React.FormEvent) => {
    e.preventDefault()
    const baseUrl = customBaseUrl.trim()
    if (!baseUrl) {
      setFeedback({ ok: false, text: __t("Please fill in the server Base URL first (for example https://music.example.com)") })
      return
    }
    setCustomBusy(true)
    setFeedback(null)
    try {
      const res = await window.vinylAPI.saveCustomSourceConfig({
        name: customName.trim() || __t("Custom source"),
        protocol: customProtocol,
        baseUrl,
        username: customUsername.trim() || undefined,
        password: customPassword || undefined,
        apiKey: customApiKey.trim() || undefined,
        headersJson: customHeadersJson.trim() || undefined
      })
      if (!res.ok) {
        setFeedback({ ok: false, text: res.message || __t("Connection verification failed") })
        return
      }
      setEditingCustom(false)
      await refreshAuthStatuses()
      await activateAndRefresh('custom')
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : __t("Connection test failed, please check address and credentials")
      })
    } finally {
      setCustomBusy(false)
    }
  }

  const handleConnectYandexToken = async (e: React.FormEvent) => {
    e.preventDefault()
    const token = tokenInput.trim()
    if (!token) {
      setFeedback({ ok: false, text: __t("Insert Yandex Music token") })
      return
    }
    setBusy('yandex')
    setFeedback(null)
    try {
      await window.vinylAPI.setAuthToken('yandex', token)
      setTokenInput('')
      await refreshAuthStatuses()
      await activateAndRefresh('yandex')
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : __t("Could not save token") })
    } finally {
      setBusy(null)
    }
  }

  const handleWebLogin = async (src: OnlineSource) => {
    setBusy(src)
    setFeedback(
      src === 'youtube'
        ? {
            ok: true,
            text: __t(
              "Sign-in page opened in your browser. Sign in to YouTube Music — Vinyl will connect automatically."
            )
          }
        : null
    )
    try {
      const status = await window.vinylAPI.openWebLoginFallback(src)
      if (status?.loggedIn) {
        const st = useAppStore.getState()
        if ((st.settings.disabledSources ?? []).includes(src)) {
          await setSourceEnabled(src, true)
        }
        setFeedback({
          ok: true,
          text: src === 'youtube' ? __t("YouTube Music connected") : __t("Signed in successfully")
        })
      } else if (src !== 'youtube') {
        setFeedback({
          ok: false,
          text: __t("Sign-in was not completed. Please finish signing in and try again.")
        })
      }
      await refreshAuthStatuses()
      await activateAndRefresh(src)
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : __t("Sign-in failed") })
    } finally {
      setBusy(null)
    }
  }

  const cancelYandexDevice = () => {
    yandexPollRef.current = ''
    setYandexDevice(null)
    setBusy((cur) => (cur === 'yandex-device' ? null : cur))
  }

  const openYandexAuthPage = async (url: string) => {
    try {
      const res = await window.vinylAPI.openAuthUrl(url)
      if (!res.ok) {
        setFeedback({ ok: false, text: res.message || __t("Could not open browser") })
        return
      }
      if (res.browser) {
        setFeedback({
          ok: true,
          text: __tTpl(
            "Sign-in page opened in {0}. If you sign in through Google, use this browser rather than Chromium.",
            [res.browser]
          )
        })
      } else {
        setFeedback(null)
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : __t("Could not open browser")
      })
    }
  }

  const handleYandexDeviceStart = async () => {
    setBusy('yandex-device')
    setFeedback(null)
    try {
      const session = await window.vinylAPI.startDeviceLogin('yandex')
      if (!session) throw new Error(__t("Could not start Yandex sign-in"))
      yandexPollRef.current = session.loginId
      setYandexDevice(session)
      await openYandexAuthPage(session.verificationUrl)
      const poll = async (): Promise<void> => {
        if (yandexPollRef.current !== session.loginId) return
        const res = await window.vinylAPI.pollDeviceLogin('yandex', session.loginId)
        if (yandexPollRef.current !== session.loginId) return
        if (res.status === 'pending') {
          setTimeout(() => void poll(), Math.max(2, session.interval) * 1000)
          return
        }
        yandexPollRef.current = ''
        setYandexDevice(null)
        setBusy(null)
        if (res.status === 'ok') {
          await refreshAuthStatuses()
          await activateAndRefresh('yandex')
        } else {
          setFeedback({ ok: false, text: res.message || __t("Sign-in failed") })
        }
      }
      setTimeout(() => void poll(), Math.max(2, session.interval) * 1000)
    } catch (err) {
      setBusy(null)
      setYandexDevice(null)
      setFeedback({ ok: false, text: err instanceof Error ? err.message : __t("Could not start Yandex sign-in") })
    }
  }

  const handleSyncData = async () => {
    setSyncing(true)
    try {
      await refreshAuthStatuses()
      if (selectedSource !== activeSource) {
        await setActiveSource(selectedSource)
      } else if (selectedSource === 'local') {
        await rescanLocalFolders()
      } else {
        await refreshSource(selectedSource)
      }
    } finally {
      setSyncing(false)
    }
  }

  const handleLogout = async () => {
    if (!onlineSource) return
    await window.vinylAPI.logout(onlineSource)
    await refreshAuthStatuses()
    await refreshSource(onlineSource)
    showToast(__tTpl("Exited {0}", [SOURCE_META[onlineSource].label]))
  }

  const handlePickFolder = async () => {
    setBusy('local')
    try {
      await pickAndAddLocalFolder()
    } finally {
      setBusy(null)
    }
  }

  const showCustomForm = isCustom && (!isLoggedIn || editingCustom)
  const profileLimit = 5
  const connectedProfiles = ALL_ONLINE_SOURCES.filter(
    (src) =>
      src !== 'custom' &&
      Boolean(authStatuses[src]?.loggedIn) &&
      !disabledSources.has(src)
  ).length
  // Connected "sources" are the online services; local folders are listed
  // separately and never inflate the source count or the logo cluster.
  const connectedSourceList: MusicSource[] = ALL_ONLINE_SOURCES.filter(
    (src) => Boolean(authStatuses[src]?.loggedIn) && !disabledSources.has(src)
  )
  const connectedTotal = connectedSourceList.length
  const hasLocalConnected = localFolders.length > 0 && !disabledSources.has('local')
  const allSourcesRows: MusicSource[] = [
    ...connectedSourceList,
    ...(hasLocalConnected ? (['local'] as MusicSource[]) : [])
  ]
  const clusterPreferred = activeSource !== 'all' ? activeSource : settings.lastSource
  const orderedOnline =
    clusterPreferred && connectedSourceList.includes(clusterPreferred as MusicSource)
      ? [
          clusterPreferred as MusicSource,
          ...connectedSourceList.filter((src) => src !== clusterPreferred)
        ]
      : connectedSourceList
  const clusterSources: MusicSource[] =
    orderedOnline.length > 0
      ? orderedOnline
      : hasLocalConnected
        ? (['local'] as MusicSource[])
        : []

  const handleSyncAll = async () => {
    setSyncing(true)
    try {
      await refreshAuthStatuses()
      if (activeSource !== 'all') await setActiveSource('all')
      await Promise.all(allSourcesRows.map((src) => refreshSource(src)))
      await refreshSource('all')
    } finally {
      setSyncing(false)
    }
  }

  if (!hubMounted) return null

  const hubOpen = showSourceHub && hubVisible

  return (
    <div
      className={`modal-backdrop source-hub-backdrop ${hubOpen ? 'is-visible' : ''} ${
        !showSourceHub ? 'is-exiting' : ''
      }`}
      onClick={closeSourceHub}
    >
      <div
        className={`source-hub-modal ${hubOpen ? 'is-visible' : ''}`}
        style={{ '--hub-glow': meta.glowColor, '--hub-ring': meta.ringColor } as React.CSSProperties}
        onClick={(e) => e.stopPropagation()}
      >
        <aside className="source-hub-sidebar">
          <div className="source-hub-sidebar-eyebrow">{__t("Audio sources")}</div>

          <button
            type="button"
            className={`source-hub-nav-item source-hub-nav-all ${selectedSource === 'all' ? 'selected' : ''}`}
            onClick={() => {
              setSourceHubTab('all')
              setEditingCustom(false)
              setFeedback(null)
              if (activeSource !== 'all') void setActiveSource('all')
            }}
          >
            {selectedSource === 'all' && (
              <span className="source-hub-nav-accent" style={{ background: 'linear-gradient(135deg,#f5c46b,#8a6bff)' }} aria-hidden="true" />
            )}
            <span className="source-hub-nav-all-icon">
              <SourceClusterLogo sources={clusterSources} />
            </span>
            <div className="source-hub-nav-text">
              <div className="source-hub-nav-title">{__t("All sources")}</div>
              <div className={`source-hub-nav-sub ${connectedTotal > 0 || hasLocalConnected ? 'connected' : ''}`}>
                <span className={`source-hub-green-dot ${connectedTotal > 0 || hasLocalConnected ? 'on' : ''}`} />
                <span>
                  {connectedTotal > 0
                    ? __tTpl("{0} connected sources", [connectedTotal])
                    : hasLocalConnected
                      ? __t("Local library")
                      : __t("No sources connected")}
                </span>
              </div>
            </div>
          </button>

          {ORDERED_SOURCES.map((src) => {
            const itemMeta = SOURCE_META[src]
            const selected = selectedSource === src
            const auth = src === 'local' ? null : authStatuses[src as OnlineSource]
            const rawConnected = src === 'local' ? localFolders.length > 0 : Boolean(auth?.loggedIn)
            const isDisabled = disabledSources.has(src)
            const connected = rawConnected && !isDisabled
            const subtitle = isDisabled
              ? __t("Source disabled")
              : src === 'local'
                ? localFolders.length > 0
                  ? __tTpl("{0} folders", [localFolders.length])
                  : __t("Folders not added")
                : connected
                  ? auth?.profile?.nickname || __t("Connected")
                  : __t("Source not connected")
            return (
              <button
                key={src}
                className={`source-hub-nav-item ${selected ? 'selected' : ''}`}
                onClick={() => selectSource(src)}
              >
                {selected && (
                  <span className="source-hub-nav-accent" style={{ background: itemMeta.badgeBg }} aria-hidden="true" />
                )}
                <SourceLogo source={src} className="source-hub-nav-icon" />
                <div className="source-hub-nav-text">
                  <div className="source-hub-nav-title">{itemMeta.label}</div>
                  <div className={`source-hub-nav-sub ${connected ? 'connected' : ''}`}>
                    <span className={`source-hub-green-dot ${connected ? 'on' : ''}`} />
                    <span>{subtitle}</span>
                  </div>
                </div>
              </button>
            )
          })}

          <div className="source-hub-sidebar-footer">
            <span className="source-hub-slot-counter">
              {__t("Online profiles:")} {connectedProfiles} / {profileLimit}
            </span>
          </div>
        </aside>

        <div className="source-hub-panel" ref={panelRef}>
          <div
            className="source-hub-panel-glow"
            style={{ background: `radial-gradient(ellipse 76% 68% at 92% 6%, ${meta.glowColor} 0%, transparent 70%)` }}
            aria-hidden="true"
          />
          <div
            key={selectedSource}
            className={`source-hub-panel-body hub-from-${panelDir}`}
          >
          <div className="source-hub-header">
            <div className="source-hub-header-title">
              {selectedSource === 'all' ? (
                <span className="source-hub-header-badge source-hub-header-cluster">
                  <SourceClusterLogo sources={clusterSources} />
                </span>
              ) : (
                <SourceLogo source={selectedSource as MusicSource} className="source-hub-header-badge" />
              )}
              <div>
                <div className="source-hub-header-code">{meta.englishCode}</div>
                <h3>
                  {selectedSource === 'all'
                    ? __t('All sources')
                    : selectedSource === 'local'
                      ? __t('Local library')
                      : selectedSource === 'custom'
                        ? __t('Custom source')
                        : meta.label}
                </h3>
              </div>
            </div>
            <div className="source-hub-header-actions">
              {selectedSource !== 'all' && (
                <button
                  type="button"
                  className={`source-hub-toggle-btn ${selectedSourceDisabled ? 'is-disabled' : ''}`}
                  onClick={() =>
                    void setSourceEnabled(selectedSource as MusicSource, selectedSourceDisabled)
                  }
                  title={
                    selectedSourceDisabled
                      ? __t("Enable source in the library and search")
                      : __t("Disable source without signing out")
                  }
                >
                  <Power size={13} />
                  <span>{selectedSourceDisabled ? __t("Enable source") : __t("Disable source")}</span>
                </button>
              )}
              <button className="source-hub-close-btn" onClick={closeSourceHub} aria-label={__t("Close")}>
                <X size={15} />
              </button>
            </div>
          </div>

          {selectedSource === 'all' ? (
            <div className="source-hub-content source-hub-all-content">
              <div className="source-hub-vinyl-stage source-hub-all-stage">
                <div className="source-hub-vinyl-grooves" aria-hidden="true" />
                <div className="source-hub-all-cluster">
                  <SourceClusterLogo sources={clusterSources} />
                </div>
              </div>
              <div className="source-hub-info">
                <span className={`source-hub-status-chip ${connectedTotal > 0 || hasLocalConnected ? 'connected' : ''}`}>
                  <i className="source-hub-led" />
                  {connectedTotal > 0
                    ? __tTpl("{0} connected sources", [connectedTotal])
                    : hasLocalConnected
                      ? __t("Local library")
                      : __t("No sources connected")}
                </span>
                <div className="source-hub-nickname">{__t("All sources")}</div>
                <div className="source-hub-submeta">
                  {__t("Albums, tracks and search from every enabled source are merged into one library.")}
                </div>
                <div className="source-hub-all-list">
                  {allSourcesRows.map((src) => {
                    const itemMeta = SOURCE_META[src]
                    const auth = src === 'local' ? null : authStatuses[src as OnlineSource]
                    return (
                      <button
                        key={src}
                        type="button"
                        className="source-hub-all-row"
                        onClick={() => {
                          setSourceHubTab(src)
                          setEditingCustom(false)
                          setFeedback(null)
                        }}
                      >
                        <SourceLogo source={src} className="source-hub-all-row-logo" />
                        <span className="source-hub-all-row-text">
                          <strong>{src === 'local' ? __t('Local library') : itemMeta.label}</strong>
                          <em>
                            {src === 'local'
                              ? __tTpl("{0} folders", [localFolders.length])
                              : auth?.profile?.nickname || __t("Connected")}
                          </em>
                        </span>
                        <ChevronRight size={14} />
                      </button>
                    )
                  })}
                </div>
                {connectedTotal === 0 && !hasLocalConnected && (
                  <div className="source-hub-hint">
                    {__t("Connect an online account or add a local folder to build the merged library.")}
                  </div>
                )}
                <div className="source-hub-actions">
                  <button
                    className="source-hub-btn primary"
                    onClick={() => {
                      closeSourceHub()
                      void setActiveSource('all')
                    }}
                  >
                    <Disc3 size={14} />
                    <span>{__t("Open all sources")}</span>
                  </button>
                  <button className="source-hub-btn" disabled={syncing} onClick={() => void handleSyncAll()}>
                    <RefreshCw size={14} className={syncing ? 'dock-mini-cover spinning' : ''} />
                    <span>{syncing ? __t("Refreshing…") : __t("Refresh")}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : selectedSource === 'local' ? (
            <div className="source-hub-content">
              <div className="source-hub-vinyl-stage">
                <div className="source-hub-vinyl-grooves" aria-hidden="true" />
                <div className="source-hub-profile-avatar-wrap">
                  <div className="source-hub-profile-avatar source-hub-profile-avatar-fallback">
                    <HardDrive size={34} strokeWidth={1.5} />
                  </div>
                  <SourceLogo source={selectedSource as MusicSource} className="source-hub-profile-badge" />
                </div>
              </div>
              <div className="source-hub-info">
                <span className="source-hub-status-chip connected">
                  <i className="source-hub-led" />
                  {__t("Local lossless music")}
                </span>
                <div className="source-hub-nickname">{__t("Local library")}</div>
                <div className="source-hub-submeta">
                  {__t("Folders")}: {localFolders.length} · FLAC / WAV / MP3 / M4A
                </div>
                {localFolders.length > 0 && (
                  <div className="source-hub-folder-list">
                    {localFolders.map((f) => (
                      <div key={f.path} className="source-hub-folder-row">
                        <span className="source-hub-folder-path" title={f.path}>
                          {f.path}
                        </span>
                        <button
                          className="source-hub-folder-del"
                          onClick={() => void removeLocalFolder(f.path)}
                          title={__t("Remove folder")}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="source-hub-actions">
                  <button className="source-hub-btn primary" onClick={() => void handlePickFolder()} disabled={busy === 'local'}>
                    {busy === 'local' ? <Loader2 size={14} className="dock-mini-cover spinning" /> : <FolderPlus size={14} />}
                    <span>{__t("Add folder")}</span>
                  </button>
                  <button className="source-hub-btn" disabled={syncing} onClick={() => void handleSyncData()}>
                    <RefreshCw size={14} className={syncing ? 'dock-mini-cover spinning' : ''} />
                    <span>{syncing ? __t("Scanning...") : __t("Refresh")}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : showCustomForm ? (
            <form className="custom-source-form" onSubmit={(e) => void handleSaveCustom(e)}>
              <div className="custom-source-proto-row" role="tablist">
                <button
                  type="button"
                  className={`custom-source-proto-btn ${customProtocol === 'subsonic' ? 'active' : ''}`}
                  onClick={() => setCustomProtocol('subsonic')}
                >
                  <Server size={13} />
                  <span>Subsonic / Navidrome</span>
                </button>
                <button
                  type="button"
                  className={`custom-source-proto-btn ${customProtocol === 'custom-json' ? 'active' : ''}`}
                  onClick={() => setCustomProtocol('custom-json')}
                >
                  <Globe size={13} />
                  <span>JSON API</span>
                </button>
              </div>
              <div className="custom-source-grid">
                <label className="custom-source-field">
                  <span>{__t("Source name")}</span>
                  <input
                    className="custom-source-input"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder={__t("For example, home Navidrome")}
                  />
                </label>
                <label className="custom-source-field">
                  <span>{__t("Server address (Base URL)")}</span>
                  <input
                    className="custom-source-input"
                    value={customBaseUrl}
                    onChange={(e) => setCustomBaseUrl(e.target.value)}
                    placeholder={customProtocol === 'subsonic' ? 'https://music.example.com' : 'https://api.example.com/music'}
                    required
                  />
                </label>
                {customProtocol === 'subsonic' ? (
                  <>
                    <label className="custom-source-field">
                      <span>{__t("Username")}</span>
                      <input
                        className="custom-source-input"
                        value={customUsername}
                        onChange={(e) => setCustomUsername(e.target.value)}
                        placeholder={__t("Subsonic / Navidrome username")}
                        autoComplete="username"
                      />
                    </label>
                    <label className="custom-source-field">
                      <span>{__t("Password")}</span>
                      <input
                        className="custom-source-input"
                        type="password"
                        value={customPassword}
                        onChange={(e) => setCustomPassword(e.target.value)}
                        autoComplete="current-password"
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <label className="custom-source-field">
                      <span>{__t("API key / Bearer token (optional)")}</span>
                      <input
                        className="custom-source-input"
                        type="password"
                        value={customApiKey}
                        onChange={(e) => setCustomApiKey(e.target.value)}
                        placeholder={__t("Sent as Authorization: Bearer")}
                      />
                    </label>
                    <label className="custom-source-field">
                      <span>{__t("Extra JSON headers (optional)")}</span>
                      <input
                        className="custom-source-input"
                        value={customHeadersJson}
                        onChange={(e) => setCustomHeadersJson(e.target.value)}
                        placeholder='{"X-Client":"Vinyl"}'
                      />
                    </label>
                  </>
                )}
              </div>
              <div className="custom-source-api-hint">
                {customProtocol === 'subsonic'
                  ? __t("Supports Navidrome, Jellyfin-Subsonic, Airsonic, Gonic and other OpenSubsonic servers.")
                  : __t("JSON API must support /albums, /playlists, /search?q=, /stream/:id and optionally /lyrics/:id.")}
              </div>
              {feedback && <div className={`custom-source-feedback ${feedback.ok ? 'ok' : 'err'}`}>{feedback.text}</div>}
              <div className="source-hub-actions">
                <button type="submit" className="source-hub-btn primary" disabled={customBusy}>
                  {customBusy ? <Loader2 size={14} className="dock-mini-cover spinning" /> : <Server size={14} />}
                  <span>{customBusy ? __t("Checking…") : __t("Check and connect")}</span>
                </button>
                {editingCustom && (
                  <button type="button" className="source-hub-btn" onClick={() => setEditingCustom(false)}>
                    <span>{__t("Cancel")}</span>
                  </button>
                )}
              </div>
            </form>
          ) : isLoggedIn && onlineAuth?.profile ? (
            <div className="source-hub-content">
              <div className="source-hub-vinyl-stage">
                <div className="source-hub-vinyl-grooves spinning-slow" aria-hidden="true" />
                <div className="source-hub-profile-avatar-wrap">
                  {onlineAuth.profile.avatarUrl ? (
                    <img src={onlineAuth.profile.avatarUrl} alt={onlineAuth.profile.nickname} className="source-hub-profile-avatar" />
                  ) : (
                    <div className="source-hub-profile-avatar source-hub-profile-avatar-fallback">
                      {isCustom ? <Server size={34} /> : <Disc3 size={36} />}
                    </div>
                  )}
                  <SourceLogo source={selectedSource as MusicSource} className="source-hub-profile-badge" />
                </div>
              </div>
              <div className="source-hub-info">
                <span className="source-hub-status-chip connected">
                  <i className="source-hub-led" />
                  {isAnonymous ? __t("Available without login") : __t("Connected")}
                </span>
                <div className="source-hub-nickname">{onlineAuth.profile.nickname}</div>
                <div className="source-hub-submeta">
                  {meta.label}
                  {onlineAuth.profile.userId && !isAnonymous ? ` · ${onlineAuth.profile.userId}` : ''}
                </div>
                {isAnonymous && isAnon && (
                  <div className="source-hub-submeta" style={{ marginTop: 8 }}>
                    {onlineSource === 'youtube'
                      ? __t("Sign in to YouTube Music to see your liked music and playlists.")
                      : __t("Sign in to SoundCloud to see your likes and playlists.")}
                  </div>
                )}
                <div className="source-hub-actions">
                  {isAnonymous && isAnon && onlineSource && (
                    <button
                      className="source-hub-btn primary"
                      disabled={busy === onlineSource}
                      onClick={() => void handleWebLogin(onlineSource)}
                    >
                      {busy === onlineSource ? (
                        <Loader2 size={14} className="dock-mini-cover spinning" />
                      ) : (
                        <LogIn size={14} />
                      )}
                      <span>
                        {onlineSource === 'youtube'
                          ? __t("Sign in to YouTube Music")
                          : __t("Sign in to SoundCloud")}
                      </span>
                    </button>
                  )}
                  <button className="source-hub-btn" disabled={syncing} onClick={() => void handleSyncData()}>
                    <RefreshCw size={14} className={syncing ? 'dock-mini-cover spinning' : ''} />
                    <span>{syncing ? __t("Refreshing…") : __t("Refresh")}</span>
                  </button>
                  {isCustom && (
                    <button className="source-hub-btn" onClick={() => setEditingCustom(true)}>
                      <Settings2 size={14} />
                      <span>{__t("Edit")}</span>
                    </button>
                  )}
                  {!isAnonymous && onlineSource && (
                    <button className="source-hub-btn danger" onClick={() => void handleLogout()}>
                      <LogOut size={14} />
                      <span>{isCustom ? __t("Disconnect") : __t("Log out")}</span>
                    </button>
                  )}
                </div>
                {feedback && <div className={`custom-source-feedback ${feedback.ok ? 'ok' : 'err'}`}>{feedback.text}</div>}
              </div>
            </div>
          ) : (
            <div className="source-hub-content">
              <div className="source-hub-info">
                {onlineSource === 'yandex' && (
                  <>
                    <div className="source-hub-submeta">
                      {__t("Sign in with your Yandex account — confirm the code on the Yandex page.")}
                    </div>
                    {feedback && (
                      <div className={`custom-source-feedback ${feedback.ok ? 'ok' : 'err'}`}>
                        {feedback.text}
                      </div>
                    )}
                    {yandexDevice ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
                        <div style={{ fontSize: 12, opacity: 0.72 }}>{__t("Confirmation code")}</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <strong style={{ fontSize: 26, letterSpacing: '0.12em', fontFamily: 'monospace' }}>
                            {yandexDevice.userCode}
                          </strong>
                          <button
                            type="button"
                            className="source-hub-btn"
                            onClick={() => void navigator.clipboard?.writeText(yandexDevice.userCode)}
                          >
                            <Copy size={14} />
                            <span>{__t("Copy code")}</span>
                          </button>
                        </div>
                        <div className="source-hub-actions">
                          <button
                            type="button"
                            className="source-hub-btn primary"
                            onClick={() => void openYandexAuthPage(yandexDevice.verificationUrl)}
                          >
                            <ExternalLink size={14} />
                            <span>{__t("Open Yandex sign-in page")}</span>
                          </button>
                          <button
                            type="button"
                            className="source-hub-btn"
                            onClick={() => {
                              void navigator.clipboard?.writeText(yandexDevice.verificationUrl)
                              setFeedback({ ok: true, text: __t("Sign-in link copied") })
                            }}
                          >
                            <Copy size={14} />
                            <span>{__t("Copy link")}</span>
                          </button>
                          <button type="button" className="source-hub-btn" onClick={cancelYandexDevice}>
                            <span>{__t("Cancel")}</span>
                          </button>
                        </div>
                        <div className="source-hub-submeta">
                          {__t("If Google says the browser is unsafe, copy the link and open it in Firefox or Chrome.")}
                        </div>
                        <div className="source-hub-submeta">{__t("Waiting for confirmation…")}</div>
                      </div>
                    ) : (
                      <div className="source-hub-actions" style={{ marginTop: 12 }}>
                        <button
                          type="button"
                          className="source-hub-btn primary"
                          disabled={busy === 'yandex-device'}
                          onClick={() => void handleYandexDeviceStart()}
                        >
                          {busy === 'yandex-device' ? (
                            <Loader2 size={14} className="dock-mini-cover spinning" />
                          ) : (
                            <LogIn size={14} />
                          )}
                          <span>{__t("Sign in with Yandex")}</span>
                        </button>
                      </div>
                    )}
                    <div className="settings-panel-divider" />
                    <div className="source-hub-submeta">
                      {__t("Or paste your Yandex Music OAuth token. The token is stored only on this computer.")}
                    </div>
                    <form onSubmit={(e) => void handleConnectYandexToken(e)} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <textarea
                        className="custom-source-input"
                        value={tokenInput}
                        onChange={(e) => setTokenInput(e.target.value)}
                        placeholder={__t("Paste Yandex Music OAuth token")}
                        rows={3}
                        style={{ resize: 'vertical', minHeight: 72 }}
                      />
                      <div className="source-hub-actions">
                        <button type="submit" className="source-hub-btn primary" disabled={busy === 'yandex'}>
                          {busy === 'yandex' ? <Loader2 size={14} className="dock-mini-cover spinning" /> : <Check size={14} />}
                          <span>{__t("Connect with token")}</span>
                        </button>
                        <button
                          type="button"
                          className="source-hub-btn"
                          onClick={() => void window.vinylAPI.openExternal('https://ym-token.marshal.dev/')}
                        >
                          <ExternalLink size={14} />
                          <span>{__t("How to get a token")}</span>
                        </button>
                      </div>
                    </form>
                  </>
                )}
                {onlineSource === 'spotify' && (
                  <>
                    <div className="source-hub-submeta">
                      {__t("Sign in to Spotify in a separate window — liked songs and playlists sync automatically.")}
                    </div>
                    {feedback && <div className={`custom-source-feedback ${feedback.ok ? 'ok' : 'err'}`}>{feedback.text}</div>}
                    <div className="source-hub-actions">
                      <button className="source-hub-btn primary" disabled={busy === 'spotify'} onClick={() => void handleWebLogin('spotify')}>
                        {busy === 'spotify' ? <Loader2 size={14} className="dock-mini-cover spinning" /> : <Globe size={14} />}
                        <span>{__t("Open Spotify login")}</span>
                      </button>
                    </div>
                  </>
                )}
                {onlineSource === 'vk' && (
                  <>
                    <div className="source-hub-submeta">
                      {__t("Sign in to VK to access your music library, playlists and recent tracks.")}
                    </div>
                    {feedback && <div className={`custom-source-feedback ${feedback.ok ? 'ok' : 'err'}`}>{feedback.text}</div>}
                    <div className="source-hub-actions">
                      <button
                        className="source-hub-btn primary"
                        disabled={busy === 'vk'}
                        onClick={() => void handleWebLogin('vk')}
                      >
                        {busy === 'vk' ? <Loader2 size={14} className="dock-mini-cover spinning" /> : <LogIn size={14} />}
                        <span>{__t("Sign in with VK by QR")}</span>
                      </button>
                    </div>
                  </>
                )}
                {onlineSource && ANON_SOURCES.includes(onlineSource) && (
                  <>
                    <div className="source-hub-submeta">
                      {onlineSource === 'youtube'
                        ? __t("YouTube Music works without login. yt-dlp is required for audio streaming.")
                        : __t("SoundCloud works without login: search and play public tracks.")}
                    </div>
                    {onlineSource === 'soundcloud' && (
                      <div
                        className="source-hub-submeta"
                        style={{ marginTop: 6, whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip' }}
                      >
                        {__t("Sign in to SoundCloud to listen to login-only tracks and see your likes and playlists.")}
                      </div>
                    )}
                    {feedback && (
                      <div className={`custom-source-feedback ${feedback.ok ? 'ok' : 'err'}`}>
                        {feedback.text}
                      </div>
                    )}
                    <div className="source-hub-actions">
                      {onlineSource === 'soundcloud' && (
                        <button
                          className="source-hub-btn primary"
                          disabled={busy === 'soundcloud'}
                          onClick={() => void handleWebLogin('soundcloud')}
                        >
                          {busy === 'soundcloud' ? (
                            <Loader2 size={14} className="dock-mini-cover spinning" />
                          ) : (
                            <LogIn size={14} />
                          )}
                          <span>{__t("Sign in to SoundCloud")}</span>
                        </button>
                      )}
                      <button className="source-hub-btn" onClick={() => void handleSyncData()}>
                        <RefreshCw size={14} />
                        <span>{__t("Check connection")}</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
          </div>
        </div>
      </div>
    </div>
  )
}
