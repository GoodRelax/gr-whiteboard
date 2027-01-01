// Spec: FR-1260, FR-1261, FR-1262, FR-1283, FR-1284, IMPS-767, IMPS-776, IMPS-777

import { SHAPE_TYPES, sizeFromPoints } from "./edit-plan.mjs";

const NODE_CLEARANCE_PX = 16;
const TIGHT_NODE_CLEARANCE_PX = 1;
const ARROW_BINDING_GAP_PX = 6;
const STRAIGHT_ALIGNMENT_TOLERANCE_PX = 1;
const LABEL_OFFSETS_PX = Object.freeze([6, 12, 24]);
const LABEL_ANCHOR_FRACTIONS = Object.freeze([0.5, 0.25, 0.75, 0.05, 0.95]);
const BOX_OVERLAP_WEIGHT = 4;
const EDGE_OVERLAP_WEIGHT = 1;
const OUTER_CHANNEL_OFFSET_PX = 1;
const ARROW_HEAD_SIZE_PX = 25;
const DEFAULT_HEAD_SIZE_PX = 15;
const DIAMOND_HEAD_SIZE_PX = 12;
const HEAD_SEGMENT_SIZE_RATIO = 2;
const DIAMOND_HEAD_SEGMENT_SIZE_RATIO = 4;
const SIDES = Object.freeze([
  Object.freeze([0.5, 0, 0, -1]), Object.freeze([1, 0.5, 1, 0]),
  Object.freeze([0.5, 1, 0, 1]), Object.freeze([0, 0.5, -1, 0]),
]);
const [TOP_SIDE, RIGHT_SIDE, BOTTOM_SIDE, LEFT_SIDE] = SIDES;
const GRID_STEPS = Object.freeze([
  Object.freeze([1, 0]), Object.freeze([-1, 0]), Object.freeze([0, 1]), Object.freeze([0, -1]),
]);

// @purity pure
function sidesOf({ x, y, width, height }) {
  return { left: x, right: x + width, top: y, bottom: y + height };
}

// @purity pure
function withClearance({ left, right, top, bottom }, clearancePx) {
  return { left: left - clearancePx, right: right + clearancePx, top: top - clearancePx, bottom: bottom + clearancePx };
}

// @purity pure
function segmentBoundsOf([startX, startY], [endX, endY]) {
  return {
    left: Math.min(startX, endX), right: Math.max(startX, endX),
    top: Math.min(startY, endY), bottom: Math.max(startY, endY),
  };
}

// @purity pure
function isOverlapping(first, second) {
  return first.left < second.right && first.right > second.left && first.top < second.bottom && first.bottom > second.top;
}

// @purity pure
function isContained(inner, outer) {
  return outer.left <= inner.left && outer.right >= inner.right && outer.top <= inner.top && outer.bottom >= inner.bottom;
}

// @purity pure
function isSamePoint(first, second) {
  return first[0] === second[0] && first[1] === second[1];
}

// @purity pure
function manhattanDistancePx(first, second) {
  return Math.abs(first[0] - second[0]) + Math.abs(first[1] - second[1]);
}

// @purity pure
function absolutePointsOf(edge) {
  return edge.points.map(([x, y]) => [edge.x + x, edge.y + y]);
}

// @purity pure
function isEdge(element) {
  return (element.type === "arrow" || element.type === "line") && element.points?.length >= 2;
}

// @purity pure
function nodeObstaclesOf(elements, labelsByContainer) {
  const shapes = elements.filter((element) => SHAPE_TYPES.includes(element.type));
  const nodes = shapes.map((shape) => ({ id: shape.id, box: sidesOf(shape) }));
  return nodes.map(
    // @purity pure
    (node) => {
      const label = labelsByContainer.get(node.id);
      // Why: Routing around the whole subgraph frame would make its enclosed nodes unreachable.
      if (label?.verticalAlign === "top" && nodes.some((other) => other !== node && isContained(other.box, node.box))) {
        return { ...node, box: sidesOf(label), titleId: label.id };
      }
      return node;
    },
  );
}

// @purity pure
function hasSharedStretch(first, second) {
  return (first.left === first.right && second.left === second.right && first.left === second.left
    && Math.max(first.top, second.top) < Math.min(first.bottom, second.bottom))
    || (first.top === first.bottom && second.top === second.bottom && first.top === second.top
    && Math.max(first.left, second.left) < Math.min(first.right, second.right));
}

