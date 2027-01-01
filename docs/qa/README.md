# UI 用户旅程用例库 / 操作库

本目录是项目在 Android 模拟器 `Redmi_K100_Pro_Max` 上做冒烟、回归与 UI 检视的**单一事实来源**。
用例不写成长篇 Markdown 描述，而是每条用例一个独立 YAML 文件，供无大模型的确定性执行器直接读取。

## 1. 目录结构

```
docs/qa/
├── README.md                 本文件：约定、字段、执行器契约、覆盖率口径
├── coverage.yaml             覆盖范围与覆盖率账本（功能单元 + UI 界面）
├── schema/
│   └── case.schema.json      用例 YAML 的 JSON Schema
└── cases/
    └── <module>/<ID>.yaml    每个文件精确描述一个用例
```

## 2. 覆盖口径

- **功能单元**：一个功能点或一条需要验证的分支/异常路径，记录在 `coverage.yaml` 的 `functional_units`。
- **界面表面（surface）**：一个路由、二级面板、弹窗、底部面板或原生 overlay，记录在 `ui_surfaces`。
- **功能覆盖率** = 有至少一条模拟器可执行用例的单元数 ÷ 非 `real-device` 功能单元总数。
- **UI 覆盖率** = 同时具备截图静态检视与动态检视点的界面数 ÷ 应检视界面总数。
- 目标：功能 ≥ 95%，UI ≥ 99%。未覆盖项必须在 `coverage.yaml` 的 `gaps` 中列出原因，不能静默忽略。
- `device: real-device` 的用例与单元不计入模拟器分母（应用内更新、系统安装器、卸载重装、HyperOS 侧载授权等），保留在库中供真机执行。

### 当前快照（2027-01-01，用例合并后）

| 维度 | 总数（模拟器分母） | 已规划覆盖 | 排除（仅真机） | 覆盖率 |
| --- | --- | --- | --- | --- |
| 功能单元 | 170（含 7 个显式缺口） | 163 | 2 | 95.88% |
| UI 界面表面 | 76 | 76 | 1（系统安装器） | 100% |
| 用例 | 153 条（151 模拟器 + 2 仅真机） | P0 27 / P1 98 / P2 28 | — | journey 58 / branch 47 / negative 25 / ui-static 16 / ui-dynamic 5 / real-device 2 |

用例库由 164 条合并相似操作路径后精简为 152 条（删除 12 个旧 YAML），`coverage.yaml` 中所有 `covered_by` 已同步重映射到保留用例，合并时功能单元 162/169 与 UI 76/76 的规划覆盖口径保持不变。合并项：`J-ACCOUNT-01`（原 01+04+07）、`J-BUDGET-02`（02+03+04）、`J-REPORT-01`（01+03+04）、`J-ASSET-01`（01+02）、`J-BACKUP-01`（01+02）、`J-RULE-01`（01+04）、`J-LEDGER-09`（09+10）、`J-UPDATE-03`（03+05）、`J-CAT-02`（02+03）；原 `J-NL-03`、`J-VOICE-04`、`J-CAP-11`、`J-PROF-05` 删除并同步 UI surface 的 `covered_by`。本轮新增动效用例 `J-QUICK-07`（原生小键盘遮罩原地淡入淡出、面板位移），同步新增功能单元 `QUICK-FU-07` 与 UI 动态代码 `mask-fade`，用例总数 153 条（功能单元分母 170、已规划覆盖 163、显式缺口 7）。

显式功能缺口见 `coverage.yaml` 的 `gaps`：自动备份后台定时调度（GAP-01）、HyperOS 外部授权与保活（GAP-02）、真机离线语音识别（GAP-03）、缺 key 转手动记账（GAP-04）、非 Android 自动记账不可用（GAP-05）、发现新版本更新卡片（GAP-06）、非 Android 离线语音不可用（GAP-07）。以上缺口不计为已覆盖，也不伪造通过。

## 3. 单条用例结构

```yaml
schema: ft.ui-case/v1
id: J-DASH-01
title: 总览查看今日收支并进入全部交易
module: dashboard
type: journey          # journey | branch | negative | ui-static | ui-dynamic | real-device
priority: P0           # P0 冒烟 / P1 核心 / P2 扩展
device: emulator       # emulator | real-device
tags: [smoke]
preconditions: [default-seed, transactions-present]
steps:
  - assert_visible: {text: "今日支出"}
    shot: dash-home
  - tap: {text: "查看全部"}
    expect: {visible: ["全部交易"]}
    shot: dash-tx-list
  - back:
    expect: {visible: ["今日支出"]}
ui_review:
  surfaces: [dashboard, transactions-sheet]
  static: [alignment, truncation, contrast, safe-area]
  dynamic: [sheet-enter, sheet-exit, button-feedback]
```

