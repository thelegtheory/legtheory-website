/*
  Restock notification sign-up.
  Saves an email for a sold-out product so Macy can email people
  herself once it's back. Nothing is sent automatically.
  View the list in the D1 console:
    SELECT * FROM restock_requests ORDER BY created_at;
  Clear it after notifying:
    DELETE FROM restock_requests WHERE product = 'po-mesh-long';
*/
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });
}

const ALLOWED_PRODUCTS = ['po-mesh-long', 'po-mesh-cream'];

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: 'Not available right now' }, 503);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'Invalid request' }, 400); }

  /* Honeypot: bots fill hidden fields, people don't */
  if (body?.website) return json({ ok: true });

  const email = String(body?.email || '').trim().toLowerCase();
  const product = String(body?.product || '');

  if (!ALLOWED_PRODUCTS.includes(product)) return json({ error: 'Invalid request' }, 400);
  if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return json({ error: 'Please enter a valid email address.' }, 400);
  }

  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS restock_requests (
       email TEXT NOT NULL,
       product TEXT NOT NULL,
       created_at TEXT NOT NULL DEFAULT (datetime('now')),
       UNIQUE(email, product)
     )`
  ).run();

  await env.DB.prepare(
    'INSERT OR IGNORE INTO restock_requests (email, product) VALUES (?, ?)'
  ).bind(email, product).run();

  return json({ ok: true });
}
