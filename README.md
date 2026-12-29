# 异形红包工坊 · 微信红包封面网页版

把 `Return7-T/wechat-hongbao` 的 Node + sharp 命令行管线，完整移植成**纯浏览器单页**：
上传一张透明母图 → 在浏览器本地切出封面图、封面挂件、气泡挂件 → 导出一套可直接提审微信红包封面开放平台的 ZIP。
**无后端、无上传、可离线**，电脑和手机浏览器都能用。

在线体验：<https://hongbao-cover-studio-30797.app.workbuddy.host/?sharecode=65R2DSJ5PB>

> 导出的 ZIP 只是上传素材。要在微信里真正用起来，需要到 [微信红包封面开放平台](https://cover.weixin.qq.com) 用合规主体（企业认证号，或个人号/视频号粉丝 ≥100 等）上传并过审。

---

## 一、它做什么

| 环节 | 说明 |
|---|---|
| 上传母图 | 透明背景的整物插画（建议比例接近 1053:1746）；也可点「载入示例」先用橘猫福袋试手 |
| 主体分段 | 三个滑块决定物件哪一段被放大成主角；「自动估算」按行覆盖率找主体、自动选中心 |
| 蒙版 / 底色 | 用物件外缘主色或自选颜色填平透明空隙；可调文字衬底暗部浓度 |
| 腰封过渡 | 整张挂件坐标里指定起始行（1040–1300），把红底渐隐到腰封色，避免深红底出现方块 |
| 气泡挂件 | 可开关；从母图缩略版裁出中段和上下段，中间 216 行保持全透明 |
| 实时预览 | 拆红包（封面 + 挂件叠合）与聊天气泡两种预览，可切「长提示 / 隐藏界面 / 隐藏挂件」；窄屏自动切单列 |
| 导出 | 一条 ZIP：封面图、封面挂件、气泡挂件、`report.json`（尺寸 / 体积 / 越界几何预警） |
| 照片套框 | 顶部第二个标签是上游自带的「一图成红包」原图试装页（`photo.html`） |

## 二、产出规格（与官方上传要求一致）

| 文件 | 像素 | 体积 | 说明 |
|---|---|---|---|
| `upload/封面图.jpg` | 957×1278 | ≤ 500 KB | 必填，JPEG |
| `upload/封面挂件.png` | 1053×1746 | ≤ 300 KB | 选填，透明 PNG；模板避让框（x 144–908，y 1326–1625）内无非透明像素 |
| `upload/气泡挂件.png` | 480×384 | ≤ 300 KB | 选填，透明 PNG；y 96–311 全透明 |

ZIP 内同时附 `report.json`：各文件尺寸、字节数、挂件可见像素 / 越界像素 / 几何预警计数、气泡带区检查结果。

## 三、本地使用

```sh
# 直接打开（无需构建）
open index.html                 # macOS；Windows/Linux 双击即可

# 改完 src 后重建单文件 index.html（无任何 npm 依赖，Node ≥ 20）
node build.mjs
```

部署：把 `index.html`、`photo.html`、`sample-master.png` 放在同一目录，任意静态托管即可（或直接放 GitHub Pages）。

## 四、目录结构

```
index.html            构建产物：模板 + 样式 + app.js + fflate + qrcode 全部内联（约 141 KB）
photo.html            上游「一图成红包」原图试装页（单文件，2.5 MB）
sample-master.png     示例母图：橘猫福袋（1053×1746 透明 PNG，生图后缩放）
build.mjs             把 src 内联成 index.html 的构建脚本（零依赖）
verify.mjs            无头 Chrome 端到端验证：跑真实页面流程，与上游 Node 版产物逐像素对比（可选）
src/
  app.js              全部应用逻辑：读图 → 主体分段 → 画布合成 → PNG/JPEG 编码 → ZIP → 预览/二维码
  style.css           样式
  index.template.html 页面骨架（占位符 {{css}} {{js}} {{lib}} {{qr}}）
  vendor/
    fflate.umd.js     ZIP 与 zlib 压缩（MIT，0.8.2）
    qrcode.js         分享二维码（MIT，qrcode-generator 2.0.4）
    fflate.LICENSE
```

## 五、移植实现要点

- **渲染**：sharp 的 resize / extract / composite 全部换成 Canvas 2D；`imageSmoothingQuality = 'high'` 做缩放，主体分段按横向缩放倍率反推纵向倍率。
- **PNG 编码器**：自写，RGBA 8-bit，逐行在 None/Sub/Up/Paeth 里挑残差和最小的一种滤波，`fflate.zlibSync(level 9)` 压缩。Paeth 的滤波类型号是 4（写成 3 会让整行解码错位、看图器花屏）。
- **体积控制**：封面挂件超出 300 KB 时走中位切分调色板量化（256 色）再编码；JPEG 用二分质量逼近 500 KB 上限（实测 160–360 KB）。
- **自动估算**：按行统计 alpha 覆盖率找主体段（长于 12% 高的连续区块），再在水平方向按 alpha 加权质心选中心；只在换图 / 切模式时估算，不覆盖手动参数。
- **导出**：`fflate.zipSync` 打包；`report.json` 里给出 bounds、可见像素、`nearUiPixels`、`waistBoxPixels` 等几何预警（不能替代手机上肉眼检查）。
- **二维码**：`qrcode-generator` 生成 SVG，内容取当前页面地址（带 `?sharecode=`），不依赖外网服务。

## 六、验证

`node verify.mjs` 用无头 Chrome 打开真实页面，载入同一张母图、同一组参数，导出后与上游 Node 管线产物逐像素对比：

| 产物 | 结果 |
|---|---|
| 封面图.jpg | RGB 平均差 0.83，最大 25（JPEG 编码器差异） |
| 封面挂件.png | alpha 平均差 0.083；双方不透明区 RGB 平均差 1.79（缩放抗锯齿的 1px 边缘） |
| ZIP 导出 | 约 0.3 s，回读校验通过，页面无 JS 异常 |

> `verify.mjs` 依赖上游 Node 工具链（sharp + 参考产物），需用环境变量 `HONGBAO_WS` 指向你本地的 `wechat-hongbao` 工作目录；不跑验证不影响页面本身使用。

## 七、已知限制

- iPhone Safari 下载 zip 会落到「文件」App，解压后上传后台仍需电脑或第三方解压工具；安卓 Chrome 与桌面浏览器直接下载即可。
- 挂件坐标按上游示例 PSD 的约定（主图取 (48,114) 的 957×1278）做起点，如果平台判定挂件侵入不可编辑区，去掉挂件只传封面图即可——挂件本为选填。
- 界面只处理静态图（不生成动态挂件帧序列）；动态挂件的官方帧序列要求见上游 `references/export.md`。

## 八、致谢与许可

- 管线设计、设计规范与 `photo.html` 来自 **[Return7-T/wechat-hongbao](https://github.com/Return7-T/wechat-hongbao)**（MIT）。
- 依赖：`fflate`（MIT）、`qrcode-generator`（MIT）。
- 本项目代码以 MIT 许可发布，见 [LICENSE](LICENSE)；上游与第三方库署名见 [NOTICE.md](NOTICE.md)。
