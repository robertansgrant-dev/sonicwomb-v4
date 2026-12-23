// Runs the BPM / key / energy analysis off the main thread, so the page stays smooth
import { analyse } from './analysis';

self.onmessage = (e: MessageEvent<{ id: number; samples: Float32Array }>) => {
  (self as unknown as Worker).postMessage({ id: e.data.id, result: analyse(e.data.samples) });
};
