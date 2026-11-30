'use strict';

/**
 * 多显示器几何自检：把窗口依次移到每块屏幕上，确认逻辑尺寸保持 460×680。
 *
 * 用法：
 *   CLIPSHELF_E2E=1 CLIPSHELF_E2E_FILE=geometry-check npx electron .
 *
 * 只有一块屏的机器也能跑（只验证当前屏），主要用于在真实的
 * 多屏 + 混合缩放环境下复现/验证跨屏尺寸问题。
 */

const assert = require('node:assert/strict');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const EXPECTED = [460, 680];
const EPS = 2;

const results = [];

async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err.message });
    console.error(`  ✗ ${name}\n    ${err.message}`);
  }
}

function sizeOf(ctx) {
  return ctx.win.getSize();
}

function assertSizeClose(actual, message) {
  assert.ok(
    Math.abs(actual[0] - EXPECTED[0]) <= EPS && Math.abs(actual[1] - EXPECTED[1]) <= EPS,
    `${message}：期望 ${EXPECTED.join('x')}（±${EPS}），实际 ${actual.join('x')}`
  );
}

async function run(ctx) {
  const geometry = global.__clipshelfGeometry;
  if (!geometry) {
    console.error('未找到几何钩子，请确认以 CLIPSHELF_E2E=1 启动');
    return false;
  }

  ctx.showWindow();
  await sleep(600);

  const displays = geometry.displays();
  console.log('\nClipShelf 多屏几何自检\n');
  console.log('检测到显示器：');
  for (const display of displays) {
    console.log(
      `  - ${display.label || display.id}: ${display.bounds.width}x${display.bounds.height}` +
        ` @ ${display.scaleFactor}x（可用区 ${display.workArea.width}x${display.workArea.height}）`
    );
  }
  console.log('');

  await check('初始逻辑尺寸为 460×680', async () => {
    assertSizeClose(sizeOf(ctx), '初始尺寸');
  });

  for (const display of displays) {
    const label = `${display.label || display.id} @${display.scaleFactor}x`;
    const area = display.workArea;
    const centerX = area.x + Math.round((area.width - EXPECTED[0]) / 2);
    const centerY = area.y + Math.round((area.height - EXPECTED[1]) / 2);

    await check(`移到 ${label} 后尺寸不变`, async () => {
      geometry.moveTo(centerX, centerY);
      await sleep(900);
      assertSizeClose(sizeOf(ctx), `在 ${label} 上`);

      const state = geometry.state();
      assert.deepEqual(
        [state.desired.width, state.desired.height],
        EXPECTED,
        `目标尺寸被改写成了 ${state.desired.width}x${state.desired.height}`
      );
    });
  }

  // 在每块屏之间来回移动两次，确认不会逐次漂移
  if (displays.length > 1) {
    await check('在两块屏之间往返后尺寸仍不变', async () => {
      const [first, second] = displays;
      for (let round = 0; round < 2; round += 1) {
        for (const display of [second, first]) {
          const area = display.workArea;
          geometry.moveTo(
            area.x + Math.round((area.width - EXPECTED[0]) / 2),
            area.y + Math.round((area.height - EXPECTED[1]) / 2)
          );
          await sleep(850);
        }
      }
      assertSizeClose(sizeOf(ctx), '往返后');
      assert.deepEqual(
        [geometry.state().desired.width, geometry.state().desired.height],
        EXPECTED,
        '往返后目标尺寸被改写'
      );
    });
  }

  const failed = results.filter((entry) => !entry.ok);
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed\n`);
  return failed.length === 0;
}

module.exports = { run };
