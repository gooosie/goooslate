import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const iconsDir = path.resolve(__dirname, '../public/icons');
const svgPath = path.join(iconsDir, 'icon.svg');

const svgData = fs.readFileSync(svgPath, 'utf8');

for (const size of [16, 32, 48, 128]) {
  const resvg = new Resvg(svgData, {
    fitTo: {
      mode: 'width',
      value: size,
    },
    background: 'rgba(0, 0, 0, 0)',
  });
  const pngData = resvg.render().asPng();
  fs.writeFileSync(path.join(iconsDir, `icon${size}.png`), pngData);
}

console.log('[goooslate] Rendered PNG icons from icon.svg: 16, 32, 48, 128');
