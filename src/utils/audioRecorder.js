const RECORDER_MIME_CANDIDATES = Object.freeze([
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
]);

export function pickPreferredRecorderMime() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  return RECORDER_MIME_CANDIDATES.find((candidate) => MediaRecorder.isTypeSupported(candidate)) || '';
}

export function resolveAudioFileMetadata(blob) {
  const rawType = String(blob?.type || 'audio/webm')
    .split(';', 1)[0]
    .trim()
    .toLowerCase() || 'audio/webm';

  if (rawType.includes('mp4') || rawType.includes('m4a')) {
    return {
      mime: rawType === 'audio/x-m4a' ? 'audio/x-m4a' : 'audio/mp4',
      ext: 'm4a',
    };
  }
  if (rawType.includes('aac')) {
    return { mime: 'audio/aac', ext: 'aac' };
  }
  if (rawType.includes('ogg')) {
    return { mime: 'audio/ogg', ext: 'ogg' };
  }
  if (rawType.includes('wav')) {
    return { mime: 'audio/wav', ext: 'wav' };
  }
  if (rawType.includes('mpeg') || rawType.includes('mp3')) {
    return { mime: 'audio/mpeg', ext: 'mp3' };
  }
  return { mime: 'audio/webm', ext: 'webm' };
}
