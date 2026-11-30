'use strict';

/**
 * 生成应用图标与托盘图标（无第三方依赖）。
 * 输出：
 *   build/icon.png / icon.ico / icon.icns
 *   assets/icon.png
 *   assets/tray.png（Windows 彩色托盘图标）
 *   assets/trayTemplate.png / trayTemplate@2x.png（macOS 模板图标）
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.resolve(__dirname, '..');

/* ------------------------------------------------------------------ */
/* PNG 编码                                                            */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePNG(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

/* ------------------------------------------------------------------ */
/* 简易抗锯齿绘制                                                      */
/* ------------------------------------------------------------------ */

// 圆角矩形的有符号距离（单位：像素）
function roundRectDistance(x, y, x0, y0, x1, y1, radius) {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const hx = (x1 - x0) / 2;
  const hy = (y1 - y0) / 2;
  const qx = Math.abs(x - cx) - (hx - radius);
  const qy = Math.abs(y - cy) - (hy - radius);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return outside + Math.min(Math.max(qx, qy), 0) - radius;
}

function coverage(distance) {
  return Math.min(1, Math.max(0, 0.5 - distance));
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const lerp = (a, b, t) => a + (b - a) * t;

// 渐变端点（靛蓝 -> 紫罗兰）
const GRAD_A = [91, 92, 226];
const GRAD_B = [139, 92, 246];
const ACCENT = [101, 87, 232];

function renderAppIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const s = size;

  // 归一化坐标 -> 像素
  const P = (v) => v * s;

  const bg = { x0: P(0.04), y0: P(0.04), x1: P(0.96), y1: P(0.96), r: P(0.2) };
  const body = { x0: P(0.29), y0: P(0.255), x1: P(0.71), y1: P(0.8), r: P(0.065) };
  const clip = { x0: P(0.405), y0: P(0.175), x1: P(0.595), y1: P(0.305), r: P(0.05) };
  const lineH = P(0.032);
  const lines = [
    { x0: P(0.37), x1: P(0.63), yc: P(0.425) },
    { x0: P(0.37), x1: P(0.63), yc: P(0.525) },
    { x0: P(0.37), x1: P(0.56), yc: P(0.625) }
  ];

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const px = x + 0.5;
      const py = y + 0.5;

      let outA = 0;
      let outR = 0;
      let outG = 0;
      let outB = 0;

      const paint = (r, g, b, a) => {
        if (a <= 0) return;
        const na = a + outA * (1 - a);
        if (na <= 0) return;
        outR = (r * a + outR * outA * (1 - a)) / na;
        outG = (g * a + outG * outA * (1 - a)) / na;
        outB = (b * a + outB * outA * (1 - a)) / na;
        outA = na;
      };

      // 背景
      const bgCov = coverage(roundRectDistance(px, py, bg.x0, bg.y0, bg.x1, bg.y1, bg.r));
      if (bgCov > 0) {
        const t = clamp01((x / s + y / s) / 2 + 0.08);
        const cr = lerp(GRAD_A[0], GRAD_B[0], t);
        const cg = lerp(GRAD_A[1], GRAD_B[1], t);
        const cb = lerp(GRAD_A[2], GRAD_B[2], t);
        // 轻微左上高光
        const glow = Math.max(0, 1 - Math.hypot(x / s - 0.18, y / s - 0.12) / 0.75) * 16;
        paint(Math.min(255, cr + glow), Math.min(255, cg + glow), Math.min(255, cb + glow), bgCov);
      }

      // 剪贴板白色主体
      const bodyCov = coverage(roundRectDistance(px, py, body.x0, body.y0, body.x1, body.y1, body.r));
      if (bodyCov > 0) paint(252, 252, 254, bodyCov);

      // 顶部夹子
      const clipCov = coverage(roundRectDistance(px, py, clip.x0, clip.y0, clip.x1, clip.y1, clip.r));
      if (clipCov > 0) paint(252, 252, 254, clipCov);

      // 内容线条
      for (const line of lines) {
        const cov = coverage(
          roundRectDistance(px, py, line.x0, line.yc - lineH / 2, line.x1, line.yc + lineH / 2, lineH / 2)
        );
        if (cov > 0) paint(ACCENT[0], ACCENT[1], ACCENT[2], cov);
      }

      // 夹子与主体连接处的浅色分隔
      if (s >= 128) {
        const sep = coverage(roundRectDistance(px, py, P(0.405), P(0.258), P(0.595), P(0.272), P(0.007)));
        if (sep > 0) paint(ACCENT[0], ACCENT[1], ACCENT[2], sep * 0.22);
      }

      const i = (y * s + x) * 4;
      buf[i] = Math.round(outR);
      buf[i + 1] = Math.round(outG);
      buf[i + 2] = Math.round(outB);
      buf[i + 3] = Math.round(outA * 255);
    }
  }
  return buf;
}