// @purity pure
function isSegmentClear(start, end, obstacles, occupiedSegments = []) {
  const bounds = segmentBoundsOf(start, end);
  return obstacles.every(({ box }) => !isOverlapping(bounds, box))
    && occupiedSegments.every((segment) => !hasSharedStretch(bounds, segment));
}

// Spec: IMPS-777
// Why: Excalidraw 0.18.1 caps the head size at a fraction of its adjacent segment.
// @purity pure
function headSegmentLengthPx(arrowhead) {
  if (!arrowhead) return 0;
  if (arrowhead === "diamond" || arrowhead === "diamond_outline") {
    return DIAMOND_HEAD_SIZE_PX * DIAMOND_HEAD_SEGMENT_SIZE_RATIO;
  }
  return (arrowhead === "arrow" ? ARROW_HEAD_SIZE_PX : DEFAULT_HEAD_SIZE_PX) * HEAD_SEGMENT_SIZE_RATIO;
}

// @purity pure
function portAtSide({ x, y, width, height }, side, gapPx, alignedCoordinatePx) {
  const [widthPart, heightPart, directionX, directionY] = side;
  const point = [x + width * widthPart + gapPx * directionX, y + height * heightPart + gapPx * directionY];
  const fixedPoint = [widthPart + gapPx * directionX / (width || 1), heightPart + gapPx * directionY / (height || 1)];
  const alignmentAxis = directionX === 0 ? 0 : 1;
  if (alignedCoordinatePx !== undefined && point[alignmentAxis] !== alignedCoordinatePx) {
    point[alignmentAxis] = alignedCoordinatePx;
    fixedPoint[alignmentAxis] = directionX === 0
      ? (alignedCoordinatePx - x) / (width || 1) : (alignedCoordinatePx - y) / (height || 1);
  }
  return { side, point, gapPx, fixedPoint };
}

// @purity pure
function isPortAvailable(port, reservedPorts) {
  return reservedPorts.every((reserved) => reserved.side ? reserved.side !== port.side : !isSamePoint(reserved.point, port.point));
}

// Spec: FR-1296, IMPS-777
// @purity pure
function straightRouteOf(edge, startShape, endShape, obstacles) {
  if (!startShape || !endShape || startShape === endShape) return undefined;
  const deltaXPx = endShape.x + endShape.width / 2 - (startShape.x + startShape.width / 2);
  const deltaYPx = endShape.y + endShape.height / 2 - (startShape.y + startShape.height / 2);
  const isVertical = Math.abs(deltaYPx) > Math.abs(deltaXPx);
  if (Math.abs(isVertical ? deltaXPx : deltaYPx) > STRAIGHT_ALIGNMENT_TOLERANCE_PX) return undefined;
  const startSide = isVertical ? (deltaYPx > 0 ? BOTTOM_SIDE : TOP_SIDE) : (deltaXPx > 0 ? RIGHT_SIDE : LEFT_SIDE);
  const endSide = SIDES[(SIDES.indexOf(startSide) + SIDES.length / 2) % SIDES.length];
  const startAtShape = portAtSide(startShape, startSide, 0).point;
  const endAtShape = portAtSide(endShape, endSide, 0).point;
  const [, , directionX, directionY] = startSide;
  const spanPx = (endAtShape[0] - startAtShape[0]) * directionX + (endAtShape[1] - startAtShape[1]) * directionY;
  if (spanPx <= 0) return undefined;
  const alignmentAxis = isVertical ? 0 : 1;
  const startCenterPx = startAtShape[alignmentAxis];
  const endCenterPx = endAtShape[alignmentAxis];
  const isStartDiamond = startShape.type === "diamond";
  const isEndDiamond = endShape.type === "diamond";
  const alignedCoordinatePx = isStartDiamond === isEndDiamond ? startCenterPx + (endCenterPx - startCenterPx) / 2
    : isStartDiamond ? startCenterPx : endCenterPx;
  const headRunPx = Math.max(headSegmentLengthPx(edge.startArrowhead), headSegmentLengthPx(edge.endArrowhead));
  const gapPx = Math.max(0, Math.min(ARROW_BINDING_GAP_PX, (spanPx - Math.max(headRunPx, TIGHT_NODE_CLEARANCE_PX)) / 2));
  const start = portAtSide(startShape, startSide, gapPx, alignedCoordinatePx);
  const end = portAtSide(endShape, endSide, gapPx, alignedCoordinatePx);
  const otherObstacles = obstacles.filter(({ id }) => id !== startShape.id && id !== endShape.id);
  if (!isSegmentClear(start.point, end.point, otherObstacles)) return undefined;
  return { start, end, points: [start.point, end.point] };
}

