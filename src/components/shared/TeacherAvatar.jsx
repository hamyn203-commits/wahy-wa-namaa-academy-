import { useCallback, useState } from 'react';
import {
  ACADEMY_DEFAULT_AVATAR,
  isFallbackTeacherImage,
  teacherPublicImage,
} from '../../lib/teacherMedia';

export default function TeacherAvatar({
  src,
  name = '',
  alt,
  className = '',
  imgClassName = 'h-full w-full object-cover',
  loading = 'lazy',
  fetchPriority,
  size = 'md',
}) {
  const resolvedSrc = teacherPublicImage(src);
  const [failedSrc, setFailedSrc] = useState('');
  const [loadedSrc, setLoadedSrc] = useState('');

  const handleImgRef = useCallback((node) => {
    if (!node || !resolvedSrc) return;
    if (node.complete) {
      if (node.naturalWidth > 0) {
        setLoadedSrc((prev) => (prev === resolvedSrc ? prev : resolvedSrc));
      } else {
        setFailedSrc((prev) => (prev === resolvedSrc ? prev : resolvedSrc));
      }
    }
  }, [resolvedSrc]);

  const isFallback = isFallbackTeacherImage(resolvedSrc) || failedSrc === resolvedSrc;
  const isLoaded = !isFallback && loadedSrc === resolvedSrc;

  const logoPaddingClass = size === 'xl'
    ? 'p-4'
    : size === 'lg'
      ? 'p-3'
      : size === 'sm'
        ? 'p-1.5'
        : 'p-2.5';

  return (
    <div
      className={`relative overflow-hidden select-none bg-gradient-to-br from-[var(--wn-emerald-deep)] via-[var(--wn-emerald-dark)] to-[var(--wn-emerald)] ${className}`}
    >
      {isFallback ? (
        <div
          className={`grid h-full w-full place-items-center ${logoPaddingClass}`}
          title={name || 'أكاديمية وَحْيٌ وَنَمَاء'}
        >
          <img
            src={ACADEMY_DEFAULT_AVATAR}
            alt={alt || name || 'شعار أكاديمية وَحْيٌ وَنَمَاء'}
            loading={loading}
            decoding="async"
            className="h-full w-full object-contain drop-shadow-sm"
          />
        </div>
      ) : (
        <>
          {!isLoaded && (
            <div
              className="absolute inset-0 animate-pulse bg-gradient-to-br from-[var(--wn-emerald-soft)] to-[var(--wn-gold-soft)]"
              aria-hidden="true"
            />
          )}
          <img
            ref={handleImgRef}
            src={resolvedSrc}
            alt={alt || name || 'Teacher'}
            loading={loading}
            decoding="async"
            fetchPriority={fetchPriority}
            onLoad={() => setLoadedSrc(resolvedSrc)}
            onError={() => setFailedSrc(resolvedSrc)}
            className={`${imgClassName} transition-opacity duration-300 ${isLoaded ? 'opacity-100' : 'opacity-0'}`}
          />
        </>
      )}
    </div>
  );
}