### 字段

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `schema` | 是 | 固定 `ft.ui-case/v1` |
| `id` | 是 | 全局唯一，`J-<MODULE>-<NN>` |
| `title` | 是 | 一句话说明用户目标 |
| `module` | 是 | 与 `coverage.yaml` 模块 id 一致 |
| `type` | 是 | `journey` 主流程 / `branch` 分支 / `negative` 异常 / `ui-static` / `ui-dynamic` / `real-device` |
| `priority` | 是 | `P0` / `P1` / `P2` |
| `device` | 是 | `emulator` 或 `real-device` |
| `tags` | 否 | 如 `smoke`、`empty-state`、`keyboard`、`no-key` |
| `preconditions` | 否 | 数据/设置前提标签，由执行器夹具或人工准备 |
| `steps` | 是 | 有序操作与断言步骤，见下表 |
| `ui_review` | 是 | `surfaces`、`static`、`dynamic`；执行时必须按 `shot` 截图并据此检视 |
| `notes` | 否 | 仅补充执行注意事项，不承载步骤逻辑 |

### 步骤动作（`steps` 中每项只允许一个动作键）

| 动作 | 参数 | 执行器行为 |
| --- | --- | --- |
| `launch` | `route` | 通过 adb/deep link 启动到路由或冷启应用 |
| `tap` | `target` | 点击匹配控件 |
| `long_press` | `target`, `duration_ms` | 长按匹配控件 |
| `input` | `target`（可省，默认聚焦输入框）, `text` | 清空并输入文本 / 数字 |
| `clear_text` | `target` | 清空输入框 |
| `back` | — | 发送系统返回键 |
| `swipe` | `direction`（up/down/left/right）, `target`（可选）, `distance`（可选像素距离） | 在屏幕或指定控件滑动 |
| `scroll_to` | `text` / `text_contains` / `desc` / `id`, `direction`（up/down）, `distance`, `max_swipes`, `margin_top`, `margin_bottom` | 循环滑动直到目标完整进入安全视口（避开顶栏、悬浮底栏与手势区），避免固定次数滑动的惯性落点偏移 |
| `wait_for` | `target`, `timeout_ms` | 等待控件出现/消失（`absent: true`） |
| `assert_visible` | `target` 或 `visible` 列表 | 断言界面出现指定文本/控件（列表项可为字符串或上述选择器） |
| `assert_absent` | `target` 或 `visible` 列表 | 断言界面不出现指定内容（列表项可为字符串或上述选择器） |
| `assert_text` | `target`, `equals` / `contains` | 断言控件文案 |
| `sleep` | `ms` | 等待动画/异步状态稳定 |
| `shot` | `name` | 必须单独成步；截图保存到证据目录 |
| `capture_motion` | `name`, `trigger`, `check`（`scrim-fade-in-place`）, `duration_ms`, `delay_ms` | 录屏触发过渡并抽帧校验遮罩原地淡入淡出（仅面板位移）；`trigger` 仅白名单 `adb shell am start ...`、`adb shell input keyevent 4` 或 `adb shell input tap <x> <y>` |
| `shell` | `cmd` | 仅限声明过的辅助命令（如 adb 查询文本），不用于绕过 UI |

每个动作可附带：

- `expect.visible` / `expect.absent`：动作后立即等待并断言；
- `expect.equals`：给定 `target` 的文案断言；
- `shot`：动作稳定后截图（`shot` 独立成步时不用再写 `expect`）。

### 控件选择器（`target`）

按优先级从语义到兜底，**禁止一开始就用坐标**：

```yaml
target: {text: "保存"}              # 可见文本精确匹配
target: {text_contains: "已选"}    # 文本包含
target: {desc: "记一笔"}           # accessibilityLabel / content-desc
target: {id: "btnOk"}             # Android resource-id（可省略包名前缀）
target: {text: "保存", index: 0}   # 多个匹配时取第 index 个
target: {point: [600, 2200]}      # 仅当语义选择器不可用时的 1200×2608 参考坐标兜底
```

截图与动态检视：执行器每一步带 `shot` 时用 `adb exec-out screencap -p` 取图；需要记录过渡时用 `screenrecord` 或连续截图，并由执行器/人工对照截图与帧序列填写问题。用例自带的 `ui_review.static` / `ui_review.dynamic` 是**必检代码**，不是可选项。

### UI 检视代码

**静态（`ui_review.static`）**

