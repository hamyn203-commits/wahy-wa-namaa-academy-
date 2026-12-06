import React from 'react';

/**
 * Evolved Wahy Wa Namaa Academy emblem ("الشجرة الطيبة والمحراب"):
 *  - Layered open Quran (نتعلّم القرآن)
 *  - Double pointed Andalusian mihrab arch (نحفظه)
 *  - Twin lower emerald leaves + rising golden crown shoots & 8-point revelation star (وننمو به)
 * Pure vector SVG so it stays razor-sharp from 16px favicon to billboard scale.
 */
export default function WahyNamaaEmblem({
  size = 44,
  className = '',
  glow = false,
  variant = 'default',
  decorative = false,
  label = 'Wahy Wa Namaa Academy emblem',
}) {
  const id = React.useId().replace(/:/g, '');
  const archGrad = `wnArch${id}`;
  const leafGrad = `wnLeaf${id}`;
  const starGrad = `wnStar${id}`;
  const bookGrad = `wnBook${id}`;

  const light = variant === 'light';
  const mono = variant === 'monochrome' || variant === 'watermark';

  const trim = mono ? 'currentColor' : '#D4AF6B';
  const archStroke = mono ? 'currentColor' : `url(#${archGrad})`;
  const leafFill = mono ? 'currentColor' : `url(#${leafGrad})`;
  const starFill = mono ? 'currentColor' : `url(#${starGrad})`;
  const bookFill = mono ? 'currentColor' : `url(#${bookGrad})`;
  const spineStroke = mono ? 'currentColor' : light ? '#073528' : '#FAF9F4';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 160 160"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 select-none ${className}`}
      style={{ filter: glow ? 'drop-shadow(0 8px 18px rgba(15,107,79,.18))' : undefined }}
      aria-hidden={decorative ? 'true' : undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label}
    >
      <defs>
        <linearGradient id={archGrad} x1="25" y1="12" x2="135" y2="136" gradientUnits="userSpaceOnUse">
          <stop stopColor={light ? '#F5DB8F' : '#127D5C'} />
          <stop offset="1" stopColor={light ? '#B8862E' : '#063124'} />
        </linearGradient>
        <linearGradient id={leafGrad} x1="48" y1="48" x2="112" y2="110" gradientUnits="userSpaceOnUse">
          <stop stopColor={light ? '#79F0D8' : '#53C2B2'} />
          <stop offset="1" stopColor={light ? '#26967E' : '#0E6B50'} />
        </linearGradient>
        <linearGradient id={starGrad} x1="66" y1="22" x2="94" y2="54" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFF4C8" />
          <stop offset="1" stopColor="#B8862E" />
        </linearGradient>
        <linearGradient id={bookGrad} x1="16" y1="98" x2="144" y2="146" gradientUnits="userSpaceOnUse">
          <stop stopColor={light ? '#FFFFFF' : '#0E6B50'} />
          <stop offset="1" stopColor={light ? '#E8DFC8' : '#063124'} />
        </linearGradient>
      </defs>

      {/* Pointed Andalusian mihrab arch — sanctuary & memorization (نحفظه) */}
      <path
        d="M30 98V70C30 47 45 31 80 12C115 31 130 47 130 70V98"
        stroke={archStroke}
        strokeWidth="8.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {!mono && (
        <path
          d="M39 95V72C39 53 51 40 80 23C109 40 121 53 121 72V95"
          stroke={trim}
          strokeOpacity="0.74"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      )}

      {/* 8-point star of revelation & light rays (وَحْيٌ) */}
      <g fill={starFill}>
        <path d="M80 28L83.4 36.2L91.6 39.6L83.4 43L80 51.2L76.6 43L68.4 39.6L76.6 36.2L80 28Z" />
        <path
          d="M80 32.5L82.2 37.4L87.1 39.6L82.2 41.8L80 46.7L77.8 41.8L72.9 39.6L77.8 37.4L80 32.5Z"
          transform="rotate(45 80 39.6)"
          opacity="0.8"
        />
      </g>
      {!mono && (
        <path
          d="M80 55V61M67 48L62 52M93 48L98 52"
          stroke={trim}
          strokeWidth="2"
          strokeLinecap="round"
          opacity="0.65"
        />
      )}

      {/* Living stem & layered upward leaves — growth (وننمو به) */}
      <path d="M80 116V62" stroke={archStroke} strokeWidth="4.8" strokeLinecap="round" />
      <path d="M78 96C58 94 46 82 44 65C63 66 75 77 78 96Z" fill={leafFill} />
      <path d="M82 101C102 99 114 87 116 70C97 71 85 82 82 101Z" fill={leafFill} />
      <path d="M79 79C69 75 64 66 66 55C75 59 80 68 79 79Z" fill={starFill} opacity="0.92" />
      <path d="M81 79C91 75 96 66 94 55C85 59 80 68 81 79Z" fill={starFill} opacity="0.92" />

      {/* Layered open Quran — learning & recitation (نتعلّم القرآن) */}
      {!mono && (
        <path
          d="M22 102C43 99 61 105 80 119C99 105 117 99 138 102V114C117 112 99 118 80 132C61 118 43 112 22 114V102Z"
          fill={trim}
          opacity="0.88"
        />
      )}
      <path
        d="M16 109C39 106 59 113 80 128C101 113 121 106 144 109V127C121 125 101 132 80 148C59 132 39 125 16 127V109Z"
        fill={bookFill}
      />
      <path d="M80 128V146" stroke={spineStroke} strokeWidth="3.2" strokeLinecap="round" />
      {!mono && (
        <>
          <path d="M27 117C44 116 59 121 74 131" stroke={trim} strokeWidth="2" strokeLinecap="round" opacity="0.85" />
          <path d="M133 117C116 116 101 121 86 131" stroke={trim} strokeWidth="2" strokeLinecap="round" opacity="0.85" />
        </>
      )}
    </svg>
  );
}
