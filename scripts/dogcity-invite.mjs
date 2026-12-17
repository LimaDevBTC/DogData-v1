import { createRequire } from 'node:module'
const sharp = createRequire(import.meta.url)('sharp')
const root = 'public/landing/v3'
const logo = await sharp(root + '/brand/dogcity-negativa.svg').resize(603).png().toBuffer()
const overlay = Buffer.from(`<svg width="1200" height="630" xmlns="http://www.w3.org/2000/svg">
  <linearGradient id="shade">
    <stop stop-color="#060e1e" stop-opacity=".94"/>
    <stop offset=".48" stop-color="#07142b" stop-opacity=".65"/>
    <stop offset=".65" stop-color="#07142b" stop-opacity="0"/>
  </linearGradient>
  <rect width="1200" height="630" fill="url(#shade)"/>
  <text x="76" y="221" font-family="Helvetica" font-size="32" font-weight="bold" letter-spacing="5" fill="#ff963f">COME EXPLORE</text>
  <text x="76" y="415" font-family="Helvetica" font-size="38" fill="#fff3df">Play right in your browser</text>
</svg>`)
await sharp(root + '/city/opener-desktop.webp')
  .resize(1200,630,{position:'top'}).modulate({brightness:1.35})
  .composite([{input:overlay},{input:logo,left:74,top:251}])
  .jpeg({quality:90}).toFile(root + '/og/dogcity-invite-v1.jpg')
