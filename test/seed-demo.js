'use strict';

/**
 * 生成用于截图/演示的临时数据目录。
 * 用法：node test/seed-demo.js <目录>
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const target = process.argv[2];
if (!target) {
  console.error('用法: node test/seed-demo.js <目录>');
  process.exit(1);
}

const dataDir = path.join(target, 'data');
const imagesDir = path.join(dataDir, 'images');

fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(imagesDir, { recursive: true });

const now = Date.now();
const minute = 60 * 1000;
const hour = 60 * minute;

const samples = [
  {
    type: 'text',
    text: '把“复制过的内容”变成随手可查的第二大脑。ClipShelf 会在后台自动记录你复制的文本和图片，数据只保存在本机。',
    ago: 40 * 1000,
    pinned: true
  },
  {
    type: 'text',
    text: 'git rebase --interactive HEAD~3\n# 将最近 3 次提交压缩成一个',
    ago: 6 * minute
  },
  {
    type: 'text',
    text: 'https://electronjs.org/docs/latest/api/clipboard',
    ago: 26 * minute
  },
  {
    type: 'text',
    text: '周会结论：\n1. 剪贴板窗口默认居中显示在鼠标所在屏幕；\n2. 复制后自动隐藏窗口；\n3. 支持自定义全局快捷键；\n4. 提供一键清空本地数据。',
    ago: 2 * hour + 14 * minute
  },
  {
    type: 'image',
    ago: 5 * hour
  },
  {
    type: 'text',
    text: 'const { clipboard } = require("electron");\n\nconst text = clipboard.readText();\nclipboard.writeText(text.toUpperCase());',
    ago: 26 * hour
  },
  {
    type: 'text',
    text: '收到，我这边先按这个方案推进，明天上午同步进度。',
    ago: 3 * 24 * hour
  }
];

const imageSource = path.join(__dirname, '..', 'build', 'icon.png');
const imageBuffer = fs.readFileSync(imageSource);
const imageHash = crypto.createHash('sha1').update('image:').update(imageBuffer).digest('hex');
const imageFile = `${imageHash}.png`;
fs.writeFileSync(path.join(imagesDir, imageFile), imageBuffer);

const items = samples.map((sample) => {
  const base = {
    id: crypto.randomUUID(),
    type: sample.type,
    pinned: Boolean(sample.pinned),
    createdAt: now - sample.ago
  };

  if (sample.type === 'image') {
    return {
      ...base,
      hash: imageHash,
      imageFile,
      width: 1024,
      height: 1024
    };
  }

  return {
    ...base,
    hash: crypto.createHash('sha1').update(`text:${sample.text}`).digest('hex'),
    text: sample.text
  };
});

items.sort((a, b) => b.createdAt - a.createdAt);

fs.writeFileSync(
  path.join(dataDir, 'history.json'),
  JSON.stringify({ version: 1, items }, null, 0)
);

fs.writeFileSync(
  path.join(dataDir, 'settings.json'),
  JSON.stringify({ shortcut: 'Alt+Shift+V', maxItems: 200 }, null, 2)
);

console.log(`已生成演示数据: ${dataDir}（${items.length} 条）`);
