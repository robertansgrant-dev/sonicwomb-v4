export function drawWaveform(
  canvas: HTMLCanvasElement,
  analyser: AnalyserNode,
  playing: boolean,
  startX = 0,
  midY?: number
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { width, height } = canvas;
  const mid = midY ?? height / 2;
  const bufferLength = analyser.fftSize;
  const dataArray = new Uint8Array(bufferLength);

  if (playing) {
    analyser.getByteTimeDomainData(dataArray);
  } else {
    // Idle gentle sine wave centred at 128
    const t = Date.now() * 0.001;
    for (let i = 0; i < bufferLength; i++) {
      dataArray[i] = Math.floor(128 + Math.sin(i * 0.04 + t) * 28);
    }
  }

  ctx.clearRect(0, 0, width, height);

  const sliceWidth = (width - startX) / (bufferLength - 1);

  // Cyan-to-magenta gradient stroke
  const gradient = ctx.createLinearGradient(0, 0, width, 0);
  gradient.addColorStop(0, 'hsla(180, 100%, 60%, 0.9)');   // cyan
  gradient.addColorStop(0.5, 'hsla(270, 100%, 65%, 0.9)'); // violet
  gradient.addColorStop(1, 'hsla(300, 100%, 60%, 0.9)');   // magenta

  // Glow pass (wider, semi-transparent)
  ctx.save();
  ctx.shadowBlur = 8;
  ctx.shadowColor = 'hsla(240, 100%, 70%, 0.6)';
  ctx.strokeStyle = gradient;
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  ctx.beginPath();
  for (let i = 0; i < bufferLength; i++) {
    const v = (dataArray[i] - 128) / 128; // -1 to +1
    const y = mid + v * (height / 2) * 2.4;
    const x = startX + i * sliceWidth;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

export function formatTime(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) return '0:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