// @purity pure
function reachablePortOf(port, minimumRunPx, headRunPx, obstacles, occupiedSegments) {
  const { point, side: [, , directionX, directionY] } = port;
  const [x, y] = point;
  const desiredRunPx = Math.max(minimumRunPx, headRunPx);
  const desiredGate = [x + desiredRunPx * directionX, y + desiredRunPx * directionY];
  const desiredBounds = segmentBoundsOf(point, desiredGate);
  const blockers = obstacles.filter(({ box }) => isOverlapping(desiredBounds, box)).map(({ box }) => box)
    .concat(occupiedSegments.filter((segment) => hasSharedStretch(desiredBounds, segment)));
  let runPx = desiredRunPx;
  for (const { left, right, top, bottom } of blockers) {
    const distancePx = directionX > 0 ? left - x : directionX < 0 ? x - right
      : directionY > 0 ? top - y : y - bottom;
    runPx = Math.min(runPx, distancePx);
  }
  if (runPx < minimumRunPx) return undefined;
  return {
    ...port,
    gate: [x + runPx * directionX, y + runPx * directionY],
    headShortfallPx: Math.max(0, headRunPx - runPx),
  };
}

// @purity pure
function portsOf(shape, point, obstacles, clearancePx, headRunPx, occupiedSegments, reservedPorts) {
  if (!shape && headRunPx === 0) return [{ point, gate: point, headShortfallPx: 0 }];
  const gapPx = shape ? Math.min(ARROW_BINDING_GAP_PX, clearancePx / 2) : 0;
  const minimumRunPx = shape ? clearancePx - gapPx : 0;
  const otherObstacles = obstacles.filter(({ id }) => id !== shape?.id);
  const ports = [];
  for (const side of SIDES) {
    const port = shape ? portAtSide(shape, side, gapPx) : { point, side };
    if (!isPortAvailable(port, reservedPorts)) continue;
    const reachable = reachablePortOf(port, minimumRunPx, headRunPx, otherObstacles, occupiedSegments);
    if (reachable) ports.push(reachable);
  }
  return ports;
}

// @purity pure
function routeWithPorts(start, channel, end) {
  const points = [];
  for (const point of [start.point, ...channel, end.point]) {
    const previous = points.at(-1);
    if (previous && isSamePoint(previous, point)) continue;
    const before = points.at(-2);
    if (before && ((before[0] === previous[0] && previous[0] === point[0])
      || (before[1] === previous[1] && previous[1] === point[1]))) {
      points.pop();
    }
    points.push(point);
  }
  return { start, end, points };
}

// @purity pure
function cornerRouteOf(pairs) {
  let best;
  let bestCostPx = Infinity;
  for (const { start, end, obstacles, blockedSegments } of pairs) {
    const corners = [[start.gate[0], end.gate[1]], [end.gate[0], start.gate[1]]];
    for (const corner of corners) {
      if (!isSegmentClear(start.gate, corner, obstacles, blockedSegments)
        || !isSegmentClear(corner, end.gate, obstacles, blockedSegments)) continue;
      const route = routeWithPorts(start, [start.gate, corner, end.gate], end);
      if (route.points.length < 2) continue;
      const costPx = manhattanDistancePx(start.point, start.gate) + manhattanDistancePx(start.gate, end.gate)
        + manhattanDistancePx(end.gate, end.point) + NODE_CLEARANCE_PX * (route.points.length - 2);
      if (costPx < bestCostPx) {
        best = route;
        bestCostPx = costPx;
      }
    }
  }
  return best;
}

// @purity pure
function channelCoordinatesOf(values) {
  const boundaries = [...new Set(values)].sort((first, second) => first - second);
  const channels = [boundaries[0] - OUTER_CHANNEL_OFFSET_PX, boundaries[0]];
  for (let index = 1; index < boundaries.length; index += 1) {
    channels.push((boundaries[index - 1] + boundaries[index]) / 2, boundaries[index]);
  }
  channels.push(boundaries.at(-1) + OUTER_CHANNEL_OFFSET_PX);
  return channels;
}

