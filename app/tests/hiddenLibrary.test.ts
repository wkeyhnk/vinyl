import { describe, expect, it } from 'vitest'
import {
  albumHiddenKey,
  filterHiddenAlbums,
  filterHiddenPlaylists,
  isAlbumHidden,
  isPlaylistHidden,
  playlistHiddenKey
} from '../src/main/domain/hiddenLibrary'
import type { Album, Playlist } from '../src/shared/types'

const album = (artist: string, title: string, id = title): Album => ({
  id,
  source: 'yandex',
  title,
  artist,
  trackCount: 1,
  totalPlayCount: 0,
  collectedTrackCount: 0
})

describe('hidden library keys and filters', () => {
  it('builds the same canonical key for equivalent album spellings', () => {
    const a = album('Kendrick Lamar', 'DAMN.')
    const b = album('  kendrick   lamar ', 'DAMN!')
    expect(albumHiddenKey(a)).toBe(albumHiddenKey(b))
    expect(albumHiddenKey(a).startsWith('album::')).toBe(true)
  })

  it('filters hidden albums and singles case-insensitively', () => {
    const keys = new Set([albumHiddenKey(album('Ice Cube', "Ice Cube's Greatest Hits"))])
    const albums = [
      album('Ice Cube', "Ice Cube's Greatest Hits"),
      album('ICE  CUBE', "ice cube's greatest hits"),
      album('Kendrick Lamar', 'DAMN.')
    ]
    expect(isAlbumHidden(albums[1], keys)).toBe(true)
    expect(filterHiddenAlbums(albums, keys).map((a) => a.title)).toEqual(['DAMN.'])
    expect(filterHiddenAlbums(albums, new Set())).toBe(albums)
  })

  it('hides playlists by source and id and never builds a key from the title', () => {
    const pl = (id: string, source: Playlist['source'] = 'spotify'): Playlist => ({
      id,
      source,
      title: 'Season 1',
      trackCount: 3
    })
    const keys = new Set([playlistHiddenKey('spotify', 'pl-1')])
    expect(isPlaylistHidden(pl('pl-1'), keys)).toBe(true)
    expect(isPlaylistHidden(pl('pl-2'), keys)).toBe(false)
    expect(isPlaylistHidden(pl('pl-1', 'soundcloud'), keys)).toBe(false)
    expect(filterHiddenPlaylists([pl('pl-1'), pl('pl-2')], keys).map((p) => p.id)).toEqual(['pl-2'])
  })
})
