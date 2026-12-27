const SCHEMA = "CREATE TABLE IF NOT EXISTS downloads (id TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)";

let schemaReady = null;

function ensureSchema(env) {
  if (!schemaReady) {
    schemaReady = env.DB.prepare(SCHEMA).run().catch(function (err) {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function validId(value) {
  return typeof value === "string" && /^[a-z0-9-]{1,64}$/.test(value);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/counts" && request.method === "GET") {
      try {
        await ensureSchema(env);
        const res = await env.DB.prepare("SELECT id, n FROM downloads").all();
        const counts = {};
        const rows = (res && res.results) || [];
        for (const row of rows) counts[row.id] = row.n;
        return json({ counts: counts });
      } catch (err) {
        return json({ error: "counts_unavailable" }, 500);
      }
    }

    if (url.pathname === "/api/downloads" && request.method === "POST") {
      let id = "";
      try {
        const body = await request.json();
        id = body && body.id;
      } catch (err) {
        id = "";
      }
      if (!validId(id)) return json({ error: "bad_id" }, 400);

      try {
        await ensureSchema(env);
        const res = await env.DB.prepare(
          "INSERT INTO downloads (id, n) VALUES (?1, 1) ON CONFLICT(id) DO UPDATE SET n = n + 1 RETURNING n"
        )
          .bind(id)
          .first();
        return json({ id: id, count: (res && res.n) || 0 });
      } catch (err) {
        return json({ error: "count_failed" }, 500);
      }
    }

    return env.ASSETS.fetch(request);
  },
};