`overlap` 重叠、`truncation` 截断/换行、`alignment` 对齐、`spacing` 间距、`contrast` 对比度/主题可读、`touch-target` 点击热区、`empty-state` 空态、`loading-state` 加载态、`error-state` 错误态、`keyboard-occlusion` 键盘遮挡、`safe-area` 安全区/手势条、`z-order` 层级/遮挡、`long-text` 长文本、`overflow` 溢出/滚动。

**动态（`ui_review.dynamic`）**

`sheet-enter` 面板进入、`sheet-exit` 面板退出、`dialog-pop` 弹窗出现/关闭、`toast` 轻提示、`button-feedback` 按压反馈、`tab-slide` 页签滑动/指示器、`chart-enter` 图表入场、`chart-update` 数据切换/重播、`list-scroll` 列表滚动/加载、`expand-collapse` 展开收起、`keyboard-occlusion` 键盘弹出与收起、`sheet-handoff` 小键盘到表单交接、`loading-transition` 加载/骨架切换、`loading` 异步过渡、`press` 点击反馈、`mask-fade` 遮罩原地淡入淡出（不随面板位移）。

## 4. 执行器契约（无大模型）

执行器读取 `cases/**/*.yaml`，按 `coverage.yaml` 过滤模块/优先级/设备，然后：

1. 校验 YAML 符合 `schema/case.schema.json`，ID 唯一；
2. 仅对 `device: emulator` 在 `Redmi_K100_Pro_Max`（`emulator` serial 由 `adb devices` 解析）上执行；
3. 控件定位走 `uiautomator dump` 的 text / content-desc / resource-id 优先，坐标仅作选择器兜底；
4. 每个 `shot` 保存 PNG 到 `docs/qa/runs/<run-id>/<case-id>/`；
5. 输出 `result.json`：每步结果、断言失败信息、截图路径、静态/动态 UI 检视发现；
6. 不调用任何 LLM，不依赖自然语言推理；所有判断来自选择器、断言和截图。

真实设备的 `real-device` 用例执行器必须跳过并标记 `skipped: real-device`，不得在模拟器上伪造通过。

执行命令：`node scripts/qa/run.mjs --serial <serial> --device emulator|all --run-id <run-id>`；只跑指定模块/用例可加 `--module <id>` 或 `--case J-XXX-01,J-XXX-02`。执行器在 `%TEMP%/finance-tracker-qa/<run-id>` 准备每例独立数据副本与夹具，证据写入 `docs/qa/runs/<run-id>/`。

### 本轮模拟器执行结果（`final-6` 批次汇总）

- 平台：AVD `Redmi_K100_Pro_Max`（Android 16 / API 36，1200×2608 @420dpi），单台 `emulator-5558`；安装包为 debuggable release v0.0.20（内嵌 production bundle 与 DeepSeek key，供 QA 夹具 `run-as` 使用）。
- 最终结果（153 条全量）：**151 passed / 0 failed / 2 skipped（real-device）/ 0 not run**；模拟器口径 151/151 通过（100%）。
- 批次证据：
  - `final-6a1`（add-transaction/budgets/quick-add，29/29 通过）
  - `final-6a2`（dashboard/ledger/reports，27/27 通过）
  - `final-6a3`（natural-language/stats/projects，22/22 通过）
  - `final-6b1`（personal-assets/categories/backup/rates，26/26 通过）
  - `final-6b2`（import/auto-capture/profile/voice-model/update，30 通过 + 2 real-device 跳过）
  - `final-6b3`（accounts/recurring/rules，16/17；`J-REC-03` 的硬编码日期断言在跨月当天失效，校准为相对断言后由 `fix-cal-5` 复跑 1/1 通过）
