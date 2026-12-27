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

export async function onRequestPost(context) {
  let id = "";
  try {
    const body = await context.request.json();
    id = body && body.id;
  } catch (err) {
    id = "";
  }
  if (!validId(id)) return json({ error: "bad_id" }, 400);

  try {
    await ensureSchema(context.env);
    const res = await context.env.DB.prepare(
      "INSERT INTO downloads (id, n) VALUES (?1, 1) ON CONFLICT(id) DO UPDATE SET n = n + 1 RETURNING n"
    )
      .bind(id)
      .first();
    return json({ id: id, count: (res && res.n) || 0 });
  } catch (err) {
    return json({ error: "count_failed" }, 500);
  }
}
