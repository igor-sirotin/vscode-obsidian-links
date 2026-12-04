// Renders images/icon.png (128x128) from an inline SVG. Run: npm run icon
import sharp from 'sharp';

const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#8b5cf6"/>
      <stop offset="1" stop-color="#4c1d95"/>
    </linearGradient>
  </defs>
  <rect width="256" height="256" rx="56" fill="url(#bg)"/>
  <g fill="none" stroke="#fff" stroke-width="20" stroke-linecap="round" stroke-linejoin="round">
    <!-- [[ -->
    <path d="M70 64 H48 V192 H70"/>
    <path d="M94 64 H72 V192 H94" opacity="0.55"/>
    <!-- ]] -->
    <path d="M162 64 H184 V192 H162" opacity="0.55"/>
    <path d="M186 64 H208 V192 H186"/>
  </g>
  <!-- chain link -->
  <g fill="none" stroke="#fde68a" stroke-width="16" stroke-linecap="round">
    <path d="M122 150 l-12 12 a20 20 0 0 1 -28 -28 l18 -18 a20 20 0 0 1 28 0"/>
    <path d="M134 106 l12 -12 a20 20 0 0 1 28 28 l-18 18 a20 20 0 0 1 -28 0"/>
    <path d="M112 144 L144 112"/>
  </g>
</svg>`;

await sharp(Buffer.from(svg)).resize(128, 128).png().toFile('images/icon.png');
console.log('wrote images/icon.png');
