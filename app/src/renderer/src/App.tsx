import { t as __t } from './i18n'
import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, LayoutGrid, Library } from 'lucide-react'
import { AddToPlaylistModal } from './components/AddToPlaylistModal'
import { PlaylistTracksPickerModal } from './components/PlaylistTracksPickerModal'
import { AlbumDetail } from './components/AlbumDetail'
import { ArtistDetail } from './components/ArtistDetail'
import { AuthModal } from './components/AuthModal'
import { UpdateModal } from './components/UpdateModal'
import { FloatingDock } from './components/FloatingDock'
import { LaunchSplash } from './components/LaunchSplash'
import { OnboardingFlow } from './components/OnboardingFlow'
import { LiquidGlassEngine } from './components/LiquidGlassEngine'
import { QueueDrawer } from './components/QueueDrawer'
import { ToastHost } from './components/ToastHost'
import { TrackContextMenu } from './components/TrackContextMenu'
import { RecordShelf } from './components/RecordShelf'
import { SourceSwitcherBar } from './components/SourceSwitcherBar'
import { TitleBar } from './components/TitleBar'
import { VinylPlayer } from './components/VinylPlayer'
import { LyricsOverlay } from './components/LyricsOverlay'

const AlbumCollageView = lazy(() =>
  import('./components/AlbumCollageView').then((m) => ({ default: m.AlbumCollageView }))
)
const SearchOverlay = lazy(() =>
  import('./components/SearchOverlay').then((m) => ({ default: m.SearchOverlay }))
)
const SettingsDrawer = lazy(() =>
  import('./components/SettingsDrawer').then((m) => ({ default: m.SettingsDrawer }))
)
import { useAppStore, type ActiveView } from './store/useAppStore'
import {
  computeButtonMaterialVars,
  resolveButtonMaterialLevel,
  resolveButtonMaterialTier
} from './utils/buttonMaterial'
import {
  isWindowBackgrounded,
  isWindowExplicitlyHidden,
  subscribeExplicitWindowHidden,
  subscribeWindowVisibility
} from './utils/windowVisibility'

type OverlayView = Exclude<ActiveView, 'shelf'>

