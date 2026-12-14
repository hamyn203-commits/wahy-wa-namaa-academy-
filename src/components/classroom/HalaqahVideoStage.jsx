import { useState, useMemo } from 'react';
import { useTracks, VideoTrack } from '@livekit/components-react';
import { Track } from 'livekit-client';
import { MicOff, Video as VideoIcon, ChevronUp, ChevronDown, Sparkles, Monitor } from 'lucide-react';
import { useI18n } from '../../i18n';
import { fmtTpl } from './classroomQuranContent';

function isTrackActive(trackRef) {
  const pub = trackRef?.publication;
  return Boolean(pub && pub.track && !pub.isMuted);
}

function ParticipantVideoCard({
  participant,
  cameraTrack,
  roleTag = '',
  participantFallback = 'Participant',
  isSpotlight = false,
  compact = false,
}) {
  const displayName = String(participant?.name || participant?.identity || participantFallback).trim();
  const initial = displayName.charAt(0) || participantFallback.charAt(0) || 'P';
  const hasLiveVideo = isTrackActive(cameraTrack);
  const micMuted = !participant?.isMicrophoneEnabled;
  const speaking = Boolean(participant?.isSpeaking);

  return (
    <div
      className={`halaqah-video-tile ${isSpotlight ? 'is-spotlight' : ''} ${
        speaking ? 'is-speaking' : ''
      } ${compact ? 'is-compact' : ''}`}
    >
      {hasLiveVideo ? (
        <VideoTrack trackRef={cameraTrack} className="halaqah-video-element" />
      ) : (
        <div className="halaqah-video-placeholder">
          <div className="halaqah-avatar-circle">
            <span>{initial}</span>
          </div>
        </div>
      )}

      {roleTag && (
        <span className="halaqah-role-pill">
          <Sparkles size={11} aria-hidden="true" />
          <span>{roleTag}</span>
        </span>
      )}

      <div className="halaqah-name-bar">
        <span className="truncate">{displayName}</span>
        {micMuted && <MicOff size={13} className="halaqah-muted-icon shrink-0" aria-hidden="true" />}
      </div>
    </div>
  );
}

/**
 * Organized video stage for live Quran circles — localized across all 9 locales.
 */
