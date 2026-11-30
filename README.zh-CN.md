# ClipShelf

<p align="center">
  <img src="build/icon.png" width="96" height="96" alt="ClipShelf 图标" />
</p>

<p align="center">
  轻量的本地剪贴板历史工具 · macOS / Windows
</p>

<p align="center">
  <strong>简体中文</strong> | <a href="README.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/MrZhang3512/clipboard-manager/releases/latest"><img src="https://img.shields.io/badge/download-Windows%20x64-6d5ce7?style=for-the-badge&logo=windows&logoColor=white" alt="下载 Windows 版" /></a>
  <img src="https://img.shields.io/badge/macOS-%E5%90%8E%E7%BB%AD%E8%A1%A5%E5%85%85-lightgrey?style=for-the-badge&logo=apple&logoColor=white" alt="macOS 版本后续补充" />
</p>

<p align="center">
  <a href="#功能">功能</a> ·
  <a href="#下载安装">下载安装</a> ·
  <a href="#数据与隐私">数据与隐私</a> ·
  <a href="#开发">开发</a> ·
  <a href="#打包">打包</a>
</p>

---

复制过的文本和图片会自动记录，随时用全局快捷键唤出、搜索、一键复制回去。

**所有数据只保存在这台电脑上，不上传、不同步、不加密。**

<table>
  <tr>
    <td width="50%"><img src="docs/images/list-light.png" alt="列表（浅色）" /></td>
    <td width="50%"><img src="docs/images/list-dark.png" alt="列表（深色）" /></td>
  </tr>
  <tr>
    <td align="center">列表与日期分组（浅色）</td>
    <td align="center">列表与日期分组（深色）</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/settings-light.png" alt="设置（浅色）" /></td>
    <td width="50%"><img src="docs/images/settings-dark.png" alt="设置（深色）" /></td>
  </tr>
  <tr>
    <td align="center">设置：快捷键、存储、清理</td>
    <td align="center">不限条数模式（深色）</td>
  </tr>
</table>

## 功能

- **自动记录**复制的文本与图片，重复内容自动去重并置顶
- **按日期分组**：今天 / 昨天 / 11 月 27 日，滚动时日期头吸顶
- **全局快捷键**随时打开，默认 `Alt + Shift + V`，可直接按键录制修改
- **实时搜索**，按「文本 / 图片 / 收藏」筛选，关键词高亮
- **收藏**重要内容，收藏项不计入数量上限，也不会被自动清理
- **保留条数**可选 50 ~ 2000 条，或选择「不限条数」
- **键盘操作**：`↑` `↓` 选择，`Enter` 复制，`Delete` 删除，`Esc` 隐藏
- 点选条目即复制回剪贴板，并自动隐藏窗口；窗口失焦也会自动收起
- **托盘常驻**，关闭窗口不退出（右键托盘图标可退出）
- **固定在最上层**：点右上角图钉按钮，窗口常驻所有窗口之上，适合边看边粘贴；固定时不会因失焦或复制而自动隐藏
- **两种清理粒度**：清空历史保留设置，或彻底删除全部本地数据
- 跟随系统浅色 / 深色主题

### 快捷键

| 按键 | 作用 |
| --- | --- |
| `Alt + Shift + V` | 打开 / 隐藏窗口（可自定义） |
| `/` 或 `Ctrl/⌘ + F` | 聚焦搜索框 |
| `↑` `↓` | 选择上一条 / 下一条 |
| `Enter` | 复制选中条目并隐藏窗口 |
| `Delete` | 删除选中条目 |
| `Esc` | 清空搜索，或隐藏窗口 |
| `Ctrl/⌘ + ,` | 打开设置 |

## 下载安装