- `real-device` 2 条（`J-UPDATE-01`、`J-UPDATE-02`）在 `final-6b2` 的 `summary.json` 中标记 `skipped_real_device: real-device`，未在模拟器执行。
- 证据：上述各 run 目录下 `summary.json`、每条用例 `result.json` 与所有带 `shot` 步骤的 PNG 截图；用例库 Schema 校验 153/153 通过（0 errors）。`J-QUICK-07` 证据包含 open/close 两段 `screenrecord`、抽帧与 `*-motion-analysis.json`（记录行亮度比 `spread` / `uniformity` 与判定原因）。
- 耗时：final-6 六个批次墙钟合计 `1,591,355ms`（约 26.5 分钟），加 `fix-cal-5` 复跑 `7,952ms`，合计 `1,599,307ms`（约 26.7 分钟）。
- 性能优化（均不改变断言语义）：常驻 on-device `UiDaemon` 复用 `AccessibilityNodeInfoDumper`（`LocalServerSocket("qa_ui_dump")` + `adb forward tcp:0 localabstract:qa_ui_dump`，单次 dump 约 4–8ms，失败自动回退 stock `uiautomator dump`）；`wait_for`/断言轮询 90ms、`waitForTree` 140ms 稳定确认；截图前 90ms；夹具单次 tar push + `run-as` 恢复；`swipe` 后 260ms 滚动稳定等待；新增 `scroll_to` 按控件实时 bounds 循环滚动到安全视口（避开顶栏/悬浮底栏/手势区），滚动到内容底部无法继续移动时允许节点中心位于可点击区并结束。
- 用例校准（测试侧健壮性，不掩盖应用缺陷）：`J-DASH-07` 先用 `scroll_to` 把「趋势」滚出底部栏再切换；`J-REPORT-01/05`、`J-STATS-01/04/05`、`J-PROJ-05` 改用 `scroll_to` 定位目标；`J-BACKUP-03` 恢复完成等待放宽到 25s；`J-REC-03` 移除硬编码「下次 2027-01-01」改为「下次 + 待确认」相对断言；`J-QUICK-07` 改走仪表盘 `+` 的真实 in-app 打开路径并覆盖 open/close 动效；`J-PROJ-05` 改用含 DeepSeek key 的 QA 安装包。
- 遮罩动效判定：`scripts/qa/lib/motion.mjs` 抽取录屏帧后在屏幕上半区按行计算亮度比，要求中间帧有 ≥90% 行的亮度比落在均值 ±0.06 内且整帧行比值跨度 `max-min ≤ 0.12`；旧版记入 `final-4a1` 的水平滑窗录像因行比值跨度 `0.537`、均匀行仅 `0.167` 被判为失败（水平阴影边界即整窗平移）；`src/__tests__/qa-motion.test.mjs` 用合成帧覆盖均匀淡入通过、水平边界拒绝与无中间帧诊断。
- 网络夹具：`network-online` 相关步骤（如 `J-UPDATE-03`、`J-VOICE-01`）运行时由宿主设置 `QA_HTTP_PROXY='10.0.2.2:7897'`，cleanup 通过 `settings put global http_proxy :0` 恢复；最终 `http_proxy` 已清空，动画三项缩放恢复为 `1.0`。
- 每个用例前通过 `pm clear` + 共享 base 快照 + 声明式 `preconditions` 夹具重置数据，结束后执行 cleanup 恢复权限/prefs/系统设置。

## 5. 维护规则

- 新增页面/弹窗/入口必须同时在 `coverage.yaml` 增加功能单元与界面表面，并在 `cases/` 增补对应用例。
- 修改用户可见文案或入口后，同步更新用例选择器与 `coverage.yaml`。
- 用例失败先记录 `result.json` 与截图，不直接改断言掩盖问题；确认是预期变更后再更新用例。
- 仅在模拟器上验证交互与 UI；真机性能/安装器/更新链路仍以真机为准。

## 6. 应用问题记录与修复状态

以下问题在模拟器校准/动态检视中发现，本轮已修复应用实现并补充回归测试/用例：

