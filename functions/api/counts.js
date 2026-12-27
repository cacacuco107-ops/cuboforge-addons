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

export async function onRequestGet(context) {
  try {
    await ensureSchema(context.env);
    const res = await context.env.DB.prepare("SELECT id, n FROM downloads").all();
    const counts = {};
    const rows = (res && res.results) || [];
    for (const row of rows) counts[row.id] = row.n;
    return json({ counts: counts });
  } catch (err) {
    return json({ error: "counts_unavailable" }, 500);
  }
}
