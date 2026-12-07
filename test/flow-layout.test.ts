import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQueue, edgePath, entryMark, layoutFlow, newerFirst, sortQueue, splitSeen } from '../web/flow-layout.js';
import type { DashboardNode, Workstream } from '../src/dashboard-observe.ts';
import type { ConsoleQueueItem, ConsoleSession } from '../src/console-types.ts';

const at = '2026-01-01T10:00:00.000Z';
const node = (id: string, workstreamId: string, parentId?: string, extra: Partial<DashboardNode> = {}): DashboardNode => ({
  id, workstreamId, ...(parentId ? { parentId } : {}), name: id, role: id === workstreamId ? 'root' : 'builder', host: 'codex', cwd: '/w', state: 'running', createdAt: at, updatedAt: at, ...extra,
});
const stream = (id: string, runs: number): Workstream => ({ id, name: id, project: 'w', updatedAt: at, runs, running: 0, attention: 0 });
const session = (id: string, extra: Partial<ConsoleSession> = {}): ConsoleSession => ({
  id, title: id, cwd: '/w', mode: 'cos', host: 'claude', access: 'default', state: 'running', revision: 1, createdAt: at, updatedAt: at, rootNodeId: `console-${id}`,
  capabilities: { activeInput: 'queue', interrupt: true, approvals: true, questions: true }, pendingRequests: 0, ...extra,
});

test('each workstream gets a lane with parents centred on their children', () => {
  const nodes = [node('a', 'a'), node('lead', 'a', 'a', { role: 'advisor' }), node('b1', 'a', 'lead'), node('b2', 'a', 'lead'), node('z', 'z')];
  const flow = layoutFlow(nodes, [stream('a', 3), stream('z', 0)]);
  const box = (id: string) => flow.boxes.get(id)!;
  assert.deepEqual(flow.lanes.map(l => [l.id, l.open, l.members]), [['a', true, 3], ['z', false, 0]]);
  assert.ok(box('a').x < box('lead').x && box('lead').x < box('b1').x);
  assert.equal(box('lead').y, (box('b1').y + box('b2').y) / 2);
  assert.equal(box('a').y, box('lead').y);
  assert.equal(box('b2').y - box('b1').y, 52);
  assert.ok(box('z').y > flow.lanes[0]!.top + flow.lanes[0]!.height);
  assert.deepEqual(flow.links.filter(l => l[0] === 'you').map(l => l[1]), ['a', 'z']);
  assert.ok(flow.links.some(l => l[0] === 'lead' && l[1] === 'b2'));
  assert.match(edgePath(box('lead'), box('b1')), /^M [\d.]+ [\d.]+ C /);
});

test('focus folds lanes that do not need the person, and an explicit choice wins', () => {
  const nodes = [node('a', 'a'), node('a1', 'a', 'a'), node('q', 'q'), node('q1', 'q', 'q')];
  const streams = [stream('a', 1), stream('q', 1)];
  const focused = layoutFlow(nodes, streams, { focus: true, hot: new Set(['q1']) });
  assert.deepEqual(focused.lanes.map(l => l.open), [false, true]);
  assert.equal(focused.boxes.get('sum:a')!.kind, 'summary');
  assert.equal(focused.boxes.has('a1'), false);
  assert.ok(focused.links.some(l => l[0] === 'a' && l[1] === 'sum:a'));
  const forced = layoutFlow(nodes, streams, { focus: true, hot: new Set(['q1']), open: { a: true, q: false } });
  assert.deepEqual(forced.lanes.map(l => l.open), [true, false]);
});

test('a member whose parent is missing hangs from its root, and cycles end', () => {
  const nodes = [node('a', 'a'), node('lost', 'a', 'gone'), node('x', 'a', 'y'), node('y', 'a', 'x')];
  const flow = layoutFlow(nodes, [stream('a', 3)]);
  assert.ok(flow.links.some(l => l[0] === 'a' && l[1] === 'lost'));
  assert.ok(flow.boxes.has('lost') && flow.boxes.has('x') && flow.boxes.has('y'));
  assert.equal(flow.lanes[0]!.height, 3 * 52 + 8);
});

