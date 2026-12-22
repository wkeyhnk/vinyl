import {
  ALL_ONLINE_SOURCES,
  type Album,
  type AuthStatus,
  type LocalFolderInfo,
  type MusicSource,
  type OnlineSource,
  type Playlist,
  type SearchResult,
  type Track
} from './types'

/** Connected sources that can take part in unified search. Mirrors main's getConnectedSources. */
export function getConnectedSearchSources(params: {
  authStatuses: Partial<Record<OnlineSource, Pick<AuthStatus, 'loggedIn'> | undefined>>
  localFolders: Pick<LocalFolderInfo, 'path'>[] | number
  disabledSources?: MusicSource[]
}): MusicSource[] {
  const disabled = new Set(params.disabledSources ?? [])
  const localFoldersCount =
    typeof params.localFolders === 'number' ? params.localFolders : params.localFolders.length
  const connected: MusicSource[] = []
  for (const src of ALL_ONLINE_SOURCES) {
    if (disabled.has(src)) continue
    if (params.authStatuses[src]?.loggedIn) connected.push(src)
    // SoundCloud is usable anonymously for search/playlists even when its
    // optional profile status is not connected.
    else if (src === 'soundcloud') connected.push(src)
  }
  if (!disabled.has('local') && localFoldersCount > 0) connected.push('local')
  return connected
}

export function filterTracksBySources(tracks: Track[], allowed: Set<MusicSource>): Track[] {
  const out: Track[] = []
  for (const track of tracks) {
    if (!track) continue
    const availability = track.availability?.length
      ? track.availability
      : [{ source: track.source, track }]
    const allowedAvailability = availability.filter((av) => allowed.has(av.source))
    if (allowedAvailability.length === 0) continue
    const primaryEntry =
      allowedAvailability.find(
        (av) => av.source === track.source && av.track.id === track.id
      ) ?? allowedAvailability[0]
    const primary = primaryEntry.track
    const next: Track = { ...primary }
    if (allowedAvailability.length > 1) {
      next.availability = allowedAvailability.map((av) =>
        av.source === primaryEntry.source && av.track.id === primaryEntry.track.id
          ? { ...av, track: primary }
          : av
      )
    } else {
      delete next.availability
    }
    out.push(next)
  }
  return out
}

function albumSources(album: Album): MusicSource[] {
  return album.sources && album.sources.length > 0 ? album.sources : [album.source]
}

/** Keep only results available in the enabled search sources. */
export function filterSearchResultBySources(
  result: SearchResult,
  allowedSources: MusicSource[]
): SearchResult {
  const allowed = new Set(allowedSources)
  const tracks = filterTracksBySources(result.tracks ?? [], allowed)
  const albums = (result.albums ?? []).filter((album) =>
    albumSources(album).some((src) => allowed.has(src))
  )
  const playlists = (result.playlists ?? []).filter(
    (playlist: Playlist) =>
      Boolean(playlist.isVinylPlaylist || playlist.isFavoritesPlaylist) ||
      allowed.has(playlist.source)
  )
  const artists = (result.artists ?? []).filter((artist) => allowed.has(artist.source))
  const failedSources = (result.failedSources ?? []).filter((src) => allowed.has(src))
  return {
    ...result,
    tracks,
    albums,
    playlists,
    artists,
    failedSources
  }
}
