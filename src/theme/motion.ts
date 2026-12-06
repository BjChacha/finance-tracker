/**
 * 动效 tokens（毫秒）：全 App 过渡动画时长的唯一出处，禁止散落硬编码。
 * 缓动约定：进入用 Easing.out、退出/盖幕用 Easing.in（在使用处引入 reanimated 的 Easing）。
 * reanimated 4 的 withTiming / entering / exiting 默认 reduceMotion=System：
 * 系统开启「减弱动态效果」时动画跳至终态且回调照常触发，全部过渡自动退化为瞬切。
 */
export const motion = {
	/** 极短按压下沉：非对称手感（45ms 快速响应，松手走弹簧回弹） */
	press: 45,
	/** 遮罩/scrim 淡入淡出；fade-through 的盖幕段；页签同侧替换的交叉淡化 */
	fast: 120,
	/** 页签切换滑动：点击固定一屏、260ms（手势释放按剩余距离缩放到 90–260ms） */
	tab: 260,
	/** 常规内容过渡：表单区块微滑淡入、fade-through 揭幕段 */
	base: 180,
	/** 底部面板（sheet/键盘）滑入 */
	enter: 220,
	/** 底部面板滑出（退出比进入快） */
	exit: 150,
	/** 一级之上的卡片/记账键盘从底部进入 */
	sheetEnter: 260,
	/** 卡片/记账键盘向底部退出（与进入同长，保证退出过程完整可见） */
	sheetExit: 260,
	/** 统一的「先快后慢」三次贝塞尔曲线控制点 */
	sheetCurve: [0.22, 1, 0.36, 1] as const,
	/** 弹簧预设：按场景统一阻尼与刚度 */
	spring: {
		/** 按钮松手回弹、刻度/胶囊吸附 */
		snappy: { damping: 18, stiffness: 320, mass: 0.8 },
		/** 数字滚轮、进度条水位、常规元素到位 */
		gentle: { damping: 20, stiffness: 220, mass: 1 },
		/** 完成态轻弹、心情点依次入场 */
		bouncy: { damping: 14, stiffness: 260, mass: 0.85 },
	},
	/** 校验拒绝水平轻抖参数 */
	shake: { duration: 360, amplitude: 8 },
	/** 长按蓄力时序 */
	hold: { confirmMs: 1200, quickEntryMs: 380, tremorStart: 0.8 },
} as const;

/**
 * 渐近橡皮筋阻尼：区间 `[min, max]` 内原样返回，超出边界后按渐近曲线衰减并收敛到 `edge ± limit`。
 * 纯 worklet，可在 Reanimated 手势与状态机中共用。
 */
export function rubberBand(
	value: number,
	min: number,
	max: number,
	limit = 0.28,
): number {
	"worklet";
	const lo = min <= max ? min : max;
	const hi = min <= max ? max : min;
	if (!Number.isFinite(value)) {
		if (Number.isNaN(value)) return Math.min(hi, Math.max(lo, 0));
		const cap = Number.isFinite(limit) && limit > 0 ? limit : 0;
		return value > 0 ? hi + cap : lo - cap;
	}
	const edge = Math.min(hi, Math.max(lo, value));
	if (!Number.isFinite(limit) || limit <= 0) return edge;
	const excess = (value - edge) * 0.35;
	return edge + excess / (1 + Math.abs(excess) / limit);
}
