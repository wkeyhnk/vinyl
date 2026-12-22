import { describe, expect, it } from 'vitest'
import {
  filterSearchResultBySources,
  filterTracksBySources,
  getConnectedSearchSources
} from '../src/shared/searchFilter'
import { mergeAlbums, mergeSavedAlbumsIntoShelf } from '../src/main/domain/unifiedLibrary'
import type { Album, AlbumShelfResult, SearchResult, Track } from '../src/shared/types'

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

describe('search source filter', () => {
  it('lists connected sources using the same rules as main', () => {
    const sources = getConnectedSearchSources({
      authStatuses: {
        yandex: { loggedIn: true },
        youtube: { loggedIn: false },
        spotify: { loggedIn: true },
        vk: { loggedIn: true },
        soundcloud: { loggedIn: false },
        custom: { loggedIn: false }
      },
      localFolders: 2,
      disabledSources: ['spotify']
    })
    expect(sources).toEqual(['yandex', 'soundcloud', 'vk', 'local'])
    expect(
      getConnectedSearchSources({
        authStatuses: { soundcloud: { loggedIn: false } },
        localFolders: 0,
        disabledSources: ['soundcloud']
      })
    ).toEqual([])
  })

  it('drops tracks/albums/playlists/artists from disabled sources and keeps native playlists', () => {
    const yandexTrack = track({ id: 'y1', source: 'yandex', title: 'Runaway', artist: 'AURORA' })
    const vkCopy = track({ id: 'v1', source: 'vk', title: 'Runaway', artist: 'AURORA' })
    const mergedTrack: Track = {
      ...vkCopy,
      availability: [
        { source: 'yandex', track: yandexTrack },
        { source: 'vk', track: vkCopy }
      ]
    }
    const result: SearchResult = {
      source: 'all',
      keyword: 'runaway',
      tracks: [
        mergedTrack,
        track({ id: 'y2', source: 'yandex', title: 'Yandex only', artist: 'X' }),
        track({ id: 's1', source: 'soundcloud', title: 'SC only', artist: 'Y' })
      ],
      albums: [
        album({ id: 'ya-al', source: 'yandex', title: 'Yandex Album' }),
        album({
          id: 'merged-al',
          source: 'yandex',
          title: 'Merged Album',
          sources: ['yandex', 'vk']
        }),
        album({ id: 'vk-al', source: 'vk', title: 'VK Album' })
      ],
      playlists: [
        { id: 'ya-pl', source: 'yandex', title: 'YA playlist', trackCount: 1 },
        { id: 'vk-pl', source: 'vk', title: 'VK playlist', trackCount: 1 },
        {
          id: 'vinyl-favorites',
          source: 'local',
          title: 'Favorites',
          trackCount: 3,
          isVinylPlaylist: true,
          isFavoritesPlaylist: true
        }
      ],
      artists: [
        { id: '1', source: 'yandex', name: 'YA Artist' },
        { id: '2', source: 'vk', name: 'VK Artist' }
      ],
      failedSources: ['yandex', 'vk']
    }

    const filtered = filterSearchResultBySources(result, ['vk', 'soundcloud'])
    expect(filtered.tracks.map((t) => `${t.source}:${t.id}`)).toEqual([
      'vk:v1',
      'soundcloud:s1'
    ])
    // Merged track falls back to the enabled copy and drops the disabled badge.
    expect(filtered.tracks[0].availability).toBeUndefined()
    expect(filtered.albums.map((a) => a.id)).toEqual(['merged-al', 'vk-al'])
    expect(filtered.playlists?.map((p) => p.id)).toEqual(['vk-pl', 'vinyl-favorites'])
    expect(filtered.artists?.map((a) => a.name)).toEqual(['VK Artist'])
    expect(filtered.failedSources).toEqual(['vk'])
  })

  it('keeps remaining availability badges for a merged track when several sources stay enabled', () => {
    const yandexTrack = track({ id: 'y1', source: 'yandex', title: 'Runaway', artist: 'AURORA' })
    const vkCopy = track({ id: 'v1', source: 'vk', title: 'Runaway', artist: 'AURORA' })
    const scCopy = track({ id: 's1', source: 'soundcloud', title: 'Runaway', artist: 'AURORA' })
    const tracks = filterTracksBySources(
      [
        {
          ...vkCopy,
          availability: [
            { source: 'yandex', track: yandexTrack },
            { source: 'vk', track: vkCopy },
            { source: 'soundcloud', track: scCopy }
          ]
        }
      ],
      new Set(['vk', 'soundcloud'])
    )
    expect(tracks).toHaveLength(1)
    expect(tracks[0].source).toBe('vk')
    expect(tracks[0].availability?.map((a) => a.source)).toEqual(['vk', 'soundcloud'])
  })
})