export default function HalaqahVideoStage({
  participants = [],
  activeReciterId = '',
  isTrainingRoom = false,
  variant = 'sidebar', // 'mobile-strip' | 'sidebar' | 'full'
  dir,
}) {
  const { t, isRTL } = useI18n();
  const v = t.live?.videoStage || {};
  const tr = t.live?.trainingRoom || {};
  const resolvedDir = dir || (isRTL ? 'rtl' : 'ltr');
  const teacherTag = v.teacherRole || t.live?.room?.roleTeacher || 'Tutor';
  const reciterNowTag = v.reciterNowRole || 'Reciting now';
  const studentTag = isTrainingRoom
    ? (tr.traineeTag || v.participantRole || 'Trainee')
    : (v.studentRole || t.live?.room?.roleStudent || 'Student');
  const participantTag = isTrainingRoom
    ? (tr.traineeTag || v.participantRole || 'Trainee')
    : (v.participantRole || t.live?.circle?.participantFallback || 'Participant');

  const [collapsedMobile, setCollapsedMobile] = useState(false);

  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: false },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false }
  );

  const { cameraByIdentity, screenShareTrack } = useMemo(() => {
    const camMap = new Map();
    let screenRef = null;
    for (const tr of tracks) {
      const id = tr?.participant?.identity;
      if (!id) continue;
      if (tr.source === Track.Source.ScreenShare && isTrackActive(tr)) {
        screenRef = tr;
      } else if (tr.source === Track.Source.Camera) {
        camMap.set(id, tr);
      }
    }
    return { cameraByIdentity: camMap, screenShareTrack: screenRef };
  }, [tracks]);

  const visibleParticipants = useMemo(() => {
    return participants.filter((p) => {
      const id = String(p?.identity || '');
      return id && !id.startsWith('guardian:') && !id.startsWith('supervisor:');
    });
  }, [participants]);

  const { hostParticipant, reciterParticipant, otherParticipants } = useMemo(() => {
    let host = null;
    let reciter = null;
    const others = [];
    const cleanReciter = String(activeReciterId || '').replace(/^student:/, '');

    for (const p of visibleParticipants) {
      const id = String(p.identity || '');
      if (!host && (id.startsWith('teacher:') || id.startsWith('admin:'))) {
        host = p;
        continue;
      }
      const matchesReciter = id.startsWith('family:')
        ? id.slice('family:'.length).split('+').map((s) => s.trim()).includes(cleanReciter)
        : id.replace(/^student:/, '') === cleanReciter;
      if (!reciter && cleanReciter && matchesReciter) {
        reciter = p;
        continue;
      }
      others.push(p);
    }

    if (!reciter && others.length === 1) {
      reciter = others.shift() || null;
    }

    return { hostParticipant: host, reciterParticipant: reciter, otherParticipants: others };
  }, [visibleParticipants, activeReciterId]);

  const featuredList = useMemo(() => {
    const items = [];
    if (hostParticipant) {
      items.push({ participant: hostParticipant, roleTag: teacherTag, isSpotlight: true });
    }
    if (reciterParticipant) {
      items.push({
        participant: reciterParticipant,
        roleTag: activeReciterId ? reciterNowTag : studentTag,
        isSpotlight: Boolean(activeReciterId),
      });
    }
    if (items.length === 0 && otherParticipants[0]) {
      items.push({ participant: otherParticipants[0], roleTag: participantTag, isSpotlight: false });
    }
    return items;
  }, [hostParticipant, reciterParticipant, otherParticipants, activeReciterId, teacherTag, reciterNowTag, studentTag, participantTag]);

  if (visibleParticipants.length === 0 && !screenShareTrack) {
    return null;
  }

  // 1. Collapsible mobile video strip
  if (variant === 'mobile-strip') {
    return (
      <div className="halaqah-mobile-video-strip" dir={resolvedDir}>
        <div className="halaqah-mobile-strip-bar">
          <div className="flex items-center gap-1.5 min-w-0 text-xs font-bold">
            <VideoIcon size={14} className="text-[var(--wn-gold)] shrink-0" aria-hidden="true" />
            <span className="truncate">
              {screenShareTrack
                ? (v.screenShareActive || 'Tutor screen share active')
                : fmtTpl(v.liveVideoCount || 'Live video ({count})', { count: visibleParticipants.length })}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setCollapsedMobile((prev) => !prev)}
            className="halaqah-strip-toggle-btn"
            aria-expanded={!collapsedMobile}
          >
            <span>{collapsedMobile ? (v.showVideo || 'Show video') : (v.collapseVideo || 'Hide video')}</span>
            {collapsedMobile ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronUp size={14} aria-hidden="true" />}
          </button>
        </div>

        {!collapsedMobile && (
          <div className="halaqah-mobile-tiles-row">
            {screenShareTrack && (
              <div className="halaqah-screen-tile">
                <VideoTrack trackRef={screenShareTrack} className="halaqah-video-element object-contain" />
                <span className="halaqah-role-pill">
                  <Monitor size={11} aria-hidden="true" />
                  <span>{v.teacherScreen || 'Tutor screen'}</span>
                </span>
              </div>
            )}
            {featuredList.map(({ participant, roleTag, isSpotlight }) => (
              <ParticipantVideoCard
                key={participant.identity}
                participant={participant}
                cameraTrack={cameraByIdentity.get(participant.identity)}
                roleTag={roleTag}
                participantFallback={participantTag}
                isSpotlight={isSpotlight}
                compact
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  // 2. Full video grid stage
  if (variant === 'full') {
    const allOrdered = [
      ...(hostParticipant ? [{ participant: hostParticipant, roleTag: teacherTag, isSpotlight: true }] : []),
      ...(reciterParticipant
        ? [{ participant: reciterParticipant, roleTag: activeReciterId ? reciterNowTag : studentTag, isSpotlight: Boolean(activeReciterId) }]
        : []),
      ...otherParticipants.map((p) => ({ participant: p, roleTag: '', isSpotlight: false })),
    ];

    return (
      <div className="halaqah-full-video-stage" dir={resolvedDir}>
        {screenShareTrack && (
          <div className="halaqah-full-screenshare">
            <VideoTrack trackRef={screenShareTrack} className="w-full h-full object-contain" />
          </div>
        )}
        <div
          className={`halaqah-full-grid ${
            allOrdered.length === 1
              ? 'cols-1'
              : allOrdered.length === 2
                ? 'cols-2'
                : 'cols-multi'
          }`}
        >
          {allOrdered.map(({ participant, roleTag, isSpotlight }) => (
            <ParticipantVideoCard
              key={participant.identity}
              participant={participant}
              cameraTrack={cameraByIdentity.get(participant.identity)}
              roleTag={roleTag}
              participantFallback={participantTag}
              isSpotlight={isSpotlight}
            />
          ))}
        </div>
      </div>
    );
  }

  // 3. Floating desktop / laptop sidebar stage
  return (
    <div className="halaqah-sidebar-video" dir={resolvedDir}>
      {screenShareTrack && (
        <div className="halaqah-sidebar-screenshare">
          <VideoTrack trackRef={screenShareTrack} className="w-full h-full object-contain" />
        </div>
      )}
      <div className={`halaqah-sidebar-grid ${featuredList.length > 1 ? 'two-up' : 'one-up'}`}>
        {featuredList.map(({ participant, roleTag, isSpotlight }) => (
          <ParticipantVideoCard
            key={participant.identity}
            participant={participant}
            cameraTrack={cameraByIdentity.get(participant.identity)}
            roleTag={roleTag}
            participantFallback={participantTag}
            isSpotlight={isSpotlight}
            compact
          />
        ))}
      </div>
      {otherParticipants.length > 0 && (
        <div className="halaqah-listeners-pill-row" aria-label={v.listenersAria || 'Attentive listeners'}>
          {otherParticipants.slice(0, 8).map((p) => {
            const pName = String(p.name || p.identity || studentTag).trim();
            return (
              <span key={p.identity} className="halaqah-listener-chip" title={pName}>
                <span className="halaqah-listener-dot" />
                <span className="truncate max-w-20">{pName}</span>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