function renderTrayColor(size) {
  // 彩色托盘图标：与 App 图标一致，但背景铺满
  const buf = Buffer.alloc(size * size * 4);
  const s = size;
  const P = (v) => v * s;
  const bg = { x0: 0, y0: 0, x1: s, y1: s, r: P(0.22) };
  const body = { x0: P(0.27), y0: P(0.26), x1: P(0.73), y1: P(0.8), r: P(0.07) };
  const clip = { x0: P(0.4), y0: P(0.16), x1: P(0.6), y1: P(0.3), r: P(0.05) };
  const lineH = Math.max(1, P(0.04));
  const lines = [
    { x0: P(0.36), x1: P(0.64), yc: P(0.44) },
    { x0: P(0.36), x1: P(0.64), yc: P(0.56) },
    { x0: P(0.36), x1: P(0.57), yc: P(0.68) }
  ];

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      let outA = 0;
      let outR = 0;
      let outG = 0;
      let outB = 0;
      const paint = (r, g, b, a) => {
        if (a <= 0) return;
        const na = a + outA * (1 - a);
        if (na <= 0) return;
        outR = (r * a + outR * outA * (1 - a)) / na;
        outG = (g * a + outG * outA * (1 - a)) / na;
        outB = (b * a + outB * outA * (1 - a)) / na;
        outA = na;
      };

      const bgCov = coverage(roundRectDistance(px, py, bg.x0, bg.y0, bg.x1, bg.y1, bg.r));
      if (bgCov > 0) {
        const t = clamp01((x / s + y / s) / 2);
        paint(lerp(GRAD_A[0], GRAD_B[0], t), lerp(GRAD_A[1], GRAD_B[1], t), lerp(GRAD_A[2], GRAD_B[2], t), bgCov);
      }
      const bodyCov = coverage(roundRectDistance(px, py, body.x0, body.y0, body.x1, body.y1, body.r));
      if (bodyCov > 0) paint(252, 252, 254, bodyCov);
      const clipCov = coverage(roundRectDistance(px, py, clip.x0, clip.y0, clip.x1, clip.y1, clip.r));
      if (clipCov > 0) paint(252, 252, 254, clipCov);
      for (const line of lines) {
        const cov = coverage(
          roundRectDistance(px, py, line.x0, line.yc - lineH / 2, line.x1, line.yc + lineH / 2, lineH / 2)
        );
        if (cov > 0) paint(ACCENT[0], ACCENT[1], ACCENT[2], cov);
      }

      const i = (y * s + x) * 4;
      buf[i] = Math.round(outR);
      buf[i + 1] = Math.round(outG);
      buf[i + 2] = Math.round(outB);
      buf[i + 3] = Math.round(outA * 255);
    }
  }
  return buf;
}

