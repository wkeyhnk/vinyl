import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { LocalClipInfo, PaletteTheme } from '../../../shared/types'
import {
  registerClipPlaybackController,
  unregisterClipPlaybackController,
  useAppStore,
  type ClipPlaybackController
} from '../store/useAppStore'

interface ClipBackdropProps {
  clip: LocalClipInfo
  trackKey: string
  coverUrl?: string
  palette: PaletteTheme
}

/**
 * Full-bleed synchronized music-video stage.
 *
 * The clip's own soundtrack is the playback master while the player view is open:
 * intros, skits, edits and video-only cues stay exactly as released in the music video,
 * and the library deck is preloaded silently for instant return to vinyl mode.
 */
export const ClipBackdrop: React.FC<ClipBackdropProps> = ({ clip, trackKey, coverUrl, palette }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [contain, setContain] = useState(false)
  const fadingOut = useAppStore((s) => s.clipFadingOut)

  const ambientStyle = useMemo<React.CSSProperties>(() => {
    if (coverUrl) {
      return {
        backgroundImage: `url("${coverUrl}")`,
        backgroundSize: 'cover',
        backgroundPosition: 'center'
      }
    }
    const colors = palette.meshColors || []
    return {
      background: `radial-gradient(circle at 30% 25%, ${colors[0] || '#2b3a4a'} 0%, ${colors[1] || '#16212c'} 55%, #080b10 100%)`
    }
  }, [coverUrl, palette])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    setReady(false)
    setFailed(false)
    setContain(false)

    let metadataReady = false
    let volumeFadeRaf = 0

    const cancelVolumeFade = () => {
      if (volumeFadeRaf) {
        cancelAnimationFrame(volumeFadeRaf)
        volumeFadeRaf = 0
      }
    }

    const targetVolume = () =>
      Math.max(0, Math.min(1, useAppStore.getState().volume))

    const applyVolume = () => {
      cancelVolumeFade()
      const vol = targetVolume()
      video.volume = vol
      video.muted = vol <= 0.0001
    }

    const fadeVolumeTo = (target: number, durationMs: number, onDone?: () => void) => {
      cancelVolumeFade()
      const clampedTarget = Math.max(0, Math.min(1, target))
      if (durationMs <= 0) {
        video.volume = clampedTarget
        video.muted = clampedTarget <= 0.0001
        onDone?.()
        return
      }
      const startVol = video.volume
      const start = performance.now()
      video.muted = false
      const step = (now: number) => {
        const p = Math.min(1, (now - start) / durationMs)
        const eased = 1 - Math.pow(1 - p, 2)
        const next = startVol + (clampedTarget - startVol) * eased
        try {
          video.volume = Math.max(0, Math.min(1, next))
        } catch {
          // ignore
        }
        if (p < 1) {
          volumeFadeRaf = requestAnimationFrame(step)
        } else {
          volumeFadeRaf = 0
          if (clampedTarget <= 0.0001) video.muted = true
          onDone?.()
        }
      }
      volumeFadeRaf = requestAnimationFrame(step)
    }

    const reportTime = () => {
      const state = useAppStore.getState()
      if (!state.clipPlaybackActive || !metadataReady || video.seeking) return
      const dur =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : clip.video_duration_sec || 0
      state.syncClipPlaybackTime(video.currentTime, dur)
    }

    const controller: ClipPlaybackController = {
      play: async (fadeSec = 0) => {
        const state = useAppStore.getState()
        if (!state.clipPlaybackActive || !state.isPlaying) return
        const vol = targetVolume()
        if (fadeSec > 0.02) {
          cancelVolumeFade()
          video.volume = 0.0001
          video.muted = vol <= 0.0001
        } else {
          applyVolume()
        }
        try {
          await video.play()
          if (fadeSec > 0.02 && vol > 0.0001) {
            fadeVolumeTo(vol, fadeSec * 1000)
          }
        } catch {
          if (video.error) {
            useAppStore.getState().fallbackFromClipError()
          } else {
            useAppStore.setState({ isPlaying: false })
          }
        }
      },
      pause: () => {
        cancelVolumeFade()
        applyVolume()
        try {
          video.pause()
        } catch {
          // ignore
        }
      },
      seek: (time: number) => {
        const dur =
          Number.isFinite(video.duration) && video.duration > 0
            ? video.duration
            : clip.video_duration_sec || 0
        const clamped = Math.max(0, Math.min(dur > 0 ? dur - 0.05 : time, time))
        try {
          video.currentTime = clamped
        } catch {
          // seeking before metadata is ready is applied again on loadedmetadata
        }
      },
      getTime: () => {
        const t = video.currentTime
        return Number.isFinite(t) ? t : 0
      },
      isPaused: () => video.paused || video.ended,
      isBuffering: () => video.readyState < 2 || video.seeking
    }

    registerClipPlaybackController(controller)

    const syncPlayback = () => {
      const state = useAppStore.getState()
      if (state.clipFadingOut) return
      if (state.clipPlaybackActive && state.isPlaying) {
        void controller.play(video.paused ? 0.3 : 0)
      } else {
        controller.pause()
      }
    }

    const handleLoadedMetadata = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setContain(video.videoWidth / video.videoHeight < 1.36)
      }
      applyVolume()
      const state = useAppStore.getState()
      controller.seek(state.currentTime)
      metadataReady = true
      syncPlayback()
    }

    const handleCanPlay = () => {
      setReady(true)
      applyVolume()
      syncPlayback()
    }

    const handlePlaying = () => setReady(true)

    const handleTimeUpdate = () => reportTime()

    const handleSeeked = () => reportTime()

    const handleEnded = () => {
      const state = useAppStore.getState()
      if (state.clipPlaybackActive && state.isPlaying && !state.clipFadingOut) {
        state.handleClipEnded()
      }
    }

    const handleError = () => {
      setFailed(true)
      setReady(false)
      useAppStore.getState().fallbackFromClipError()
    }

    video.addEventListener('loadedmetadata', handleLoadedMetadata)
    video.addEventListener('canplay', handleCanPlay)
    video.addEventListener('playing', handlePlaying)
    video.addEventListener('timeupdate', handleTimeUpdate)
    video.addEventListener('seeked', handleSeeked)
    video.addEventListener('ended', handleEnded)
    video.addEventListener('error', handleError)

    applyVolume()
    if (video.readyState >= 1) handleLoadedMetadata()

    let rafId = 0
    let lastClockPush = 0
    const tick = (now: number) => {
      if (now - lastClockPush >= 80) {
        lastClockPush = now
        reportTime()
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)

    const unsubscribe = useAppStore.subscribe((state, previous) => {
      if (state.clipFadingOut && !previous.clipFadingOut) {
        const vol = targetVolume()
        if (state.isPlaying && !video.paused && vol > 0.0001) {
          fadeVolumeTo(0, 400, () => {
            if (useAppStore.getState().clipFadingOut) {
              try {
                video.pause()
              } catch {
                // ignore
              }
            }
          })
        } else {
          controller.pause()
        }
        return
      }
      if (state.isPlaying !== previous.isPlaying || state.clipPlaybackActive !== previous.clipPlaybackActive) {
        lastClockPush = 0
        if (!state.clipFadingOut) syncPlayback()
      }
      if (state.volume !== previous.volume) {
        if (state.clipPlaybackActive && !state.clipFadingOut) {
          cancelVolumeFade()
          const vol = targetVolume()
          video.volume = vol
          video.muted = vol <= 0.0001
        }
      }
    })

    return () => {
      cancelAnimationFrame(rafId)
      cancelVolumeFade()
      unsubscribe()
      unregisterClipPlaybackController(controller)
      video.removeEventListener('loadedmetadata', handleLoadedMetadata)
      video.removeEventListener('canplay', handleCanPlay)
      video.removeEventListener('playing', handlePlaying)
      video.removeEventListener('timeupdate', handleTimeUpdate)
      video.removeEventListener('seeked', handleSeeked)
      video.removeEventListener('ended', handleEnded)
      video.removeEventListener('error', handleError)
      try {
        video.pause()
      } catch {
        // ignore
      }
    }
  }, [clip.url, clip.video_duration_sec, trackKey])

  const showVideo = ready && !failed
  return (
    <div
      className={`clip-backdrop ${showVideo ? 'is-video-ready' : 'is-fallback'} ${
        contain ? 'is-contain' : ''
      } ${fadingOut ? 'is-fading-out' : ''}`}
      aria-hidden="true"
    >
      <div className="clip-ambient" style={ambientStyle} />
      {!failed && (
        <video
          key={`${trackKey}-${clip.url}`}
          ref={videoRef}
          className="clip-video"
          src={clip.url}
          playsInline
          preload="auto"
          disablePictureInPicture
        />
      )}
      <div className="clip-scrim clip-scrim-top" />
      <div className="clip-scrim clip-scrim-bottom" />
    </div>
  )
}
