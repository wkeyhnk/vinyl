import { describe, expect, it } from 'vitest'
import { splitPrimaryArtists, trackDedupKey } from '../src/main/domain/exploreTaste'
import type { Track } from '../src/shared/types'

const track = (artist: string): Track => ({
  id: '1',
  source: 'yandex',
  title: 'Song',
  artist,
  albumId: 'a',
  albumTitle: 'A',
  duration: 100
})

describe('explore taste artist parsing', () => {
  it('does not split ordinary names containing ft', () => {
    expect(splitPrimaryArtists('Daft Punk')).toEqual(['Daft Punk'])
    expect(splitPrimaryArtists('After School')).toEqual(['After School'])
    expect(trackDedupKey(track('Daft Punk'))).toContain('daftpunk')
  })

  it('splits real featured artists', () => {
    expect(splitPrimaryArtists('Artist feat. Guest & Other')).toEqual(['Artist', 'Guest', 'Other'])
  })
})
