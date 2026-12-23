/** Plain RGBA pixel buffer (what ImageData gives you), so the tracer also runs in Node tests. */
export interface RGBAImage {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}
