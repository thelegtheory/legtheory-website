function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    }
  });
}

export async function onRequestGet({ env }) {
  if (!env.DB) {
    return json({
      error: 'Inventory database is not configured'
    }, 503);
  }

  try {
    const result = await env.DB
      .prepare(`
        SELECT product_key, stock
        FROM inventory
      `)
      .all();

    const availability = {};

    for (const row of result.results) {
      /*
        0 = sold out, 1 = only one left, 2 = few left (2–3),
        3 = plenty (4+). Exact stock is never exposed.
      */
      const stock = Math.max(0, Number(row.stock) || 0);
      availability[row.product_key] =
        stock === 0 ? 0 : stock === 1 ? 1 : stock <= 3 ? 2 : 3;
    }

    return json(availability);

  } catch (error) {
    console.error('Inventory error:', error);

    return json({
      error: 'Inventory could not be loaded'
    }, 500);
  }
}
