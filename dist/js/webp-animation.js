const WEBP_MIME = 'image/webp';

function readFourCC(bytes, offset) {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

function readU24(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function readU32(bytes, offset) {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

function ascii(text) {
  return Uint8Array.from([...text].map((char) => char.charCodeAt(0)));
}

function u24(value) {
  return Uint8Array.of(value & 255, (value >>> 8) & 255, (value >>> 16) & 255);
}

function u32(value) {
  return Uint8Array.of(value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255);
}

function concat(parts) {
  const output = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  parts.forEach((part) => { output.set(part, offset); offset += part.length; });
  return output;
}

function riffChunk(type, payload) {
  return concat([ascii(type), u32(payload.length), payload, ...(payload.length & 1 ? [Uint8Array.of(0)] : [])]);
}

function asBytes(input) {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

export function isAnimatedWebP(input) {
  const bytes = asBytes(input);
  if (bytes.length < 20 || readFourCC(bytes, 0) !== 'RIFF' || readFourCC(bytes, 8) !== 'WEBP') return false;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const type = readFourCC(bytes, offset);
    const size = readU32(bytes, offset + 4);
    if (offset + 8 + size > bytes.length) return false;
    if (type === 'ANIM' || type === 'ANMF') return true;
    if (type === 'VP8X' && size >= 1 && (bytes[offset + 8] & 0x02)) return true;
    offset += 8 + size + (size & 1);
  }
  return false;
}

export function parseAnimatedWebP(input) {
  const bytes = asBytes(input);
  if (!isAnimatedWebP(bytes)) throw new Error('Animated WebP 파일이 아닙니다.');
  let canvasWidth = 0;
  let canvasHeight = 0;
  let background = { r: 0, g: 0, b: 0, a: 0 };
  const frames = [];

  for (let offset = 12; offset + 8 <= bytes.length;) {
    const type = readFourCC(bytes, offset);
    const size = readU32(bytes, offset + 4);
    const payloadStart = offset + 8;
    const payloadEnd = payloadStart + size;
    if (payloadEnd > bytes.length) throw new Error('Animated WebP 청크가 손상되었습니다.');
    if (type === 'VP8X' && size >= 10) {
      canvasWidth = readU24(bytes, payloadStart + 4) + 1;
      canvasHeight = readU24(bytes, payloadStart + 7) + 1;
    } else if (type === 'ANIM' && size >= 6) {
      background = {
        b: bytes[payloadStart],
        g: bytes[payloadStart + 1],
        r: bytes[payloadStart + 2],
        a: bytes[payloadStart + 3]
      };
    } else if (type === 'ANMF') {
      if (size < 16) throw new Error('Animated WebP 프레임 정보가 손상되었습니다.');
      const flags = bytes[payloadStart + 15];
      const frame = {
        x: readU24(bytes, payloadStart) * 2,
        y: readU24(bytes, payloadStart + 3) * 2,
        width: readU24(bytes, payloadStart + 6) + 1,
        height: readU24(bytes, payloadStart + 9) + 1,
        delay: readU24(bytes, payloadStart + 12),
        disposeToBackground: Boolean(flags & 0x01),
        noBlend: Boolean(flags & 0x02),
        chunks: bytes.slice(payloadStart + 16, payloadEnd)
      };
      frames.push(frame);
    }
    offset += 8 + size + (size & 1);
  }

  if (!canvasWidth || !canvasHeight || frames.length < 2) throw new Error('Animated WebP의 캔버스 또는 프레임 정보를 찾지 못했습니다.');
  for (const frame of frames) {
    if (frame.x + frame.width > canvasWidth || frame.y + frame.height > canvasHeight) throw new Error('캔버스를 벗어난 프레임이 있어 분리할 수 없습니다.');
  }
  return { width: canvasWidth, height: canvasHeight, background, frames };
}

function staticFrameWebP(frame) {
  const hasAlpha = (() => {
    for (let offset = 0; offset + 8 <= frame.chunks.length;) {
      const type = readFourCC(frame.chunks, offset);
      const size = readU32(frame.chunks, offset + 4);
      if (type === 'ALPH' || type === 'VP8L') return true;
      offset += 8 + size + (size & 1);
    }
    return false;
  })();
  const vp8x = concat([Uint8Array.of(hasAlpha ? 0x10 : 0, 0, 0, 0), u24(frame.width - 1), u24(frame.height - 1)]);
  const body = concat([riffChunk('VP8X', vp8x), frame.chunks]);
  return concat([ascii('RIFF'), u32(body.length + 4), ascii('WEBP'), body]);
}

function resetRect(context, background, x, y, width, height) {
  context.clearRect(x, y, width, height);
  if (!background.a) return;
  context.fillStyle = `rgba(${background.r}, ${background.g}, ${background.b}, ${background.a / 255})`;
  context.fillRect(x, y, width, height);
}

function canvasToBlob(canvas, type = 'image/png') {
  if (typeof canvas.convertToBlob === 'function') return canvas.convertToBlob({ type });
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('PNG 프레임을 만들지 못했습니다.')), type));
}

