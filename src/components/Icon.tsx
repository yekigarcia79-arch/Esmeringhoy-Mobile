/**
 * Icons as SVG path data.
 *
 * Geometry comes from Lucide (ISC licence), generated from its per-icon
 * modules rather than imported from the package barrel: Metro does not
 * tree-shake, and the barrel would pull in every one of its ~1600 icons.
 */
import React from 'react';
import Svg, {
  Circle,
  Ellipse,
  Line,
  Path,
  Polygon,
  Polyline,
  Rect,
} from 'react-native-svg';

import { color } from '../theme/theme';

type IconTag = 'path' | 'circle' | 'rect' | 'line' | 'polyline' | 'polygon' | 'ellipse';
export type IconNode = Array<[IconTag, Record<string, string>]>;

const heartNode: IconNode = [
    ['path', { "d": "M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5" }],
];

const clockNode: IconNode = [
    ['circle', { "cx": "12", "cy": "12", "r": "10" }],
    ['path', { "d": "M12 6v6l4 2" }],
];

const discNode: IconNode = [
    ['circle', { "cx": "12", "cy": "12", "r": "10" }],
    ['circle', { "cx": "12", "cy": "12", "r": "2" }],
];

const playNode: IconNode = [
    ['path', { "d": "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z" }],
];

const pauseNode: IconNode = [
    ['rect', { "x": "14", "y": "3", "width": "5", "height": "18", "rx": "1" }],
    ['rect', { "x": "5", "y": "3", "width": "5", "height": "18", "rx": "1" }],
];

const skipBackNode: IconNode = [
    ['path', { "d": "M17.971 4.285A2 2 0 0 1 21 6v12a2 2 0 0 1-3.029 1.715l-9.997-5.998a2 2 0 0 1-.003-3.432z" }],
    ['path', { "d": "M3 20V4" }],
];

const skipForwardNode: IconNode = [
    ['path', { "d": "M21 4v16" }],
    ['path', { "d": "M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z" }],
];

const chevronDownNode: IconNode = [
    ['path', { "d": "m6 9 6 6 6-6" }],
];

const chevronLeftNode: IconNode = [
    ['path', { "d": "m15 18-6-6 6-6" }],
];

const chevronRightNode: IconNode = [
    ['path', { "d": "m9 18 6-6-6-6" }],
];

const searchNode: IconNode = [
    ['path', { "d": "m21 21-4.34-4.34" }],
    ['circle', { "cx": "11", "cy": "11", "r": "8" }],
];

const xNode: IconNode = [
    ['path', { "d": "M18 6 6 18" }],
    ['path', { "d": "m6 6 12 12" }],
];

const houseNode: IconNode = [
    ['path', { "d": "M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" }],
    ['path', { "d": "M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" }],
];

const libraryNode: IconNode = [
    ['path', { "d": "m16 6 4 14" }],
    ['path', { "d": "M12 6v14" }],
    ['path', { "d": "M8 8v12" }],
    ['path', { "d": "M4 4v16" }],
];

const userRoundNode: IconNode = [
    ['circle', { "cx": "12", "cy": "8", "r": "5" }],
    ['path', { "d": "M20 21a8 8 0 0 0-16 0" }],
];

const listMusicNode: IconNode = [
    ['path', { "d": "M16 5H3" }],
    ['path', { "d": "M11 12H3" }],
    ['path', { "d": "M11 19H3" }],
    ['path', { "d": "M21 16V5" }],
    ['circle', { "cx": "18", "cy": "16", "r": "3" }],
];

const micVocalNode: IconNode = [
    ['path', { "d": "m11 7.601-5.994 8.19a1 1 0 0 0 .1 1.298l.817.818a1 1 0 0 0 1.314.087L15.09 12" }],
    ['path', { "d": "M16.5 21.174C15.5 20.5 14.372 20 13 20c-2.058 0-3.928 2.356-6 2s-2.775-3.369-1.5-4.5" }],
    ['circle', { "cx": "16", "cy": "7", "r": "5" }],
];

const shuffleNode: IconNode = [
    ['path', { "d": "m18 14 4 4-4 4" }],
    ['path', { "d": "m18 2 4 4-4 4" }],
    ['path', { "d": "M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22" }],
    ['path', { "d": "M2 6h1.972a4 4 0 0 1 3.6 2.2" }],
    ['path', { "d": "M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45" }],
];

const repeatNode: IconNode = [
    ['path', { "d": "m17 2 4 4-4 4" }],
    ['path', { "d": "M3 11v-1a4 4 0 0 1 4-4h14" }],
    ['path', { "d": "m7 22-4-4 4-4" }],
    ['path', { "d": "M21 13v1a4 4 0 0 1-4 4H3" }],
];