function renderTrayTemplate(size) {
  // macOS 模板图标：只使用 alpha，系统自动适配深浅色菜单栏
  const buf = Buffer.alloc(size * size * 4);
  const s = size;
  const P = (v) => v * s;
  const body = { x0: P(0.27), y0: P(0.23), x1: P(0.73), y1: P(0.82), r: P(0.08) };
  const clip = { x0: P(0.4), y0: P(0.13), x1: P(0.6), y1: P(0.28), r: P(0.05) };
  const lineH = Math.max(1, P(0.06));
  const lines = [
    { x0: P(0.36), x1: P(0.64), yc: P(0.45) },
    { x0: P(0.36), x1: P(0.64), yc: P(0.62) }
  ];

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const bodyCov = coverage(roundRectDistance(px, py, body.x0, body.y0, body.x1, body.y1, body.r));
      const clipCov = coverage(roundRectDistance(px, py, clip.x0, clip.y0, clip.x1, clip.y1, clip.r));
      let alpha = Math.max(bodyCov, clipCov);
      for (const line of lines) {
        const cut = coverage(
          roundRectDistance(px, py, line.x0, line.yc - lineH / 2, line.x1, line.yc + lineH / 2, lineH / 2)
        );
        alpha *= 1 - cut;
      }
      const i = (y * s + x) * 4;
      buf[i] = 0;
      buf[i + 1] = 0;
      buf[i + 2] = 0;
      buf[i + 3] = Math.round(alpha * 255);
    }
  }
  return buf;
}

/* ------------------------------------------------------------------ */
/* ICO / ICNS 封装                                                     */
/* ------------------------------------------------------------------ */

function buildICO(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);

  const dir = Buffer.alloc(entries.length * 16);
  let offset = 6 + dir.length;
  entries.forEach((entry, index) => {
    const rec = dir.subarray(index * 16, index * 16 + 16);
    rec[0] = entry.size >= 256 ? 0 : entry.size;
    rec[1] = entry.size >= 256 ? 0 : entry.size;
    rec[2] = 0;
    rec[3] = 0;
    rec.writeUInt16LE(1, 4); // planes
    rec.writeUInt16LE(32, 6); // bpp
    rec.writeUInt32LE(entry.png.length, 8);
    rec.writeUInt32LE(offset, 12);
    offset += entry.png.length;
  });

  return Buffer.concat([header, dir, ...entries.map((entry) => entry.png)]);
}

function buildICNS(entries) {
  const header = Buffer.alloc(8);
  header.write('icns', 0, 'ascii');
  const parts = entries.map((entry) => {
    const chunkHeader = Buffer.alloc(8);
    chunkHeader.write(entry.type, 0, 'ascii');
    chunkHeader.writeUInt32BE(entry.png.length + 8, 4);
    return Buffer.concat([chunkHeader, entry.png]);
  });
  const body = Buffer.concat(parts);
  header.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([header, body]);
}

/* ------------------------------------------------------------------ */
/* 输出                                                                */
/* ------------------------------------------------------------------ */

function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  console.log('  ✓', path.relative(ROOT, file), `${(data.length / 1024).toFixed(1)} KB`);
}

function iconPNG(size) {
  return encodePNG(size, size, renderAppIcon(size));
}

function main() {
  console.log('生成图标…');

  const icon1024 = iconPNG(1024);
  write(path.join(ROOT, 'build/icon.png'), icon1024);

  write(path.join(ROOT, 'assets/icon.png'), iconPNG(512));

  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  write(
    path.join(ROOT, 'build/icon.ico'),
    buildICO(icoSizes.map((size) => ({ size, png: iconSizesCached(size).png })))
  );

  const icnsDefs = [
    ['icp4', 16],
    ['icp5', 32],
    ['icp6', 64],
    ['ic07', 128],
    ['ic08', 256],
    ['ic09', 512],
    ['ic10', 1024],
    ['ic11', 32],
    ['ic12', 64],
    ['ic13', 256],
    ['ic14', 512]
  ];
  write(
    path.join(ROOT, 'build/icon.icns'),
    buildICNS(icnsDefs.map(([type, size]) => ({ type, png: iconSizesCached(size).png })))
  );

  write(path.join(ROOT, 'assets/tray.png'), encodePNG(32, 32, renderTrayColor(32)));
  write(path.join(ROOT, 'assets/trayTemplate.png'), encodePNG(22, 22, renderTrayTemplate(22)));
  write(path.join(ROOT, 'assets/trayTemplate@2x.png'), encodePNG(44, 44, renderTrayTemplate(44)));

  console.log('完成。');
}

const iconCache = new Map();
function iconSizesCached(size) {
  if (!iconCache.has(size)) iconCache.set(size, { png: iconPNG(size) });
  return iconCache.get(size);
}

main();
