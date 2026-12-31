# UI / UX 设计规范

> 改动界面（颜色、字体、间距、圆角、动效、交互）之前先读这份文档。
> 令牌的唯一定义处：`src/theme/themes.ts`（颜色）、`src/theme/tokens.ts`（间距/圆角/字体/投影）、`src/theme/motion.ts`（动效）。

## 视觉方向：低饱和深灰（默认石墨 · 雾蓝）；墨蓝 · 黄铜保留为可选主题

这不是一个“AI 味”通用模板（浅灰底 + 白卡片 + 橙色强调 + 通篇圆角），而是有明确意向的个人账本：

- **默认深色，且不是黑色背景**：默认方向「石墨 · 雾蓝」——中性石墨灰画布 `#16181B`，一级表面 `#1E2125`，二级表面 `#262A30`，靠明度阶梯 + 发丝描边分层；低饱和雾蓝 `#9DB4CE` 作强调（只做描边、细线、小面积高光与每屏的主 CTA）。同系还有「板岩 · 灰绿」「石墨 · 银白」，以及可选的「墨蓝 · 黄铜」。
- **浅色是暖纸**：画布 `#F4F2ED`、纯白表面，主色改为深琥珀 `#AD5008`，保证主色当文字/图标时在白底上可读（旧版 `#F59E0B` 在白底上只有约 2.2:1）。
- **数据优先**：金额用 tabular-nums，大字号收紧字距；文字层级靠字号 + 字重 + 行高成组变化，而不是到处加边框和阴影。
- **少即是多**：删掉不承载信息的装饰（重复的占比条、满屏卡片描边）；区块之间用发丝分隔线 + 留白分组。
- **动效随手**：按下即有反馈（`ScalePressable`，45ms 快速下沉 + 弹簧回弹）；动效参数只取 `motion` 令牌。

## 颜色

| 令牌 | 深色默认（石墨 · 雾蓝） | 浅色（暖纸） | 用途 |
| --- | --- | --- | --- |
| `background` | `#16181B` | `#F4F2ED` | 画布 |
| `card` | `#1E2125` | `#FFFFFF` | 一级表面（卡片/分组列表/页签栏） |
| `raised` | `#262A30` | `#FFFFFF` | 二级表面（未选中的 chip / 浮起块 / 开关滑块） |
| `selection` | `#2D323A` | `#F5EDE0` | 不透明选中底（分段控件/页签胶囊/选中 chip） |
| `border` | `#343942` | `#E5E1D8` | 发丝描边/分隔线（保持 6 位 hex，供 `withAlpha` 与字符串拼接） |
| `rail` | `withAlpha(text, 0.12)` | `withAlpha(text, 0.08)` | 进度轨道底色 |
| `text` / `textSecondary` | `#E8EBEF` / `#9AA3AE` | `#17202B` / `#5D6B7A` | 文字 |
| `primary` / `onPrimary` | `#9DB4CE` / `#14171B` | `#AD5008` / `#FFFFFF` | 主强调色 / 其上的文字 |
| `expense` / `income` / `transfer` / `warning` | `#D48F88` / `#8FB7A2` / `#7E9BC0` / `#C9B780` | `#C81E1E` / `#047857` / `#2563EB` / `#8F5605` | 语义数据色 |

可选深色主题（`ThemePref` / `resolveTheme`，都在 `src/theme/themes.ts`）：

| pref | 名称 | background | card | raised | selection | border | primary / onPrimary |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `graphite`（默认） | 石墨 · 雾蓝 | `#16181B` | `#1E2125` | `#262A30` | `#2D323A` | `#343942` | `#9DB4CE` / `#14171B` |
| `slate` | 板岩 · 灰绿 | `#141819` | `#1C2223` | `#252C2D` | `#2D3535` | `#343E3E` | `#94B5A5` / `#101716` |
| `mono` | 石墨 · 银白 | `#131415` | `#1B1C1E` | `#242629` | `#2C2F33` | `#35383D` | `#D2D5DA` / `#16181B` |
| `dark` | 墨蓝 · 黄铜 | `#0E1827` | `#182840` | `#223452` | `#263C5C` | `#2A3E5C` | `#D6A54A` / `#101827` |

各主题的语义色在 `themes.ts` 内成组定义（低饱和深色系都降低了语义色饱和度）；浅色三套（暖纸 / 青瓷 / 薄荷）暂时不改。

规则：

- **语义色色相跨主题不变（红=支出、绿=收入、蓝=转账、黄=告警），明度按底色分两档**；`src/theme/__tests__/action-contrast.test.ts` 守住主色/语义色与 `onPrimary` 的 4.5:1 对比度。
- 除 `themes.ts` 与分类/账户自带的业务色外，**不写死颜色**；半透明一律用 `withAlpha(token, alpha)`，不要拼 `${hex}33`。
- 卡片/分组列表/弹层表面统一用 `borderWidth: StyleSheet.hairlineWidth` + `borderColor: colors.border` 分层，深浅色一致。
- **禁止用 `withAlpha(primary, …)` 做选中底/大面积底色**：强调色半透明叠在深色底上数学上会发灰发浑；选中态用不透明的 `colors.selection` + `colors.primary` 文字/图标，主 CTA 用实心 `colors.primary` + `colors.onPrimary`。
- **语义色只表达数据（支出/收入/转账/告警）**，不拿来当选中态填充色（选中态统一 `selection` / `primary`）。

