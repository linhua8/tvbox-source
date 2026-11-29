# LibreTV 电视版（Android TV APK）改造任务书

> 本文件由豆包在 LONG 电脑上生成，推送到此处是为了让 SAN 电脑上的 Antigravity 能直接读取上下文，不丢信息。
> 生成日期：2026-11-29
> 交付对象：Antigravity（SAN 电脑）
> 基线仓库：https://github.com/KeyRotate/LibreTV-App （Apache-2.0，Tauri 2.0）
> 目标产物：可直接装到电视上、用遥控器完整操作的 LibreTV-TV APK

---

## 〇、对话上下文（给 Antigravity 交代来龙去脉）

用户（龙青华）的需求演进：

1. 他此前做了 TVBox 系的「青华直播」，仿 TiviMate，但项目已放弃（源码目录已删除）。
2. 他问 LibreTV 有没有 TV 版。结论：**官方没有 TV 版**，本体是 Docker/Vercel 部署的网页应用；第三方有 `KeyRotate/LibreTV-App`（Tauri 2 重构，支持 Android/Windows/macOS/Linux）。
3. 他现在要求：**基于 LibreTV-App 做一个 TV 版 APK**，由 Antigravity 执行改造。
4. 交付的这台电视是 TCL（带 Google TV），另有国内创维酷开电视一台（刷机不可行，已确认）。目标装机对象是 Android TV / 电视盒子。

已在云主机上拉取源码实测的结论（不需要重复验证）：
- 框架：Tauri 2.0 + Vanilla JS + Tailwind
- 包名：`com.libretv.app`，minSdk 24
- `AndroidManifest.xml` **已有** `LEANBACK_LAUNCHER` 与 `android.software.leanback`(required=false)
- `MainActivity.kt` **已有**沉浸式全屏（applyImmersiveMode）
- **全工程零 `dispatchKeyEvent`**，即遥控器方向键完全未接管
- **无自定义焦点引擎**
- UI 为移动优先：横滑轮播 `overflow-x-auto`、底部固定导航（`pb-16`）、小尺寸卡片
- 播放器：DPlayer + hls.js（Web 播放，非原生 ExoPlayer）

---

## 一、目标与边界

**要做成**：电视桌面找到图标 → 点开进主页 → 只用遥控器上下左右+确定+返回，完成「浏览 → 搜索 → 详情 → 选集 → 播放 → 返回」，全程不需要鼠标、触屏、键盘。

**不做**（明确排除，别跑偏）：
- 不重写成原生 Kotlin/Compose 影视 App
- 不替换数据源架构，仍用现有解码接口体系
- 不把播放内核换成 ExoPlayer（见第七节风险）
- 不做手机版 UI 优化，改造后仍兼容手机，但以电视优先

---

## 二、技术难点与破解方案（动手前必须理解）

### 难点 1：Android WebView 会吞掉方向键

这是本项目最容易失败的地方。WebView 里 D-pad 上下左右默认被 WebView 自身焦点系统消费，**不一定**以 `keydown` 传给网页。只在 JS 里监听 `arrowup/arrowdown` 很可能一个字都收不到，表现为「按遥控器毫无反应」。

**破解**：Kotlin 层拦截 `dispatchKeyEvent`，翻译成 JS 事件注入 WebView。

```kotlin
// src-tauri/gen/android/app/src/main/java/<包名>/MainActivity.kt
override fun dispatchKeyEvent(event: KeyEvent): Boolean {
  val code = when (event.keyCode) {
    KeyEvent.KEYCODE_DPAD_UP    -> "ArrowUp"
    KeyEvent.KEYCODE_DPAD_DOWN  -> "ArrowDown"
    KeyEvent.KEYCODE_DPAD_LEFT  -> "ArrowLeft"
    KeyEvent.KEYCODE_DPAD_RIGHT -> "ArrowRight"
    KeyEvent.KEYCODE_DPAD_CENTER,
    KeyEvent.KEYCODE_ENTER      -> "Enter"
    KeyEvent.KEYCODE_BACK       -> "Back"
    else -> null
  } ?: return super.dispatchKeyEvent(event)

  if (event.action == KeyEvent.ACTION_DOWN) {
    Log.d("TVKEY", "intercept $code")
    injectKey(code)
    return true
  }
  if (event.action == KeyEvent.ACTION_UP) return true
  return super.dispatchKeyEvent(event)
}

private fun injectKey(name: String) {
  val js = """
    (function(){
      var ev = new KeyboardEvent('keydown', {
        key: '$name', code: '$name', bubbles: true, cancelable: true
      });
      document.dispatchEvent(ev);
      if (window.__tvKeyHandler) window.__tvKeyHandler('$name');
    })();
  """.trimIndent()
  runOnUiThread { evaluateJavascript(js, null) }
}
```

> Tauri 2 的 Activity 里取 WebView 实例的方式随版本有差异。若 `evaluateJavascript` 不可直取，改用 Tauri 事件桥（`@JavascriptInterface` 或 plugin `emit`），不要卡死在这里。**唯一目标：按键名能到达 JS**。先用 `Log.d` 验证按键被拦到，再验证 JS 收到。

