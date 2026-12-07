import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { routeDistance, routingBaseUrl } from '../src/lib/routing';
import { routedMetersToKm } from '../src/lib/travelLogReport';

type Handler = (body: Record<string, unknown>, res: ServerResponse) => void;

async function withServer(handler: Handler, run: (baseUrl: string, bodies: Record<string, unknown>[]) => Promise<void>) {
  const bodies: Record<string, unknown>[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/route');
      const body = JSON.parse(raw);
      bodies.push(body);
      handler(body, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`, bodies);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const json = (res: ServerResponse, status: number, payload: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
};

const start = { lat: 48.137154, lng: 11.576124 };
const target = { lat: 48.3, lng: 11.7 };

test('routing is off without or with an invalid ROUTING_BASE_URL', async () => {
  const previous = process.env.ROUTING_BASE_URL;
  try {
    delete process.env.ROUTING_BASE_URL;
    assert.equal(routingBaseUrl(), null);
    assert.deepEqual(await routeDistance(start, target), { status: 'unavailable' });
    for (const value of ['   ', 'kein-url', 'ftp://routing:8002', 'http://user:pw@routing:8002', 'http://routing:8002/?x=1']) {
      process.env.ROUTING_BASE_URL = value;
      assert.equal(routingBaseUrl(), null, value);
    }
    process.env.ROUTING_BASE_URL = 'http://routing:8002';
    assert.equal(routingBaseUrl()?.href, 'http://routing:8002/');
  } finally {
    if (previous === undefined) delete process.env.ROUTING_BASE_URL; else process.env.ROUTING_BASE_URL = previous;
  }
});

test('routeDistance sends a shortest car route request and converts kilometres to metres', async () => {
  const previous = { base: process.env.ROUTING_BASE_URL, prefer: process.env.ROUTING_PREFER };
  try {
    await withServer((_body, res) => json(res, 200, { trip: { status: 0, summary: { length: 12.4567, time: 900 } } }), async (baseUrl, bodies) => {
      process.env.ROUTING_BASE_URL = `${baseUrl}/`;
      delete process.env.ROUTING_PREFER;
      assert.deepEqual(await routeDistance(start, target), { status: 'ok', meters: 12457 });
      assert.deepEqual(bodies[0], {
        locations: [{ lat: start.lat, lon: start.lng }, { lat: target.lat, lon: target.lng }],
        costing: 'auto',
        costing_options: { auto: { shortest: true } },
        units: 'kilometers',
        directions_type: 'none',
      });
      process.env.ROUTING_PREFER = 'fastest';
      await routeDistance(start, target);
      assert.equal((bodies[1].costing_options as { auto: { shortest: boolean } }).auto.shortest, false);
    });
  } finally {
    if (previous.base === undefined) delete process.env.ROUTING_BASE_URL; else process.env.ROUTING_BASE_URL = previous.base;
    if (previous.prefer === undefined) delete process.env.ROUTING_PREFER; else process.env.ROUTING_PREFER = previous.prefer;
  }
});

test('routeDistance separates unroutable points from an unavailable service', async () => {
  const previous = process.env.ROUTING_BASE_URL;
  const cases: Array<[number, unknown, string]> = [
    [400, { error_code: 442, error: 'No path could be found for input' }, 'unroutable'],
    [400, { error_code: 171, error: 'No suitable edges near location' }, 'unroutable'],
    [400, { error_code: 100, error: 'Failed to parse json request' }, 'unavailable'],
    [500, { error_code: 442 }, 'unavailable'],
    [200, { trip: { summary: {} } }, 'unavailable'],
    [200, { trip: { summary: { length: -1 } } }, 'unavailable'],
    [200, 'kein json', 'unavailable'],
  ];
  try {
    for (const [status, payload, expected] of cases) {
      await withServer((_body, res) => {
        if (typeof payload === 'string') { res.writeHead(status); res.end(payload); } else json(res, status, payload);
      }, async (baseUrl) => {
        process.env.ROUTING_BASE_URL = baseUrl;
        assert.equal((await routeDistance(start, target)).status, expected, `${status} ${JSON.stringify(payload)}`);
      });
    }
    await withServer((_body, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ trip: { summary: { length: 1 } }, padding: 'x'.repeat(70 * 1024) }));
    }, async (baseUrl) => {
      process.env.ROUTING_BASE_URL = baseUrl;
      assert.equal((await routeDistance(start, target)).status, 'unavailable', 'oversized answers are rejected');
    });
    process.env.ROUTING_BASE_URL = 'http://127.0.0.1:9';
    assert.equal((await routeDistance(start, target)).status, 'unavailable', 'connection refused');
  } finally {
    if (previous === undefined) delete process.env.ROUTING_BASE_URL; else process.env.ROUTING_BASE_URL = previous;
  }
});

test('routeDistance gives up after its timeout or when aborted', async () => {
  const previous = process.env.ROUTING_BASE_URL;
  try {
    await withServer(() => { /* antwortet nie */ }, async (baseUrl) => {
      process.env.ROUTING_BASE_URL = baseUrl;
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 50);
      const began = Date.now();
      assert.equal((await routeDistance(start, target, { signal: controller.signal })).status, 'unavailable');
      assert.ok(Date.now() - began < 2000);
    });
  } finally {
    if (previous === undefined) delete process.env.ROUTING_BASE_URL; else process.env.ROUTING_BASE_URL = previous;
  }
});

test('routed metres count only full kilometres', () => {
  assert.equal(routedMetersToKm(12_400), 12);
  assert.equal(routedMetersToKm(12_999), 12);
  assert.equal(routedMetersToKm(13_000), 13);
  assert.equal(routedMetersToKm(999), 0);
});