## 字体（`typography`）

| 名称 | 字号/行高/字重 | 用途 |
| --- | --- | --- |
| `largeTitle` | 24/30/700，-0.4 | 一级页签页头标题 |
| `display` | 36/42/700，-0.8 | 看板主金额 |
| `hero` | 30/36/700，-0.6 | 资产总览大数字 |
| `heading` | 20/26/700，-0.3 | 页面标题 |
| `section` | 17/24/700，-0.2 | 看板区块标题 |
| `title` | 16/22/600，-0.1 | 卡片标题、弹窗标题 |
| `body` / `bodyStrong` | 15/22 | 列表主文案 |
| `callout` / `calloutStrong` | 14/20 | 次要信息 |
| `subhead` | 13/18/500 | 行内强调、标签 |
| `footnote` | 12/17/400 | 副标题、辅助说明 |
| `caption` | 11/15/500，+0.2 | 分组小标题（中文加 0.4 tracking）、图例 |
| `overline` | 11/14/600，+0.6 | 主视觉卡顶部小标题 |

- 所有金额/统计数字都带 `fontVariant: ['tabular-nums']`。
- 大字号负 tracking、小字号正 tracking，不要所有字号用同一个 `letterSpacing`。
- 新增 UI 优先取令牌，不新增 13.5、12.5 之类的碎字号。

## 间距与圆角

- 4pt 阶梯：`spacing` = 2 / 4 / 8 / 12 / 16 / 20 / 24 / 32；页面左右留白统一 16，区块间 16–20，卡片内边距 16–18。
- 圆角：`radius` = 6 / 10 / 12 / 16 / 20 / 28 / 999。控件 12、卡片 16、主视觉卡/大卡 20、底部 sheet 28、胶囊 999。
- 触控目标最小 44×44（视觉不够小时用 `hitSlop`）。

## 动效（`motion`）

- **按压反馈**：可点区域一律有按下反馈（`ScalePressable` 或现有按钮组件），按下 45ms 到 0.97，松手弹簧回弹（`spring.snappy`）。
- **曲线**：进入/退出/按压用 `Easing.bezier(...motion.curve.out)`（`[0.23, 1, 0.32, 1]`），屏幕上移动用 `motion.curve.inOut`；**禁止 `Easing.in(...)` 做 UI 元素入场，禁止 `Easing.out(Easing.cubic)` 这类弱缓动**。
- **时长**：常规 UI ≤300ms（`motion.fast/base/tab`）；sheet 用 `sheetEnter/sheetExit` + `sheetCurve`（`[0.32, 0.72, 0, 1]`，iOS sheet 曲线）。
- **缩放类入场**用 `components/motion/enter.ts` 的 `softZoomIn/softZoomOut`（`scale 0.95 → 1` + 强 ease-out），不要用 Reanimated 内置 `ZoomIn/ZoomOut`。
- **工具选择**：离散状态用 timing/CSS transition；跟手拖拽/可中断手势用 shared value + spring；列表行不用 `entering`（用容器或 `itemLayoutAnimation`）。
- 禁止从 `scale(0)` 入场（最少 `scale(0.95)` + `opacity: 0`）；禁止在 render 中读写 shared value；手势回调里每帧 `setState`/`scheduleOnRN`。
- 减弱动态效果（`ReduceMotion.System`）随动画一起处理：保留不透明度变化，去掉位移、缩放与回弹。

## 交互原则

- **按下即响应**：反馈发生在 press-in，不是松手才出现。
- **默认深色**：`DEFAULT_THEME_PREF = 'graphite'`（石墨 · 雾蓝），未保存偏好时启动就是低饱和石墨灰深色主题；“跟随系统”、其它深色方向、墨蓝 · 黄铜及浅色主题可在「我的 → 外观」选择。
- **空间一致**：弹层/页面从哪来回到哪去；sheet 底部滑入；页签切换沿用可中断横滑 pager。
- **状态完整**：每个数据区块都要有加载（`QueryNotice`）、错误重试、空态；不要只画满数据态。
- **去掉无信息量的装饰**：一个区块里同一种数据只表达一次；图标只在该出现的位置出现。

## 评审方式（沿用 AI 设计方法论）

- 先发散再收敛：默认可交付的是具体风格方向的结果，不是“高级、干净”的泛化描述。
- 用**没有项目包袱的评审视角**按最挑剔的标准打分（10 分制，9 分以上过线）：直接看截图/代码，指出层级、对比度、对齐、动效、冗余问题，并迭代到过线。
- 最终删到只剩有用的部分：每个保留的元素都要能说出它承载的信息或交互。

## 参考

- Emil Kowalski, [emilkowalski/skills](https://github.com/emilkowalski/skills)：`emil-design-eng`、`animate-expo`、`apple-design`、`mobile-native`、`learn-taste`。
- 《如何使用 AI 做出顶级的 UI 设计》：双钻石发散-聚焦、具体风格指令、无历史包袱评审 agent、删到只剩有用的部分。
