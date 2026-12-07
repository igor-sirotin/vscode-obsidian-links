// Renders images/icon.png (256x256) from images/icon.svg. Run: npm run icon
// The SVG follows the Igor Sirotin Design System (grayscale, inverted tile).
import { readFileSync } from 'node:fs';
import sharp from 'sharp';

const svg = readFileSync(new URL('../images/icon.svg', import.meta.url));
await sharp(svg, { density: 384 }).resize(256, 256).png().toFile('images/icon.png');
console.log('wrote images/icon.png');
