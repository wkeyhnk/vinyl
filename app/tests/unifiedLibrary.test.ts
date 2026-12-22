import { describe, expect, it } from 'vitest'
import {
  buildUnifiedShelf,
  mergeAlbums,
  mergeSearchResults,
  mergeTracks
} from '../src/main/domain/unifiedLibrary'
import type { Album, SearchResult, Track } from '../src/shared/types'

function track(partial: Partial<Track> & Pick<Track, 'id' | 'source' | 'title' | 'artist'>): Track {
  return {
    albumId: 'al',
    albumTitle: 'Album',
    duration: 200,
    ...partial
  }
}

function album(partial: Partial<Album> & Pick<Album, 'id' | 'source' | 'title'>): Album {
  return {
    artist: 'Artist',
    trackCount: 0,
    totalPlayCount: 0,
    collectedTrackCount: 0,
    ...partial
  }
}

describe('unifiedLibrary', () => {
  it('merges identical recordings across services and keeps remixes/live versions separate', () => {
    const merged = mergeTracks([
      {
        source: 'yandex',
        tracks: [
          track({ id: 'y1', source: 'yandex', title: 'Runaway', artist: 'AURORA', duration: 201 }),
          track({ id: 'y2', source: 'yandex', title: 'Runaway (Live)', artist: 'AURORA', duration: 204 })
        ]
      },
      {
        source: 'vk',
        tracks: [
          track({ id: 'v1', source: 'vk', title: 'Runaway', artist: 'Aurora', duration: 200 }),
          track({ id: 'v2', source: 'vk', title: 'Runaway (Remix)', artist: 'AURORA', duration: 202 }),
          track({ id: 'v3', source: 'vk', title: 'Other Song', artist: 'AURORA', duration: 200 })
        ]
      },
      {
        source: 'soundcloud',
        tracks: [
          track({ id: 'sc1', source: 'soundcloud', title: 'AURORA - Runaway', artist: 'AURORA', duration: 202 })
        ]
      }
    ])

    expect(merged).toHaveLength(4)
    const runaway = merged.find((t) => t.title === 'Runaway')!
    expect(runaway.source).toBe('yandex')
    expect(runaway.availability?.map((a) => `${a.source}:${a.track.id}`)).toEqual([
      'yandex:y1',
      'vk:v1',
      'soundcloud:sc1'
    ])
    expect(merged.find((t) => t.title === 'Runaway (Live)')?.source).toBe('yandex')
    expect(merged.find((t) => t.title === 'Runaway (Remix)')?.source).toBe('vk')
  })

  it('merges albums by artist and title and unions their complete track lists', () => {
    const merged = mergeAlbums([
      {
        source: 'yandex',
        albums: [
          album({
            id: 'ya-damn',
            source: 'yandex',
            title: 'DAMN. COLLECTORS EDITION',
            artist: 'Kendrick Lamar',
            trackCount: 16,
            tracklistComplete: true,
            tracks: [
              track({ id: 't1', source: 'yandex', title: 'BLOOD.', artist: 'Kendrick Lamar', duration: 118 }),
              track({ id: 't2', source: 'yandex', title: 'DNA.', artist: 'Kendrick Lamar', duration: 185 })
            ]
          })
        ]
      },
      {
        source: 'vk',
        albums: [
          album({
            id: 'vk-damn',
            source: 'vk',
            title: 'DAMN. COLLECTORS EDITION',
            artist: 'Kendrick Lamar',
            trackCount: 16,
            tracklistComplete: true,
            tracks: [
              track({ id: 'v1', source: 'vk', title: 'DNA.', artist: 'Kendrick Lamar', duration: 185 }),
              track({ id: 'v3', source: 'vk', title: 'HUMBLE.', artist: 'Kendrick Lamar', duration: 177 })
            ]
          })
        ]
      }
    ])

    expect(merged).toHaveLength(1)
    expect(merged[0].isMerged).toBe(true)
    expect(merged[0].sources).toEqual(['yandex', 'vk'])
    expect(merged[0].tracks?.map((t) => t.title)).toEqual(['BLOOD.', 'DNA.', 'HUMBLE.'])
    expect(merged[0].tracks?.[1].availability?.map((a) => a.source)).toEqual(['yandex', 'vk'])
    expect(merged[0].trackCount).toBe(16)
  })

  it('does not present a liked-subset as a complete album or misclassify it as a single', () => {
    const merged = mergeAlbums([
      {
        source: 'yandex',
        albums: [
          album({
            id: 'partial',
            source: 'yandex',
            title: 'Big Album',
            artist: 'Artist',
            trackCount: 0,
            tracklistComplete: false,
            tracks: [track({ id: 'one', source: 'yandex', title: 'One', artist: 'Artist' })]
          })
        ]
      }
    ])
    expect(merged[0].tracklistComplete).toBe(false)
    expect(merged[0].trackCount).toBe(0)
    expect(merged[0].isSingle).toBe(false)
  })

  it('builds unified shelves and search results with per-source availability and failed sources', () => {
    const shelf = buildUnifiedShelf(
      mergeAlbums([
        {
          source: 'yandex',
          albums: [
            album({
              id: 'ya-album',
              source: 'yandex',
              title: 'Release',
              artist: 'Artist',
              trackCount: 2,
              tracklistComplete: true,
              tracks: [
                track({ id: 'a1', source: 'yandex', title: 'Song A', artist: 'Artist' }),
                track({ id: 'a2', source: 'yandex', title: 'Song B', artist: 'Artist' })
              ]
            }),
            album({
              id: 'ya-single',
              source: 'yandex',
              title: 'Little Single',
              artist: 'Artist',
              isSingle: true,
              tracklistComplete: true,
              trackCount: 1,
              tracks: [track({ id: 's1', source: 'yandex', title: 'One', artist: 'Artist' })]
            })
          ]
        }
      ])
    )
    expect(shelf.visibleAlbums.map((a) => a.id)).toEqual(['ya-album'])
    expect(shelf.singles?.map((a) => a.id)).toEqual(['ya-single'])

    const yandexResult: SearchResult = {
      source: 'yandex',
      keyword: 'runaway',
      tracks: [track({ id: 'y1', source: 'yandex', title: 'Runaway', artist: 'AURORA', duration: 200 })],
      albums: [],
      playlists: []
    }
    const vkResult: SearchResult = {
      source: 'vk',
      keyword: 'runaway',
      tracks: [track({ id: 'v1', source: 'vk', title: 'Runaway', artist: 'AURORA', duration: 201 })],
      albums: [],
      playlists: []
    }
    const merged = mergeSearchResults(
      [
        { source: 'yandex', result: yandexResult },
        { source: 'vk', result: vkResult },
        { source: 'soundcloud', result: null }
      ],
      'runaway'
    )
    expect(merged.tracks).toHaveLength(1)
    expect(merged.tracks[0].availability?.map((a) => a.source)).toEqual(['yandex', 'vk'])
    expect(merged.failedSources).toEqual(['soundcloud'])
    expect(merged.unified).toBe(true)
  })


  it('merges a SoundCloud community upload of the same track and keeps niche remixes separate', () => {
    const merged = mergeTracks([
      {
        source: 'yandex',
        tracks: [
          track({ id: 'y1', source: 'yandex', title: 'On Sight', artist: 'Kanye West', duration: 188 }),
          track({ id: 'y2', source: 'yandex', title: 'On Sight', artist: 'Kanye West', duration: 240 })
        ]
      },
      {
        source: 'soundcloud',
        tracks: [
          track({
            id: 'sc1',
            source: 'soundcloud',
            title: 'Kanye West - On Sight',
            artist: 'YeezusLeaks',
            duration: 189
          }),
          track({
            id: 'sc2',
            source: 'soundcloud',
            title: 'On Sight (Remix)',
            artist: 'YeezusLeaks',
            duration: 190
          })
        ]
      }
    ])
    const onSight = merged.find((t) => t.availability?.some((a) => a.track.id === 'sc1'))
    expect(onSight?.availability?.map((a) => a.source)).toEqual(['yandex', 'soundcloud'])
    expect(merged.find((t) => t.title === 'On Sight (Remix)')?.source).toBe('soundcloud')
    expect(merged).toHaveLength(3)
  })
})