// @purity pure
function channelRouteOf({ start, end, obstacles, blockedSegments }) {
  const boxes = obstacles.map(({ box }) => box).concat(blockedSegments);
  const columns = channelCoordinatesOf([start.gate[0], end.gate[0], ...boxes.flatMap(({ left, right }) => [left, right])]);
  const rows = channelCoordinatesOf([start.gate[1], end.gate[1], ...boxes.flatMap(({ top, bottom }) => [top, bottom])]);
  const keyOf = (column, row) => row * columns.length + column;
  const portKeyOf = ({ gate }) => keyOf(columns.indexOf(gate[0]), rows.indexOf(gate[1]));
  const pointOf = (key) => [columns[key % columns.length], rows[Math.floor(key / columns.length)]];
  const startKey = portKeyOf(start);
  const endKey = portKeyOf(end);
  const queue = [startKey];
  const previousByKey = new Map([[startKey, null]]);
  for (let index = 0; index < queue.length; index += 1) {
    const key = queue[index];
    if (key === endKey) {
      const channel = [pointOf(key)];
      let firstKey = key;
      while (previousByKey.get(firstKey) !== null) {
        firstKey = previousByKey.get(firstKey);
        channel.push(pointOf(firstKey));
      }
      return routeWithPorts(start, channel.reverse(), end);
    }
    const column = key % columns.length;
    const row = Math.floor(key / columns.length);
    const point = pointOf(key);
    for (const [columnStep, rowStep] of GRID_STEPS) {
      const nextColumn = column + columnStep;
      const nextRow = row + rowStep;
      if (nextColumn < 0 || nextColumn >= columns.length || nextRow < 0 || nextRow >= rows.length) continue;
      const nextKey = keyOf(nextColumn, nextRow);
      if (previousByKey.has(nextKey) || !isSegmentClear(point, pointOf(nextKey), obstacles, blockedSegments)) continue;
      previousByKey.set(nextKey, key);
      queue.push(nextKey);
    }
  }
  return undefined;
}

// @purity pure
function detourPairsOf({ edge, startShape, endShape }, obstacleSets, occupiedSegments, reservedStarts, reservedEnds) {
  const isLoop = Boolean(startShape && startShape === endShape);
  const points = absolutePointsOf(edge);
  const pairs = [];
  for (const { clearancePx, obstacles } of obstacleSets) {
    const starts = portsOf(startShape, points[0], obstacles, clearancePx, headSegmentLengthPx(edge.startArrowhead),
      occupiedSegments, reservedStarts);
    const ends = portsOf(endShape, points.at(-1), obstacles, clearancePx, headSegmentLengthPx(edge.endArrowhead),
      occupiedSegments, reservedEnds);
    for (const start of starts) {
      for (const end of ends) {
        if (isLoop && start.side === end.side) continue;
        const startRun = segmentBoundsOf(start.point, start.gate);
        const endRun = segmentBoundsOf(end.point, end.gate);
        if (hasSharedStretch(startRun, endRun)) continue;
        // Why: Turning back at a gate would shorten its head segment and approach the binding from the wrong side.
        const blockedSegments = occupiedSegments.concat(startRun, endRun);
        pairs.push({ start, end, obstacles, clearancePx, blockedSegments,
          headShortfallPx: start.headShortfallPx + end.headShortfallPx });
      }
    }
  }
  return pairs.sort((first, second) => first.headShortfallPx - second.headShortfallPx || second.clearancePx - first.clearancePx);
}

// @purity pure
function routeOf(routingEdge, obstacleSets, occupiedSegments, reservedStarts, reservedEnds) {
  const { straight } = routingEdge;
  if (straight && isPortAvailable(straight.start, reservedStarts) && isPortAvailable(straight.end, reservedEnds)
    && isSegmentClear(straight.start.point, straight.end.point, [], occupiedSegments)) return straight;
  const pairs = detourPairsOf(routingEdge, obstacleSets, occupiedSegments, reservedStarts, reservedEnds);
  for (let first = 0; first < pairs.length;) {
    const { headShortfallPx, clearancePx } = pairs[first];
    let last = first + 1;
    while (last < pairs.length && pairs[last].headShortfallPx === headShortfallPx && pairs[last].clearancePx === clearancePx) last += 1;
    const choices = pairs.slice(first, last);
    const cornerRoute = cornerRouteOf(choices);
    if (cornerRoute) return cornerRoute;
    for (const pair of choices) {
      const route = channelRouteOf(pair);
      if (route?.points.length >= 2) return route;
    }
    first = last;
  }
  return undefined;
}

