import { useEffect, useState, type ReactNode } from "react";
import { scheduleAfterFrames } from "@/lib/after-frames";

type Props = {
	/** 首帧之后额外等待的毫秒数（用于把多个重模块错峰挂载） */
	delayMs?: number;
	/** 未挂载期间占位内容（默认空） */
	fallback?: ReactNode;
	children: ReactNode;
};

/**
 * 首屏渐进挂载：把首屏视口之外的重模块（图表、数据卡片）推迟到应用完成
 * 首帧绘制并与 JS 线程空闲后再挂载。
 *
 * 为什么不是条件渲染：这些模块各自持有数据查询 + 大量 SVG/文本节点，若跟着
 * 首屏同一次 commit 全部挂载，会同时阻塞 JS 线程（渲染/布局）与 SQLite IO 线程
 * （查询风暴），用户看到的就是卡顿。错开挂载后首帧只承担可见内容，其余模块
 * 在接下来的几十到几百毫秒内逐步出现，通常用户还没滑到那里。
 *
 * 测试环境（NODE_ENV=test）同步挂载，保证既有断言与交互测试不变。
 */
export function DeferredMount({ delayMs = 0, fallback = null, children }: Props) {
	const instant = process.env.NODE_ENV === "test";
	const [mounted, setMounted] = useState(instant);

	useEffect(() => {
		if (instant) return;
		return scheduleAfterFrames(delayMs, () => setMounted(true));
	}, [delayMs, instant]);

	return <>{mounted ? children : fallback}</>;
}
