// Entry for the Relative Tracks PC app's copy of the cloud: `npm run build:cloud` bundles this
// (with three.js) into tools/relative-tracks/cloud.js, which sets window.TrackCloud
import { ENERGY_COLOURS, TrackCloud, beatMeter } from './trackCloud';

(window as unknown as Record<string, unknown>).TrackCloud = TrackCloud;
(window as unknown as Record<string, unknown>).CLOUD_ENERGY_COLOURS = ENERGY_COLOURS;
(window as unknown as Record<string, unknown>).cloudBeatMeter = beatMeter;
