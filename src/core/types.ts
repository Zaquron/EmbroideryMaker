// Shared data model. All geometry is in millimetres, y axis pointing DOWN (screen convention).

export interface Pt {
  x: number;
  y: number;
}

/** A polyline. For fills every path is treated as a closed ring. */
export interface Path {
  pts: Pt[];
  closed: boolean;
}

export type FillRule = 'evenodd' | 'nonzero';

export type StitchType = 'fill' | 'satin' | 'run';

export interface Params {
  /** Fill: distance between rows (mm). Satin: distance between needle drops along the path (mm). */
  density: number;
  /** Fill row angle in degrees. */
  angle: number;
  /** Fill / running stitch length (mm). */
  stitchLength: number;
  /** Underlay: fill -> perpendicular tatami, satin -> centre run. */
  underlay: boolean;
  /** Pull compensation per side (mm): widens satin, extends fill rows. */
  pullComp: number;
  /** Satin column width (mm). */
  satinWidth: number;
  /** Satin width at the end of an open column (undefined = same as the start: constant width). */
  satinWidthEnd?: number;
  /** Satin tapers to a point at both ends (leaf / petal shape). */
  satinPointed?: boolean;
  /** Fill rule for overlapping / nested contours (default even-odd). */
  fillRule?: FillRule;
  /** Fill only: stitch an outline around the shape after the fill (default on). */
  outline?: boolean;
  outlineType?: 'run' | 'satin';
  /** Imported machine stitches: every point of every path is one needle drop, nothing is resampled or re-routed. */
  exact?: boolean;
  /** Satin outline width in mm. */
  outlineWidth?: number;
  /** Outline thread colour; empty = same as the fill. */
  outlineColor?: string;
}

export interface TextSpec {
  text: string;
  font: string;
  bold: boolean;
  /** Capital letter height in mm. */
  height: number;
  align: 'left' | 'center' | 'right';
  /** Extra spacing between letters, in mm. */
  letterSpacing: number;
  /** Line spacing factor (1 = normal). */
  lineSpacing: number;
  /** Total arc angle in degrees. Positive = arch (curves up), negative = smile. 0 = straight. */
  bend: number;
}

export interface EmbObject {
  id: number;
  name: string;
  /** Thread colour, '#rrggbb'. */
  color: string;
  type: StitchType;
  /** Source geometry, centred around the design origin, before design scale/offset. */
  paths: Path[];
  params: Params;
  enabled: boolean;
  /** Present on text objects so they can be edited again. */
  text?: TextSpec;
}

export interface Design {
  objects: EmbObject[];
  /** Uniform scale applied to the source geometry. */
  scale: number;
  /** Position of the design centre relative to the hoop centre (mm). */
  offset: Pt;
}

export type CmdKind = 'stitch' | 'jump' | 'color';

export interface Cmd {
  kind: CmdKind;
  x: number;
  y: number;
  /** Index into the thread list. */
  thread: number;
  /** Id of the object that produced it (-1 for housekeeping moves). */
  obj: number;
  /** A needle drop on the same spot that is part of an imported design: it must be written even though it has no length. */
  keep?: boolean;
}

export interface Thread {
  color: string;
  name: string;
}

export interface StitchResult {
  cmds: Cmd[];
  threads: Thread[];
  stitchCount: number;
  jumpCount: number;
  /** Bounding box of needle penetrations (mm), or null when empty. */
  bbox: { x0: number; y0: number; x1: number; y1: number } | null;
}

/** Hoop sizes offered in the toolbar (mm). */
export const HOOPS: { width: number; height: number }[] = [
  { width: 40, height: 40 },
  { width: 100, height: 100 },
  { width: 110, height: 170 },
];

/** The active hoop (mutated by setHoop so every module sees the current size). */
export const HOOP = { width: 110, height: 170 };

export function setHoop(width: number, height: number): void {
  HOOP.width = width;
  HOOP.height = height;
}

export function defaultParams(type: StitchType): Params {
  const base: Params = {
    density: 0.4,
    angle: 45,
    stitchLength: 3.5,
    underlay: true,
    pullComp: 0.2,
    satinWidth: 3,
  };
  if (type === 'run') return { ...base, stitchLength: 2.5, underlay: false, pullComp: 0 };
  return { ...base, outline: true, outlineType: 'run', outlineWidth: 1.2, outlineColor: '' };
}
