import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const root = path.resolve(import.meta.dirname, "..");
const publicIconsDir = path.join(root, "public", "icons");
const resourcesDir = path.join(root, "resources");

/**
 * Generates pure Obsidian Inkwell vector SVGs.
 * - Mobile icons (`shape: "fullbleed"`) intentionally have zero rounded outer cutout
 *   and zero outer border ring so iOS squircles and Android adaptive/maskable launchers
 *   clip mathematically clean OS corners with zero border clipping or white fringes.
 * - Desktop / macOS / Favicon icons (`shape: "squircle"`) use an authentic macOS
 *   824/1024 squircle proportion with subtle metallic obsidian edge highlight.
 */
function buildIconSvg(opts) {
  const { shape, safeScale = 1, strokeBoost = 1 } = opts;
  const cx = 256;
  const cy = 256;

  // Symmetric obsidian controller path centered around (256, 256), ~344x214
  const ctrlStroke = (12 * strokeBoost).toFixed(1);
  const scaleTransform =
    safeScale === 1
      ? ""
      : `translate(${cx}, ${cy}) scale(${safeScale}) translate(${-cx}, ${-cy})`;

  // Subtle neutral terminal grid lines inside obsidian bg
  const gridLines = [];
  for (let p = 32; p < 512; p += 32) {
    gridLines.push(`<line x1="${p}" y1="0" x2="${p}" y2="512" />`);
    gridLines.push(`<line x1="0" y1="${p}" x2="512" y2="${p}" />`);
  }

  const controllerGroup = `
    <g transform="${scaleTransform}">
      <!-- Soft grounded drop shadow behind controller -->
      <path
        d="M 122 152
           H 390
           A 38 38 0 0 1 428 190
           V 328
           A 34 34 0 0 1 394 362
           H 360
           A 28 28 0 0 1 334 344
           C 327 328 318 320 302 320
           H 210
           C 194 320 185 328 178 344
           A 28 28 0 0 1 152 362
           H 118
           A 34 34 0 0 1 84 328
           V 190
           A 38 38 0 0 1 122 152 Z"
        fill="#000000"
        fill-opacity="0.55"
        transform="translate(0, 8)"
      />

      <!-- Controller matte obsidian chassis -->
      <path
        d="M 122 152
           H 390
           A 38 38 0 0 1 428 190
           V 328
           A 34 34 0 0 1 394 362
           H 360
           A 28 28 0 0 1 334 344
           C 327 328 318 320 302 320
           H 210
           C 194 320 185 328 178 344
           A 28 28 0 0 1 152 362
           H 118
           A 34 34 0 0 1 84 328
           V 190
           A 38 38 0 0 1 122 152 Z"
        fill="url(#shellGrad)"
        stroke="#d4d4d4"
        stroke-width="${ctrlStroke}"
        stroke-linejoin="round"
      />

      <!-- Crisp D-pad cross -->
      <g>
        <rect x="148" y="210" width="22" height="74" rx="5" fill="#eceae4" />
        <rect x="122" y="236" width="74" height="22" rx="5" fill="#eceae4" />
        <circle cx="159" cy="247" r="4.5" fill="#b8b5ad" />
      </g>

      <!-- Subtle gold telemetry bar + Start/Select dashes -->
      <rect x="242" y="216" width="28" height="5" rx="2.5" fill="#f5c451" />
      <rect x="230" y="244" width="18" height="8" rx="4" fill="#636363" />
      <rect x="264" y="244" width="18" height="8" rx="4" fill="#636363" />

      <!-- XYAB diamond buttons -->
      <g>
        <circle cx="348" cy="215" r="15.5" fill="#f5c451" />
        <circle cx="348" cy="279" r="15.5" fill="#34d399" />
        <circle cx="316" cy="247" r="15.5" fill="#38bdf8" />
        <circle cx="380" cy="247" r="15.5" fill="#fb7185" />
        <!-- Subtle top specular highlights -->
        <circle cx="344" cy="211" r="4" fill="#ffffff" fill-opacity="0.32" />
        <circle cx="344" cy="275" r="4" fill="#ffffff" fill-opacity="0.28" />
        <circle cx="312" cy="243" r="4" fill="#ffffff" fill-opacity="0.28" />
        <circle cx="376" cy="243" r="4" fill="#ffffff" fill-opacity="0.28" />
      </g>
    </g>
  `;

  if (shape === "fullbleed") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
      <defs>
        <radialGradient id="obsidianBg" cx="50%" cy="46%" r="68%">
          <stop offset="0%" stop-color="#141414" />
          <stop offset="62%" stop-color="#0a0a0a" />
          <stop offset="100%" stop-color="#070707" />
        </radialGradient>
        <linearGradient id="shellGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#1c1c1c" />
          <stop offset="100%" stop-color="#0e0e0e" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" fill="url(#obsidianBg)" />
      <g stroke="#ffffff" stroke-opacity="0.035" stroke-width="1">${gridLines.join("")}</g>
      ${controllerGroup}
    </svg>`;
  }

  // Smooth Apple-style continuous superellipse (~82% size centered in 512x512 = 46..466)
  // Using smooth cubic curvature so straight edges ease seamlessly into corners without tangent seams.
  const sqPath =
    "M 256 46 " +
    "C 388 46, 426 46, 446 66 " +
    "C 466 86, 466 124, 466 256 " +
    "C 466 388, 466 426, 446 446 " +
    "C 426 466, 388 466, 256 466 " +
    "C 124 466, 86 466, 66 446 " +
    "C 46 426, 46 388, 46 256 " +
    "C 46 124, 46 86, 66 66 " +
    "C 86 46, 124 46, 256 46 Z";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
    <defs>
      <radialGradient id="obsidianBg" cx="50%" cy="45%" r="65%">
        <stop offset="0%" stop-color="#151515" />
        <stop offset="65%" stop-color="#0a0a0a" />
        <stop offset="100%" stop-color="#070707" />
      </radialGradient>
      <linearGradient id="shellGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#1c1c1c" />
        <stop offset="100%" stop-color="#0e0e0e" />
      </linearGradient>
      <linearGradient id="rimGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#454545" />
        <stop offset="100%" stop-color="#1c1c1c" />
      </linearGradient>
      <clipPath id="squircleClip">
        <path d="${sqPath}" />
      </clipPath>
      <filter id="dockShadow" x="-12%" y="-12%" width="124%" height="128%">
        <feDropShadow dx="0" dy="10" stdDeviation="10" flood-color="#000000" flood-opacity="0.55" />
      </filter>
    </defs>
    <g filter="url(#dockShadow)">
      <path d="${sqPath}" fill="url(#obsidianBg)" />
    </g>
    <g clip-path="url(#squircleClip)">
      <g stroke="#ffffff" stroke-opacity="0.038" stroke-width="1">${gridLines.join("")}</g>
      <g transform="translate(256, 256) scale(0.92) translate(-256, -256)">
        ${controllerGroup}
      </g>
    </g>
    <path d="${sqPath}" fill="none" stroke="url(#rimGrad)" stroke-width="4" />
  </svg>`;
}

function buildIcoBuffer(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(count, 4);

  const dirBuffers = [];
  const dataBuffers = [];
  let offset = 6 + count * 16;

  for (const { size, png } of entries) {
    const dir = Buffer.alloc(16);
    dir.writeUInt8(size >= 256 ? 0 : size, 0);
    dir.writeUInt8(size >= 256 ? 0 : size, 1);
    dir.writeUInt8(0, 2);
    dir.writeUInt8(0, 3);
    dir.writeUInt16LE(1, 4);
    dir.writeUInt16LE(32, 6);
    dir.writeUInt32LE(png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirBuffers.push(dir);
    dataBuffers.push(png);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirBuffers, ...dataBuffers]);
}

async function renderSvgToPng(page, svg, size, transparent = false) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<!DOCTYPE html><html><body style="margin:0;padding:0;background:transparent;overflow:hidden">${svg.replace(
      'width="512" height="512"',
      `style="display:block" width="${size}" height="${size}"`,
    )}</body></html>`,
  );
  return await page.screenshot({
    type: "png",
    omitBackground: transparent,
  });
}

async function main() {
  fs.mkdirSync(publicIconsDir, { recursive: true });
  fs.mkdirSync(resourcesDir, { recursive: true });

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });

    // Mobile full-bleed square PNGs (zero corner cutout, zero outer gold border)
    const anySvg = buildIconSvg({ shape: "fullbleed", safeScale: 0.98, strokeBoost: 1 });
    const maskableSvg = buildIconSvg({ shape: "fullbleed", safeScale: 0.88, strokeBoost: 1 });

    fs.writeFileSync(
      path.join(publicIconsDir, "apple-touch-icon.png"),
      await renderSvgToPng(page, anySvg, 180, false),
    );
    fs.writeFileSync(
      path.join(publicIconsDir, "icon-192.png"),
      await renderSvgToPng(page, anySvg, 192, false),
    );
    fs.writeFileSync(
      path.join(publicIconsDir, "icon-512.png"),
      await renderSvgToPng(page, anySvg, 512, false),
    );
    fs.writeFileSync(
      path.join(publicIconsDir, "icon-maskable-512.png"),
      await renderSvgToPng(page, maskableSvg, 512, false),
    );

    // Desktop squircle (1024 master -> icon.png, icon.icns, icon.ico) + sharp small favicon
    const squircleSvg = buildIconSvg({ shape: "squircle", safeScale: 1, strokeBoost: 1 });
    const smallFavSvg = buildIconSvg({ shape: "squircle", safeScale: 1.06, strokeBoost: 1.45 });

    const desktop1024 = await renderSvgToPng(page, squircleSvg, 1024, true);
    fs.writeFileSync(path.join(resourcesDir, "icon.png"), desktop1024);

    // Multi-size ICO (16, 32, 48, 256)
    const icoEntries = [
      { size: 16, png: await renderSvgToPng(page, smallFavSvg, 16, true) },
      { size: 32, png: await renderSvgToPng(page, smallFavSvg, 32, true) },
      { size: 48, png: await renderSvgToPng(page, squircleSvg, 48, true) },
      { size: 256, png: await renderSvgToPng(page, squircleSvg, 256, true) },
    ];
    const icoBuf = buildIcoBuffer(icoEntries);
    fs.writeFileSync(path.join(resourcesDir, "icon.ico"), icoBuf);
    fs.writeFileSync(path.join(root, "src", "app", "favicon.ico"), icoBuf);

    // macOS .icns via iconutil
    const tmpIconset = fs.mkdtempSync(path.join("/tmp", "inkwell-icns-"));
    const iconsetDir = path.join(tmpIconset, "Inkwell.iconset");
    fs.mkdirSync(iconsetDir, { recursive: true });
    const icnsSizes = [
      ["icon_16x16.png", 16],
      ["icon_16x16@2x.png", 32],
      ["icon_32x32.png", 32],
      ["icon_32x32@2x.png", 64],
      ["icon_128x128.png", 128],
      ["icon_128x128@2x.png", 256],
      ["icon_256x256.png", 256],
      ["icon_256x256@2x.png", 512],
      ["icon_512x512.png", 512],
      ["icon_512x512@2x.png", 1024],
    ];
    for (const [name, size] of icnsSizes) {
      const svg = size <= 32 ? smallFavSvg : squircleSvg;
      const buf = size === 1024 ? desktop1024 : await renderSvgToPng(page, svg, size, true);
      fs.writeFileSync(path.join(iconsetDir, name), buf);
    }
    execFileSync("iconutil", ["-c", "icns", iconsetDir, "-o", path.join(resourcesDir, "icon.icns")], {
      stdio: "inherit",
    });
    fs.rmSync(tmpIconset, { recursive: true, force: true });

    console.log("Generated all Inkwell mobile, PWA, favicon, Windows .ico, and macOS .icns icons.");
  } finally {
    await browser.close();
  }
}

await main();