const listPlusNode: IconNode = [
    ['path', { "d": "M16 5H3" }],
    ['path', { "d": "M11 12H3" }],
    ['path', { "d": "M16 19H3" }],
    ['path', { "d": "M18 9v6" }],
    ['path', { "d": "M21 12h-6" }],
];

const plusNode: IconNode = [
    ['path', { "d": "M5 12h14" }],
    ['path', { "d": "M12 5v14" }],
];

const minusNode: IconNode = [
    ['path', { "d": "M5 12h14" }],
];

const hardDriveNode: IconNode = [
    ['path', { "d": "M10 16h.01" }],
    ['path', { "d": "M2.212 11.577a2 2 0 0 0-.212.896V18a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5.527a2 2 0 0 0-.212-.896L18.55 5.11A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" }],
    ['path', { "d": "M21.946 12.013H2.054" }],
    ['path', { "d": "M6 16h.01" }],
];

const volume2Node: IconNode = [
    ['path', { "d": "M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" }],
    ['path', { "d": "M16 9a5 5 0 0 1 0 6" }],
    ['path', { "d": "M19.364 18.364a9 9 0 0 0 0-12.728" }],
];

const volumeXNode: IconNode = [
    ['path', { "d": "M11 4.702a.7.7 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.7.7 0 0 0 11 19.298z" }],
    ['path', { "d": "m16.5 14.5 5-5" }],
    ['path', { "d": "m16.5 9.5 5 5" }],
];

const logOutNode: IconNode = [
    ['path', { "d": "m16 17 5-5-5-5" }],
    ['path', { "d": "M21 12H9" }],
    ['path', { "d": "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" }],
];

const trash2Node: IconNode = [
    ['path', { "d": "M10 11v6" }],
    ['path', { "d": "M14 11v6" }],
    ['path', { "d": "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" }],
    ['path', { "d": "M3 6h18" }],
    ['path', { "d": "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" }],
];

const audioLinesNode: IconNode = [
    ['path', { "d": "M2 10v3" }],
    ['path', { "d": "M6 6v11" }],
    ['path', { "d": "M10 3v18" }],
    ['path', { "d": "M14 8v7" }],
    ['path', { "d": "M18 5v13" }],
    ['path', { "d": "M22 10v3" }],
];

const sparklesNode: IconNode = [
    ['path', { "d": "M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z" }],
    ['path', { "d": "M20 2v4" }],
    ['path', { "d": "M22 4h-4" }],
    ['circle', { "cx": "4", "cy": "20", "r": "2" }],
];

const music4Node: IconNode = [
    ['path', { "d": "M21 16V3a1 1 0 0 0-1.28-.96l-10 2.917a1 1 0 0 0-.72.96V19" }],
    ['path', { "d": "M21 6 9 9.5" }],
    ['circle', { "cx": "18", "cy": "16", "r": "3" }],
    ['circle', { "cx": "6", "cy": "19", "r": "3" }],
];

const disc3Node: IconNode = [
    ['circle', { "cx": "12", "cy": "12", "r": "10" }],
    ['path', { "d": "M6 12c0-1.7.7-3.2 1.8-4.2" }],
    ['circle', { "cx": "12", "cy": "12", "r": "2" }],
    ['path', { "d": "M18 12c0 1.7-.7 3.2-1.8 4.2" }],
];

const inboxNode: IconNode = [
    ['polyline', { "points": "22 12 16 12 14 15 10 15 8 12 2 12" }],
    ['path', { "d": "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11" }],
];

const arrowUpNode: IconNode = [
    ['path', { "d": "m5 12 7-7 7 7" }],
    ['path', { "d": "M12 19V5" }],
];

const arrowDownNode: IconNode = [
    ['path', { "d": "M12 5v14" }],
    ['path', { "d": "m19 12-7 7-7-7" }],
];

const checkNode: IconNode = [
    ['path', { "d": "M20 6 9 17l-5-5" }],
];

