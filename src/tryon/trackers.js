import { FaceLandmarker, FilesetResolver, HandLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';

/*
 * MediaPipe landmark models (free, Apache-2.0), loaded on demand.
 * The WASM runtime is copied from node_modules into /mediapipe at build time
 * (see scripts/copy-mediapipe.mjs) so it always matches the JS package.
 */
const WASM_BASE = `${import.meta.env.BASE_URL}mediapipe`;

const MODELS = {
  face: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  hand: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  pose: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
};

const CLASSES = { face: FaceLandmarker, hand: HandLandmarker, pose: PoseLandmarker };

const EXTRA = {
  // The transformation matrix is the head's full 3D pose (see FaceAnchor).
  face: { numFaces: 1, minFaceDetectionConfidence: 0.5, minTrackingConfidence: 0.5, outputFacialTransformationMatrixes: true },
  // Two, so the piece can stay on the hand being shown: on a portrait phone
  // the camera sees well past the screen's edges (see HandAnchor._pick).
  hand: { numHands: 2, minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5 },
  pose: { numPoses: 1, minPoseDetectionConfidence: 0.5, minTrackingConfidence: 0.5 },
};

export const TRACKER_FOR = { ring: 'hand', bangle: 'hand', earring: 'face', necklace: 'pose' };

class Tracker {
  constructor(landmarker) {
    this.lm = landmarker;
    this.mode = 'VIDEO';
    this.lastTs = 0;
  }
  async setMode(mode) {
    if (this.mode === mode) return;
    await this.lm.setOptions({ runningMode: mode });
    this.mode = mode;
  }
  detectVideo(video, ts) {
    // Timestamps must strictly increase.
    const t = Math.max(ts, this.lastTs + 1);
    this.lastTs = t;
    return this.lm.detectForVideo(video, t);
  }
  detectImage(image) {
    return this.lm.detect(image);
  }
}

let filesetPromise = null;
const instances = {};

async function create(kind) {
  filesetPromise ??= FilesetResolver.forVisionTasks(WASM_BASE);
  const fileset = await filesetPromise;
  const Cls = CLASSES[kind];
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: MODELS[kind], delegate },
    runningMode: 'VIDEO',
    ...EXTRA[kind],
  });
  let lm;
  try {
    lm = await Cls.createFromOptions(fileset, options('GPU'));
  } catch (err) {
    console.warn(`[try-on] GPU delegate unavailable for ${kind}, using CPU`, err);
    lm = await Cls.createFromOptions(fileset, options('CPU'));
  }
  return new Tracker(lm);
}

/** Returns a cached tracker for 'face' | 'hand' | 'pose'. */
export function loadTracker(kind) {
  instances[kind] ??= create(kind).catch((err) => {
    delete instances[kind];
    throw err;
  });
  return instances[kind];
}
