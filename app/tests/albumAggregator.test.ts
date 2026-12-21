import { describe, expect, it } from 'vitest'
import { buildRankedAlbumShelf, MAX_DEFAULT_SHELF_ALBUMS } from '../src/main/domain/albumAggregator'
import type { Album, Track } from '../src/shared/types'

function makeTrack(id: string, albumId: string, albumTitle: string, artist = 'Artist'): Track {
  return {
    id,
    source: 'yandex',
    title: `Song ${id}`,
    artist,
    albumId,
    albumTitle,
    duration: 200
  }
}

describe('buildRankedAlbumShelf', () => {
  it('merges collected albums and liked tracks without boosting collected albums over higher play counts', () => {
    const collectedAlbums: Album[] = [
      {
        id: 'al-collected',
        source: 'yandex',
        title: 'Explicitly Collected Album',
        artist: 'Singer A',
        trackCount: 10,
        totalPlayCount: 0,
        collectedTrackCount: 0,
        isExplicitlyCollected: true
      }
    ]

    const likedTracks: Track[] = [
      makeTrack('t1', 'al-liked-only', 'Liked Only Album', 'Singer B'),
      makeTrack('t2', 'al-liked-only', 'Liked Only Album', 'Singer B'),
      makeTrack('t3', 'al-collected', 'Explicitly Collected Album', 'Singer A')
    ]

    const playCountMap = new Map<string, number>([
      ['t1', 30],
      ['t2', 25], // sum = 55
      ['t3', 10] // sum = 10
    ])

    const result = buildRankedAlbumShelf({
      source: 'yandex',
      collectedAlbums,
      likedTracks,
      playCountMap
    })

    expect(result.totalCount).toBe(2)
    expect(result.visibleAlbums[0].id).toBe('al-liked-only')
    expect(result.visibleAlbums[0].totalPlayCount).toBe(55)
    expect(result.visibleAlbums[1].id).toBe('al-collected')
    expect(result.visibleAlbums[1].totalPlayCount).toBe(10)
    expect(result.visibleAlbums[1].isExplicitlyCollected).toBe(true)
  })

  it('shows every album without a 30-album cap', () => {
    const collectedAlbums: Album[] = []
    const playCountMap = new Map<string, number>()
    for (let i = 1; i <= 42; i++) {
      collectedAlbums.push({
        id: `album-${i}`,
        source: 'yandex',
        title: `Album ${i}`,
        artist: 'Artist',
        trackCount: 2,
        totalPlayCount: 0,
        collectedTrackCount: 0,
        tracklistComplete: true,
        tracks: [
          makeTrack(`track-${i}-1`, `album-${i}`, `Album ${i}`),
          makeTrack(`track-${i}-2`, `album-${i}`, `Album ${i}`)
        ]
      })
      playCountMap.set(`track-${i}-1`, (i + 1) * 10)
    }

    const result = buildRankedAlbumShelf({
      source: 'yandex',
      collectedAlbums,
      likedTracks: [],
      playCountMap
    })

    expect(MAX_DEFAULT_SHELF_ALBUMS).toBe(Infinity)
    expect(result.maxDefaultCount).toBe(42)
    expect(result.totalCount).toBe(42)
    expect(result.visibleAlbums).toHaveLength(42)
    expect(result.hiddenAlbums).toHaveLength(0)
    expect(result.visibleAlbums[0].id).toBe('album-42')
  })

  it('separates platform singles and one-track releases while keeping incomplete albums out of singles', () => {
    const collectedAlbums: Album[] = [
      {
        id: 'single-explicit',
        source: 'yandex',
        title: 'Two-track single',
        artist: 'Artist A',
        trackCount: 2,
        totalPlayCount: 0,
        collectedTrackCount: 0,
        isSingle: true,
        tracklistComplete: true,
        tracks: [makeTrack('s1', 'single-explicit', 'Two-track single', 'Artist A'), makeTrack('s2', 'single-explicit', 'Two-track single', 'Artist A')]
      },
      {
        id: 'single-one',
        source: 'yandex',
        title: 'One track',
        artist: 'Artist B',
        trackCount: 1,
        totalPlayCount: 0,
        collectedTrackCount: 0,
        tracklistComplete: true,
        tracks: [makeTrack('s3', 'single-one', 'One track', 'Artist B')]
      },
      {
        id: 'album-full',
        source: 'yandex',
        title: 'Full Album',
        artist: 'Artist C',
        trackCount: 2,
        totalPlayCount: 0,
        collectedTrackCount: 0,
        tracklistComplete: true,
        tracks: [makeTrack('a1', 'album-full', 'Full Album', 'Artist C'), makeTrack('a2', 'album-full', 'Full Album', 'Artist C')]
      },
      {
        id: 'album-incomplete',
        source: 'yandex',
        title: 'Maybe Single',
        artist: 'Artist D',
        trackCount: 0,
        totalPlayCount: 0,
        collectedTrackCount: 0,
        tracklistComplete: false,
        tracks: [makeTrack('x1', 'album-incomplete', 'Maybe Single', 'Artist D')]
      }
    ]

    const result = buildRankedAlbumShelf({
      source: 'yandex',
      collectedAlbums,
      likedTracks: [],
      playCountMap: new Map()
    })

    expect(result.singles?.map((a) => a.id).sort()).toEqual(['single-explicit', 'single-one'])
    expect(result.visibleAlbums.map((a) => a.id).sort()).toEqual(['album-full', 'album-incomplete'])
    const incomplete = result.visibleAlbums.find((a) => a.id === 'album-incomplete')!
    expect(incomplete.trackCount).toBe(0)
    expect(incomplete.isSingle).toBe(false)
  })
})
