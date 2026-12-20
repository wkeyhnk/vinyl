import type { LocalClipInfo, LocalClipSegment, LyricLine } from '../../shared/types'

export function clipSegments(clip: LocalClipInfo): LocalClipSegment[] {
  const segments = (clip.segments && clip.segments.length > 0
    ? clip.segments
    : [{ from: 0, offset: clip.offset_sec ?? 0 }])
    .slice()
    .sort((a, b) => a.from - b.from)
  return segments.length > 0 ? segments : [{ from: 0, offset: 0 }]
}

function segmentEnd(clip: LocalClipInfo, segments: LocalClipSegment[], i: number): number {
  return i + 1 < segments.length ? segments[i + 1].from : Math.max(0, clip.audio_duration_sec || 0)
}

/** Map a library-audio timestamp to the corresponding timeline position inside the clip. */
export function audioTimeToClipTime(clip: LocalClipInfo, audioTime: number): number {
  const segments = clipSegments(clip)
  let chosen = segments[0]
  for (const segment of segments) {
    if (audioTime + 1e-4 >= segment.from) chosen = segment
    else break
  }
  const mapped = audioTime + chosen.offset
  return Math.max(0, Math.min(Math.max(0, clip.video_duration_sec || mapped), mapped))
}

/** Map a clip timeline position back to a library-audio timestamp (used when leaving clip mode). */
export function clipTimeToAudioTime(clip: LocalClipInfo, clipTime: number): number {
  const segments = clipSegments(clip)
  const audioDuration = Math.max(0, clip.audio_duration_sec || 0)
  const t = Math.max(0, clipTime)

  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]
    const aStart = segment.from
    const aEnd = segmentEnd(clip, segments, i)
    const vStart = aStart + segment.offset
    const vEnd = aEnd + segment.offset
    if (t < vStart) {
      // Intro before the song starts, or a non-song gap between two mapped segments.
      return i === 0 ? 0 : Math.max(0, Math.min(audioDuration, aStart))
    }
    if (t <= vEnd) {
      return Math.max(aStart, Math.min(aEnd, t - segment.offset))
    }
  }
  return audioDuration
}

/**
 * Build clip-timeline lyrics from the library track's LRC.
 *
 * Video edits can include spoken intros, cut sections, alternate ordering or extra
 * footage that the album track does not have. Each LRC line is placed onto the clip
 * timeline through the alignment segments; lines outside the clip's coverage are
 * dropped and video-only gaps end the previous lyric line with a blank cue.
 */
export function mapLyricsToClip(lines: LyricLine[], clip: LocalClipInfo): LyricLine[] {
  if (!lines || lines.length === 0) return []
  const segments = clipSegments(clip)
  const videoDuration = Math.max(0, clip.video_duration_sec || 0)
  const mapped: LyricLine[] = []

  const mapOne = (audioTime: number): number | null => {
    let chosen: LocalClipSegment | null = null
    for (const segment of segments) {
      if (audioTime + 1e-4 >= segment.from) chosen = segment
      else break
    }
    if (!chosen) return null
    const t = audioTime + chosen.offset
    if (t < -0.05 || t > videoDuration + 0.05) return null
    return Math.max(0, Math.min(videoDuration, t))
  }

  for (const line of lines) {
    const mappedTime = mapOne(line.time)
    if (mappedTime === null) continue
    const next: LyricLine = { ...line, time: mappedTime }
    if (typeof line.endTime === 'number') {
      const e = mapOne(line.endTime)
      if (e !== null) next.endTime = e
      else delete next.endTime
    }
    if (line.words && line.words.length > 0) {
      next.words = line.words.map((word) => {
        const wt = mapOne(word.time)
        return wt === null ? { ...word, time: mappedTime, duration: 0 } : { ...word, time: wt }
      })
    }
    mapped.push(next)
  }

  // Close each cut gap with a blank cue so the previous song line does not linger
  // across footage whose audio is different from the album track.
  for (let i = 0; i + 1 < segments.length; i++) {
    const prev = segments[i]
    const next = segments[i + 1]
    const prevEnd = Math.max(0, next.from + prev.offset)
    const nextStart = Math.max(0, next.from + next.offset)
    if (nextStart - prevEnd > 0.4 && prevEnd < videoDuration) {
      mapped.push({ time: Math.min(videoDuration, prevEnd + 0.01), text: '' })
    }
    if (nextStart > 0.05) {
      mapped.push({ time: Math.max(0, nextStart - 0.01), text: '' })
    }
  }

  mapped.sort((a, b) => a.time - b.time || Number(Boolean(b.text)) - Number(Boolean(a.text)))
  if (mapped.length > 0 && mapped[0].time > 0.4) {
    // Keep the lyric layer empty during a clip-only intro/skit before the first sung line.
    mapped.unshift({ time: 0, text: '' })
  }
  return mapped
}
