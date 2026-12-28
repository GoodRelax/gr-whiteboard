// Spec: FR-1260, FR-1261, FR-1262, IMPS-767

import { SHAPE_TYPES, sizeFromPoints } from "./edit-plan.mjs";

const NODE_CLEARANCE_PX = 16;
const TIGHT_NODE_CLEARANCE_PX = 1;
const ARROW_BINDING_GAP_PX = 6;
const LABEL_CLEARANCE_PX = 6;
const SIDES = Object.freeze([
  Object.freeze([0.5, 0, 0, -1]), Object.freeze([1, 0.5, 1, 0]),
  Object.freeze([0.5, 1, 0, 1]), Object.freeze([0, 0.5, -1, 0]),
]);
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
        return { ...node, box: sidesOf(label) };
      }
      return node;
    },
  );
}

// @purity pure
function isSegmentClear(start, end, obstacles) {
  const bounds = segmentBoundsOf(start, end);
  return obstacles.every(({ box }) => !isOverlapping(bounds, box));
}

// @purity pure
function portsOf(shape, point, obstacles, clearancePx) {
  if (!shape) return [{ point, gate: point }];
  const gapPx = Math.min(ARROW_BINDING_GAP_PX, clearancePx / 2);
  const { x, y, width, height } = shape;
  const otherObstacles = obstacles.filter(({ id }) => id !== shape.id);
  return SIDES.map(
    // @purity pure
    ([widthPart, heightPart, directionX, directionY]) => {
      const sideX = x + width * widthPart;
      const sideY = y + height * heightPart;
      return {
        point: [sideX + gapPx * directionX, sideY + gapPx * directionY],
        gate: [sideX + clearancePx * directionX, sideY + clearancePx * directionY],
        gapPx,
        fixedPoint: [widthPart + gapPx * directionX / (width || 1), heightPart + gapPx * directionY / (height || 1)],
      };
    },
  ).filter((port) => isSegmentClear(port.point, port.gate, otherObstacles));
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
function cornerRouteOf(starts, ends, obstacles, isLoop) {
  let best;
  let bestCostPx = Infinity;
  for (const start of starts) {
    for (const end of ends) {
      if (isLoop && isSamePoint(start.gate, end.gate)) continue;
      const corners = [[start.gate[0], end.gate[1]], [end.gate[0], start.gate[1]]];
      for (const corner of corners) {
        if (!isSegmentClear(start.gate, corner, obstacles) || !isSegmentClear(corner, end.gate, obstacles)) continue;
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
  }
  return best;
}

// @purity pure
function orderedCoordinatesOf(values) {
  return [...new Set(values)].sort((first, second) => first - second);
}

// @purity pure
function channelRouteOf(starts, ends, obstacles) {
  if (starts.length === 0 || ends.length === 0) return undefined;
  const ports = [...starts, ...ends];
  const columns = orderedCoordinatesOf([...ports.map(({ gate }) => gate[0]), ...obstacles.flatMap(({ box }) => [box.left, box.right])]);
  const rows = orderedCoordinatesOf([...ports.map(({ gate }) => gate[1]), ...obstacles.flatMap(({ box }) => [box.top, box.bottom])]);
  const keyOf = (column, row) => row * columns.length + column;
  const portKeyOf = ({ gate }) => keyOf(columns.indexOf(gate[0]), rows.indexOf(gate[1]));
  const pointOf = (key) => [columns[key % columns.length], rows[Math.floor(key / columns.length)]];
  const startsByKey = new Map(starts.map((port) => [portKeyOf(port), port]));
  const endsByKey = new Map(ends.map((port) => [portKeyOf(port), port]));
  const queue = [...startsByKey.keys()];
  const previousByKey = new Map(queue.map((key) => [key, null]));
  for (let index = 0; index < queue.length; index += 1) {
    const key = queue[index];
    if (endsByKey.has(key)) {
      const channel = [pointOf(key)];
      let firstKey = key;
      while (previousByKey.get(firstKey) !== null) {
        firstKey = previousByKey.get(firstKey);
        channel.push(pointOf(firstKey));
      }
      return routeWithPorts(startsByKey.get(firstKey), channel.reverse(), endsByKey.get(key));
    }
    const column = key % columns.length;
    const row = Math.floor(key / columns.length);
    const point = pointOf(key);
    for (const [columnStep, rowStep] of GRID_STEPS) {
      const nextColumn = column + columnStep;
      const nextRow = row + rowStep;
      if (nextColumn < 0 || nextColumn >= columns.length || nextRow < 0 || nextRow >= rows.length) continue;
      const nextKey = keyOf(nextColumn, nextRow);
      if (previousByKey.has(nextKey) || !isSegmentClear(point, pointOf(nextKey), obstacles)) continue;
      previousByKey.set(nextKey, key);
      queue.push(nextKey);
    }
  }
  return undefined;
}

// @purity pure
function routeOf(edge, elementsById, nodeObstacles) {
  const startShape = elementsById.get(edge.startBinding?.elementId);
  const endShape = elementsById.get(edge.endBinding?.elementId);
  const isLoop = Boolean(startShape && startShape === endShape);
  const points = absolutePointsOf(edge);
  for (const clearancePx of [NODE_CLEARANCE_PX, TIGHT_NODE_CLEARANCE_PX]) {
    const obstacles = nodeObstacles.map(({ id, box }) => ({ id, box: withClearance(box, clearancePx) }));
    const starts = portsOf(startShape, points[0], obstacles, clearancePx);
    const ends = portsOf(endShape, points.at(-1), obstacles, clearancePx);
    const cornerRoute = cornerRouteOf(starts, ends, obstacles, isLoop);
    if (cornerRoute) return cornerRoute;
    if (isLoop) {
      for (const start of starts) {
        const route = channelRouteOf([start], ends.filter((end) => !isSamePoint(start.gate, end.gate)), obstacles);
        if (route) return route;
      }
    } else {
      const route = channelRouteOf(starts, ends, obstacles);
      if (route?.points.length >= 2) return route;
    }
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

// @purity pure
function labelPositionOf(label, points, occupiedBoxes) {
  const segments = points.slice(1).map((end, index) => ({ start: points[index], end }));
  segments.sort((first, second) => manhattanDistancePx(second.start, second.end) - manhattanDistancePx(first.start, first.end));
  const { width, height } = label;
  for (const { start, end } of segments) {
    const x = (start[0] + end[0]) / 2;
    const y = (start[1] + end[1]) / 2;
    const positions = Math.abs(end[0] - start[0]) >= Math.abs(end[1] - start[1])
      ? [{ x: x - width / 2, y: y - height - LABEL_CLEARANCE_PX }, { x: x - width / 2, y: y + LABEL_CLEARANCE_PX }]
      : [{ x: x - width - LABEL_CLEARANCE_PX, y: y - height / 2 }, { x: x + LABEL_CLEARANCE_PX, y: y - height / 2 }];
    const position = positions.find(
      // @purity pure
      (candidate) => {
        const box = sidesOf({ ...candidate, width, height });
        return occupiedBoxes.every((other) => !isOverlapping(box, other));
      },
    );
    if (position) return position;
  }
  const bottom = occupiedBoxes.reduce((lowest, box) => Math.max(lowest, box.bottom), points[0][1]);
  return { x: points[0][0], y: bottom + LABEL_CLEARANCE_PX };
}

// @purity pure
export function flowchartElementsOf(elements) {
  const elementsById = new Map(elements.map((element) => [element.id, element]));
  const labelsByContainer = new Map(elements.filter((element) => element.type === "text" && element.containerId)
    .map((label) => [label.containerId, label]));
  const obstacles = nodeObstaclesOf(elements, labelsByContainer);
  const edges = elements.filter(isEdge).map(
    // @purity pure
    (edge) => {
      if (edge.type === "line" && !(edge.startBinding && edge.endBinding)) return edge;
      return routedEdgeOf(edge, routeOf(edge, elementsById, obstacles));
    },
  );
  const occupiedBoxes = obstacles.map(({ box }) => box);
  for (const edge of edges) {
    const points = absolutePointsOf(edge);
    for (let index = 1; index < points.length; index += 1) {
      occupiedBoxes.push(withClearance(segmentBoundsOf(points[index - 1], points[index]), LABEL_CLEARANCE_PX));
    }
  }
  for (const edge of edges) {
    const label = labelsByContainer.get(edge.id);
    elementsById.set(edge.id, edge);
    if (!label) continue;
    // Why: Grouping keeps the detached label with its edge without Excalidraw centering it on the path.
    const groupIds = [`${edge.id}-label`, ...(edge.groupIds || [])];
    const position = labelPositionOf(label, absolutePointsOf(edge), occupiedBoxes);
    const offsetLabel = { ...label, ...position, containerId: null, groupIds };
    occupiedBoxes.push(sidesOf(offsetLabel));
    elementsById.set(label.id, offsetLabel);
    elementsById.set(edge.id, {
      ...edge, groupIds, boundElements: (edge.boundElements || []).filter(({ id }) => id !== label.id),
    });
  }
  return elements.map(({ id }) => elementsById.get(id));
}
