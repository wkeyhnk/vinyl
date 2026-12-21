import type { Album, Playlist } from '../../shared/types'
import { normalizeMatchText } from './unifiedLibrary'

export function albumHiddenKey(album: Pick<Album, 'title' | 'artist'>): string {
  return `album::${normalizeMatchText(album.artist)}::${normalizeMatchText(album.title)}`
}

export function playlistHiddenKey(source: string, id: string): string {
  return `playlist::${source}::${id}`
}

export function isAlbumHidden(album: Pick<Album, 'title' | 'artist'>, hiddenKeys: Set<string>): boolean {
  return hiddenKeys.has(albumHiddenKey(album))
}

export function filterHiddenAlbums(albums: Album[], hiddenKeys: Set<string>): Album[] {
  if (hiddenKeys.size === 0) return albums
  return albums.filter((album) => !isAlbumHidden(album, hiddenKeys))
}

export function isPlaylistHidden(playlist: Pick<Playlist, 'source' | 'id'>, hiddenKeys: Set<string>): boolean {
  return hiddenKeys.has(playlistHiddenKey(playlist.source, playlist.id))
}

export function filterHiddenPlaylists(playlists: Playlist[], hiddenKeys: Set<string>): Playlist[] {
  if (hiddenKeys.size === 0) return playlists
  return playlists.filter((playlist) => !isPlaylistHidden(playlist, hiddenKeys))
}