const downloadNode: IconNode = [
    ['path', { "d": "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }],
    ['polyline', { "points": "7 10 12 15 17 10" }],
    ['line', { "x1": "12", "y1": "15", "x2": "12", "y2": "3" }],
];

const cloudDownloadNode: IconNode = [
    ['path', { "d": "M12 21v-8" }],
    ['path', { "d": "M5 16.748A7 7 0 1 1 15.71 9h1.79a4.5 4.5 0 0 1 1.5 8.742" }],
    ['path', { "d": "m9 18 3 3 3-3" }],
];

const videoNode: IconNode = [
    ['path', { "d": "M16 13l5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5" }],
    ['rect', { "x": "2", "y": "6", "width": "14", "height": "12", "rx": "2" }],
];

const shareNode: IconNode = [
    ['circle', { "cx": "18", "cy": "5", "r": "3" }],
    ['circle', { "cx": "6", "cy": "12", "r": "3" }],
    ['circle', { "cx": "18", "cy": "19", "r": "3" }],
    ['line', { "x1": "8.59", "y1": "13.51", "x2": "15.42", "y2": "17.49" }],
    ['line', { "x1": "15.41", "y1": "6.51", "x2": "8.59", "y2": "10.49" }],
];

const castNode: IconNode = [
    ['path', { "d": "M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6" }],
    ['path', { "d": "M2 12a9 9 0 0 1 8 8" }],
    ['path', { "d": "M2 16a5 5 0 0 1 4 4" }],
    ['line', { "x1": "2", "y1": "20", "x2": "2.01", "y2": "20" }],
];

const expandNode: IconNode = [
    ['path', { "d": "M15 3h6v6" }],
    ['path', { "d": "M9 21H3v-6" }],
    ['path', { "d": "M21 3l-7 7" }],
    ['path', { "d": "M3 21l7-7" }],
];

const pencilNode: IconNode = [
    ['path', { "d": "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" }],
    ['path', { "d": "m15 5 4 4" }],
];

const cameraNode: IconNode = [
    ['path', { "d": "M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z" }],
    ['circle', { "cx": "12", "cy": "13", "r": "3" }],
];

const imageNode: IconNode = [
    ['rect', { "width": "18", "height": "18", "x": "3", "y": "3", "rx": "2", "ry": "2" }],
    ['circle', { "cx": "9", "cy": "9", "r": "2" }],
    ['path', { "d": "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" }],
];

const refreshCwNode: IconNode = [
    ['path', { "d": "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" }],
    ['path', { "d": "M21 3v5h-5" }],
    ['path', { "d": "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" }],
    ['path', { "d": "M8 16H3v5" }],
];

const shieldCheckNode: IconNode = [
    ['path', { "d": "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" }],
    ['path', { "d": "m9 12 2 2 4-4" }],
];

const rotateCcwNode: IconNode = [
    ['path', { "d": "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" }],
    ['path', { "d": "M3 3v5h5" }],
];

export const ICONS = {
  "heart": heartNode,
  "clock": clockNode,
  "disc": discNode,
  "play": playNode,
  "pause": pauseNode,
  "skip-back": skipBackNode,
  "skip-forward": skipForwardNode,
  "chevron-down": chevronDownNode,
  "chevron-left": chevronLeftNode,
  "chevron-right": chevronRightNode,
  "search": searchNode,
  "x": xNode,
  "house": houseNode,
  "library": libraryNode,
  "user-round": userRoundNode,
  "list-music": listMusicNode,
  "mic-vocal": micVocalNode,
  "shuffle": shuffleNode,
  "repeat": repeatNode,
  "list-plus": listPlusNode,
  "plus": plusNode,
  "minus": minusNode,
  "hard-drive": hardDriveNode,
  "volume-2": volume2Node,
  "volume-x": volumeXNode,
  "log-out": logOutNode,
  "trash-2": trash2Node,
  "audio-lines": audioLinesNode,
  "sparkles": sparklesNode,
  "music-4": music4Node,
  "disc-3": disc3Node,
  "inbox": inboxNode,
  "arrow-up": arrowUpNode,
  "arrow-down": arrowDownNode,
  "check": checkNode,
  "cloud-download": cloudDownloadNode,
  "download": downloadNode,
  "video": videoNode,
  "share": shareNode,
  "cast": castNode,
  "expand": expandNode,
  "pencil": pencilNode,
  "camera": cameraNode,
  "image": imageNode,
  "rotate-ccw": rotateCcwNode,
  "refresh-cw": refreshCwNode,
  "shield-check": shieldCheckNode,
};

export type IconName = keyof typeof ICONS;

const ELEMENTS: Record<IconTag, React.ComponentType<Record<string, unknown>>> = {
  path: Path,
  circle: Circle,
  rect: Rect,
  line: Line,
  polyline: Polyline,
  polygon: Polygon,
  ellipse: Ellipse,
};

const SOLID = new Set<IconName>(['play', 'pause', 'skip-back', 'skip-forward']);

export function Icon({
  name,
  size = 22,
  tint = color.ink,
  strokeWidth = 1.75,
  solid,
}: {
  name: IconName;
  size?: number;
  tint?: string;
  strokeWidth?: number;
  solid?: boolean;
}): React.JSX.Element {
  const fill = solid ?? SOLID.has(name) ? tint : 'none';
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {ICONS[name].map(([tag, attrs], index) => {
        const Element = ELEMENTS[tag];
        return React.createElement(Element, {
          key: index,
          ...attrs,
          fill,
          stroke: fill === tint ? 'none' : tint,
          strokeWidth: fill === tint ? 0 : strokeWidth,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        });
      })}
    </Svg>
  );
}
