/**
 * Sovereign Wahy Wa Namaa Academy Mark ("وصلة و ن المعمارية المصقولة"):
 *  - Evolution A (default): Sculpted Qalam-Beveled Kufic ligature of «و» (Wahy / Revelation)
 *    forming the golden architectural foundation supporting «ن» (Namaa / Growth) and its
 *    4-point luminous revelation star-nuqta aligned on the shared horizontal axis.
 *  - Evolution B (`seal={true}`): Framed inside the chamfered octagonal Royal Seal crest
 *    for certificates, footers, embossed badges, and institutional seals.
 *
 * Uses CSS design tokens exclusively (zero hardcoded hex literals) so light/dark/gold/mono
 * themes stay razor-sharp from 16px favicon to monumental scale.
 */

const PATH_NOON = 'M30 58 L50 44 V130 H110 V58 L130 44 V138 L118 150 H42 L30 138 Z';
const PATH_STAR_NUQTA = 'M80 65 Q83.8 78.2 97 82 Q83.8 85.8 80 99 Q76.2 85.8 63 82 Q76.2 78.2 80 65 Z';
const PATH_WAW =
  'M162 50 H198 L210 62 V178 L198 190 H42 L26 170 H190 V110 H162 L150 98 V62 Z '
  + 'M174 70 H186 L190 74 V86 L186 90 H174 L170 86 V74 Z';

const PATH_SEAL_OCTAGON =
  'M72 22 H168 L218 72 V168 L168 218 H72 L22 168 V72 Z '
  + 'M76 31 H164 L209 76 V164 L164 209 H76 L31 164 V76 Z';
const PATH_SEAL_TOP_PIN = 'M120 38 L125 43 L120 48 L115 43 Z';
const PATH_SEAL_BOT_PIN = 'M120 192 L125 197 L120 202 L115 197 Z';

export default function WahyNamaaEmblem({
  size = 44,
  className = '',
  glow = false,
  variant = 'default',
  seal = false,
  decorative = false,
  label = 'Wahy Wa Namaa Academy emblem',
}) {
  const isLight = variant === 'light';
  const isGold = variant === 'gold';
  const isMono = variant === 'monochrome' || variant === 'watermark';

  const primaryFill = isMono
    ? 'currentColor'
    : isGold
      ? 'var(--wn-mark-gold-light)'
      : isLight
        ? 'var(--wn-mark-ivory)'
        : 'var(--wn-mark-emerald)';

  const accentFill = isMono
    ? 'currentColor'
    : isGold
      ? 'var(--wn-mark-gold)'
      : isLight
        ? 'var(--wn-mark-gold-light)'
        : 'var(--wn-mark-gold)';

  const markCore = (
    <>
      <path d={PATH_NOON} fill={primaryFill} />
      <path d={PATH_STAR_NUQTA} fill={accentFill} />
      <path d={PATH_WAW} fill={accentFill} fillRule="evenodd" clipRule="evenodd" />
    </>
  );

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 240 240"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`wn-emblem shrink-0 select-none ${className}`}
      data-glow={glow ? 'true' : undefined}
      aria-hidden={decorative ? 'true' : undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label}
    >
      {seal ? (
        <>
          <path d={PATH_SEAL_OCTAGON} fill={accentFill} fillRule="evenodd" clipRule="evenodd" />
          <path d={PATH_SEAL_TOP_PIN} fill={primaryFill} />
          <path d={PATH_SEAL_BOT_PIN} fill={primaryFill} />
          <g transform="translate(120 120) scale(0.64) translate(-120 -118)">
            {markCore}
          </g>
        </>
      ) : (
        markCore
      )}
    </svg>
  );
}
