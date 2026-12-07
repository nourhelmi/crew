// @ts-check
/** Canvas layout and queue derivation for the console. Pure: no DOM and no clock. */

const X0 = 300, COLUMN = 272, ROW = 52, LANE_GAP = 20, TOP = 96;
export const SIZES = { you: [104, 64], root: [196, 60], branch: [196, 54], leaf: [220, 42], summary: [452, 44] };
const FAULTS = new Set(['failed', 'blocked', 'stalled']);
const round = n => Math.round(n * 10) / 10;
const STEP = 5 * 60_000;
/**
 * Sort order for "latest worked on first". Times are compared in five-minute steps, so agents
 * working at the same moment tie and keep their places instead of swapping on every update.
 */
export const newerFirst = (a, b) => Math.floor((Date.parse(b) || 0) / STEP) - Math.floor((Date.parse(a) || 0) / STEP);

/**
 * Lays every workstream out as a left-to-right tree in its own lane, in the order given, with
 * the members under each parent ordered latest worked on first. A lane folds to its root
 * plus one summary box when closed. `open` holds explicit choices; without one a lane is open,
 * or in focus mode open only while one of its members is in `hot`.
 */
export function layoutFlow(nodes, workstreams, view = {}) {
  const open = view.open ?? {}, hot = view.hot ?? new Set(), focus = !!view.focus;
  const boxes = new Map(), links = [], lanes = [];
  let top = TOP, right = X0 + SIZES.root[0] / 2;
  for (const w of workstreams) {
    const list = nodes.filter(n => n.workstreamId === w.id);
    const root = list.find(n => n.id === w.id) ?? list[0];
    if (!root) continue;
    const byId = new Map(list.map(n => [n.id, n]));
    // A member whose parent chain never reaches the root (missing parent, or a cycle) still
    // belongs to the lane: hang it from the root.
    const parent = new Map();
    for (const n of list) {
      if (n.id === root.id) continue;
      let p = n;
      const walked = new Set();
      while (p.id !== root.id && p.parentId && byId.has(p.parentId) && !walked.has(p.id)) { walked.add(p.id); p = byId.get(p.parentId); }
      parent.set(n.id, p.id === root.id ? n.parentId : root.id);
    }
    const childrenOf = new Map();
    for (const n of list) {
      if (n.id === root.id) continue;
      const p = parent.get(n.id);
      if (!childrenOf.has(p)) childrenOf.set(p, []);
      childrenOf.get(p).push(n);
    }
    // A lead is as recent as the latest work anywhere under it.
    const latest = new Map();
    const stamp = n => {
      let at = n.updatedAt;
      for (const k of childrenOf.get(n.id) ?? []) { const below = stamp(k); if (below > at) at = below; }
      latest.set(n.id, at);
      return at;
    };
    stamp(root);
    for (const group of childrenOf.values()) group.sort((a, b) => newerFirst(latest.get(a.id), latest.get(b.id)) || (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
    const kids = id => childrenOf.get(id) ?? [];
    const members = list.length - 1;
    const needs = list.some(n => n.id !== root.id && hot.has(n.id));
    const isOpen = members > 0 && (open[w.id] ?? (focus ? needs : true));
    let height = 76;
    links.push(['you', root.id]);
    if (isOpen) {
      let row = 0;
      const seen = new Set([root.id]);
      const place = (n, depth) => {
        const c = kids(n.id).filter(k => !seen.has(k.id));
        for (const k of c) seen.add(k.id);
        let y;
        if (c.length) { const ys = c.map(k => place(k, depth + 1)); y = (ys[0] + ys[ys.length - 1]) / 2; }
        else { y = row * ROW + ROW / 2; row++; }
        const kind = depth === 0 ? 'root' : c.length ? 'branch' : 'leaf';
        boxes.set(n.id, { x: X0 + depth * COLUMN + (kind === 'leaf' ? 12 : 0), y, w: SIZES[kind][0], h: SIZES[kind][1], kind, lane: w.id });
        for (const k of c) links.push([n.id, k.id]);
        return y;
      };
      place(root, 0);
      height = Math.max(row * ROW + 8, 84);
      const pad = (height - row * ROW) / 2;
      for (const n of list) {
        const b = boxes.get(n.id);
        if (b) { b.y = round(b.y + top + pad); right = Math.max(right, b.x + b.w / 2); }
      }
    } else {
      boxes.set(root.id, { x: X0, y: top + height / 2, w: SIZES.root[0], h: SIZES.root[1], kind: 'root', lane: w.id });
      if (members > 0) {
        const id = 'sum:' + w.id;
        boxes.set(id, { x: X0 + 400, y: top + height / 2, w: SIZES.summary[0], h: SIZES.summary[1], kind: 'summary', lane: w.id });
        links.push([root.id, id]);
        right = Math.max(right, X0 + 400 + SIZES.summary[0] / 2);
      }
    }
    lanes.push({ id: w.id, top, height, open: isOpen, members, needs });
    top += height + LANE_GAP;
  }
  const bottom = lanes.length ? top - LANE_GAP : TOP + 84;
  boxes.set('you', { x: 84, y: round((TOP + bottom) / 2), w: SIZES.you[0], h: SIZES.you[1], kind: 'you', lane: '' });
  return { boxes, links, lanes, width: right + 72, height: bottom + 160 };
}

/** A soft S-curve from the right edge of one box to the left edge of another. */
export function edgePath(a, b) {
  const sx = a.x + a.w / 2, tx = b.x - b.w / 2;
  const dx = Math.max(24, (tx - sx) * 0.55);
  return `M ${round(sx)} ${round(a.y)} C ${round(sx + dx)} ${round(a.y)}, ${round(tx - dx)} ${round(b.y)}, ${round(tx)} ${round(b.y)}`;
}

/**
 * Everything that waits on the person, across every root: answerable requests first, then faults,
 * then members that can only be unblocked in their own host. Reviews are not listed: accepting a
 * result is the root's call, and the console has no accept endpoint.
 */
export function buildQueue(nodes, sessions = [], requests = [], workstreams = []) {
  const projects = new Map(workstreams.map(w => [w.id, w.project]));
  const bySession = new Map(sessions.map(s => [s.id, s]));
  const managedRoots = new Map(sessions.map(s => [s.rootNodeId, s]));
  const byId = new Map(nodes.map(n => [n.id, n]));
  const items = [], asked = new Set();
  for (const q of requests) {
    const s = bySession.get(q.sessionId);
    if (!s) continue;
    const nodeId = q.runId ?? s.rootNodeId;
    const node = byId.get(nodeId);
    asked.add(nodeId);
    items.push({ id: `request:${q.sessionId}:${q.runId ?? 'root'}:${q.request.id}`, kind: q.request.kind, label: q.request.kind === 'approval' ? 'Approval' : 'Question', rank: 0,
      nodeId, workstreamId: s.rootNodeId, sessionId: s.id, ...(q.runId ? { runId: q.runId } : {}), title: q.request.title, who: q.title, stream: s.title,
      since: node?.waitingSince ?? node?.updatedAt ?? s.updatedAt, request: q.request });
  }
  for (const s of sessions) {
    if (s.state !== 'failed' && s.state !== 'disconnected') continue;
    asked.add(s.rootNodeId);
    items.push({ id: `session:${s.id}:${s.state}`, kind: 'fault', label: s.state === 'failed' ? 'Failed' : 'Disconnected', rank: 1, nodeId: s.rootNodeId, workstreamId: s.rootNodeId, sessionId: s.id,
      title: s.error || (s.state === 'failed' ? 'This root failed. Resume it to continue.' : 'This root is disconnected. Resume it to reconnect.'), who: s.title, stream: s.title, since: s.updatedAt });
  }
  for (const n of nodes) {
    if (asked.has(n.id) || managedRoots.has(n.id)) continue;
    const s = managedRoots.get(n.workstreamId);
    const stream = s?.title ?? byId.get(n.workstreamId)?.name ?? n.workstreamId;
    const lost = n.consoleState === 'failed' || n.consoleState === 'disconnected';
    const base = { nodeId: n.id, workstreamId: n.workstreamId, ...(s ? { sessionId: s.id } : {}), ...(n.role === 'root' ? {} : { runId: n.id }), who: n.name, stream };
    if (n.role !== 'root' && n.consoleState !== 'closed' && (lost || FAULTS.has(n.state))) {
      const state = lost ? n.consoleState : n.state;
      items.push({ ...base, id: `fault:${n.id}:${state}`, kind: 'fault', label: state[0].toUpperCase() + state.slice(1), rank: 1, title: n.status || `${n.name} is ${state}`, since: n.updatedAt });
    } else if (n.waitingSince) {
      items.push({ ...base, id: `attention:${n.id}`, kind: 'attention', label: 'Needs its host', rank: 2, title: 'Waiting for an answer in its host app', since: n.waitingSince });
    }
  }
  for (const item of items) item.project = projects.get(item.workstreamId) ?? '';
  return sortQueue(items, 'urgency');
}

/** Names one entry in one state at one moment. A later fault or wait on the same run gets a new mark. */
export const entryMark = entry => entry.id + '@' + entry.since;

/**
 * Splits what the person already dismissed from what still waits. Requests are never dismissed:
 * an agent is halted on them until they are answered.
 */
export function splitSeen(entries, seen = {}) {
  const marks = new Set(seen.entries ?? []), streams = new Set(seen.streams ?? []);
  const open = [], dismissed = [];
  for (const entry of entries) (!entry.request && (streams.has(entry.workstreamId) || marks.has(entryMark(entry))) ? dismissed : open).push(entry);
  return { open, dismissed };
}

/** `urgency` keeps requests, faults, then host-only waits, oldest first within each. `stream` groups by project, then root. */
export function sortQueue(items, order = 'urgency') {
  const time = i => Date.parse(i.since) || 0;
  const sorted = items.slice();
  if (order === 'oldest') sorted.sort((a, b) => time(a) - time(b));
  else if (order === 'stream') sorted.sort((a, b) => (a.project ?? '').localeCompare(b.project ?? '') || a.stream.localeCompare(b.stream) || a.rank - b.rank || time(a) - time(b));
  else sorted.sort((a, b) => a.rank - b.rank || time(a) - time(b));
  return sorted;
}
