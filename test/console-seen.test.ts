import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConsoleController } from '../src/console-controller.ts';
import { createDashboardServer } from '../src/dashboard.ts';
import { DashboardObserver } from '../src/dashboard-observe.ts';
import type { ConsoleSeen } from '../src/console-types.ts';

test('dismissals are console view state: stored under the crew home, merged, reset and served with updates', async () => {
  const root = mkdtempSync(join(tmpdir(), 'crew-seen-'));
  try {
    const controller = new ConsoleController({ root, providers: () => [] });
    assert.deepEqual(controller.seen(), { entries: [], streams: [] });
    assert.equal(existsSync(join(root, 'console', 'seen.json')), false);

    const first = controller.markSeen({ requestId: 'a', mark: ['fault:x:failed@t1', 'attention:y@t2'], hide: ['ws-1'] });
    assert.deepEqual([first.entries.slice().sort(), first.streams], [['attention:y@t2', 'fault:x:failed@t1'], ['ws-1']]);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(root, 'console', 'seen.json'), 'utf8')).entries).sort(), ['attention:y@t2', 'fault:x:failed@t1']);
    assert.deepEqual(controller.update().seen, first);

    assert.deepEqual(controller.markSeen({ requestId: 'b', unmark: ['attention:y@t2'], show: ['ws-1'], hide: ['ws-2'] }), { entries: ['fault:x:failed@t1'], streams: ['ws-2'] });
    assert.deepEqual(controller.markSeen({ requestId: 'c', reset: true }), { entries: [], streams: ['ws-2'] });
    assert.throws(() => controller.markSeen({ mark: 'nope' }), /list of up to 1000/);
    assert.throws(() => controller.markSeen({ mark: [''] }), /list of up to 1000/);
    assert.throws(() => controller.markSeen([]), /JSON object/);
    assert.deepEqual(controller.seen(), { entries: [], streams: ['ws-2'] });

    const server = createDashboardServer(new DashboardObserver({ crew: root, codex: join(root, 'codex'), claude: join(root, 'claude') }), 20, controller);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const post = (body: unknown, token = controller.token) => fetch(`${origin}/api/console/seen`, { method: 'POST', headers: { Origin: origin, 'X-Crew-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const ok = await post({ requestId: 'h', mark: ['fault:z:stalled@t3'] });
      assert.equal(ok.status, 200);
      assert.deepEqual((await ok.json() as { seen: ConsoleSeen }).seen, { entries: ['fault:z:stalled@t3'], streams: ['ws-2'] });
      assert.equal((await post({ requestId: 'i', mark: ['other'] }, 'wrong-token')).status, 403);
      assert.equal((await post({ requestId: 'j', mark: 7 })).status, 400);
      assert.deepEqual(controller.seen().entries, ['fault:z:stalled@t3']);
    } finally { await new Promise(resolve => server.close(resolve)); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
