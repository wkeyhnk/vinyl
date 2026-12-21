import type {
  Album,
  AlbumShelfResult,
  ArtistDetail,
  AudioQuality,
  AuthStatus,
  DeviceLoginPollResult,
  DeviceLoginSession,
  ExploreFeed,
  LyricResult,
  Playlist,
  SearchResult,
  StreamResolution,
  Track
} from '../../shared/types'
import { createHmac } from 'crypto'
import { streamProxy } from '../protocol/streamProxy'
import { parseLrc } from '../../shared/lrcParser'
import { buildRankedAlbumShelf } from '../domain/albumAggregator'
import { buildExploreFeed, fetchJson, makeAlbum, shelfFromTracks } from './helpers'
import { fetchLrclibLyrics } from './sharedLyrics'
import type { OnlineMusicProvider, ProviderContext } from './types'

const API = 'https://api.music.yandex.net'
const YANDEX_OAUTH_CLIENT_ID = '23cabbbdc6cd418abb4b39c32c41195d'
const YANDEX_OAUTH_CLIENT_SECRET = '53bc75238f0c4d08a118e51fe9203300'
const YANDEX_DEVICE_CODE_URL = 'https://oauth.yandex.ru/device/code'
const YANDEX_DEVICE_TOKEN_URL = 'https://oauth.yandex.ru/token'
const YANDEX_LYRICS_SIGN_KEY = 'p93jhgh689SBReK6ghtw62'
const YANDEX_CLIENT_HEADER = 'YandexMusicAndroid/24023621'
const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'

function coverUrl(uri?: string, size = '400x400'): string | undefined {
  if (!uri) return undefined
  const raw = uri.startsWith('http') ? uri : `https://${uri}`
  return raw.replace(/%%/g, size)
}

function artistsName(raw: any): string {
  const list = Array.isArray(raw?.artists) ? raw.artists : Array.isArray(raw?.artist) ? [raw.artist] : []
  const names = list.map((a: any) => String(a?.name ?? '').trim()).filter(Boolean)
  return names.length > 0 ? names.join(', ') : 'Неизвестный исполнитель'
}

function mapTrack(raw: any): Track {
  const album = Array.isArray(raw?.albums) ? raw.albums[0] : undefined
  return {
    id: String(raw?.realId ?? raw?.id ?? ''),
    source: 'yandex',
    title: String(raw?.title ?? 'Неизвестный трек'),
    artist: artistsName(raw),
    albumId: album?.id ? String(album.id) : `ya-album-${raw?.id ?? 'none'}`,
    albumTitle: String(album?.title ?? 'Yandex Music'),
    duration: Math.round(Number(raw?.durationMs ?? 0) / 1000),
    trackNo: raw?.trackPosition ? Number(raw.trackPosition.index ?? raw.trackPosition) : undefined,
    year: album?.year ? Number(album.year) : undefined,
    genre: Array.isArray(album?.genre) ? String(album.genre[0] ?? '') : undefined,
    coverUrl: coverUrl(raw?.coverUri ?? raw?.ogImage ?? album?.coverUri),
    extra: {
      yandexId: String(raw?.id ?? raw?.realId ?? ''),
      coverUri: String(album?.coverUri ?? raw?.coverUri ?? ''),
      artistId: Array.isArray(raw?.artists) && raw.artists[0]?.id ? String(raw.artists[0].id) : '',
      singerMids: Array.isArray(raw?.artists)
        ? raw.artists
            .filter((a: any) => a?.id && a?.name)
            .map((a: any) => `${String(a.name).trim()}:${String(a.id).trim()}`)
            .join('|')
        : ''
    }
  }
}

function mapAlbum(raw: any): Album {
  return makeAlbum('yandex', {
    id: String(raw?.id ?? ''),
    title: String(raw?.title ?? 'Неизвестный альбом'),
    artist: artistsName(raw),
    coverUrl: coverUrl(raw?.coverUri),
    year: raw?.year ? Number(raw.year) : undefined,
    genre: Array.isArray(raw?.genre) ? String(raw.genre[0] ?? '') : raw?.genre ? String(raw.genre) : undefined,
    trackCount: Number(raw?.trackCount ?? 0),
    isSingle: raw?.type === 'single' || raw?.metaType === 'single',
    extra: { coverUri: String(raw?.coverUri ?? '') }
  })
}