// @purity pure
function bindingAtPort(binding, port) {
  return binding && port.fixedPoint ? { ...binding, focus: 0, gap: port.gapPx, fixedPoint: port.fixedPoint } : binding;
}

// @purity pure
function routedEdgeOf(edge, route) {
  if (!route) return edge;
  const [x, y] = route.points[0];
  const points = route.points.map(([pointX, pointY]) => [pointX - x, pointY - y]);
  const geometry = sizeFromPoints({ ...edge, x, y, points, roundness: null });
  if (edge.type === "line") return geometry;
  return {
    ...geometry,
    elbowed: true, fixedSegments: null, startIsSpecial: null, endIsSpecial: null,
    startBinding: bindingAtPort(edge.startBinding, route.start),
    endBinding: bindingAtPort(edge.endBinding, route.end),
  };
}

// Spec: FR-1262, IMPS-791
// @purity pure
function labelPositionOf(label, points, labelObstacles) {
  const segments = points.slice(1).map(([endX, endY], index) => ({
    start: points[index], deltaXPx: endX - points[index][0], deltaYPx: endY - points[index][1],
  }));
  segments.sort((first, second) => Math.hypot(second.deltaXPx, second.deltaYPx) - Math.hypot(first.deltaXPx, first.deltaYPx));
  let best;
  const { width, height } = label;
  for (const { start, deltaXPx, deltaYPx } of segments) {
    const isHorizontal = Math.abs(deltaXPx) >= Math.abs(deltaYPx);
    for (const fraction of LABEL_ANCHOR_FRACTIONS) {
      const anchorXPx = start[0] + deltaXPx * fraction;
      const anchorYPx = start[1] + deltaYPx * fraction;
      for (const offsetPx of LABEL_OFFSETS_PX) {
        const positions = isHorizontal
          ? [{ x: anchorXPx - width / 2, y: anchorYPx - height - offsetPx }, { x: anchorXPx - width / 2, y: anchorYPx + offsetPx }]
          : [{ x: anchorXPx - width - offsetPx, y: anchorYPx - height / 2 }, { x: anchorXPx + offsetPx, y: anchorYPx - height / 2 }];
        for (const position of positions) {
          const box = sidesOf({ ...position, width, height });
          let isClear = true;
          let overlapPx2 = 0;
          for (const { box: obstacle, overlapWeight } of labelObstacles) {
            const overlapWidthPx = Math.min(box.right, obstacle.right) - Math.max(box.left, obstacle.left);
            const overlapHeightPx = Math.min(box.bottom, obstacle.bottom) - Math.max(box.top, obstacle.top);
            if (overlapWidthPx < 0 || overlapHeightPx < 0) continue;
            isClear = false;
            overlapPx2 += overlapWidthPx * overlapHeightPx * overlapWeight;
          }
          if (isClear) return position;
          if (!best || overlapPx2 < best.overlapPx2) best = { position, overlapPx2 };
        }
      }
    }
  }
  return best.position;
}

// @purity pure
function segmentBoxesOf(points) {
  return points.slice(1).map((point, index) => segmentBoundsOf(points[index], point));
}

// Spec: IMPS-787
// @purity pure
function strokeAndHeadBoxesOf(edge) {
  const points = absolutePointsOf(edge);
  const halfStrokePx = (edge.strokeWidth ?? 1) / 2;
  const boxes = segmentBoxesOf(points).map((segment) => withClearance(segment, halfStrokePx));
  for (const [arrowhead, tip, adjacent] of [
    [edge.startArrowhead, points[0], points[1]], [edge.endArrowhead, points.at(-1), points.at(-2)],
  ]) {
    if (!arrowhead) continue;
    const radiusPx = Math.min(headSegmentLengthPx(arrowhead), Math.hypot(tip[0] - adjacent[0], tip[1] - adjacent[1])) / 2 + halfStrokePx;
    boxes.push(withClearance(segmentBoundsOf(tip, tip), radiusPx));
  }
  return boxes;
}