test('the queue lists answerable requests first, then faults, then host-only waits', () => {
  const s = session('one', { pendingRequests: 1 });
  const broken = session('two', { state: 'disconnected', updatedAt: '2026-01-01T09:00:00.000Z' });
  const nodes = [
    node(s.rootNodeId, s.rootNodeId), node('core', s.rootNodeId, s.rootNodeId, { waitingSince: '2026-01-01T09:30:00.000Z' }),
    node('dead', s.rootNodeId, s.rootNodeId, { state: 'failed', status: 'pipe closed' }), node('closed', s.rootNodeId, s.rootNodeId, { state: 'failed', consoleState: 'closed' }),
    node(broken.rootNodeId, broken.rootNodeId), node('ext', 'ext'), node('ext1', 'ext', 'ext', { waitingSince: '2026-01-01T08:00:00.000Z' }),
  ];
  const requests: ConsoleQueueItem[] = [{ sessionId: 'one', runId: 'core', title: 'console-core', role: 'builder', host: 'codex', request: { id: 'approve-1', kind: 'approval', title: 'Allow write', description: 'x', options: [{ id: 'yes', label: 'Allow' }] } }];
  const queue = buildQueue(nodes, [s, broken], requests);
  assert.deepEqual(queue.map(i => [i.kind, i.nodeId]), [['approval', 'core'], ['fault', broken.rootNodeId], ['fault', 'dead'], ['attention', 'ext1']]);
  assert.equal(queue[0]!.id, 'request:one:core:approve-1');
  assert.equal(queue[0]!.since, '2026-01-01T09:30:00.000Z');
  assert.equal(queue[2]!.title, 'pipe closed');
  assert.equal(queue[3]!.sessionId, undefined);
  assert.deepEqual(sortQueue(queue, 'oldest').map(i => i.nodeId), ['ext1', broken.rootNodeId, 'core', 'dead']);
  assert.deepEqual(buildQueue(nodes).map(i => [i.kind, i.nodeId, i.sessionId]), [['fault', 'dead', undefined], ['attention', 'ext1', undefined], ['attention', 'core', undefined]]);
});

test('entries carry their project, and dismissed faults leave the queue until their state changes', () => {
  const nodes = [node('a', 'a'), node('dead', 'a', 'a', { state: 'failed' }), node('b', 'b'), node('gone', 'b', 'b', { state: 'stalled' }), node('wait', 'b', 'b', { waitingSince: at })];
  const streams = [{ ...stream('a', 1), project: 'crew' }, { ...stream('b', 2), project: 'site' }];
  const s = session('one', { rootNodeId: 'a', pendingRequests: 1 });
  const requests: ConsoleQueueItem[] = [{ sessionId: 'one', title: 'one', role: 'cos', host: 'claude', request: { id: 'q', kind: 'question', title: 'Which?', questions: [{ id: 'q1', question: 'Which?' }] } }];
  const queue = buildQueue(nodes, [s], requests, streams);
  assert.deepEqual(queue.map(i => [i.nodeId, i.project]), [['a', 'crew'], ['dead', 'crew'], ['gone', 'site'], ['wait', 'site']]);
  assert.equal(entryMark(queue[1]!), `fault:dead:failed@${at}`);
  assert.deepEqual(sortQueue(queue, 'stream').map(i => i.project), ['crew', 'crew', 'site', 'site']);

  const marked = splitSeen(queue, { entries: new Set([entryMark(queue[1]!), entryMark(queue[0]!)]) });
  assert.deepEqual([marked.open.map(i => i.nodeId), marked.dismissed.map(i => i.nodeId)], [['a', 'gone', 'wait'], ['dead']]);
  const hidden = splitSeen(queue, { streams: ['a', 'b'] });
  assert.deepEqual([hidden.open.map(i => i.nodeId), hidden.dismissed.length], [['a'], 3]);
  const later = buildQueue(nodes.map(n => n.id === 'dead' ? { ...n, updatedAt: '2026-01-02T10:00:00.000Z' } : n), [s], requests, streams);
  assert.deepEqual(splitSeen(later, { entries: [entryMark(queue[1]!)] }).dismissed, []);
});

test('members sit latest worked on first, a lead counts the latest work under it, and concurrent work does not reorder', () => {
  const t = (minute: number) => `2026-01-01T10:${String(minute).padStart(2, '0')}:00.000Z`;
  const nodes = [
    node('r', 'r', undefined, { updatedAt: t(0) }),
    node('old-lead', 'r', 'r', { role: 'advisor', updatedAt: t(1), createdAt: t(0) }), node('fresh-builder', 'r', 'old-lead', { updatedAt: t(50) }), node('stale-builder', 'r', 'old-lead', { updatedAt: t(2) }),
    node('mid-lead', 'r', 'r', { role: 'advisor', updatedAt: t(30), createdAt: t(1) }),
    node('quiet', 'r', 'r', { updatedAt: t(5) }),
  ];
  const rows = (list: DashboardNode[]) => { const flow = layoutFlow(list, [stream('r', 5)]); return [...flow.boxes].filter(([id, b]) => id !== 'you' && b.kind !== 'root').sort((a, b) => a[1].y - b[1].y).map(([id]) => id); };
  // Leaves top to bottom, with each lead centred on its own: old-lead ranks by fresh-builder's 10:50.
  assert.deepEqual(rows(nodes).filter(id => !id.endsWith('-lead') || id === 'mid-lead'), ['fresh-builder', 'stale-builder', 'mid-lead', 'quiet']);
  assert.ok(newerFirst(t(50), t(2)) < 0 && newerFirst(t(2), t(50)) > 0);
  // Two agents active inside the same five minutes tie, so the newer-created one stays first whichever wrote last.
  const pair = (a: number, b: number) => rows([node('r', 'r'), node('first', 'r', 'r', { createdAt: t(2), updatedAt: `2026-01-01T10:21:${a}0.000Z` }), node('second', 'r', 'r', { createdAt: t(1), updatedAt: `2026-01-01T10:21:${b}0.000Z` })]);
  assert.deepEqual([pair(1, 5), pair(5, 1)], [['first', 'second'], ['first', 'second']]);
});