describe('mergeSavedAlbumsIntoShelf', () => {
  it('keeps a saved multi-track single a single and preserves collected flag when merged', () => {
    const merged = mergeAlbums([
      {
        source: 'yandex',
        albums: [
          album({
            id: 'ya-single-2',
            source: 'yandex',
            title: 'Two Song Single',
            artist: 'Artist',
            isSingle: true,
            isExplicitlyCollected: true,
            tracklistComplete: true,
            trackCount: 2,
            tracks: [
              track({ id: 's1', source: 'yandex', title: 'Song One', artist: 'Artist' }),
              track({ id: 's2', source: 'yandex', title: 'Song Two', artist: 'Artist' })
            ]
          })
        ]
      }
    ])
    expect(merged[0].isSingle).toBe(true)
    expect(merged[0].isExplicitlyCollected).toBe(true)
  })

  it('adds saved singles to Singles, merges matching albums and preserves hydrated tracks', () => {
    const providerAlbum = album({
      id: 'ya-album',
      source: 'yandex',
      title: 'Big Album',
      artist: 'Artist',
      trackCount: 2,
      tracklistComplete: true,
      tracks: [
        track({ id: 't1', source: 'yandex', title: 'One', artist: 'Artist' }),
        track({ id: 't2', source: 'yandex', title: 'Two', artist: 'Artist' })
      ]
    })
    const shelf: AlbumShelfResult = {
      source: 'yandex',
      visibleAlbums: [providerAlbum],
      hiddenAlbums: [],
      singles: [
        album({
          id: 'ya-single',
          source: 'yandex',
          title: 'Old Single',
          artist: 'Artist',
          isSingle: true,
          tracklistComplete: true
        })
      ],
      totalCount: 2,
      maxDefaultCount: 2
    }
    const savedAlbum = album({
      id: 'ya-album',
      source: 'yandex',
      title: 'Big Album',
      artist: 'Artist',
      trackCount: 2,
      tracklistComplete: true,
      tracks: [
        track({ id: 't1', source: 'yandex', title: 'One', artist: 'Artist' }),
        track({ id: 't2', source: 'yandex', title: 'Two', artist: 'Artist' })
      ]
    })
    const savedSingle = album({
      id: 'sc-single',
      source: 'soundcloud',
      title: 'Fresh Single',
      artist: 'Other',
      tracklistComplete: true,
      tracks: [track({ id: 's1', source: 'soundcloud', title: 'Fresh Single', artist: 'Other' })]
    })

    const merged = mergeSavedAlbumsIntoShelf(shelf, [savedAlbum, savedSingle])
    expect(merged.source).toBe('yandex')
    expect(merged.visibleAlbums.map((a) => a.id)).toEqual(['ya-album'])
    expect(merged.visibleAlbums[0].isExplicitlyCollected).toBe(true)
    expect(merged.visibleAlbums[0].tracks?.map((t) => t.id)).toEqual(['t1', 't2'])
    expect(merged.singles?.map((a) => a.id)).toEqual(['sc-single', 'ya-single'])
    expect(merged.singles?.[0].isSingle).toBe(true)
    expect(merged.totalCount).toBe(3)
  })
})