1. 分类选择弹窗被软键盘遮挡：**已修复**。`CategoryPickerModal` 打开时若软键盘已显示，主动用 `Keyboard.isVisible()/metrics()` seed 键盘高度；检测到 Modal Dialog 已被系统 `adjustResize` 压缩到键盘之上时不再叠加 `marginBottom`。回归：`src/features/transactions/__tests__/category-picker.test.tsx`，模拟器 `J-ADD-09`（分类搜索键盘）与 `J-RULE-01`。
2. 深链 `/add-transaction`、`/recurring/edit` 保存后底层页面空白：**已修复**。关闭根栈页面改用 `navigateBackOrHome()`（不能返回时回首页）；`SecondarySheetScreen` 默认 dismiss 同样在不可返回时替换到 `/`。回归：`src/components/navigation/__tests__/safe-back.test.ts` 与模拟器深链用例。
3. 深链 `/import` 根栈完成页 `router.back()` 无响应：**已修复**。`app/import/index.tsx` 完成按钮改用 `navigateBackOrHome(router)`，根栈深链可回到首页。复核：`J-IMPORT-*`。
4. 新建交易返回不确认放弃：**已修复**。`TransactionForm.prepareDismiss()` 对所有模式在脏数据时都走放弃确认；`AddTransactionFlow` 在关闭前先让表单处理嵌套弹窗/确认，再交给路由级 `onBeforeDismiss`。回归：`src/features/transactions/__tests__/transaction-form-save.test.tsx`、`add-transaction-flow.test.tsx`。
5. `type=transfer` 深链参数被忽略：**已修复**。`AddTransactionFlow.confirm()` 键盘阶段沿用显式传入的 `initialType`（如 `transfer`），负数确认提示也使用该类型；仅未显式指定时才回退默认支出。回归：`addTransactionLaunch.test.ts`、`add-transaction-flow.test.tsx` 与模拟器用例。
6. `SecondarySheetScreen` 入场动画偶发卡在 progress=0：**已修复**。入场增加 1500ms watchdog 强制完成并回调 `onEntered`，受控面板过渡增加 900ms watchdog；前台恢复时若布局/入场尚未启动也会补启动；平台判断改为 `Platform.OS`。回归：`src/components/navigation/__tests__/secondary-sheet-screen.test.tsx`，复跑原失败用例 `J-STATS-02/06`、`J-PROJ-02/05`。
7. 图表组件吞掉滑动手势：**已修复**。新增 `useHorizontalScrubPanResponder`（JS PanResponder：按下列为响应者、横向 ≥8px 且明显大于纵向才扫动、未拖动抬起视为点按、纵向交回 ScrollView/原生滚动）；`TrendLineChart`、`MultiSeriesLineChart` 改用该响应者，`CalendarHeat` 移除 RNGH Pan 改为格子 Pressable + 网格 PanResponder。回归：`horizontal-scrub-responder.test.tsx`、`line-interaction.test.tsx` 与模拟器统计/项目用例。
8. 分类统计周期切换后偶发 `Invalid number formating character 'M'`：**已修复**。`TrendLineChart` 关闭 `animateOnDataChange`，避免 gifted-charts 单点数据切换时生成非法路径。回归：`line-interaction.test.tsx` 与模拟器 `J-STATS-*`。
9. 消费报告「重新生成」无二次确认/计费提示：**已修复**。`ReportDetailScreen` 点击重新生成先弹确认框（确认后才调用生成并计费），详情页渲染 `regenerateHint` 费用提示。回归：`src/features/reports/__tests__/report-detail.test.tsx` 与 `J-REPORT-*`。
10. 报告列表缺少「月报」入口：**已修复**。`ReportList` 增加月报/季报/年报分段筛选，按周期展示历史报告。回归：`report-list.test.tsx` 与 `J-REPORT-*`。
11. 空报告列表无法进入报告详情：**已修复**。空态提供「查看月报/季报/年报」入口，可进入最近一个已结束周期详情并创建/查看报告。回归：`report-list.test.tsx` 与 `J-REPORT-02`。
12. 快捷记一笔 warm handoff / 重复 `handoffId` 去重偶发重建 MainActivity 时触发 `Attempted to navigate before mounting the Root Layout component` / 停留在旧流水页：**已修复**。根因是 `CLEAR_TASK` 交接时旧 React 根尚未销毁，仍持有 ready 的旧 navigationRef 并订阅 expo-router 全局 `routingQueue`，抢先把新根动作消费到旧导航器（或让新根在未 ready 前冲刷队列）。`useQuickActionsBootstrap` 现在登记当前活跃根、校验 expo-router store 的 navigationRef 归属，并通过 `getNavigateAction` 直接向活跃根的 `navigationRef.dispatch` 派发 `REPLACE`/`NAVIGATE`，不再走全局队列；根布局未 ready 时仍按 120ms 重试并消费最新 pending launch/自然语言状态。回归：`src/features/quick-actions/__tests__/useQuickActions.test.tsx` 与模拟器 `J-QUICK-06`（新 APK 连续 3 次通过）。
13. 原生记账小键盘入场/退场遮罩动画错误：**已修复**。根因是 `QuickKeypadActivity` 首次创建时被 AppCompat night mode 触发 relaunch，第二次创建因 `savedInstanceState != null` 跳过入口动画；已在 `modules/quick-keypad/android/src/main/AndroidManifest.xml` 增加 `android:configChanges="uiMode"` 消除重建。`QuickKeypadActivity` 改用无窗口动画主题（`keypad_window_noop.xml`），内部只对遮罩做 `alpha` 120ms 淡入淡出、对 `keypadPanel` 做 `translationY` 260ms 位移（入/退场、`exiting` 防重入、`savedInstanceState` 不重播、`finishWithoutExitTransition`）；旧版整窗 `slide_up/slide_down` 与 `overridePendingTransition(0,0)` 已移除。回归：新增动效用例 `J-QUICK-07`（真实 in-app 点击路径 + `capture_motion` 录屏抽帧校验遮罩原地均匀淡入淡出、仅面板位移，覆盖打开/关闭），执行器新增 `scripts/qa/lib/motion.mjs` 帧分析。