function mapPlaylist(raw: any): Playlist {
  const owner = raw?.owner ?? {}
  const uid = owner.uid ?? owner.login ?? raw?.uid ?? '0'
  const kind = raw?.kind ?? raw?.playlistUuid ?? raw?.id
  return {
    id: `${uid}:${kind}`,
    source: 'yandex',
    title: String(raw?.title ?? 'Плейлист'),
    creator: String(owner.name ?? owner.login ?? 'Yandex Music'),
    description: raw?.description ? String(raw.description) : undefined,
    coverUrl: coverUrl(raw?.cover?.uri ?? raw?.coverUri),
    trackCount: Number(raw?.trackCount ?? 0),
    extra: { kind: String(kind), uid: String(uid) }
  }
}

function mapArtist(raw: any) {
  return {
    id: String(raw?.id ?? ''),
    source: 'yandex' as const,
    name: String(raw?.name ?? 'Неизвестный исполнитель'),
    avatarUrl: coverUrl(raw?.cover?.uri ?? raw?.ogImage),
    albumCount: Number(raw?.counts?.albums ?? raw?.counts?.directAlbums ?? 0) || undefined,
    trackCount: Number(raw?.counts?.tracks ?? 0) || undefined
  }
}

export class YandexMusicProvider implements OnlineMusicProvider {
  readonly source = 'yandex' as const
  private readonly ctx: ProviderContext
  private accountCache: { uid: string; name: string; avatar?: string } | null = null
  private pendingDeviceLogins = new Map<string, { deviceCode: string; expiresAt: number }>()

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
  }

  private token(): string {
    return this.ctx.vault.get('yandex')?.token ?? ''
  }

  private headers(): Record<string, string> {
    const token = this.token()
    return token ? { 'User-Agent': UA, Authorization: `OAuth ${token}` } : { 'User-Agent': UA }
  }

  private async api(path: string, params?: Record<string, string | number>): Promise<any> {
    const query = params
      ? Object.entries(params).map(([k, v]) => [k, String(v)] as [string, string])
      : []
    const qs = params ? `?${new URLSearchParams(query).toString()}` : ''
    return fetchJson(`${API}${path}${qs}`, { headers: this.headers() }, 20000)
  }

  private async apiPostForm(path: string, form: Record<string, string | number>): Promise<any> {
    try {
      const body = new URLSearchParams(
        Object.entries(form).map(([k, v]) => [k, String(v)] as [string, string])
      ).toString()
      const res = await fetch(`${API}${path}`, {
        method: 'POST',
        headers: {
          ...this.headers(),
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body
      })
      if (!res.ok) return null
      const text = await res.text().catch(() => '')
      if (!text) return { result: 'ok' }
      try {
        return JSON.parse(text)
      } catch {
        return { result: text }
      }
    } catch {
      return null
    }
  }

  private async ownedPlaylistRaw(
    playlist: Playlist
  ): Promise<{ uid: string; kind: string; revision: number; tracks: Array<{ id: string; albumId: string }>; raw: any } | null> {
    if (playlist.source !== 'yandex') return null
    const [uid, kind] = playlist.id.split(':')
    if (!uid || !kind) return null
    const res = await this.api(`/users/${encodeURIComponent(uid)}/playlists/${encodeURIComponent(kind)}`, { rich: 'true' })
    const result = res?.result
    const data = result?.playlist ?? result
    if (!data) return null
    const rawTracks = Array.isArray(data.tracks) ? data.tracks : []
    const tracks: Array<{ id: string; albumId: string }> = []
    for (const item of rawTracks) {
      const t = item?.track ?? item
      const id = String(t?.realId ?? t?.id ?? t?.trackId ?? '')
      if (!id) continue
      const albumRaw = Array.isArray(t?.albums) ? t.albums[0] : t?.album
      const albumId = String(albumRaw?.id ?? t?.albumId ?? '')
      tracks.push({ id, albumId })
    }
    return {
      uid: String(uid),
      kind: String(kind),
      revision: Number(data.revision ?? 1),
      tracks,
      raw: data
    }
  }

  private async changePlaylist(
    playlist: Playlist,
    diff: Array<Record<string, unknown>>,
    revision?: number
  ): Promise<any> {
    const [uid, kind] = playlist.id.split(':')
    if (!uid || !kind) return null
    return this.apiPostForm(`/users/${encodeURIComponent(uid)}/playlists/${encodeURIComponent(kind)}/change`, {
      kind,
      revision: revision ?? 1,
      diff: JSON.stringify(diff)
    })
  }

  private async apiRetry(
    path: string,
    params?: Record<string, string | number>,
    attempts = 3
  ): Promise<any> {
    for (let i = 0; i < attempts; i++) {
      const res = await this.api(path, params)
      if (res) return res
      if (i < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 350 * (i + 1)))
      }
    }
    return null
  }

  private async resolveAccount(): Promise<{ uid: string; name: string; avatar?: string } | null> {
    if (!this.token()) return null
    if (this.accountCache) return this.accountCache
    try {
      const res = await this.api('/account/status')
      const account = res?.result?.account ?? res?.result?.user ?? res?.result
      const uid = String(account?.uid ?? account?.id ?? account?.login ?? '')
      if (!uid) return null
      this.accountCache = {
        uid,
        name: String(account?.displayName ?? account?.login ?? account?.fullName ?? 'Yandex Music'),
        avatar: coverUrl(account?.avatarUrl)
      }
      return this.accountCache
    } catch {
      return null
    }
  }

  async setToken(token: string): Promise<AuthStatus> {
    const clean = String(token ?? '').trim()
    if (!clean) {
      await this.logout()
      return this.getAuthStatus()
    }
    const now = Date.now()
    this.accountCache = null
    const profile = { userId: 'yandex', nickname: 'Yandex Music' }
    this.ctx.vault.set({
      source: 'yandex',
      cookie: '',
      token: clean,
      profile,
      loginMethod: 'token',
      updatedAt: now
    })
    const account = await this.resolveAccount()
    if (account) {
      profile.userId = account.uid
      profile.nickname = account.name
      if (account.avatar) (profile as { avatarUrl?: string }).avatarUrl = account.avatar
      this.ctx.vault.set({
        source: 'yandex',
        cookie: '',
        token: clean,
        profile: { ...profile, avatarUrl: account.avatar },
        loginMethod: 'token',
        updatedAt: now
      })
    }
    return {
      source: 'yandex',
      loggedIn: true,
      profile: { ...profile, ...(account?.avatar ? { avatarUrl: account.avatar } : {}) },
      loginMethod: 'token',
      updatedAt: now
    }
  }

  async startDeviceLogin(): Promise<DeviceLoginSession> {
    const deviceId = Array.from({ length: 16 }, () => Math.floor(Math.random() * 36).toString(36)).join('')
    const body = new URLSearchParams({
      client_id: YANDEX_OAUTH_CLIENT_ID,
      device_id: deviceId,
      device_name: 'Vinyl Music Player'
    })
    const res = await fetch(YANDEX_DEVICE_CODE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
      body: body.toString()
    }).catch(() => null)
    const json = (res ? await res.json().catch(() => ({})) : {}) as any
    if (!res || !res.ok || !json.device_code || !json.user_code) {
      throw new Error(
        String(json.error_description || json.error || 'Не удалось запустить вход через Яндекс')
      )
    }
    const loginId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
    const expiresIn = Number(json.expires_in ?? 300)
    this.pendingDeviceLogins.set(loginId, {
      deviceCode: String(json.device_code),
      expiresAt: Date.now() + expiresIn * 1000
    })
    return {
      loginId,
      userCode: String(json.user_code),
      verificationUrl: String(json.verification_url || 'https://ya.ru/device'),
      interval: Math.max(2, Number(json.interval ?? 5)),
      expiresIn
    }
  }

  async pollDeviceLogin(loginId: string): Promise<DeviceLoginPollResult> {
    const pending = this.pendingDeviceLogins.get(loginId)
    if (!pending) return { status: 'expired', message: 'Сессия входа истекла' }
    if (Date.now() > pending.expiresAt) {
      this.pendingDeviceLogins.delete(loginId)
      return { status: 'expired', message: 'Время ожидания входа истекло' }
    }
    const body = new URLSearchParams({
      grant_type: 'device_code',
      code: pending.deviceCode,
      client_id: YANDEX_OAUTH_CLIENT_ID,
      client_secret: YANDEX_OAUTH_CLIENT_SECRET
    })
    const res = await fetch(YANDEX_DEVICE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
      body: body.toString()
    }).catch(() => null)
    const json = (res ? await res.json().catch(() => ({})) : {}) as any
    if (res && res.ok && typeof json.access_token === 'string' && json.access_token) {
      this.pendingDeviceLogins.delete(loginId)
      const auth = await this.setToken(json.access_token)
      return { status: 'ok', auth }
    }
    const error = String(json.error || '')
    if (error === 'authorization_pending' || error === 'slow_down') {
      return { status: 'pending' }
    }
    if (error === 'expired_token') {
      this.pendingDeviceLogins.delete(loginId)
      return { status: 'expired', message: 'Время ожидания входа истекло' }
    }
    if (error === 'access_denied') {
      this.pendingDeviceLogins.delete(loginId)
      return { status: 'error', message: 'Вход отклонён' }
    }
    return {
      status: 'error',
      message: String(json.error_description || json.error || 'Ошибка входа через Яндекс')
    }
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cred = this.ctx.vault.get('yandex')
    const connected = Boolean(cred?.token)
    const account = connected ? await this.resolveAccount() : null
    return {
      source: 'yandex',
      loggedIn: Boolean(cred && (connected || cred.loginMethod === 'anonymous')),
      profile: account
        ? { userId: account.uid, nickname: account.name, avatarUrl: account.avatar }
        : cred?.profile ?? { userId: 'yandex', nickname: 'Yandex Music' },
      loginMethod: cred?.loginMethod ?? 'token',
      updatedAt: cred?.updatedAt
    }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    return this.getAuthStatus()
  }

  async logout(): Promise<void> {
    this.accountCache = null
    this.ctx.vault.delete('yandex')
    this.ctx.emitLibraryChanged('yandex')
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    if (!this.token()) return shelfFromTracks('yandex', [])
    const account = await this.resolveAccount()
    if (!account) return shelfFromTracks('yandex', [])

    const tracks: Track[] = []
    const likes = await this.apiRetry(`/users/${account.uid}/likes/tracks`, { rich: 'true' })
    const raw = likes?.result?.tracks ?? likes?.result?.library?.tracks ?? []
    const list = Array.isArray(raw) ? raw : []
    const missingIds: string[] = []
    for (const item of list) {
      const t = item?.track ?? item
      if (t?.title) {
        tracks.push(mapTrack(t))
        continue
      }
      const id = t?.id ?? t?.realId
      if (id) missingIds.push(String(id))
    }
    if (missingIds.length > 0) {
      const details = new Map<string, Track>()
      for (let i = 0; i < missingIds.length; i += 100) {
        const chunk = missingIds.slice(i, i + 100)
        const res = await this.apiRetry('/tracks', { 'track-ids': chunk.join(',') })
        const fetched = Array.isArray(res?.result) ? res.result : []
        for (const t of fetched) {
          if (!t?.id && !t?.realId) continue
          const mapped = mapTrack(t)
          if (t.id) details.set(String(t.id), mapped)
          if (t.realId) details.set(String(t.realId), mapped)
        }
      }
      for (const id of missingIds) {
        const found = details.get(id)
        if (found) tracks.push(found)
      }
    }

    // Fallback: if likes could not be loaded, build the shelf from the chart.
    if (tracks.length === 0) {
      try {
        const feed = await this.getExploreFeed()
        const fallbackTracks = feed?.guessYouLike?.length ? feed.guessYouLike : feed?.daily30 ?? []
        for (const t of fallbackTracks) tracks.push(t)
      } catch {
        // ignore and try playlists below
      }
    }

    // Last fallback: tracks from the user's first playlists.
    if (tracks.length === 0) {
      try {
        const playlists = await this.getPlaylists()
        for (const playlist of playlists.slice(0, 3)) {
          const [uid, kind] = playlist.id.split(':')
          if (!uid || !kind) continue
          const res = await this.apiRetry(`/users/${encodeURIComponent(uid)}/playlists/${encodeURIComponent(kind)}`, { rich: 'true' })
          const result = res?.result
          const playlistData = result?.playlist ?? result
          const rawTracks = playlistData?.tracks ?? []
          for (const item of Array.isArray(rawTracks) ? rawTracks : []) {
            const t = item?.track ?? item
            if (t?.id) tracks.push(mapTrack(t))
          }
          if (tracks.length > 0) break
        }
      } catch {
        // ignore
      }
    }

    if (tracks.length === 0) {
      throw new Error('Yandex Music albums are temporarily unavailable')
    }

    // Group the library tracks into release buckets, then replace every bucket with the
    // complete release track list (likes are only a subset of an album, never its size).
    const likedIds = new Set(tracks.map((t) => t.id))
    const buckets = new Map<string, { base: Album; tracks: Track[] }>()
    for (const track of tracks) {
      const key = track.albumId || `ya-track-${track.id}`
      let bucket = buckets.get(key)
      if (!bucket) {
        bucket = {
          base: makeAlbum('yandex', {
            id: track.albumId,
            title: track.albumTitle || track.title,
            artist: track.artist,
            coverUrl: track.coverUrl,
            year: track.year,
            genre: track.genre,
            trackCount: 0,
            tracklistComplete: false,
            extra: { yandexAlbum: '1' }
          }),
          tracks: []
        }
        buckets.set(key, bucket)
      }
      bucket.tracks.push(track)
    }

    const bucketList = [...buckets.values()]
    const enriched: Array<Album | null> = new Array(bucketList.length).fill(null)
    let cursor = 0
    const workers = Array.from({ length: Math.min(5, bucketList.length) }, async () => {
      while (cursor < bucketList.length) {
        const idx = cursor++
        const bucket = bucketList[idx]
        const id = bucket.base.id
        if (!id || id.startsWith('ya-track-') || id.startsWith('ya-album-')) continue
        let detail: Album | null = null
        try {
          detail = await this.getAlbumDetail(id)
        } catch {
          detail = null
        }
        if (detail?.tracks && detail.tracks.length > 0) {
          enriched[idx] = {
            ...detail,
            coverUrl: detail.coverUrl || bucket.base.coverUrl,
            tracklistComplete: true,
            isSingle: detail.isSingle === true || detail.tracks.length === 1,
            tracks: detail.tracks.map((t) => ({
              ...t,
              liked: likedIds.has(t.id) || t.liked
            }))
          }
        }
      }
    })
    await Promise.all(workers)

    const albums: Album[] = bucketList.map((bucket, idx) => {
      const detail = enriched[idx]
      if (detail) return detail
      return {
        ...bucket.base,
        tracks: bucket.tracks,
        tracklistComplete: false,
        trackCount: 0,
        isSingle: false
      }
    })

    const playCountMap = this.ctx.db.getPlayCountMap('yandex')
    return buildRankedAlbumShelf({
      source: 'yandex',
      collectedAlbums: albums,
      likedTracks: [],
      playCountMap
    })
  }

  async getPlaylists(): Promise<Playlist[]> {
    const account = this.token() ? await this.resolveAccount() : null
    if (!account) return []
    const res = await this.api(`/users/${account.uid}/playlists/list`)
    const list = Array.isArray(res?.result) ? res.result : []
    return list
      .map(mapPlaylist)
      .filter((p: Playlist, i: number) => {
        const raw = list[i]
        if (!p.id) return false
        p.canEdit = String(raw?.owner?.uid ?? p.id.split(':')[0]) === account.uid && !raw?.collective
        return true
      })
  }

  async createPlaylist(title: string): Promise<{ ok: boolean; playlist?: Playlist; message?: string }> {
    const account = await this.resolveAccount()
    if (!account) return { ok: false, message: 'Yandex Music is not connected' }
    const res = await this.apiPostForm(`/users/${encodeURIComponent(account.uid)}/playlists/create`, {
      title: title.trim() || 'New playlist',
      visibility: 'private'
    })
    const raw = res?.result
    if (!raw?.kind && !raw?.id) return { ok: false, message: 'Could not create the playlist on Yandex Music' }
    const playlist = mapPlaylist(raw)
    playlist.canEdit = true
    return { ok: true, playlist }
  }

  async addTrackToPlaylist(playlist: Playlist, track: Track) {
    if (track.source !== 'yandex') {
      return { ok: false, synced: false, message: 'Only Yandex Music tracks can be added to a Yandex playlist' }
    }
    if (!playlist.canEdit) {
      return { ok: false, synced: false, message: 'This playlist belongs to another user' }
    }
    const raw = await this.ownedPlaylistRaw(playlist)
    if (!raw) return { ok: false, synced: false, message: 'Could not read the playlist' }
    const trackId = String(track.extra?.yandexId || track.id)
    if (raw.tracks.some((t) => t.id === trackId)) {
      return { ok: true, synced: true, alreadyExists: true }
    }
    if (!track.albumId) return { ok: false, synced: false, message: 'Track has no album id' }
    const res = await this.changePlaylist(
      playlist,
      [{ op: 'insert', at: raw.tracks.length, tracks: [{ id: trackId, albumId: track.albumId }] }],
      raw.revision
    )
    if (!res) return { ok: false, synced: false, message: 'Yandex Music rejected the playlist change' }
    return { ok: true, synced: true }
  }

  async removeTrackFromPlaylist(playlist: Playlist, track: Track) {
    if (track.source !== 'yandex') {
      return { ok: false, synced: false, message: 'Only Yandex Music tracks can be removed from a Yandex playlist' }
    }
    if (!playlist.canEdit) return { ok: false, synced: false, message: 'This playlist belongs to another user' }
    const raw = await this.ownedPlaylistRaw(playlist)
    if (!raw) return { ok: false, synced: false, message: 'Could not read the playlist' }
    const trackId = String(track.extra?.yandexId || track.id)
    const index = raw.tracks.findIndex((t) => t.id === trackId)
    if (index < 0) return { ok: true, synced: true }
    const res = await this.changePlaylist(playlist, [{ op: 'delete', from: index, to: index }], raw.revision)
    if (!res) return { ok: false, synced: false, message: 'Yandex Music rejected the playlist change' }
    return { ok: true, synced: true }
  }

  async moveTrackInPlaylist(playlist: Playlist, track: Track, direction: -1 | 1) {
    if (track.source !== 'yandex') return { ok: false, synced: false, message: 'Unsupported track source' }
    if (!playlist.canEdit) return { ok: false, synced: false, message: 'This playlist belongs to another user' }
    const raw = await this.ownedPlaylistRaw(playlist)
    if (!raw) return { ok: false, synced: false, message: 'Could not read the playlist' }
    const trackId = String(track.extra?.yandexId || track.id)
    const from = raw.tracks.findIndex((t) => t.id === trackId)
    const to = from + direction
    if (from < 0 || to < 0 || to >= raw.tracks.length) return { ok: true, synced: true }
    const item = raw.tracks[from]
    const res = await this.changePlaylist(
      playlist,
      [
        { op: 'delete', from, to: from },
        { op: 'insert', at: to, tracks: [{ id: item.id, albumId: item.albumId }] }
      ],
      raw.revision
    )
    if (!res) return { ok: false, synced: false, message: 'Yandex Music rejected the playlist change' }
    return { ok: true, synced: true }
  }

  async renamePlaylist(playlist: Playlist, title: string) {
    if (!playlist.canEdit) return { ok: false, synced: false, message: 'This playlist belongs to another user' }
    const clean = title.trim()
    if (!clean) return { ok: false, synced: false, message: 'Playlist name is empty' }
    const [uid, kind] = playlist.id.split(':')
    const res = await this.apiPostForm(`/users/${encodeURIComponent(uid)}/playlists/${encodeURIComponent(kind)}/name`, {
      value: clean
    })
    if (!res) return { ok: false, synced: false, message: 'Yandex Music rejected the rename' }
    return { ok: true, synced: true }
  }

  async deletePlaylist(playlist: Playlist) {
    if (!playlist.canEdit) return { ok: false, synced: false, message: 'This playlist belongs to another user' }
    const [uid, kind] = playlist.id.split(':')
    const res = await this.apiPostForm(`/users/${encodeURIComponent(uid)}/playlists/${encodeURIComponent(kind)}/delete`, {})
    if (!res) return { ok: false, synced: false, message: 'Yandex Music rejected deleting the playlist' }
    return { ok: true, synced: true }
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    if (!albumId) return hintAlbum ?? null
    const cacheKey = `yandex:album:v2:${albumId}`
    const cached = this.ctx.db.getJsonCache<Album>(cacheKey)
    const fresh = cached && Date.now() - cached.updatedAt < 12 * 60 * 60 * 1000
    if (fresh && cached.value.tracks && cached.value.tracks.length > 0) {
      return { ...cached.value, tracklistComplete: true }
    }
    const res = await this.api(`/albums/${encodeURIComponent(albumId)}/with-tracks`)
    const raw = res?.result
    if (!raw?.id) return cached?.value ?? hintAlbum ?? null
    const volumes = Array.isArray(raw.volumes) ? raw.volumes.flat() : []
    const tracks: Track[] = volumes.filter((t: any) => t?.id).map(mapTrack)
    const album = mapAlbum(raw)
    const full: Album = {
      ...album,
      trackCount: tracks.length || album.trackCount,
      tracklistComplete: tracks.length > 0,
      isSingle: album.isSingle === true || tracks.length === 1,
      tracks
    }
    if (tracks.length > 0) this.ctx.db.setJsonCache(cacheKey, full)
    return full
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const [uid, kind] = playlistId.split(':')
    if (!uid || !kind) return []
    const res = await this.api(`/users/${encodeURIComponent(uid)}/playlists/${encodeURIComponent(kind)}`, { rich: 'true' })
    const result = res?.result
    const playlist = result?.playlist ?? result
    const rawTracks = playlist?.tracks ?? []
    const tracks: Track[] = []
    for (const item of Array.isArray(rawTracks) ? rawTracks : []) {
      const t = item?.track ?? item
      if (t?.id) tracks.push(mapTrack(t))
    }
    return tracks
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim()
    if (!q) return { source: 'yandex', keyword: '', tracks: [], albums: [], artists: [], playlists: [] }
    const res = await this.api('/search', { text: q, type: 'all', page: 0, nocorrect: 'false' })
    const result = res?.result ?? {}
    const tracks = (result.tracks?.results ?? []).filter((t: any) => t?.id).map(mapTrack)
    const albums = (result.albums?.results ?? []).filter((a: any) => a?.id).map(mapAlbum)
    const artists = (result.artists?.results ?? []).filter((a: any) => a?.id).map(mapArtist)
    const playlists = (result.playlists?.results ?? []).filter((p: any) => p?.kind).map(mapPlaylist)
    return { source: 'yandex', keyword: q, tracks, albums, artists, playlists }
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    const id = track.id || track.extra?.yandexId
    if (!id) {
      return { url: '', actualQuality: requestedQuality, requestedQuality, notice: 'Не указан ID трека Яндекс Музыки' }
    }
    const info = await this.api(`/tracks/${encodeURIComponent(id)}/download-info`)
    const list: any[] = Array.isArray(info?.result) ? info.result : []
    if (list.length === 0) {
      return { url: '', actualQuality: requestedQuality, requestedQuality, notice: 'Не удалось получить поток Яндекс Музыки (возможно, нужен токен)' }
    }
    const score = (item: any): number => {
      const codec = String(item?.codec ?? '').toLowerCase()
      const bitrate = Number(item?.bitrateInKbps ?? 0)
      let q = bitrate
      if (codec === 'flac' || codec === 'aac' || codec === 'he-aac') q += 1000
      if (item?.preview) q -= 5000
      if (requestedQuality === 'lossless' || requestedQuality === 'hires') {
        if (codec === 'flac') q += 5000
      } else if (requestedQuality === 'high') {
        if (bitrate >= 320) q += 2000
      } else {
        if (bitrate <= 192) q += 1000
      }
      return q
    }
    const best = [...list].sort((a, b) => score(b) - score(a))[0]
    const downloadInfoUrl = String(best?.downloadInfoUrl ?? '')
    if (!downloadInfoUrl) {
      return { url: '', actualQuality: requestedQuality, requestedQuality, notice: 'Яндекс Музыка не вернула ссылку на аудио' }
    }
    const xmlRes = await fetch(downloadInfoUrl, { headers: { 'User-Agent': UA } }).catch(() => null)
    const xml = xmlRes && xmlRes.ok ? await xmlRes.text() : ''
    const pick = (tag: string) => {
      const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))
      return m ? m[1].trim() : ''
    }
    const host = pick('host')
    const path = pick('path')
    const ts = pick('ts')
    const s = pick('s')
    if (!host || !path || !ts || !s) {
      return { url: '', actualQuality: requestedQuality, requestedQuality, notice: 'Не удалось разобрать ссылку потока Яндекс Музыки' }
    }
    const direct = `https://${host}/get-mp3/${encodeURIComponent(s)}/${encodeURIComponent(ts)}${path}`
    const proxy = streamProxy.register(direct, { 'User-Agent': UA }, 'audio/mpeg')
    const codec = String(best?.codec ?? '').toLowerCase()
    const isPreview = Boolean(best?.preview)
    return {
      url: proxy,
      actualQuality: codec === 'flac' ? 'lossless' : Number(best?.bitrateInKbps ?? 0) >= 256 ? 'high' : 'standard',
      requestedQuality,
      format: codec || 'mp3',
      bitrate: Number(best?.bitrateInKbps ?? 0) * 1000 || undefined,
      isPreviewOnly: isPreview,
      notice: isPreview
        ? 'Яндекс Музыка отдаёт только 30-секундный фрагмент без токена или подписки'
        : undefined
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    const token = this.token()
    const trackId = String(track.extra?.yandexId || track.id || '').trim()
    if (token && trackId) {
      try {
        const timestamp = Math.floor(Date.now() / 1000)
        const sign = createHmac('sha256', YANDEX_LYRICS_SIGN_KEY)
          .update(`${trackId}${timestamp}`)
          .digest('base64')
        const qs = new URLSearchParams({
          format: 'LRC',
          timeStamp: String(timestamp),
          sign
        })
        const res = await fetch(
          `${API}/tracks/${encodeURIComponent(trackId)}/lyrics?${qs.toString()}`,
          {
            headers: {
              'User-Agent': UA,
              'X-Yandex-Music-Client': YANDEX_CLIENT_HEADER,
              Authorization: `OAuth ${token}`
            }
          }
        ).catch(() => null)
        if (res && res.ok) {
          const info = (await res.json().catch(() => null)) as any
          const downloadUrl = String(info?.result?.downloadUrl || info?.result?.download_url || '')
          if (downloadUrl) {
            const rawRes = await fetch(downloadUrl, { headers: { 'User-Agent': UA } }).catch(() => null)
            const raw = rawRes && rawRes.ok ? await rawRes.text().catch(() => '') : ''
            const isStub = /подключите подписку|подписк[ау] на\s*плюс|subscribe to\s*plus/i.test(raw)
            if (raw && !isStub) {
              const lines = parseLrc(raw)
              if (lines.length > 0) return { lines, raw, source: 'online' }
            }
          }
        }
      } catch {
        // fall through to LRCLIB
      }
    }
    return fetchLrclibLyrics(track)
  }

  async getArtistDetail(artistName: string, hintId?: string): Promise<ArtistDetail | null> {
    const clean = artistName.trim()
    if (!clean) return null
    let artistId = hintId || ''
    let name = clean
    let avatarUrl: string | undefined
    let artist: any = null
    let albums: Album[] = []
    let hotTracks: Track[] = []

    const loadProfile = async (id: string): Promise<boolean> => {
      const [infoRes, albumsRes, tracksRes] = await Promise.allSettled([
        fetchJson<any>(`${API}/artists/${encodeURIComponent(id)}`, { headers: this.headers() }, 12000),
        fetchJson<any>(`${API}/artists/${encodeURIComponent(id)}/direct-albums`, { headers: this.headers() }, 15000),
        fetchJson<any>(`${API}/artists/${encodeURIComponent(id)}/track-compilations`, { headers: this.headers() }, 15000)
      ])
      if (infoRes.status !== 'fulfilled') return false
      const info = infoRes.value
      const found = info?.result?.artist ?? info?.result
      if (!found) return false
      artist = found
      name = String(found.name ?? name)
      avatarUrl = coverUrl(found.cover?.uri ?? found.ogImage) ?? avatarUrl
      if (albumsRes.status === 'fulfilled') {
        albums = (albumsRes.value?.result ?? []).filter((a: any) => a?.id).map(mapAlbum)
      }
      if (tracksRes.status === 'fulfilled') {
        const rawTracks: any[] = Array.isArray(tracksRes.value?.result?.compilations)
          ? tracksRes.value.result.compilations.flatMap((c: any) => c?.tracks ?? [])
          : []
        hotTracks = rawTracks.filter((t: any) => t?.id).map(mapTrack)
      }
      return true
    }

    let loaded = false
    if (artistId) loaded = await loadProfile(artistId).catch(() => false)

    // Look up through search when the hint id is missing, stale or restricted.
    let searchResult: SearchResult | null = null
    if (!loaded) {
      searchResult = await this.search(clean).catch(() => null)
      const candidates = searchResult?.artists ?? []
      const exact = candidates.find((a) => a.name.trim().toLowerCase() === clean.toLowerCase())
      const found = exact ?? candidates[0]
      if (found?.id) {
        artistId = found.id
        name = found.name || name
        avatarUrl = found.avatarUrl ?? avatarUrl
        loaded = await loadProfile(artistId).catch(() => false)
      }
    }

    if (!artist) {
      // Network/API failure for the profile: build a page from search results if possible.
      if (!searchResult) searchResult = await this.search(clean).catch(() => null)
      if (!searchResult) return null
      const q = clean.toLowerCase()
      const matches = (value: string) => {
        const v = value.toLowerCase()
        return v.includes(q) || q.includes(v)
      }
      hotTracks = searchResult.tracks.filter((t) => matches(t.artist)).slice(0, 30)
      albums = searchResult.albums.filter((a) => matches(a.artist))
      if (hotTracks.length === 0 && albums.length === 0) return null
      return {
        id: artistId || `yandex-${clean}`,
        source: 'yandex',
        name,
        avatarUrl: avatarUrl ?? searchResult.artists?.[0]?.avatarUrl,
        bio: '',
        hotTracks,
        albums
      }
    }

    if (hotTracks.length === 0 || albums.length === 0) {
      try {
        const q = name.trim().toLowerCase()
        const sr = searchResult ?? (await this.search(name))
        if (hotTracks.length === 0) {
          for (const t of sr.tracks) {
            if (t.artist.toLowerCase().includes(q) || q.includes(t.artist.toLowerCase())) hotTracks.push(t)
            if (hotTracks.length >= 30) break
          }
        }
        if (albums.length === 0) {
          for (const a of sr.albums) {
            if (a.artist.toLowerCase().includes(q) || q.includes(a.artist.toLowerCase())) albums.push(a)
          }
        }
      } catch {
        // Keep whatever profile/API data was available.
      }
    }
    return {
      id: artistId || String(artist.id ?? clean),
      source: 'yandex',
      name,
      avatarUrl,
      bio: String(artist?.description ?? ''),
      hotTracks,
      albums
    }
  }

  async getExploreFeed(refreshSeed = 0): Promise<ExploreFeed> {
    if (!this.token()) return buildExploreFeed('yandex', [])
    const account = await this.resolveAccount()
    if (!account) return buildExploreFeed('yandex', [])
    const res = await this.api('/landing3/chart', { refresh: String(refreshSeed) })
    const chartTracks: Track[] = []
    const result = res?.result
    const chart = result?.chart
    const sections = Array.isArray(chart?.tracks)
      ? chart.tracks
      : Array.isArray(chart?.chart?.tracks)
        ? chart.chart.tracks
        : []
    for (const item of sections) {
      const t = item?.track ?? item
      if (t?.id) chartTracks.push(mapTrack(t))
    }
    return buildExploreFeed('yandex', chartTracks)
  }
}