export const App: React.FC = () => {
  const activeView = useAppStore((s) => s.activeView)
  const previousView = useAppStore((s) => s.previousView)
  const viewStack = useAppStore((s) => s.viewStack)
  const instantUpperReveal = useAppStore((s) => s.instantUpperReveal)
  const isFullscreen = useAppStore((s) => s.isFullscreen)
  const isFullscreenTransitioning = useAppStore((s) => s.isFullscreenTransitioning)
  const showSourceHub = useAppStore((s) => s.showSourceHub)
  const showSettings = useAppStore((s) => s.showSettings)
  const showQueueDrawer = useAppStore((s) => s.showQueueDrawer)
  const playlistPickerTrack = useAppStore((s) => s.playlistPickerTrack)
  const lyrics = useAppStore((s) => s.lyrics)
  const lyricsPanelOpen = useAppStore((s) => s.lyricsPanelOpen)
  const closeLyricsPanel = useAppStore((s) => s.closeLyricsPanel)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const currentTime = useAppStore((s) => s.currentTime)
  const duration = useAppStore((s) => s.duration)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const playerPalette = useAppStore((s) => s.playerPalette)
  const seekTo = useAppStore((s) => s.seekTo)
  const currentClip = useAppStore((s) => s.currentClip)
  const clipBackgroundEnabled = useAppStore((s) => s.settings.clipBackgroundEnabled !== false)
  const showLyricTranslation = useAppStore((s) => s.settings.showLyricTranslation)
  const buttonMaterial = useAppStore((s) => s.settings.buttonMaterial ?? 'matte')
  const buttonMaterialLevel = useAppStore((s) => s.settings.buttonMaterialLevel)
  const themeMode = useAppStore((s) => s.settings.themeMode ?? 'dark')
  const glassColorMode = useAppStore((s) => s.settings.glassColorMode ?? 'ambient')
  const glassTintColor = useAppStore((s) => s.settings.glassTintColor ?? '#4f9cf9')
  const lyricFontWeight = useAppStore((s) => s.settings.lyricFontWeight ?? 600)

  const [systemPrefersLight, setSystemPrefersLight] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: light)').matches
      : false
  )

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersLight(e.matches)
    setSystemPrefersLight(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const resolvedTheme: 'dark' | 'light' =
    themeMode === 'system' ? (systemPrefersLight ? 'light' : 'dark') : themeMode

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme
    document.documentElement.style.colorScheme = resolvedTheme
  }, [resolvedTheme])

  const effectiveMaterialLevel = resolveButtonMaterialLevel({
    buttonMaterial,
    buttonMaterialLevel
  })
  const effectiveMaterialTier = resolveButtonMaterialTier(effectiveMaterialLevel).id
  const buttonMaterialVars = useMemo(
    () =>
      computeButtonMaterialVars(effectiveMaterialLevel, {
        colorMode: glassColorMode,
        tintColor: glassTintColor,
        resolvedTheme
      }),
    [effectiveMaterialLevel, glassColorMode, glassTintColor, resolvedTheme]
  )
  const bootstrap = useAppStore((s) => s.bootstrap)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const openSearchView = useAppStore((s) => s.openSearchView)
  const openCollageView = useAppStore((s) => s.openCollageView)
  const goBack = useAppStore((s) => s.goBack)
  const goForward = useAppStore((s) => s.goForward)
  const canGoForward = useAppStore((s) => s.canGoForward)
  const goToShelf = useAppStore((s) => s.goToShelf)
  const closeSourceHub = useAppStore((s) => s.closeSourceHub)
  const closePlaylistPicker = useAppStore((s) => s.closePlaylistPicker)
  const setShowSettings = useAppStore((s) => s.setShowSettings)
  const setShowQueueDrawer = useAppStore((s) => s.setShowQueueDrawer)
  const toggleFullscreen = useAppStore((s) => s.toggleFullscreen)

  const [zenHidden, setZenHidden] = useState(false)
  const [cinemaBarsHidden, setCinemaBarsHidden] = useState(false)
  const [dockHovering, setDockHovering] = useState(false)
  const [showLaunchSplash, setShowLaunchSplash] = useState(true)
  const [windowBackgrounded, setWindowBackgrounded] = useState<boolean>(() => isWindowBackgrounded())
  const [explicitlyHidden, setExplicitlyHidden] = useState<boolean>(() => isWindowExplicitlyHidden())
  const [deepBackground, setDeepBackground] = useState(false)

  useEffect(() => {
    setWindowBackgrounded(isWindowBackgrounded())
    return subscribeWindowVisibility(setWindowBackgrounded)
  }, [])

  useEffect(() => {
    setExplicitlyHidden(isWindowExplicitlyHidden())
    return subscribeExplicitWindowHidden(setExplicitlyHidden)
  }, [])

  // Deep Background Hibernation: ONLY when explicitly minimized or hidden to tray for >=2.2s (never on Alt-Tab!)
  useEffect(() => {
    if (!explicitlyHidden) {
      setDeepBackground(false)
      return
    }
    const timer = window.setTimeout(() => {
      setDeepBackground(true)
      window.setTimeout(() => {
        window.vinylAPI?.trimMemory?.()
      }, 80)
    }, 2200)
    return () => window.clearTimeout(timer)
  }, [explicitlyHidden])

  // Browser-like side mouse buttons (M4 back, M5 forward). Windows also reports
  // them through Electron's app-command channel; debounce keeps a single action.
  const lastNavInputAtRef = useRef(0)
  useEffect(() => {
    const runNav = (dir: 'back' | 'forward') => {
      const now = Date.now()
      if (now - lastNavInputAtRef.current < 220) return
      lastNavInputAtRef.current = now
      const state = useAppStore.getState()
      if (dir === 'back') state.goBack()
      else void state.goForward()
    }
    const onMouseUp = (e: MouseEvent) => {
      let dir: 'back' | 'forward' | null = null
      if (e.button === 3 || e.button === 8) dir = 'back'
      else if (e.button === 4 || e.button === 9) dir = 'forward'
      if (!dir) return
      e.preventDefault()
      runNav(dir)
    }
    window.addEventListener('mouseup', onMouseUp)
    const unsubscribeNavigate = window.vinylAPI?.onNavigate?.(runNav)
    return () => {
      window.removeEventListener('mouseup', onMouseUp)
      if (typeof unsubscribeNavigate === 'function') unsubscribeNavigate()
    }
  }, [])

  const hibernated = explicitlyHidden && deepBackground

  const upperSlotOf = (v: ActiveView | null): 'detail' | 'player' | 'artist' | null => {
    if (v === 'albumDetail' || v === 'playlistDetail') return 'detail'
    if (v === 'player') return 'player'
    if (v === 'artistDetail') return 'artist'
    return null
  }

  // Synchronously track outgoing overlay during render so it NEVER unmounts for 1 frame (zero flash!)
  const [transitionState, setTransitionState] = useState<{
    lastView: ActiveView
    exitingToShelf: OverlayView | null
    exitingToCollage: OverlayView | null
    exitingToSearch: OverlayView | null
    outgoingUpperSlot: 'detail' | 'player' | 'artist' | null
    outgoingUpperRole: 'under' | 'exiting' | null
    noEnterSlot: 'detail' | 'player' | 'artist' | null
    artistEnterGen: number
  }>({
    lastView: activeView,
    exitingToShelf: null,
    exitingToCollage: null,
    exitingToSearch: null,
    outgoingUpperSlot: null,
    outgoingUpperRole: null,
    noEnterSlot: null,
    artistEnterGen: 0
  })

  if (transitionState.lastView !== activeView) {
    const prev = transitionState.lastView
    const prevSlot = upperSlotOf(prev)
    const nextSlot = upperSlotOf(activeView)
    const nextExitShelf = prev !== 'shelf' && activeView === 'shelf' ? prev : null
    const nextExitCollage =
      (prev === 'albumDetail' ||
        prev === 'playlistDetail' ||
        prev === 'artistDetail' ||
        prev === 'player') &&
      activeView === 'collage'
        ? prev
        : null
    const nextExitSearch =
      (prev === 'albumDetail' ||
        prev === 'playlistDetail' ||
        prev === 'artistDetail' ||
        prev === 'player') &&
      activeView === 'search'
        ? prev
        : null
    const crossUpper = prevSlot !== null && nextSlot !== null && prevSlot !== nextSlot
    const nextOutgoingUpperSlot = crossUpper ? prevSlot : null
    const nextOutgoingUpperRole = crossUpper
      ? viewStack.includes(prev)
        ? 'under'
        : 'exiting'
      : null
    const nextNoEnterSlot =
      crossUpper && nextOutgoingUpperRole === 'exiting'
        ? nextSlot
        : nextSlot !== null && nextSlot === transitionState.noEnterSlot
          ? transitionState.noEnterSlot
          : null
    const nextArtistEnterGen =
      activeView === 'artistDetail' && prev !== 'artistDetail' && nextNoEnterSlot !== 'artist'
        ? transitionState.artistEnterGen + 1
        : transitionState.artistEnterGen
    setTransitionState({
      lastView: activeView,
      exitingToShelf: nextExitShelf,
      exitingToCollage: nextExitCollage,
      exitingToSearch: nextExitSearch,
      outgoingUpperSlot: nextOutgoingUpperSlot,
      outgoingUpperRole: nextOutgoingUpperRole,
      noEnterSlot: nextNoEnterSlot,
      artistEnterGen: nextArtistEnterGen
    })
  }

  const {
    exitingToShelf,
    exitingToCollage,
    exitingToSearch,
    outgoingUpperSlot,
    outgoingUpperRole,
    noEnterSlot,
    artistEnterGen
  } = transitionState
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (exitTimerRef.current) {
      clearTimeout(exitTimerRef.current)
      exitTimerRef.current = null
    }
    if (!exitingToShelf && !exitingToCollage && !exitingToSearch && !outgoingUpperSlot) return
    const durationMs =
      exitingToCollage === 'player'
        ? 460
        : outgoingUpperSlot
          ? 400
          : exitingToSearch === 'player'
            ? 360
            : 340
    exitTimerRef.current = setTimeout(() => {
      setTransitionState((cur) => ({
        ...cur,
        exitingToShelf: null,
        exitingToCollage: null,
        exitingToSearch: null,
        outgoingUpperSlot: null,
        outgoingUpperRole: null
      }))
      exitTimerRef.current = null
    }, durationMs)

    return () => {
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current)
    }
  }, [exitingToShelf, exitingToCollage, exitingToSearch, outgoingUpperSlot])

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  useEffect(() => {
    if (!window.vinylAPI?.isMac) return
    return window.vinylAPI.onLibraryMenu(async (action) => {
      const state = useAppStore.getState()
      if (action === 'import' && !(await state.pickAndAddLocalFolder())) return
      setShowLaunchSplash(false)
      if (state.showSourceHub) state.closeSourceHub()
      state.setShowSettings(action === 'settings')
      if (action === 'search') state.openSearchView()
      if (action === 'import') await state.setActiveSource('local')
    })
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const isTyping =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)

      if (e.key === 'F11') {
        e.preventDefault()
        void toggleFullscreen()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        openSearchView()
        return
      }
      if (!isTyping && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'v') {
        const state = useAppStore.getState()
        if (state.currentClip) {
          e.preventDefault()
          const next = state.settings.clipBackgroundEnabled === false
          void state.updateSettings({ clipBackgroundEnabled: next })
          state.showToast(next ? __t("Full-screen clip enabled") : __t("Switched to vinyl player"))
        }
        return
      }
      if (!isTyping && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 't') {
        const state = useAppStore.getState()
        if (state.currentClip && state.settings.clipBackgroundEnabled !== false) {
          e.preventDefault()
          const next = state.settings.clipLyricsVisible === false
          void state.updateSettings({ clipLyricsVisible: next })
          state.showToast(next ? __t("Clip subtitles shown") : __t("Clip subtitles hidden"))
        }
        return
      }
      if (!isTyping && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'r') {
        const state = useAppStore.getState()
        if (state.currentClip) {
          e.preventDefault()
          const nextRu = state.settings.clipLyricsLanguage !== 'ru'
          void state.updateSettings({ clipLyricsLanguage: nextRu ? 'ru' : 'original' })
          state.showToast(
            nextRu ? __t("Clip subtitles: translated (R)") : __t("Clip subtitles: original (R)")
          )
        }
        return
      }
      if (!isTyping && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'l') {
        const state = useAppStore.getState()
        if (state.currentTrack) {
          e.preventDefault()
          state.toggleLyricsPanel()
        }
        return
      }
      if (e.key === 'Escape') {
        if (lyricsPanelOpen) {
          closeLyricsPanel()
          return
        }
        if (playlistPickerTrack) {
          closePlaylistPicker()
          return
        }
        if (showSourceHub) {
          closeSourceHub()
          return
        }
        if (showSettings) {
          setShowSettings(false)
          return
        }
        if (showQueueDrawer) {
          setShowQueueDrawer(false)
          return
        }
        if (activeView === 'player') {
          const state = useAppStore.getState()
          if (state.currentClip && state.settings.clipBackgroundEnabled !== false) {
            e.preventDefault()
            void state.updateSettings({ clipBackgroundEnabled: false })
            state.showToast(__t("Switched to vinyl player (V to enable clip)"))
            return
          }
        }
        if (activeView !== 'shelf') {
          goBack()
          return
        }
        if (isFullscreen) {
          void toggleFullscreen()
        }
        return
      }
      if (!isTyping && !showLaunchSplash && e.code === 'Space') {
        e.preventDefault()
        void togglePlayPause()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    activeView,
    closeLyricsPanel,
    closePlaylistPicker,
    lyricsPanelOpen,
    closeSourceHub,
    goBack,
    isFullscreen,
    openSearchView,
    playlistPickerTrack,
    setShowQueueDrawer,
    setShowSettings,
    showLaunchSplash,
    showQueueDrawer,
    showSettings,
    showSourceHub,
    toggleFullscreen,
    togglePlayPause
  ])

  const collageAlive =
    activeView === 'collage' ||
    exitingToShelf === 'collage' ||
    exitingToCollage !== null ||
    ((activeView === 'albumDetail' ||
      activeView === 'playlistDetail' ||
      activeView === 'artistDetail' ||
      activeView === 'player') &&
      (previousView === 'collage' || viewStack.includes('collage')))

  const searchAlive =
    activeView === 'search' ||
    exitingToShelf === 'search' ||
    exitingToSearch !== null ||
    ((activeView === 'albumDetail' ||
      activeView === 'playlistDetail' ||
      activeView === 'artistDetail' ||
      activeView === 'player') &&
      (previousView === 'search' || viewStack.includes('search')))

  const collageUnderDetail =
    collageAlive &&
    (activeView === 'albumDetail' ||
      activeView === 'playlistDetail' ||
      activeView === 'artistDetail') &&
    exitingToShelf !== 'collage'

  const collageUnderPlayer =
    collageAlive && activeView === 'player' && exitingToShelf !== 'collage'

  const searchUnderOverlay =
    searchAlive && activeView !== 'search' && exitingToShelf !== 'search'

  const activeUpperSlot = upperSlotOf(activeView)
  const exitingTargetView: OverlayView | null =
    exitingToShelf && exitingToShelf !== 'collage' && exitingToShelf !== 'search'
      ? exitingToShelf
      : exitingToCollage
        ? exitingToCollage
        : exitingToSearch
  const exitingTargetSlot = upperSlotOf(exitingTargetView)

  const upperExitingMode =
    activeView === 'shelf' &&
    exitingToShelf &&
    exitingToShelf !== 'collage' &&
    exitingToShelf !== 'search'
      ? 'is-exiting'
      : activeView === 'collage' && exitingToCollage === 'player'
        ? 'is-player-to-collage'
        : activeView === 'collage' && exitingToCollage
          ? 'is-exiting-to-collage'
          : activeView === 'search' && exitingToSearch
            ? 'is-exiting-to-search'
            : ''

  const resolveUpperSlotState = (slot: 'detail' | 'player' | 'artist') => {
    const isActive = activeUpperSlot === slot
    const isExitingToBase = exitingTargetSlot === slot && Boolean(upperExitingMode)
    const isCrossOutgoing = outgoingUpperSlot === slot && Boolean(outgoingUpperRole)
    if (!isActive && !isExitingToBase && !isCrossOutgoing) return null

    const noEnter = isActive && (noEnterSlot === slot || instantUpperReveal)
    const classes = ['view-layer-overlay', 'is-upper']
    if (noEnter) {
      classes.push('is-no-enter')
    }
    if (isExitingToBase) {
      classes.push(upperExitingMode)
    } else if (isCrossOutgoing && outgoingUpperRole === 'under') {
      classes.push('is-upper-under')
    } else if (isCrossOutgoing && outgoingUpperRole === 'exiting') {
      classes.push('is-exiting-upper')
    } else if (isActive && outgoingUpperRole === 'under') {
      classes.push('is-upper-front')
    } else if (isActive && outgoingUpperRole === 'exiting') {
      classes.push('is-revealed-under')
    }

    return {
      className: classes.join(' '),
      hidden: !isActive,
      noEnter
    }
  }

  const detailSlotState = resolveUpperSlotState('detail')
  const playerSlotState = resolveUpperSlotState('player')
  const artistSlotState = resolveUpperSlotState('artist')

  return (
    <div
      className={`app-shell-root ${isFullscreenTransitioning ? 'is-fs-transitioning' : ''} ${
        activeView === 'collage' ? 'is-collage-active' : ''
      } ${windowBackgrounded ? 'is-window-backgrounded' : ''}`}
      data-theme={resolvedTheme}
      data-btn-material={effectiveMaterialTier}
      data-glass-color={glassColorMode}
      style={
        {
          width: '100%',
          height: '100%',
          position: 'relative',
          '--lyric-font-weight': String(lyricFontWeight),
          ...buttonMaterialVars
        } as React.CSSProperties
      }
    >
      {/* Apple iOS 26 120fps Liquid Glass Pointer Illumination & Jelly Spring Physics */}
      {!hibernated && <LiquidGlassEngine />}

      {/* Auto-Hiding Seamless Titlebar */}
      {!hibernated && <TitleBar />}

      {/* Main View Stage: Shelf stays mounted in foreground for zero-flash returns; hibernates cleanly when minimized/tray-hidden */}
      {!hibernated && (
        <main className="app-stage">
          <div
            className={`view-layer-shelf ${activeView === 'shelf' ? 'is-front' : 'is-under'}`}
            aria-hidden={activeView !== 'shelf'}
          >
            <RecordShelf isVisible={activeView === 'shelf'} />
          </div>

          <Suspense fallback={null}>
            {collageAlive && (
              <div
                key="persistent-collage"
                className={`view-layer-overlay is-collage ${exitingToShelf === 'collage' ? 'is-exiting' : ''} ${
                  collageUnderDetail ? 'is-under-detail' : ''
                } ${collageUnderPlayer ? 'is-under-player' : ''}`}
                aria-hidden={activeView !== 'collage'}
              >
                <AlbumCollageView isVisible={activeView === 'collage'} />
              </div>
            )}

            {searchAlive && (
              <div
                key="persistent-search"
                className={`view-layer-overlay is-search ${exitingToShelf === 'search' ? 'is-exiting' : ''} ${
                  searchUnderOverlay ? 'is-under-overlay' : ''
                }`}
                aria-hidden={activeView !== 'search'}
              >
                <SearchOverlay />
              </div>
            )}
          </Suspense>

          {detailSlotState && (
            <div
              key="upper-slot-detail"
              className={detailSlotState.className}
              aria-hidden={detailSlotState.hidden}
            >
              <AlbumDetail skipReveal={detailSlotState.noEnter} />
            </div>
          )}

          {playerSlotState && (
            <div
              key="upper-slot-player"
              className={playerSlotState.className}
              aria-hidden={playerSlotState.hidden}
            >
              <VinylPlayer
                onZenChange={setZenHidden}
                onCinemaBarsHiddenChange={setCinemaBarsHidden}
                dockHovering={dockHovering}
              />
            </div>
          )}

          {artistSlotState && (
            <div
              key="upper-slot-artist"
              className={artistSlotState.className}
              aria-hidden={artistSlotState.hidden}
            >
              <ArtistDetail key={`artist-enter-${artistEnterGen}`} />
            </div>
          )}
        </main>
      )}

      {/* Floating Circular Frosted-Glass Back / Forward & Collage Shortcut Buttons (top-left of canvas) */}
      {!hibernated && (activeView !== 'shelf' || canGoForward) && (
        <div
          className={`floating-top-left-cluster ${activeView === 'player' && zenHidden ? 'zen-hidden' : ''}`}
        >
          {activeView !== 'shelf' && (
            <button
              className="floating-back-btn"
              onClick={goBack}
              title={__t("Return (Esc)")}
              aria-label={__t("Back")}
            >
              <ChevronLeft size={21} strokeWidth={2} />
            </button>
          )}

          {canGoForward && (
            <button
              className="floating-back-btn floating-forward-btn"
              onClick={() => void goForward()}
              title={__t("Forward")}
              aria-label={__t("Forward")}
            >
              <ChevronRight size={21} strokeWidth={2} />
            </button>
          )}

          {activeView === 'player' && (
            <>
              <button
                className="floating-back-btn"
                onClick={() => openCollageView()}
                title={__t("Return to album wall")}
                aria-label={__t("Return to album wall")}
              >
                <LayoutGrid size={17} strokeWidth={2} />
              </button>
              <button
                className="floating-back-btn"
                onClick={goToShelf}
                title={__t("Return to record rack")}
                aria-label={__t("Return to record rack")}
              >
                <Library size={17} strokeWidth={2} />
              </button>
            </>
          )}
        </div>
      )}

      {/* Bottom Center Floating Capsule (auto-hides in Cinema mode when enabled; hidden on Collage) */}
      {!hibernated && (
        <FloatingDock
          onHoverChange={setDockHovering}
          cinemaHidden={
            activeView === 'player' &&
            (cinemaBarsHidden || (zenHidden && Boolean(currentClip) && clipBackgroundEnabled))
          }
        />
      )}

      {/* Bottom-Left Hi-Fi Smoked-Glass Platform Pill (hidden on Player, Collage & Album/Playlist Detail) */}
      {!hibernated &&
        activeView !== 'player' &&
        activeView !== 'collage' &&
        activeView !== 'albumDetail' &&
        activeView !== 'playlistDetail' && <SourceSwitcherBar />}

      {/* Drawers & Modals */}
      {!hibernated && (
        <>
          <QueueDrawer />
          <Suspense fallback={null}>
            <SettingsDrawer />
          </Suspense>
          <AuthModal />
          <AddToPlaylistModal />
          <PlaylistTracksPickerModal />
          <TrackContextMenu />
        </>
      )}

      {!hibernated && lyricsPanelOpen && currentTrack && (
        <div
          className="lyrics-panel-layer"
          role="dialog"
          aria-modal="true"
          aria-label={__t("Song lyrics")}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeLyricsPanel()
          }}
        >
          <div className="lyrics-panel-sheet">
            <LyricsOverlay
              lines={lyrics}
              currentTime={currentTime}
              duration={duration}
              isPlaying={isPlaying}
              isDarkText={Boolean(playerPalette?.isDarkText)}
              palette={playerPalette}
              active={lyricsPanelOpen}
              showTranslation={showLyricTranslation}
              onSeek={seekTo}
              onClose={closeLyricsPanel}
            />
          </div>
        </div>
      )}

      {/* Update prompt */}
      <UpdateModal />

      {/* First-run guided setup (resumable, replayable from Settings) */}
      <OnboardingFlow />

      {/* Global Toast */}
      <ToastHost />

      {/* Luxury Launch Ceremony Overlay (requires clicking "Click to enter" to reveal main stage) */}
      {showLaunchSplash && <LaunchSplash onEntered={() => setShowLaunchSplash(false)} />}
    </div>
  )
}

export default App
