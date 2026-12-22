import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { VinylDatabase } from '../src/main/storage/database'
import type { Album } from '../src/shared/types'

const tempDirs: string[] = []

function makeTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vinyl-db-test-'))
  tempDirs.push(dir)
  return join(dir, 'vinyl.sqlite')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!
    rmSync(d, { recursive: true, force: true })
  }
})

describe('VinylDatabase (sql.js)', () => {
  it('persists folders, tracks, play counts, and custom settings across reloads', async () => {
    const dbPath = makeTempDbPath()
    const db = new VinylDatabase(dbPath)
    await db.init()

    db.addLocalFolder('D:\\Music')
    db.upsertLocalTracks([
      {
        id: 't1',
        filePath: 'D:\\Music\\Style.flac',
        folderPath: 'D:\\Music',
        mtimeMs: 123456,
        title: 'Style',
        artist: 'Taylor Swift',
        albumId: 'al-1989',
        albumTitle: '1989',
        year: 2023,
        genre: 'Pop',
        trackNo: 3,
        duration: 231,
        liked: false
      }
    ])

    expect(db.incrementPlayCount('local', 't1')).toBe(1)
    expect(db.incrementPlayCount('local', 't1')).toBe(2)
    db.saveSettings({ audioQuality: 'hires', vinylMaterial: 'frosted', lastSource: 'yandex' })
    db.flushSync()
    db.close()

    // Reload from disk
    const db2 = new VinylDatabase(dbPath)
    await db2.init()
    expect(db2.getLocalFolders()).toHaveLength(1)
    const tracks = db2.getAllLocalTracks()
    expect(tracks).toHaveLength(1)
    expect(tracks[0].playCount).toBe(2)
    expect(db2.getSettings().audioQuality).toBe('hires')
    expect(db2.getSettings().vinylMaterial).toBe('frosted')
    expect(db2.getSettings().lastSource).toBe('yandex')
    db2.close()
  })

  it('stores, deduplicates, reorders and deletes Vinyl-owned cross-source playlists', async () => {
    const dbPath = makeTempDbPath()
    const db = new VinylDatabase(dbPath)
    await db.init()

    const playlist = db.createVinylPlaylist('vinyl-pl-test', 'Road trip')
    expect(playlist.isVinylPlaylist).toBe(true)
    expect(playlist.canEdit).toBe(true)

    const yandexTrack = {
      id: 'y-1',
      source: 'yandex' as const,
      title: 'Runaway',
      artist: 'AURORA',
      albumId: 'ya-album',
      albumTitle: 'All My Demons',
      duration: 200
    }
    const vkTrack = {
      ...yandexTrack,
      id: 'v-1',
      source: 'vk' as const
    }
    const otherTrack = {
      ...yandexTrack,
      id: 'y-2',
      title: 'Cure For Me',
      duration: 190
    }

    expect(db.addTrackToVinylPlaylist('vinyl-pl-test', yandexTrack).ok).toBe(true)
    expect(db.addTrackToVinylPlaylist('vinyl-pl-test', vkTrack).alreadyExists).toBe(true)
    expect(db.addTrackToVinylPlaylist('vinyl-pl-test', otherTrack).ok).toBe(true)
    expect(db.getVinylPlaylistTracks('vinyl-pl-test').map((t) => t.id)).toEqual(['y-1', 'y-2'])
    expect(db.getVinylPlaylist('vinyl-pl-test')?.trackCount).toBe(2)

    expect(db.moveTrackInVinylPlaylist('vinyl-pl-test', 1, 0)).toBe(true)
    expect(db.getVinylPlaylistTracks('vinyl-pl-test').map((t) => t.id)).toEqual(['y-2', 'y-1'])

    expect(db.removeTrackFromVinylPlaylist('vinyl-pl-test', 'yandex', 'y-2')?.trackCount).toBe(1)
    expect(db.renameVinylPlaylist('vinyl-pl-test', 'Late drive')?.title).toBe('Late drive')
    db.flushSync()
    db.close()

    const reopened = new VinylDatabase(dbPath)
    await reopened.init()
    const reopenedList = reopened.listVinylPlaylists()
    expect(reopenedList).toHaveLength(2)
    expect(reopenedList[0].isFavoritesPlaylist).toBe(true)
    expect(reopened.getVinylPlaylistTracks('vinyl-pl-test').map((t) => t.id)).toEqual(['y-1'])

    // Built-in Favorites cannot be renamed or deleted, but stores tracks durably.
    reopened.deleteVinylPlaylist('vinyl-favorites')
    expect(reopened.getVinylPlaylist('vinyl-favorites')).not.toBeNull()
    expect(reopened.renameVinylPlaylist('vinyl-favorites', 'Nope')?.title).toBe('Favorites')
    expect(reopened.addTrackToVinylPlaylist('vinyl-favorites', yandexTrack).ok).toBe(true)
    reopened.flushSync()
    const reopenedAgain = new VinylDatabase(dbPath)
    await reopenedAgain.init()
    expect(reopenedAgain.getVinylPlaylistTracks('vinyl-favorites').map((t) => t.id)).toEqual(['y-1'])

    reopenedAgain.hideLibraryItem({
      key: 'album::kendrick lamar::damn',
      kind: 'album',
      title: 'DAMN.',
      artist: 'Kendrick Lamar',
      source: 'yandex',
      itemId: 'ya-damn',
      createdAt: Date.now()
    })
    expect(reopenedAgain.getHiddenLibraryKeys().has('album::kendrick lamar::damn')).toBe(true)
    reopenedAgain.unhideLibraryItem('album::kendrick lamar::damn')
    expect(reopenedAgain.getHiddenLibraryKeys().size).toBe(0)

    reopenedAgain.deleteVinylPlaylist('vinyl-pl-test')
    expect(reopenedAgain.getVinylPlaylist('vinyl-pl-test')).toBeNull()
    reopenedAgain.close()
    reopened.close()
  })


  it('stores playlist description/cover and edits local playlists', async () => {
    const dbPath = makeTempDbPath()
    const db = new VinylDatabase(dbPath)
    await db.init()
    db.createVinylPlaylist('vinyl-pl-cover', 'My playlist')
    const withDesc = db.setVinylPlaylistDescription('vinyl-pl-cover', '  My favourite songs  ')
    expect(withDesc?.description).toBe('My favourite songs')
    const withCover = db.setVinylPlaylistCover('vinyl-pl-cover', 'vinyl-pl-cover.png')
    expect(withCover?.coverUrl).toContain('playlist-cover/vinyl-pl-cover.png')
    expect(withCover?.extra?.customCover).toBe('1')
    db.setVinylPlaylistCover('vinyl-pl-cover', null)
    expect(db.getVinylPlaylist('vinyl-pl-cover')?.coverUrl).toBeUndefined()

    db.createLocalPlaylist('local-pl-1', 'Local list')
    db.addTrackToLocalPlaylist('local-pl-1', 't1')
    db.addTrackToLocalPlaylist('local-pl-1', 't2')
    expect(db.renameLocalPlaylist('local-pl-1', 'Renamed')).toBe(true)
    db.removeTrackFromLocalPlaylist('local-pl-1', 't1')
    expect(db.getLocalPlaylists()[0].trackIds).toEqual(['t2'])
    expect(db.moveTrackInLocalPlaylist('local-pl-1', 0, 0)).toBe(true)
    db.close()
  })

  it('persists saved external albums with composite source keys and classifies singles', async () => {
    const dbPath = makeTempDbPath()
    const db = new VinylDatabase(dbPath)
    await db.init()

    const yandexTrack = {
      id: 'y-track-1',
      source: 'yandex' as const,
      title: 'One',
      artist: 'Artist',
      albumId: '123',
      albumTitle: 'Full Record',
      duration: 200
    }
    const scTrack = {
      id: 'sc-track-1',
      source: 'soundcloud' as const,
      title: 'Single Cut',
      artist: 'Other',
      albumId: '123',
      albumTitle: 'Single Cut',
      duration: 180
    }
    const yandexAlbum: Album = {
      id: '123',
      source: 'yandex',
      title: 'Full Record',
      artist: 'Artist',
      trackCount: 2,
      totalPlayCount: 0,
      collectedTrackCount: 0,
      tracklistComplete: true,
      isSingle: false,
      tracks: [
        yandexTrack,
        { ...yandexTrack, id: 'y-track-2', title: 'Two' }
      ]
    }
    const scAlbum: Album = {
      id: '123',
      source: 'soundcloud',
      title: 'Single Cut',
      artist: 'Other',
      trackCount: 1,
      totalPlayCount: 0,
      collectedTrackCount: 0,
      tracklistComplete: true,
      tracks: [scTrack]
    }

    db.saveAlbum(yandexAlbum)
    db.saveAlbum(scAlbum)
    expect(db.listSavedAlbums()).toHaveLength(2)
    expect(db.getSavedAlbum('soundcloud', '123')?.isSingle).toBe(true)
    expect(db.getSavedAlbum('yandex', '123')?.isExplicitlyCollected).toBe(true)

    db.flushSync()
    db.close()

    const reopened = new VinylDatabase(dbPath)
    await reopened.init()
    expect(reopened.listSavedAlbums().map((a) => `${a.source}:${a.id}`).sort()).toEqual([
      'soundcloud:123',
      'yandex:123'
    ])
    expect(reopened.getSavedAlbum('yandex', '123')?.tracks?.map((t) => t.title)).toEqual([
      'One',
      'Two'
    ])
    reopened.removeSavedAlbum('yandex', '123')
    expect(reopened.getSavedAlbum('yandex', '123')).toBeNull()
    expect(reopened.getSavedAlbum('soundcloud', '123')?.isSingle).toBe(true)
    reopened.close()
  })

  it('persists manually pinned tracks for the experimental track wall', async () => {
    const dbPath = makeTempDbPath()
    const db = new VinylDatabase(dbPath)
    await db.init()
    const first = {
      id: 'wall-1',
      source: 'yandex' as const,
      title: 'Miyagi',
      artist: '3YN',
      albumId: 'wall-album-1',
      albumTitle: 'Single',
      duration: 180
    }
    const second = {
      id: 'wall-2',
      source: 'soundcloud' as const,
      title: 'Walkin',
      artist: 'DENZELCURRYPH',
      albumId: 'sc-user-1',
      albumTitle: 'SoundCloud',
      duration: 200
    }
    expect(db.addWallTrack(first)).toBe(true)
    expect(db.addWallTrack(first)).toBe(false)
    expect(db.addWallTrack(second)).toBe(true)
    db.flushSync()
    db.close()

    const db2 = new VinylDatabase(dbPath)
    await db2.init()
    expect(db2.listWallTracks().map((t) => t.title)).toEqual(['Miyagi', 'Walkin'])
    db2.removeWallTrack('yandex', 'wall-1')
    expect(db2.listWallTracks().map((t) => t.id)).toEqual(['wall-2'])
    db2.flushSync()
    db2.close()
  })
})
