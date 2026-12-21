import { t as __t, tTpl as __tTpl } from '../i18n'
import React from 'react'
import { ChevronRight, Disc3, HardDrive } from 'lucide-react'
import type { MusicSource } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'

export const SOURCE_META: Record<
  MusicSource,
  {
    label: string
    englishCode: string
    badgeText: string
    badgeBg: string
    badgeColor: string
    glowColor: string
    ringColor: string
  }
> = {
  yandex: {
    label: __t("Yandex Music"),
    englishCode: 'YANDEX MUSIC',
    badgeText: 'Я',
    badgeBg: 'linear-gradient(135deg, #ffcc00 0%, #ff3b30 100%)',
    badgeColor: '#141414',
    glowColor: 'rgba(255, 204, 0, 0.3)',
    ringColor: 'rgba(255, 204, 0, 0.48)'
  },
  youtube: {
    label: 'YouTube Music',
    englishCode: 'YOUTUBE MUSIC',
    badgeText: 'YM',
    badgeBg: 'linear-gradient(135deg, #ff4b4b 0%, #cc0000 100%)',
    badgeColor: '#ffffff',
    glowColor: 'rgba(255, 0, 0, 0.3)',
    ringColor: 'rgba(255, 0, 0, 0.48)'
  },
  spotify: {
    label: 'Spotify',
    englishCode: 'SPOTIFY',
    badgeText: 'S',
    badgeBg: 'linear-gradient(135deg, #22e66b 0%, #169c46 100%)',
    badgeColor: '#041a0c',
    glowColor: 'rgba(29, 185, 84, 0.3)',
    ringColor: 'rgba(29, 185, 84, 0.48)'
  },
  soundcloud: {
    label: 'SoundCloud',
    englishCode: 'SOUNDCLOUD',
    badgeText: 'SC',
    badgeBg: 'linear-gradient(135deg, #ff7700 0%, #ff3300 100%)',
    badgeColor: '#ffffff',
    glowColor: 'rgba(255, 85, 0, 0.3)',
    ringColor: 'rgba(255, 85, 0, 0.48)'
  },
  vk: {
    label: 'VK Music',
    englishCode: 'VK MUSIC',
    badgeText: 'VK',
    badgeBg: 'linear-gradient(135deg, #4c75a3 0%, #2787f5 100%)',
    badgeColor: '#ffffff',
    glowColor: 'rgba(39, 135, 245, 0.32)',
    ringColor: 'rgba(39, 135, 245, 0.5)'
  },
  custom: {
    label: __t("Custom source"),
    englishCode: 'CUSTOM API',
    badgeText: __t("Source"),
    badgeBg: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
    badgeColor: '#1b1204',
    glowColor: 'rgba(245, 158, 11, 0.28)',
    ringColor: 'rgba(245, 158, 11, 0.48)'
  },
  local: {
    label: __t("Local music"),
    englishCode: 'LOCAL HI-FI',
    badgeText: __t("Local"),
    badgeBg: 'linear-gradient(135deg, #d8b88a 0%, #9b7a4f 100%)',
    badgeColor: '#17130d',
    glowColor: 'rgba(216, 184, 138, 0.24)',
    ringColor: 'rgba(216, 184, 138, 0.45)'
  }
}

interface SourceSwitcherBarProps {
  zenHidden?: boolean
}

export const SourceSwitcherBar: React.FC<SourceSwitcherBarProps> = ({ zenHidden = false }) => {
  const activeSource = useAppStore((s) => s.activeSource)
  const authStatuses = useAppStore((s) => s.authStatuses)
  const localFolders = useAppStore((s) => s.localFolders)
  const openSourceHub = useAppStore((s) => s.openSourceHub)

  const meta = SOURCE_META[activeSource]
  const profile = activeSource === 'local' ? null : authStatuses[activeSource]?.profile
  const connected =
    activeSource === 'local' ? localFolders.length > 0 : Boolean(authStatuses[activeSource]?.loggedIn)

  return (
    <button
      className={`source-hub-pill ${zenHidden ? 'zen-hidden' : ''}`}
      style={{ '--source-glow': meta.glowColor, '--source-ring': meta.ringColor } as React.CSSProperties}
      onClick={() => openSourceHub(activeSource)}
      title={__tTpl("Current audio source: {0}{1} — Click to switch or manage account", [meta.label, profile?.nickname ? ` (${profile.nickname})` : ''])}
      aria-label={__t("Switching music platforms and account management")}
    >
      <div className="source-hub-avatar-wrap">
        <div className="source-hub-avatar-ring">
          {profile?.avatarUrl ? (
            <img src={profile.avatarUrl} alt={profile.nickname} className="source-hub-avatar" />
          ) : (
            <div className="source-hub-avatar source-hub-avatar-fallback">
              {activeSource === 'local' ? <HardDrive size={15} /> : <Disc3 size={16} />}
            </div>
          )}
        </div>
        <span
          className="source-hub-badge"
          style={{ background: meta.badgeBg, color: meta.badgeColor }}
        >
          {meta.badgeText}
        </span>
      </div>

      <div className="source-hub-pill-meta">
        <span className="source-hub-pill-name">{meta.label}</span>
        <span className={`source-hub-pill-sub ${connected ? 'connected' : ''}`}>
          <i className="source-hub-led" />
          {activeSource === 'local'
            ? localFolders.length > 0
              ? __tTpl("{0} directory", [localFolders.length])
              : __t("Not associated")
            : profile?.nickname || __t("Not logged in")}
        </span>
      </div>

      <span className="source-hub-divider" aria-hidden="true" />
      <ChevronRight size={15} strokeWidth={2.2} className="source-hub-chevron" />
    </button>
  )
}