export async function extractAnimatedWebPFrames(file, { onProgress = () => {} } = {}) {
  if (typeof createImageBitmap !== 'function') throw new Error('이 브라우저에서는 Animated WebP 프레임 분리를 지원하지 않습니다. 최신 Chrome 또는 Edge에서 열어 주세요.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const animation = parseAnimatedWebP(bytes);
  const canvas = typeof OffscreenCanvas === 'function'
    ? new OffscreenCanvas(animation.width, animation.height)
    : Object.assign(document.createElement('canvas'), { width: animation.width, height: animation.height });
  const context = canvas.getContext('2d');
  if (!context) throw new Error('프레임 합성 캔버스를 만들지 못했습니다.');
  resetRect(context, animation.background, 0, 0, animation.width, animation.height);
  const output = [];
  let previous = null;
  const stem = file.name.replace(/\.webp$/i, '') || 'animation';
  const digits = Math.max(3, String(animation.frames.length).length);

  try {
    for (let index = 0; index < animation.frames.length; index += 1) {
      const frame = animation.frames[index];
      if (previous?.disposeToBackground) resetRect(context, animation.background, previous.x, previous.y, previous.width, previous.height);
      if (frame.noBlend) context.clearRect(frame.x, frame.y, frame.width, frame.height);
      const bitmap = await createImageBitmap(new Blob([staticFrameWebP(frame)], { type: WEBP_MIME }));
      context.drawImage(bitmap, frame.x, frame.y, frame.width, frame.height);
      bitmap.close?.();
      const blob = await canvasToBlob(canvas);
      const name = `${stem}_frame_${String(index + 1).padStart(digits, '0')}.png`;
      const pngFile = new File([blob], name, { type: 'image/png' });
      const fullBitmap = await createImageBitmap(pngFile);
      output.push({
        file: pngFile,
        bitmap: fullBitmap,
        objectUrl: URL.createObjectURL(pngFile),
        name,
        width: animation.width,
        height: animation.height,
        delay: frame.delay,
        draftDelay: String(frame.delay),
        error: '',
        pngBlob: blob
      });
      previous = frame;
      onProgress(index + 1, animation.frames.length);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return output;
  } catch (error) {
    output.forEach((frame) => { URL.revokeObjectURL(frame.objectUrl); frame.bitmap.close?.(); });
    throw error;
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 255] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

export function frameZipName(frame, index, total) {
  const digits = Math.max(3, String(total).length);
  const stem = frame.name.replace(/\.[^.]+$/, '').replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').slice(0, 100) || 'frame';
  return `${String(index + 1).padStart(digits, '0')}_${stem}.png`;
}

export async function createStoredZip(entries, onProgress = () => {}) {
  const locals = [];
  const central = [];
  const encoder = new TextEncoder();
  let offset = 0;
  let centralSize = 0;
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const data = new Uint8Array(await entry.blob.arrayBuffer());
    const name = encoder.encode(entry.name);
    const checksum = crc32(data);
    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x800, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);
    const header = new Uint8Array(46 + name.length);
    const headerView = new DataView(header.buffer);
    headerView.setUint32(0, 0x02014b50, true);
    headerView.setUint16(4, 20, true);
    headerView.setUint16(6, 20, true);
    headerView.setUint16(8, 0x800, true);
    headerView.setUint32(16, checksum, true);
    headerView.setUint32(20, data.length, true);
    headerView.setUint32(24, data.length, true);
    headerView.setUint16(28, name.length, true);
    headerView.setUint32(42, offset, true);
    header.set(name, 46);
    locals.push(local, data);
    central.push(header);
    offset += local.length + data.length;
    centralSize += header.length;
    onProgress(index + 1, entries.length);
  }
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  return new Blob([...locals, ...central, end], { type: 'application/zip' });
}