### 难点 2：网页没有「焦点」概念

浏览器没有空间导航，必须自建焦点引擎：标记可交互元素，按几何位置算「下一个」。

```javascript
// public/js/tv-focus.js —— 新文件
(function () {
  const SELECTOR = '[data-tv], a, button, input, .carousel-item, .card';
  let current = null;

  function collect() {
    return Array.from(document.querySelectorAll(SELECTOR)).filter(el => {
      const r = el.getBoundingClientRect();
      return r.width > 4 && r.height > 4 && el.offsetParent !== null;
    });
  }

  function center(el) {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  function findNext(dir) {
    if (!current) return collect()[0];
    const c = center(current);
    let best = null, bestScore = Infinity;
    for (const el of collect()) {
      if (el === current) continue;
      const t = center(el);
      const dx = t.x - c.x, dy = t.y - c.y;
      let primary, secondary;
      if (dir === 'ArrowRight') { primary = dx; secondary = Math.abs(dy); }
      else if (dir === 'ArrowLeft') { primary = -dx; secondary = Math.abs(dy); }
      else if (dir === 'ArrowDown') { primary = dy; secondary = Math.abs(dx); }
      else { primary = -dy; secondary = Math.abs(dx); }
      if (primary <= 4) continue;
      if (secondary > Math.abs(primary) * 1.6) continue;
      const score = primary + secondary * 2.2;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    return best;
  }

  function setFocus(el) {
    if (!el) return;
    current = el;
    document.querySelectorAll('.tv-focused').forEach(n => n.classList.remove('tv-focused'));
    el.classList.add('tv-focused');
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
  }

  window.__tvKeyHandler = function (key) {
    if (key === 'Enter') { if (current) current.click(); return; }
    if (key === 'Back') {
      if (window.__tvOnBack && window.__tvOnBack()) return;
      history.back(); return;
    }
    const next = findNext(key);
    if (next) setFocus(next);
  };

  document.addEventListener('keydown', e => {
    if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter'].includes(e.key)) {
      e.preventDefault();
      window.__tvKeyHandler(e.key);
    }
  });

  document.addEventListener('DOMContentLoaded', () => {
    setTimeout(() => setFocus(collect()[0]), 400);
  });

  window.__tvRefocus = () => setFocus(collect()[0] || null);
})();
```

焦点样式（`public/css/tv.css` 新增）：

```css
.tv-focused {
  outline: 4px solid #ff4d8d !important;
  outline-offset: 3px;
  border-radius: 12px;
  transform: scale(1.06);
  transition: transform .12s ease-out;
  z-index: 3;
  box-shadow: 0 0 24px rgba(255,77,141,.55);
}
```

---

## 三、分阶段任务清单

### P0 —— 能装、能开、遥控器能走（不做完不算有 APK）

| # | 文件 | 改动 | 验收 |
|---|---|---|---|
| 1 | `src-tauri/tauri.conf.json` | `identifier` 改为自有包名（如 `com.qinghua.libretv`）；`windows[0]` 加 `fullscreen:true`、`width:1920`、`height:1080` | 编译出的包名正确 |
| 2 | `AndroidManifest.xml` | Activity 加 `android:screenOrientation="landscape"`；加 `<uses-feature android:name="android.hardware.touchscreen" android:required="false" />`；application 加 `android:banner="@drawable/tv_banner"` | 电视桌面显示图标与横幅，不报「不兼容」 |
| 3 | `res/drawable/tv_banner.png`（新增） | 320×180 PNG，深色底 + LibreTV 字标 | 启动器横幅清晰 |
| 4 | `MainActivity.kt` | 按难点 1 加 `dispatchKeyEvent` + `injectKey`，先 `Log.d("TVKEY")` 打点 | logcat 能看到按键被拦截 |
| 5 | `public/js/tv-focus.js`（新增） | 焦点引擎（难点 2） | 主页方向键能在卡片间移动，红框跟随 |
| 6 | `index.html` / `watch.html` / `player.html` | 引入 `tv-focus.js`、`tv.css` | 三个页面都能移动焦点 |
| 7 | 各页面初始化 | 加载后调 `__tvRefocus()`；tab 切换后再调 | 进新页面焦点落在第一张卡片 |

### P1 —— 十英尺界面（决定能不能用）

| # | 位置 | 改动 |
|---|---|---|
| 8 | 首页 | 横滑轮播 `overflow-x-auto` → `grid grid-cols-5 gap-4`，去掉横滑，靠焦点上下走 |
| 9 | 全局字号 | 正文 `text-sm/base` → `text-lg/xl`；标题 `text-xl` → `text-3xl`；卡片标题 ≥24px |
| 10 | 底部导航 | 改顶部横向 tab（主页/搜索/收藏/设置），底部固定栏在电视上会卡焦点 |
| 11 | 卡片 | 统一 `aspect-[2/3]`，宽 ≥260px；hover 效果改由 `.tv-focused` 生效（TV 无 hover） |
| 12 | 搜索页 | 加虚拟键盘（字母网格+数字），否则遥控器无法输入；至少支持拼音首字母 |
| 13 | 详情页 | 选集改横向一排，`Enter` 直接播；焦点默认落在「播放」 |
| 14 | 安全边距 | 全局 `px-12 py-8`，防电视过扫描切边 |

