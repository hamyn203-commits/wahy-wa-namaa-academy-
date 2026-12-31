import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSafeImageFilename,
  extractImagesFromClipboardEvent,
  formatShortBytes,
  normalizeClipboardImageFile,
} from '../src/lib/clipboardImage.js';

describe('clipboardImage helper for Admin direct image paste', () => {
  it('generates unique extension-matched filenames for generic clipboard image names', () => {
    const a = buildSafeImageFilename('image.png', 'image/png', 'ijazah');
    const b = buildSafeImageFilename('', 'image/jpeg', 'id-front');
    assert.match(a, /^ijazah-\d+-[a-z0-9]+\.png$/);
    assert.match(b, /^id-front-\d+-[a-z0-9]+\.jpg$/);
    assert.notEqual(a, b);
  });

  it('preserves meaningful human filenames while adding a collision suffix', () => {
    const name = buildSafeImageFilename('شهادة إجازة حفص.png', 'image/png', 'ijazah');
    assert.ok(name.endsWith('.png'));
    assert.ok(name.includes('شهادة'));
  });

  it('normalizes pasted PNG and JPEG blobs into policy-compliant File objects', async () => {
    const pngBlob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });
    const file = await normalizeClipboardImageFile(pngBlob, { allowWebp: false, prefix: 'ijazah' });
    assert.ok(file);
    assert.equal(file.type, 'image/png');
    assert.match(file.name, /^ijazah-.*\.png$/);

    const jpgBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
    const jpgFile = await normalizeClipboardImageFile(jpgBlob, { allowWebp: false, prefix: 'id-card' });
    assert.ok(jpgFile);
    assert.equal(jpgFile.type, 'image/jpeg');
    assert.match(jpgFile.name, /^id-card-.*\.jpg$/);
  });

  it('ignores non-image blobs and enforces allowWebp policy in headless env', async () => {
    const textBlob = new Blob(['hello'], { type: 'text/plain' });
    assert.equal(await normalizeClipboardImageFile(textBlob), null);

    const webpBlob = new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46])], { type: 'image/webp' });
    const allowed = await normalizeClipboardImageFile(webpBlob, { allowWebp: true, prefix: 'avatar' });
    assert.ok(allowed);
    assert.equal(allowed.type, 'image/webp');
    assert.ok(allowed.name.endsWith('.webp'));
  });

  it('extracts images cleanly from synthetic Ctrl+V clipboardData.items', async () => {
    const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'image.png', { type: 'image/png' });
    const fakeEvent = {
      clipboardData: {
        items: [
          { kind: 'string', type: 'text/plain', getAsFile: () => null },
          { kind: 'file', type: 'image/png', getAsFile: () => pngFile },
        ],
      },
    };
    const extracted = await extractImagesFromClipboardEvent(fakeEvent, { allowWebp: false, prefix: 'ijazah' });
    assert.equal(extracted.length, 1);
    assert.equal(extracted[0].type, 'image/png');
    assert.match(extracted[0].name, /^ijazah-.*\.png$/);
  });

  it('formats byte sizes cleanly', () => {
    assert.equal(formatShortBytes(512), '512 B');
    assert.equal(formatShortBytes(25600), '25 KB');
    assert.equal(formatShortBytes(2.5 * 1024 * 1024), '2.5 MB');
  });
});
