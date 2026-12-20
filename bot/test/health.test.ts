import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { startHealthServer } from "../src/health.js";

describe("HTTP health-сервер для Layero", () => {
  it("отвечает 200 на / и /health, 404 на остальное и корректно закрывается", async () => {
    let polling = false;
    const server = await startHealthServer({
      port: 0,
      host: "127.0.0.1",
      getStatus: () => ({ polling }),
    });
    assert.ok(server.port > 0);

    try {
      const root = await fetch(`http://127.0.0.1:${server.port}/`);
      assert.equal(root.status, 200);
      assert.match(root.headers.get("content-type") ?? "", /application\/json/);
      const rootBody = (await root.json()) as { ok: boolean; service: string; polling: boolean };
      assert.equal(rootBody.ok, true);
      assert.equal(rootBody.service, "horiz4nsmp-bot");
      assert.equal(rootBody.polling, false);

      polling = true;
      const health = await fetch(`http://127.0.0.1:${server.port}/health`);
      assert.equal(health.status, 200);
      assert.equal(((await health.json()) as { polling: boolean }).polling, true);

      const head = await fetch(`http://127.0.0.1:${server.port}/healthz`, { method: "HEAD" });
      assert.equal(head.status, 200);

      const notFound = await fetch(`http://127.0.0.1:${server.port}/unknown`);
      assert.equal(notFound.status, 404);
      await notFound.text();

      const post = await fetch(`http://127.0.0.1:${server.port}/`, { method: "POST" });
      assert.equal(post.status, 404);
      await post.text();
    } finally {
      await server.close();
    }

    await assert.rejects(() => fetch(`http://127.0.0.1:${server.port}/`));
  });
});