### P2 —— 播放器与体验打磨

| # | 内容 | 说明 |
|---|---|---|
| 15 | DPlayer 键位 | 左/右 `seek(-10/+10)`；确定 `toggle()`；上键唤出控制条；返回退出播放 |
| 16 | 控件放大 | DPlayer 控制条 scale 至 1.5 倍 |
| 17 | 返回栈 | `__tvOnBack` 按优先级：播放器 → 详情 → 列表 → 主页 → 再按退出 |
| 18 | 首屏性能 | 豆瓣接口数据量大，加骨架屏 + 首屏只拉 12 条 |
| 19 | 记住进度 | 本地存播放位置，重启续播 |
| 20 | 长按快进 | 长按右键连续快进（可选） |

---

## 四、构建与签名

**依赖**：Node 18+、Rust（`rustup target add aarch64-linux-android armv7-linux-androideabi`）、Android SDK（platform 34 + build-tools）、NDK 26+、JDK 17，环境变量 `NDK_HOME` / `JAVA_HOME` / `ANDROID_HOME`。

```bash
npm install
npx tauri android init          # 已有 gen/android，结构完整可跳过
npx tauri android build --apk   # 产物在 src-tauri/gen/android/app/build/outputs/apk/
```

**签名**：沿用现有 keystore `long.jks`（别名与密码向用户索取；LONG 电脑上已归档到 `D:\\龙影TV-归档\\long.jks`）。

```bash
apksigner sign --ks long.jks --out LibreTV-TV-v1.0.0.apk LibreTV-TV-unsigned.apk
apksigner verify --print-certs LibreTV-TV-v1.0.0.apk
```

**产物**：armv7 与 arm64 两个 APK（盒子多为 armv7，电视本体多为 arm64）。

---

## 五、验收清单（逐条打勾）

1. 电视桌面出现图标，横幅正常，不显示「手机应用」
2. 冷启动 ≤8 秒进主页（弱盒子放宽到 12 秒）
3. 方向键四向移动无死锁，焦点不丢失、不走出屏幕
4. 首页 5 列卡片，焦点到边缘自动滚动
5. 搜索页不接键盘也能输入片名
6. 详情 → 选集 → 播放，全链路只用遥控器
7. 播放中：确定暂停/继续，左右快退快进 10 秒，返回退出
8. 返回键层级正确，主页再按返回才退出 App
9. 横屏锁定，不出现竖屏
10. 连续操作 10 分钟不卡顿、不闪退
11. 1080p 实机验证（有 4K 机再加一台）

---

## 六、风险（提前知道）

1. **WebView 方向键不可靠**——最大不确定项。若 `injectKey` 后 JS 仍收不到，退路是 Kotlin 侧直接维护焦点索引（把可聚焦元素顺序 dump 给原生），改动翻倍。**先做一天按键链路验证，再决定是否投 P1。**
2. **播放性能不如原生**——DPlayer + hls.js 靠 WebView 软解，4K 高码率会掉帧发烫。看 4K 还是走 TVBox 那套。LibreTV 定位是「网页源补充」，不是主力。
3. **数据源不受控**——依赖第三方解码接口，接口一改就白屏，改代码救不了，需在设置页加源可用性检测。
4. **Tauri Android 首次构建很重**——要下 Rust 交叉编译工具链 + NDK，顺利 30 分钟，网络差可能两小时。**动手前先确认 SDK/NDK 齐全**，别改完代码卡在构建。
5. **不要做的事**——不要改用 React Native/Flutter 重写；不要拆 TV/手机两个工程；不要在没实机的情况下凭截图判断焦点可用。

---

## 七、执行顺序

```
第 1 步（半天）：环境自检 —— Rust/SDK/NDK/JDK 全齐，能编出原版 APK 装到电视并打开
第 2 步（1 天）：按键链路打通 —— dispatchKeyEvent 拦截 → JS 收到 → 焦点移动（只做首页一个页面）
第 3 步（判断点）：成功则继续；失败则评估风险 1 的退路方案，再决定是否投 P1
第 4 步（2 天）：P0 剩余 + P1 首页/详情/搜索
第 5 步（1 天）：P2 播放器键位与返回栈
第 6 步（半天）：双架构打包、签名、实机验收
```

---

## 八、交付物

- `LibreTV-TV-v1.0.0-armv7.apk`、`LibreTV-TV-v1.0.0-arm64.apk`
- 改造后源码（含 `tv-focus.js`、`tv.css`、改过的 `MainActivity.kt`、`AndroidManifest.xml`）
- 一页说明：装哪个包、怎么装、怎么验证焦点
- 已知问题列表（不强求全绿，但要如实写）
