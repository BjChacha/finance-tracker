import { ringSegmentPath } from "./arc-geometry";

/**
 * 两级旭日图（Sunburst）布局：内圈一级分类，外圈二级分类。
 *
 * 提供两种模式：
 * - root：内圈 + 外圈同时铺满，外圈子弧的角度严格落在父弧区间内；
 * - focus：点击某个一级分类后，把它的子分类铺到内圈整圈（放大视角），
 *   中心由调用方渲染返回按钮 / 面包屑。
 */
export type SunburstChild = {
  id: string;
  label: string;
  value: number;
  color?: string;
};

export type SunburstNode = {
  id: string;
  label: string;
  value: number;
  color: string;
  children?: SunburstChild[];
};

export type SunburstArc = {
  id: string;
  parentId?: string;
  label: string;
  value: number;
  color: string;
  depth: 0 | 1;
  startAngle: number;
  endAngle: number;
  path: string;
};

export type SunburstFocus = {
  id: string;
  label: string;
  color: string;
  value: number;
};

export type SunburstLayoutOptions = {
  /** 画布边长（正方形） */
  size: number;
  /** 中心孔半径；默认 size * 0.18 */
  innerRadius?: number;
  /** 环与环之间的径向间隙像素；默认 2 */
  ringGap?: number;
  /** 相邻扇区之间的角度间隙；默认 1.5° */
  gapDegrees?: number;
  /** 聚焦的一级分类 id；命中且带子分类时进入 focus 模式 */
  focusId?: string | null;
};

export type SunburstLayoutResult = {
  center: { x: number; y: number };
  innerRadius: number;
  outerRadius: number;
  total: number;
  arcs: SunburstArc[];
  focus: SunburstFocus | null;
};

const MIN_SWEEP = 0.25;

function nodeTotal(node: SunburstNode): number {
  if (Number.isFinite(node.value) && node.value > 0) return node.value;
  return (node.children ?? []).reduce(
    (sum, child) => sum + (Number.isFinite(child.value) && child.value > 0 ? child.value : 0),
    0,
  );
}

function positiveChildren(node: SunburstNode): SunburstChild[] {
  return (node.children ?? []).filter(
    (child) => Number.isFinite(child.value) && child.value > 0,
  );
}

function arcAngles(
  start: number,
  end: number,
  fractionStart: number,
  fractionEnd: number,
  gap: number,
  singleFull: boolean,
): { startAngle: number; endAngle: number } {
  const span = end - start;
  const rawStart = start + span * fractionStart;
  const rawEnd = start + span * fractionEnd;
  const inset = singleFull ? gap / 2 : gap / 2;
  const startAngle = rawStart + inset;
  const endAngle = Math.max(startAngle + MIN_SWEEP, rawEnd - inset);
  return { startAngle, endAngle };
}

export function sunburstLayout(
  nodes: readonly SunburstNode[],
  options: SunburstLayoutOptions,
): SunburstLayoutResult {
  const size = Math.max(0, options.size);
  const center = { x: size / 2, y: size / 2 };
  const gapDegrees = Math.max(0, options.gapDegrees ?? 1.5);
  const ringGap = Math.max(0, options.ringGap ?? 2);
  const innerRadius = Math.max(0, options.innerRadius ?? size * 0.18);
  const outerLimit = Math.max(innerRadius, size / 2 - 4);
  const thickness = Math.max(0, (outerLimit - innerRadius - ringGap) / 2);
  const innerRingInner = innerRadius;
  const innerRingOuter = innerRadius + thickness;
  const outerRingInner = innerRingOuter + ringGap;
  const outerRingOuter = outerLimit;

  if (!(size > 0)) {
    return {
      center,
      innerRadius,
      outerRadius: outerRingOuter,
      total: 0,
      arcs: [],
      focus: null,
    };
  }

  const visible = nodes.filter((node) => nodeTotal(node) > 0);
  if (visible.length === 0) {
    return {
      center,
      innerRadius,
      outerRadius: outerRingOuter,
      total: 0,
      arcs: [],
      focus: null,
    };
  }

  const total = visible.reduce((sum, node) => sum + nodeTotal(node), 0);
  const focusNode =
    options.focusId != null
      ? visible.find(
          (node) =>
            node.id === options.focusId && positiveChildren(node).length > 0,
        ) ?? null
      : null;

  if (focusNode) {
    const children = positiveChildren(focusNode);
    const childTotal = children.reduce((sum, child) => sum + child.value, 0);
    const singleChild = children.length === 1;
    let cursor = 0;
    const arcs: SunburstArc[] = [];
    children.forEach((child, index) => {
      const fraction = childTotal > 0 ? child.value / childTotal : 1 / children.length;
      const { startAngle, endAngle } = arcAngles(
        0,
        360,
        cursor,
        cursor + fraction,
        gapDegrees,
        singleChild,
      );
      cursor += fraction;
      const color = child.color ?? focusNode.color;
      arcs.push({
        id: child.id,
        parentId: focusNode.id,
        label: child.label,
        value: child.value,
        color,
        depth: 0,
        startAngle,
        endAngle,
        path: ringSegmentPath(
          center.x,
          center.y,
          innerRingInner,
          innerRingOuter,
          startAngle,
          endAngle,
        ),
      });
      // 外圈留空：聚焦后子分类已放大到主环，避免重复画同一份数据
      void index;
    });
    return {
      center,
      innerRadius,
      outerRadius: outerRingOuter,
      total,
      arcs,
      focus: {
        id: focusNode.id,
        label: focusNode.label,
        color: focusNode.color,
        value: nodeTotal(focusNode),
      },
    };
  }

  const singleParent = visible.length === 1;
  const arcs: SunburstArc[] = [];
  let cursor = 0;
  visible.forEach((node) => {
    const value = nodeTotal(node);
    const fraction = total > 0 ? value / total : 1 / visible.length;
    const { startAngle, endAngle } = arcAngles(
      0,
      360,
      cursor,
      cursor + fraction,
      gapDegrees,
      singleParent,
    );
    cursor += fraction;
    arcs.push({
      id: node.id,
      label: node.label,
      value,
      color: node.color,
      depth: 0,
      startAngle,
      endAngle,
      path: ringSegmentPath(
        center.x,
        center.y,
        innerRingInner,
        innerRingOuter,
        startAngle,
        endAngle,
      ),
    });

    const children = positiveChildren(node);
    if (children.length === 0) return;
    const childTotal = children.reduce((sum, child) => sum + child.value, 0);
    const singleChild = children.length === 1;
    let childCursor = 0;
    children.forEach((child) => {
      const childFraction =
        childTotal > 0 ? child.value / childTotal : 1 / children.length;
      const { startAngle: childStart, endAngle: childEnd } = arcAngles(
        startAngle,
        endAngle,
        childCursor,
        childCursor + childFraction,
        gapDegrees,
        singleChild,
      );
      childCursor += childFraction;
      arcs.push({
        id: child.id,
        parentId: node.id,
        label: child.label,
        value: child.value,
        color: child.color ?? node.color,
        depth: 1,
        startAngle: childStart,
        endAngle: childEnd,
        path: ringSegmentPath(
          center.x,
          center.y,
          outerRingInner,
          outerRingOuter,
          childStart,
          childEnd,
        ),
      });
    });
  });

  return {
    center,
    innerRadius,
    outerRadius: outerRingOuter,
    total,
    arcs,
    focus: null,
  };
}
