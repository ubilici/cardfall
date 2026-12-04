import type { Settings } from './store';

/** Zoom used until calibration saves another one. */
export const DEFAULT_ZOOM = 1;
/** Highest zoom offered (digital zoom beyond this only blurs the text). */
export const MAX_ZOOM = 5;

export interface CameraCaps {
  torch: boolean;
  zoom?: { min: number; max: number; step: number };
}

export class Camera {
  stream: MediaStream | null = null;
  track: MediaStreamTrack | null = null;
  caps: CameraCaps = { torch: false };
  torchOn = false;

  constructor(readonly video: HTMLVideoElement) {}

  get width() {
    return this.video.videoWidth;
  }
  get height() {
    return this.video.videoHeight;
  }

  async start(settings: Settings): Promise<void> {
    this.stop();
    const long = Math.round((settings.resolution * 16) / 9);
    const constraints: MediaStreamConstraints = {
      audio: false,
      video: {
        ...(settings.deviceId ? { deviceId: { exact: settings.deviceId } } : { facingMode: { ideal: 'environment' } }),
        width: { ideal: long },
        height: { ideal: settings.resolution },
        frameRate: { ideal: 30 },
        // Native camera frames only: no browser-side crop/scale (keeps OCR pixels real and
        // keeps the picture geometry stable between sessions).
        resizeMode: { ideal: 'none' },
      } as MediaTrackConstraints & { resizeMode: ConstrainDOMString },
    };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (e) {
      if (settings.deviceId) {
        // Saved camera vanished: fall back to any back camera.
        this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
      } else throw e;
    }
    this.track = this.stream.getVideoTracks()[0];
    this.video.srcObject = this.stream;
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play();
    if (!this.video.videoWidth) {
      await new Promise<void>((r) => this.video.addEventListener('loadedmetadata', () => r(), { once: true }));
    }
    this.readCaps();
    // Continuous autofocus where the browser supports it.
    this.apply({ focusMode: 'continuous' }).catch(() => undefined);
  }

  private readCaps() {
    const c = (this.track?.getCapabilities?.() ?? {}) as Record<string, any>;
    this.caps = {
      torch: !!c.torch,
      zoom: c.zoom ? { min: c.zoom.min, max: c.zoom.max, step: c.zoom.step || 0.1 } : undefined,
    };
  }

  private apply(c: Record<string, unknown>) {
    if (!this.track) return Promise.resolve();
    return this.track.applyConstraints({ advanced: [c as MediaTrackConstraintSet] });
  }

  async setTorch(on: boolean) {
    if (!this.caps.torch) return;
    await this.apply({ torch: on });
    this.torchOn = on;
  }

  /** Zoom factor within what the camera allows, on the 0.1 grid of the zoom buttons. */
  clampZoom(z: number): number {
    const c = this.caps.zoom;
    if (!c) return z;
    return Math.min(Math.min(c.max, MAX_ZOOM), Math.max(c.min, Math.round(z * 10) / 10));
  }

  async setZoom(z: number) {
    if (!this.caps.zoom) return;
    await this.apply({ zoom: z });
  }

  get zoom(): number | undefined {
    return (this.track?.getSettings() as Record<string, any> | undefined)?.zoom;
  }

  get label(): string {
    return this.track?.label ?? '';
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.track = null;
  }

  static async listCameras(): Promise<MediaDeviceInfo[]> {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'videoinput');
  }
}

/** Grabs the current video frame into a reusable canvas at full resolution. */
export class FrameGrabber {
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d', { willReadFrequently: true })!;

  grab(video: HTMLVideoElement): HTMLCanvasElement {
    const { videoWidth: w, videoHeight: h } = video;
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    this.ctx.drawImage(video, 0, 0, w, h);
    return this.canvas;
  }

  region(x: number, y: number, w: number, h: number) {
    return { data: this.ctx.getImageData(x, y, w, h).data, w, h, offX: x, offY: y };
  }
}