// @purity pure
function isUnboundLine(edge) {
  return edge.type === "line" && !(edge.startBinding && edge.endBinding);
}

// @purity pure
export function flowchartElementsOf(elements) {
  const elementsById = new Map(elements.map((element) => [element.id, element]));
  const labelsByContainer = new Map(elements.filter((element) => element.type === "text" && element.containerId)
    .map((label) => [label.containerId, label]));
  const obstacles = nodeObstaclesOf(elements, labelsByContainer);
  const obstacleSets = [NODE_CLEARANCE_PX, TIGHT_NODE_CLEARANCE_PX].map((clearancePx) => ({
    clearancePx, obstacles: obstacles.map(({ id, box }) => ({ id, box: withClearance(box, clearancePx) })),
  }));
  const edges = elements.filter(isEdge);
  const occupiedSegments = edges.filter(isUnboundLine).flatMap((edge) => segmentBoxesOf(absolutePointsOf(edge)));
  const routingEdges = [];
  for (const edge of edges) {
    if (isUnboundLine(edge)) continue;
    const startShape = elementsById.get(edge.startBinding?.elementId);
    const endShape = elementsById.get(edge.endBinding?.elementId);
    const straight = straightRouteOf(edge, startShape, endShape, obstacleSets.at(-1).obstacles);
    const isForward = straight?.start.side === BOTTOM_SIDE || straight?.start.side === RIGHT_SIDE;
    routingEdges.push({ edge, startShape, endShape, straight, isForward });
  }
  routingEdges.sort((first, second) => Number(second.isForward) - Number(first.isForward));
  const routedEdges = [];
  for (const routingEdge of routingEdges) {
    const { edge, startShape, endShape } = routingEdge;
    const opposing = startShape && endShape
      ? routedEdges.filter((previous) => previous.startShape === endShape && previous.endShape === startShape)
      : [];
    const route = routeOf(routingEdge, obstacleSets, occupiedSegments, opposing.map(({ end }) => end), opposing.map(({ start }) => start))
      ?? (occupiedSegments.length > 0 ? routeOf(routingEdge, obstacleSets, [], [], []) : undefined);
    const arrow = routedEdgeOf(edge, route);
    const points = absolutePointsOf(arrow);
    occupiedSegments.push(...segmentBoxesOf(points));
    routedEdges.push({ startShape, endShape, start: route?.start ?? { point: points[0] }, end: route?.end ?? { point: points.at(-1) } });
    elementsById.set(arrow.id, arrow);
  }
  const edgeIds = new Set(edges.map(({ id }) => id));
  const titleIds = new Set(obstacles.flatMap(({ titleId }) => titleId === undefined ? [] : [titleId]));
  const labelObstacles = obstacles.map(({ box }) => box).concat(elements
    .filter(({ type, id, containerId }) => type === "text" && !edgeIds.has(containerId) && !titleIds.has(id))
    .map(sidesOf)).map((box) => ({ box, overlapWeight: BOX_OVERLAP_WEIGHT }))
    .concat(edges.flatMap(({ id }) => strokeAndHeadBoxesOf(elementsById.get(id)))
      .map((box) => ({ box, overlapWeight: EDGE_OVERLAP_WEIGHT })));
  for (const { id } of edges) {
    const edge = elementsById.get(id);
    const label = labelsByContainer.get(id);
    if (!label) continue;
    // Why: Grouping keeps the detached label with its edge without Excalidraw centering it on the path.
    const groupIds = [`${edge.id}-label`, ...(edge.groupIds || [])];
    const position = labelPositionOf(label, absolutePointsOf(edge), labelObstacles);
    const offsetLabel = { ...label, ...position, containerId: null, groupIds };
    labelObstacles.push({ box: sidesOf(offsetLabel), overlapWeight: BOX_OVERLAP_WEIGHT });
    elementsById.set(label.id, offsetLabel);
    elementsById.set(edge.id, {
      ...edge, groupIds, boundElements: (edge.boundElements || []).filter(({ id }) => id !== label.id),
    });
  }
  return elements.map(({ id }) => elementsById.get(id));
}