| 平台 | 安装包 | 状态 |
| --- | --- | --- |
| **Windows x64** | [ClipShelf-1.0.0-win-x64.exe](https://github.com/MrZhang3512/clipboard-manager/releases/download/v1.0.0/ClipShelf-1.0.0-win-x64.exe) | ✅ 已发布 |
| macOS（Apple Silicon / Intel） | — | 🚧 后续补充 |

全部版本见 [Releases](https://github.com/MrZhang3512/clipboard-manager/releases)。

安装包未做代码签名。Windows 若提示「已保护你的电脑」，点「更多信息 → 仍要运行」即可。

### 从源码运行

需要 Node.js 18+。

```bash
git clone https://github.com/MrZhang3512/clipboard-manager.git
cd clipboard-manager
npm install
npm start
```

## 数据与隐私

所有数据都是本地明文文件，位于系统用户数据目录：

| 平台 | 路径 |
| --- | --- |
| Windows | `%APPDATA%\ClipShelf\data\` |
| macOS | `~/Library/Application Support/ClipShelf/data/` |

```
data/
├── history.json   历史记录（明文 JSON，按日期分组）
├── settings.json  设置（明文 JSON）
└── images/        图片条目（.png）
```

设置 → 存储 → 「打开」可直接打开该目录。

`history.json` 结构（版本 2）：

```json
{
  "version": 2,
  "days": [
    {
      "date": "2026-11-30",
      "items": [
        {
          "id": "b289ebfa-8d3e-4850-9cf7-885e3c20a865",
          "type": "text",
          "hash": "3b4c0025dc5d62b1bc526fb202af4e29e3467e1d",
          "text": "复制的内容",
          "pinned": false,
          "createdAt": 1796009288278
        }
      ]
    }
  ]
}
```

- `days` 按日期倒序，日期桶内按时间倒序；`date` 使用**本地时区**的 `YYYY-MM-DD`
- 旧版本 `{ "version": 1, "items": [...] }` 在启动时自动迁移，不会丢数据

### 两种清理方式的区别

| 操作 | 删除历史与图片 | 删除设置 | 结果 |
| --- | --- | --- | --- |
| 清空历史记录 | ✅ | ❌ | 快捷键、保留条数等设置保持不变 |
| 删除全部本地数据 | ✅ | ✅ | 快捷键与保留条数恢复为默认值 |

两个操作都需要二次确认，且无法撤销。

### 隐私说明

- 数据不上传、不同步、**不加密**——任何能读到你用户目录的程序都能读到明文内容
- 应用启动时不会保存启动前已存在于剪贴板中的内容（避免把密码等旧内容记入历史）
- 渲染进程不接触文件系统，图片通过自定义 `clipimg://` 协议从本地目录读取

## 开发

```bash
npm install          # 安装依赖
npm start            # 启动应用
npm test             # 存储层单元测试
npm run icons        # 重新生成图标（零依赖，输出 ico / icns / png）
```

### 自检

端到端自检（会操作系统剪贴板，运行前请先保存剪贴板内容）：

```bash
# Windows
set CLIPSHELF_E2E=1 && npx electron .

# macOS / Linux
CLIPSHELF_E2E=1 npx electron .
```

界面自检（不读写系统剪贴板，剪贴板被其他程序占用时也能跑）：

```bash
# Windows
set CLIPSHELF_E2E=1 && set CLIPSHELF_E2E_FILE=e2e-ui && npx electron .

# macOS / Linux
CLIPSHELF_E2E=1 CLIPSHELF_E2E_FILE=e2e-ui npx electron .
```

以上自检和下面的截图模式都**只使用独立的数据目录**，不会碰你正在使用的真实数据；
未指定 `CLIPSHELF_USER_DATA` 时会自动落到系统临时目录，退出时清理。

多显示器几何自检（把窗口依次移到每块屏，确认逻辑尺寸保持 460×680，
适合双屏 + 混合缩放的环境）：

```bash
# Windows
set CLIPSHELF_E2E=1 && set CLIPSHELF_E2E_FILE=geometry-check && npx electron .

# macOS / Linux
CLIPSHELF_E2E=1 CLIPSHELF_E2E_FILE=geometry-check npx electron .
```

### 截图

```bash
# Windows
set CLIPSHELF_SMOKE=1
set CLIPSHELF_SCREENSHOT=%CD%\.tmp\shot.png      # 输出路径
set CLIPSHELF_SCREENSHOT_VIEW=settings           # 可选：先打开设置页
set CLIPSHELF_THEME=dark                         # 可选：light / dark
npx electron .
```

演示数据可用 `node test/seed-demo.js <数据目录>` 生成。

## 打包

```bash
npm run pack         # 未压缩的应用目录（当前平台）
npm run dist:win     # Windows 安装包（NSIS .exe）
npm run dist:mac     # macOS 安装包（.dmg，需在 macOS 上执行）
```

产物输出到 `release/`。`dmg` 只能在 macOS 上构建，Windows 安装包需在 Windows 上构建。

发布新版本：

```bash
git tag -a v1.0.1 -m "ClipShelf v1.0.1"
git push origin v1.0.1
# 然后在 GitHub Releases 页面附上 release/ 下对应的安装包
```

## 技术说明

- **Electron + 原生 HTML/CSS/JS**，无前端框架，无运行时依赖
- 主进程负责剪贴板轮询（800ms）、全局快捷键、托盘与本地存储
- 剪贴板热路径先比对位图指纹，只在内容真正变化时才编码 PNG
- 渲染进程启用 `contextIsolation` + `sandbox`，仅通过 preload 暴露最小 API 集合
- 图片通过自定义 `clipimg://` 协议读取，页面本身不接触文件系统
- 数据写入采用防抖 + 临时文件原子替换，避免中途崩溃损坏文件

## 目录结构

```
├── assets/            应用与托盘图标
├── build/             打包用图标（ico / icns / png）
├── docs/images/       README 截图
├── scripts/           图标生成脚本
├── src/
│   ├── main/          主进程：main.js（窗口/托盘/快捷键/IPC）、store.js（本地存储）
│   ├── preload/       preload 脚本
│   └── renderer/      界面（HTML / CSS / JS）
└── test/              单元测试、端到端自检、截图数据
```

## 许可证

[MIT](LICENSE)
