/**
 * Regenerates src/components/Icon.tsx from the Lucide geometry.
 *
 * The app never imports lucide-react-native at runtime: its barrel exports
 * ~1600 icons, Metro cannot tree-shake them, and the bundle would grow by
 * megabytes. This script reads the per-icon modules and emits only the path
 * data the app uses.
 *
 *   node scripts/gen-icons.js
 */
const fs = require('fs');
const path = require('path');
const dir = 'node_modules/lucide-react-native/dist/esm/icons';
const names = ['heart','clock','disc','play','pause','skip-back','skip-forward','chevron-down','chevron-left','chevron-right','search','x','house','library','user-round','list-music','mic-vocal','shuffle','repeat','list-plus','plus','minus','hard-drive','volume-2','volume-x','log-out','trash-2','audio-lines','sparkles','music-4','disc-3','inbox','arrow-up','arrow-down','check','cloud-download'];
const pascal = s => s.split('-').map(w => w[0].toUpperCase()+w.slice(1)).join('');
const camel = s => { const p = pascal(s); return p[0].toLowerCase()+p.slice(1); };
const camelData = s => camel(s) + 'Node';

const maps = [];
const blocks = [];
for (const n of names) {
  let src = fs.readFileSync(path.join(dir, n + '.mjs'), 'utf8');
  const alias = src.match(/^export \{ default \} from '\.\/([a-z0-9-]+)\.mjs';/m);
  if (alias) src = fs.readFileSync(path.join(dir, alias[1] + '.mjs'), 'utf8');
  const m = src.match(/const __iconData = (\{[\s\S]*?\n\});/);
  if (!m) throw new Error('no data ' + n);
  // drop the `key` fields to keep the file small
  const json = m[1].replace(/,?\s*key: "[^"]*"/g, '');
  // eslint-disable-next-line no-eval
  const data = eval('(' + json + ')');
  const elements = data.node.map(([tag, attrs]) => {
    const props = Object.entries(attrs)
      .filter(([k]) => k !== 'key')
      .map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`)
      .join(', ');
    return `    ['${tag}', { ${props} }],`;
  });
  blocks.push(`const ${camelData(n)}: IconNode = [\n${elements.join('\n')}\n];`);
  maps.push(`  ${JSON.stringify(n)}: ${camelData(n)},`);
}

const out = `/**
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

${blocks.join('\n\n')}

export const ICONS = {
${maps.join('\n')}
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
`;
fs.mkdirSync('src/components', { recursive: true });
fs.writeFileSync('src/components/Icon.tsx', out);
console.log('wrote', out.length, 'bytes');
