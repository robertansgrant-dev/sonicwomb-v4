// Reads quality info from the header of an MP3 or FLAC file (no external tools).
// Returns { sample_rate, bitrate (kbps, average for VBR/FLAC), vbr (0/1), channels, bit_depth, duration } or null.
const fs = require('fs');

const HEADER_BYTES = 512 * 1024;
const MP3_BITRATES = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], // MPEG-1 Layer III
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], // MPEG-2/2.5 Layer III
};
const MP3_SAMPLE_RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
const MP3_MODES = ['Stereo', 'Joint stereo', 'Dual mono', 'Mono'];

function readMp3(buf, fileSize) {
  let i = 0;
  if (buf.toString('latin1', 0, 3) === 'ID3') {
    i = 10 + ((buf[6] << 21) | (buf[7] << 14) | (buf[8] << 7) | buf[9]);
  }
  for (; i < buf.length - 64; i++) {
    if (buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) continue;
    const ver = (buf[i + 1] >> 3) & 3;
    const layer = (buf[i + 1] >> 1) & 3;
    const bri = buf[i + 2] >> 4;
    const sri = (buf[i + 2] >> 2) & 3;
    const mode = buf[i + 3] >> 6;
    if (ver === 1 || layer !== 1 || bri === 0 || bri === 15 || sri === 3) continue;

    const mpeg1 = ver === 3;
    const sampleRate = MP3_SAMPLE_RATES[ver][sri];
    const headerKbps = MP3_BITRATES[mpeg1 ? 1 : 2][bri];
    const samplesPerFrame = mpeg1 ? 1152 : 576;
    const sideInfo = mpeg1 ? (mode === 3 ? 17 : 32) : (mode === 3 ? 9 : 17);

    // Xing/Info (LAME) or VBRI (Fraunhofer) header gives the frame count
    let frames = null;
    let vbr = false;
    const x = i + 4 + sideInfo;
    const tag = buf.toString('latin1', x, x + 4);
    if (tag === 'Xing' || tag === 'Info') {
      vbr = tag === 'Xing';
      if (buf.readUInt32BE(x + 4) & 1) frames = buf.readUInt32BE(x + 8);
    } else if (buf.toString('latin1', i + 36, i + 40) === 'VBRI') {
      vbr = true;
      frames = buf.readUInt32BE(i + 36 + 14);
    }

    const audioBytes = fileSize - i;
    const duration = frames ? (frames * samplesPerFrame) / sampleRate : (audioBytes * 8) / (headerKbps * 1000);
    const bitrate = vbr && duration ? Math.round((audioBytes * 8) / duration / 1000) : headerKbps;

    return {
      sample_rate: sampleRate,
      bitrate,
      vbr: vbr ? 1 : 0,
      channels: MP3_MODES[mode],
      bit_depth: null,
      duration: Math.round(duration),
    };
  }
  return null;
}

function readFlac(buf, fileSize) {
  if (buf.toString('latin1', 0, 4) !== 'fLaC') return null;
  // STREAMINFO is always the first metadata block; its data starts at byte 8
  const s = 8;
  const sampleRate = (buf[s + 10] << 12) | (buf[s + 11] << 4) | (buf[s + 12] >> 4);
  const channels = ((buf[s + 12] >> 1) & 7) + 1;
  const bitDepth = (((buf[s + 12] & 1) << 4) | (buf[s + 13] >> 4)) + 1;
  const totalSamples = (buf[s + 13] & 0x0f) * 2 ** 32 + buf.readUInt32BE(s + 14);
  const duration = sampleRate && totalSamples ? totalSamples / sampleRate : null;
  return {
    sample_rate: sampleRate,
    bitrate: duration ? Math.round((fileSize * 8) / duration / 1000) : null,
    vbr: 1,
    channels: channels === 1 ? 'Mono' : channels === 2 ? 'Stereo' : `${channels} channels`,
    bit_depth: bitDepth,
    duration: duration ? Math.round(duration) : null,
  };
}

function readAudioInfo(filePath) {
  try {
    const fileSize = fs.statSync(filePath).size;
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(Math.min(HEADER_BYTES, fileSize));
    fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    return readFlac(buf, fileSize) ?? readMp3(buf, fileSize);
  } catch (err) {
    console.error(`Could not read audio info for ${filePath}:`, err.message);
    return null;
  }
}

module.exports = { readAudioInfo };
