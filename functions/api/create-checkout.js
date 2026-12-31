function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    }
  });
}

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  let body;

  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }

  const { country, product, items, usPersonal, caPersonal, usSleeves } = body || {};

  /* Amsterdam pickup chosen on the pre-order page (NL only) */
  const isPickup = body?.pickup === true && country === 'NL';

  /*
    Shipping (amounts in cents).
    Orders of FREE_SHIPPING_FROM or more ship free within the EU only
    (Dec 2026: no free shipping for UK, US, Canada, Hong Kong).
  */
  const FREE_SHIPPING_FROM = 10000;

  /*
    EU SHIPPING (Dec 2026)
    Priced by number of pairs (mesh + leg sleeves; garters don't count),
    tracked letterbox, PostNL business rates plus a small buffer.
    [1 pair, 2+ pairs] in cents. Free from FREE_SHIPPING_FROM.
    The Czech Republic is deliberately €8 for 2 pairs (€0.50 under cost).
    Keep in sync with EU_SHIPPING in collection.html and preorder.html.
  */
  const EU_COUNTRIES = {
    NL: [500, 500],
    DE: [700, 700],
    BE: [800, 800], FR: [800, 800], AT: [800, 800], IE: [800, 800],
    LU: [800, 800], ES: [800, 800], PT: [800, 800], CZ: [800, 800],
    BG: [800, 1000], HR: [800, 1000], CY: [800, 1000], DK: [800, 1000],
    EE: [800, 1000], FI: [800, 1000], GR: [800, 1000], HU: [800, 1000],
    IT: [800, 1000], LV: [800, 1000], LT: [800, 1000], MT: [800, 1000],
    PL: [800, 1000], RO: [800, 1000], SK: [800, 1000], SI: [800, 1000],
    SE: [800, 1000]
  };

  const SHIPPING = Object.fromEntries(
    Object.keys(EU_COUNTRIES).map(code => [
      code,
      { name: code === 'NL' ? 'NL Shipping' : 'EU Shipping' }
    ])
  );

  /*
    UK ORDER (personal link, Nov 2026)
    Only reachable from the hidden page uk-personal-order-r8q4.html.
    - mesh legwear only (no sleeves); stock shared with the main shop
    - flat €6 tracked shipping from Amsterdam, never free
    - one pair of leg garters per pair of mesh added as a gift
      (not charged, but taken off the garters stock)
    - customer pays UK import VAT + Royal Mail fee on delivery
    To remove completely: delete this block, the GB checks below
    and the hidden page.
  */
  const UK_ORDER = {
    /*
      PAUSED (Nov 2026): UK orders are switched off for now.
      To turn them back on, set enabled to true here AND
      UK_ORDERS_OPEN to true in uk-personal-order-r8q4.html.
    */
    enabled: false,
    country: 'GB',
    amount: 600,
    name: 'UK tracked shipping (from Amsterdam)',
    allowedTypes: ['mesh'],
    giftGarters: 'leg-garters',
    page: '/uk-personal-order-r8q4.html'
  };

  const isUkOneTime = UK_ORDER.enabled && country === UK_ORDER.country;

  /*
    UK PRE-ORDER (Nov 2026)
    While the UK order page is paused, the UK is open for pre-order
    items only (from /preorder). Shipped from Amsterdam by tracked
    letterbox; the customer pays UK import VAT + Royal Mail fee on
    delivery. Shipping: 1 pair €8, 2 pairs €9, 3 pairs €10, 4 pairs €12
    (PostNL rates plus a small buffer); free from €100, like the EU.
    Max 4 pairs: 5+ would pass £135, where UK customs duty starts.
    More than 3 pairs: arranged by DM.
  */
  const isUkPreorder = country === 'GB' && !isUkOneTime;

  const UK_PREORDER_SHIPPING = {
    byPairs: { 1: 800, 2: 900, 3: 1000, 4: 1200 },
    name: 'UK tracked shipping (from Amsterdam)',
    maxPairs: 4
  };

  /*
    CZECH REPUBLIC PRE-ORDER (temporary, Nov 2026)
    Pre-order items only, shipped by tracked letterbox (VAT-exempt
    PostNL rate). 1 pair €8, 2 pairs €9, 3 pairs €10, 4+ pairs €11
    (PostNL plus a small buffer); free from €100, like the EU.
    To remove: delete this block and the CZ checks below, and the
    Czech Republic button on preorder.html.
  */
  const isCzPreorder = false; /* CZ is now a regular EU country (Dec 2026) */

  const CZ_PREORDER_SHIPPING = {
    byPairs: { 1: 800, 2: 900, 3: 1000 },
    more: 1100,
    name: 'EU Shipping'
  };

  /*
    CANADA (personal link, Dec 2026)
    Only from the hidden page canada-order-r5d9.html (caPersonal: true).
    - long black and/or cream mesh (no pair limit)
    - matching leg garters added as a gift (metadata only, not charged)
    - tracked shipping €8 for 1 pair, €11 for 2, €17 for 3+
    - customer pays Canadian duty + HST + Canada Post fee on delivery
    To remove: set enabled to false (or delete this block, the CA checks
    below and the hidden page).
  */
  const CA_ORDER = {
    enabled: false,
    allowed: ['mesh-long', 'mesh-cream'],
    maxPairs: 10,
    /* 1 pair, 2 pairs, 3+ pairs (PostNL €8.05 / €10.80 / up to €16.65) */
    shippingByPairs: [800, 1100, 1700],
    shippingName: 'Tracked shipping to Canada (from Amsterdam)',
    giftGarters: { 'mesh-long': 'leg-garters', 'mesh-cream': 'leg-garters-white' },
    page: '/canada-order-r5d9.html'
  };

  const isCaOneTime = CA_ORDER.enabled && country === 'CA' && caPersonal === true;

  /*
    CANADA PRE-ORDER (Dec 2026), regular checkout from /preorder.
    Pre-order items (+ paid garters). Shipping €8 / €11 / €17 for 1 / 2 / 3+
    pairs, free from €100. Duty, sales tax and Canada Post fee are paid by
    the customer on delivery.
  */
  const isCaPreorder = country === 'CA' && !isCaOneTime;
  const CA_PREORDER_SHIPPING = [800, 1100, 1700];

  /*
    HONG KONG PRE-ORDER (Dec 2026)
    Pre-order items (+ garters) only, tracked letterbox from Amsterdam.
    No import duty or VAT on clothing in Hong Kong.
    1 item €9, 2+ items €12 (PostNL €8.15 / €10.95); free from €100.
  */
  /*
    AUSTRALIA + SINGAPORE (Dec 2026): same rules as Hong Kong.
    PostNL AU €9.25 / €12.70, SG €9.00 / €12.25 -> €9.50 / €13.
    Under AU (A$1,000, not GST-registered) and SG (S$400 CIF) limits,
    so nothing to pay on delivery.
  */
  const ASIA_PACIFIC_SHIPPING = {
    HK: { byItems: [900, 1100, 1300, 1300], name: 'Hong Kong tracked shipping (from Amsterdam)' },
    AU: { byItems: [950, 1300, 1500, 1500], name: 'Australia tracked shipping (from Amsterdam)' },
    SG: { byItems: [950, 1300, 1400, 1400], name: 'Singapore tracked shipping (from Amsterdam)' }
  };

  const isHkPreorder = Object.prototype.hasOwnProperty.call(ASIA_PACIFIC_SHIPPING, country);

  const HK_PREORDER_SHIPPING = ASIA_PACIFIC_SHIPPING[country] || ASIA_PACIFIC_SHIPPING.HK;

  /*
    PRE-ORDER (Nov 2026)
    Keep in sync with PREORDER in collection.html, check-stock.js
    and stripe-webhook.js.
    - these products have no stock limit (no inventory rows needed)
    - the short version closes after shortClosesAt
    - cream orders get off-white garters as a gift until giftUntil
      (added to the metadata only, so not charged)
    When stock arrives: remove a key from keys and give it a
    normal inventory row with the real stock.
  */
  const PREORDER = {
    keys: ['mesh-long', 'mesh-short', 'mesh-cream', 'leg-garters-white'],
    shipsBy: '15 December',
    shortClosesAt: Date.parse('2026-11-15T23:59:59+01:00'),
    giftUntil: Date.parse('2026-11-15T23:59:59+01:00'),
    giftGarters: 'leg-garters-white',
    giftFor: 'mesh-cream'
  };

  const isPreorder = key => PREORDER.keys.includes(key);

  /*
    US ORDER (personal link, Nov 2026)
    Only reachable from the hidden page us-personal-order-k7v2.html.
    - exactly 1 × long black mesh (pre-order, counts against the
      December batch cap)
    - €8 tracked shipping + €15 US import duties (prepaid by us via
      PostNL, shown as its own line), never free
    - one pair of black leg garters added as a gift (metadata only,
      not charged)
    To remove: set enabled to false (or delete this block, the US
    checks below and the hidden page).
  */
  const US_ORDER = {
    enabled: false,
    country: 'US',
    /* allowed carts (exact quantities) */
    allowedCarts: [
      { 'mesh-long': 1 },
      { 'mesh-long': 1, 'mesh-cream': 1 }
    ],
    /* tracked letterbox by number of pairs (cents) */
    shippingByPairs: { 1: 800, 2: 1000 },
    shippingName: 'Tracked shipping to the US (from Amsterdam)',
    dutiesPerPair: 1500,
    dutiesName: 'US import duties (prepaid, nothing to pay on delivery)',
    /* gift garters in the matching colour, one per pair */
    giftGarters: { 'mesh-long': 'leg-garters', 'mesh-cream': 'leg-garters-white' },
    page: '/us-personal-order-k7v2.html'
  };

  const isUsOneTime =
    US_ORDER.enabled && country === US_ORDER.country && usPersonal === true;

  /*
    US LEG SLEEVES (regular checkout since 31 Dec 2026; before that
    only via the hidden page us-sleeves-order-q4m8.html)
    - a US cart with exactly 1 pair of leg sleeves, plus max 1 pair of
      mesh legwear (+ its garters): stays under 1 kg in one parcel
    - sleeves: €65 + €24 "US shipping and duties for leg sleeves (reduced
      rate)". Real cost is ~€20 shipping + ~€14–20 duty; we cover the
      rest because the sleeves won't be restocked.
    - mesh in the same parcel: no extra shipping, only its prepaid US
      duty (€13 per pair, as its own line)
    To remove: set enabled to false (or delete this block, the
    isUsSleeves checks below and the hidden page).
  */
  const US_SLEEVES = {
    enabled: true,
    allowed: ['red-m', 'white-m', 'white-l', 'black-s', 'black-m', 'black-l'],
    shipping: 2400,
    shippingName: 'US shipping and duties for leg sleeves (reduced rate)',
    maxMeshPairs: 1,
    page: '/us-sleeves-order-q4m8.html'
  };

  /* A cart with leg sleeves in it (sleeve keys: colour-size) */
  const SLEEVE_KEY = /^(red|white|black)-(s|m|l)$/;
  const cartHasSleeves =
    Array.isArray(items) &&
    items.some(item => item && typeof item.product === 'string' && SLEEVE_KEY.test(item.product));

  const isUsSleeves =
    US_SLEEVES.enabled && country === 'US' && !isUsOneTime &&
    (usSleeves === true || cartHasSleeves);

  /*
    US PRE-ORDER (Dec 2026)
    Regular checkout from /preorder: pre-order items (+ paid garters) only.
    Shipping €8 for 1 pair, €10 for 2+, free from €100 (items only).
    US import duties prepaid by us: €13 per pair, as their own line.
    To remove: delete this block and the isUsPreorder checks below,
    and the United States button on preorder.html.
  */
  const isUsPreorder = country === 'US' && !isUsOneTime && !isUsSleeves;

  const US_PREORDER = {
    /* 1 / 2 / 3–4 pairs, same PostNL costs as Canada (Dec 2026) */
    shippingByPairs: [800, 1100, 1700],
    shippingName: 'Tracked shipping to the US (from Amsterdam)',
    dutiesPerPair: 1300,
    dutiesName: 'US import duties (prepaid, nothing to pay on delivery)'
  };

  /*
    type is used for the cart rules:
    - garters can only be bought together with mesh legwear in
      the same colour (never more pairs of garters than pairs of mesh)
  */
  const PRODUCTS = {
    'red-m': {
      name: 'Patent Leather Leg Sleeves - Red M',
      amount: 6500,
      type: 'sleeves'
    },
    'white-m': {
      name: 'Patent Leather Leg Sleeves - White M',
      amount: 6500,
      type: 'sleeves'
    },
    'white-l': {
      name: 'Patent Leather Leg Sleeves - White L',
      amount: 6500,
      type: 'sleeves'
    },
    'black-s': {
      name: 'Patent Leather Leg Sleeves - Black S',
      amount: 6500,
      type: 'sleeves'
    },
    'black-m': {
      name: 'Patent Leather Leg Sleeves - Black M',
      amount: 6500,
      type: 'sleeves'
    },
    'black-l': {
      name: 'Patent Leather Leg Sleeves - Black L',
      amount: 6500,
      type: 'sleeves'
    },
    'mesh-long': {
      name: 'Sheer Mesh Legwear - Black',
      amount: 3500,
      type: 'mesh',
      color: 'black'
    },
    'mesh-short': {
      name: 'Sheer Mesh Legwear - Black Short (80 cm)',
      amount: 3500,
      type: 'mesh',
      color: 'black'
    },
    'mesh-cream': {
      name: 'Sheer Mesh Legwear - Cream',
      amount: 3500,
      type: 'mesh',
      color: 'cream'
    },
    'leg-garters': {
      name: 'Leg Garters - Black',
      amount: 200,
      type: 'garters',
      color: 'black'
    },
    'leg-garters-white': {
      name: 'Leg Garters - Off-white',
      amount: 200,
      type: 'garters',
      color: 'cream'
    }
  };

  if (
    typeof country !== 'string' ||
    (
      !isUkOneTime &&
      !isUkPreorder &&
      !isCzPreorder &&
      !isUsOneTime &&
      !isUsSleeves &&
      !isUsPreorder &&
      !isHkPreorder &&
      !isCaOneTime &&
      !isCaPreorder &&
      !Object.prototype.hasOwnProperty.call(SHIPPING, country)
    )
  ) {
    return json({ error: 'Invalid shipping country' }, 400);
  }

  if (!env.STRIPE_SECRET_KEY) {
    return json({ error: 'Checkout is not configured yet' }, 503);
  }

  if (!env.DB) {
    return json({ error: 'Inventory database is not configured' }, 503);
  }

  let requestedItems;

  if (Array.isArray(items) && items.length > 0) {
    requestedItems = items;
  } else if (typeof product === 'string') {
    requestedItems = [
      {
        product,
        quantity: 1
      }
    ];
  } else {
    return json({ error: 'Your cart is empty' }, 400);
  }

  if (requestedItems.length > 20) {
    return json({ error: 'Too many different items in cart' }, 400);
  }

  const quantities = new Map();

  /*
    MESH DELIVERIES (Jan 2027): black and cream mesh are sold per
    delivery, each with its own stock row ('po-' = delivery 1,
    'po2-', 'po3-'). Keep in sync with collection.html,
    check-stock.js and stripe-webhook.js.
  */
  const MESH_DELIVERY_KEYS = ['mesh-long', 'mesh-cream'];
  const MESH_DELIVERY_NOTES = {
    1: (Date.now() >= Date.UTC(2027, 0, 3, 23, 0)) ? 'in stock, ships within 1 working day' : 'ships from 4 January',
    2: 'ships from 17 January',
    3: 'ships from 8 February'
  };
  const deliveryQuantities = new Map();

  for (const item of requestedItems) {
    if (
      !item ||
      typeof item.product !== 'string' ||
      !Object.prototype.hasOwnProperty.call(PRODUCTS, item.product)
    ) {
      return json({
        error: `Invalid product: ${item?.product || 'unknown'}`
      }, 400);
    }

    const quantity = Number(item.quantity);

    if (
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 10
    ) {
      return json({ error: 'Invalid quantity' }, 400);
    }

    const previousQuantity =
      quantities.get(item.product) || 0;

    quantities.set(
      item.product,
      previousQuantity + quantity
    );

    if (MESH_DELIVERY_KEYS.includes(item.product)) {
      const delivery = [1, 2, 3].includes(Number(item.delivery))
        ? Number(item.delivery)
        : 1;
      if (!deliveryQuantities.has(item.product)) {
        deliveryQuantities.set(item.product, new Map());
      }
      const perDelivery = deliveryQuantities.get(item.product);
      perDelivery.set(delivery, (perDelivery.get(delivery) || 0) + quantity);
    }
  }

  const giftActive = Date.now() <= PREORDER.giftUntil;

  if (giftActive) {
    quantities.delete(PREORDER.giftGarters);
  }

  if (quantities.size === 0) {
    return json({ error: 'Your cart is empty' }, 400);
  }

  /*
    Pre-orders check out on their own page, never together with
    the in-stock leg sleeves.
  */
  const hasPreorderItem =
    [...quantities.keys()].some(isPreorder);

  const hasSleeves =
    [...quantities.keys()].some(key => PRODUCTS[key].type === 'sleeves');

  if (isUkPreorder) {
    const onlyPreorder = [...quantities.keys()].every(key =>
      isPreorder(key) || key === 'leg-garters'
    );

    if (!onlyPreorder || !hasPreorderItem) {
      return json({
        error: hasSleeves
          ? 'Leg sleeves currently ship within the EU and to the US. DM us on Instagram and we’ll figure it out for you.'
          : 'UK orders are currently open for the mesh legwear only. DM us on Instagram and we’ll figure it out for you.'
      }, 400);
    }

    const meshPairs = [...quantities.entries()]
      .filter(([key]) => PRODUCTS[key].type === 'mesh')
      .reduce((sum, [, quantity]) => sum + quantity, 0);

    if (meshPairs > UK_PREORDER_SHIPPING.maxPairs) {
      return json({
        error: 'Orders outside the EU can include up to 4 pairs, as they ship in a letterbox parcel. For more, you can place a second order, or message us on Instagram if you’re not sure.'
      }, 400);
    }
  }

  if (isCzPreorder) {
    const onlyPreorder = [...quantities.keys()].every(key =>
      isPreorder(key) || key === 'leg-garters'
    );

    if (!onlyPreorder || !hasPreorderItem) {
      return json({
        error: 'Czech Republic orders are currently open for the mesh legwear only. DM us on Instagram and we’ll figure it out for you.'
      }, 400);
    }
  }

  if (isUsOneTime) {
    const matchesAllowedCart = US_ORDER.allowedCarts.some(cart =>
      Object.keys(cart).length === quantities.size &&
      Object.entries(cart).every(([key, qty]) => quantities.get(key) === qty)
    );

    if (!matchesAllowedCart) {
      return json({
        error: 'This US order link is set up for a specific order. DM us on Instagram and we’ll figure it out for you.'
      }, 400);
    }
  }

  if (isUsSleeves) {
    const entries = [...quantities.entries()];
    const pairsOf = type => entries
      .filter(([key]) => PRODUCTS[key].type === type)
      .reduce((sum, [, quantity]) => sum + quantity, 0);

    const knownKeys = entries.every(([key]) =>
      PRODUCTS[key].type === 'sleeves'
        ? US_SLEEVES.allowed.includes(key)
        : ['mesh', 'garters'].includes(PRODUCTS[key].type)
    );

    if (!knownKeys || pairsOf('sleeves') !== 1) {
      return json({
        error: 'US orders can include one pair of leg sleeves. For more, DM us on Instagram and we’ll figure it out for you.'
      }, 400);
    }

    if (pairsOf('mesh') > US_SLEEVES.maxMeshPairs) {
      return json({
        error: 'US orders with leg sleeves can include one pair of mesh legwear, as everything ships in one parcel. For more mesh, you can place a separate order.'
      }, 400);
    }
  }

  if (isCaOneTime) {
    const keys = [...quantities.keys()];
    const pairs = keys.reduce((sum, key) => sum + quantities.get(key), 0);

    if (!keys.every(key => CA_ORDER.allowed.includes(key)) || pairs < 1 || pairs > CA_ORDER.maxPairs) {
      return json({
        error: 'This Canada order link is for the long mesh legwear (black or cream). DM us on Instagram and we’ll figure it out for you.'
      }, 400);
    }
  }

  if (isCaPreorder) {
    const onlyPreorder = [...quantities.keys()].every(key =>
      isPreorder(key) || key === 'leg-garters'
    );

    if (!onlyPreorder || !hasPreorderItem) {
      return json({
        error: hasSleeves
          ? 'Leg sleeves currently ship within the EU and to the US. DM us on Instagram and we’ll figure it out for you.'
          : 'Canada orders are currently open for the mesh legwear only. DM us on Instagram and we’ll figure it out for you.'
      }, 400);
    }
  }

  if (isUsPreorder) {
    const onlyPreorder = [...quantities.keys()].every(key =>
      isPreorder(key) || key === 'leg-garters'
    );

    if (!onlyPreorder || !hasPreorderItem) {
      return json({
        error: hasSleeves
          ? 'For the US, the mesh legwear and the leg sleeves check out separately.'
          : 'US orders are currently open for the mesh legwear only. DM us on Instagram and we’ll figure it out for you.'
      }, 400);
    }
  }

  if (isHkPreorder) {
    const onlyPreorder = [...quantities.keys()].every(key =>
      isPreorder(key) || key === 'leg-garters'
    );

    if (!onlyPreorder || !hasPreorderItem) {
      return json({
        error: hasSleeves
          ? 'Leg sleeves currently ship within the EU and to the US. DM us on Instagram and we’ll figure it out for you.'
          : 'Orders to this country are currently open for the mesh legwear only. DM us on Instagram and we’ll figure it out for you.'
      }, 400);
    }
  }

  /* Max 4 pairs per order outside the EU (fits one letterbox parcel) */
  if (isUsPreorder || isCaPreorder || isHkPreorder) {
    const nonEuPairs = [...quantities.entries()]
      .filter(([key]) => PRODUCTS[key].type === 'mesh')
      .reduce((sum, [, quantity]) => sum + quantity, 0);

    if (nonEuPairs > 4) {
      return json({
        error: 'Orders outside the EU can include up to 4 pairs, as they ship in a letterbox parcel. For more, you can place a second order, or message us on Instagram if you’re not sure.'
      }, 400);
    }
  }

  if (hasPreorderItem && hasSleeves && !isUsSleeves) {
    return json({
      error: 'The mesh legwear checks out separately from the leg sleeves.'
    }, 400);
  }

  if (
    quantities.has('mesh-short') &&
    Date.now() > PREORDER.shortClosesAt
  ) {
    return json({
      error: 'Pre-orders for the short version are closed.'
    }, 400);
  }

  /*
    Cart rules for the garters add-on.
  */
  const countByType = type =>
    [...quantities.entries()]
      .filter(([key]) => PRODUCTS[key].type === type)
      .reduce((sum, [, quantity]) => sum + quantity, 0);

  if (isUkOneTime) {
    for (const key of quantities.keys()) {
      if (!UK_ORDER.allowedTypes.includes(PRODUCTS[key].type)) {
        return json({
          error: 'The UK order is for the mesh legwear only (garters are included as a gift).'
        }, 400);
      }
    }
  }

  const meshCount = countByType('mesh');
  const gartersCount = countByType('garters');

  if (gartersCount > 0 && meshCount === 0) {
    return json({
      error: 'Leg garters are available together with the mesh legwear.'
    }, 400);
  }

  if (gartersCount > meshCount) {
    return json({
      error: 'You can add one pair of leg garters per pair of mesh legwear.'
    }, 400);
  }

  const countByTypeAndColor = (type, color) =>
    [...quantities.entries()]
      .filter(([key]) =>
        PRODUCTS[key].type === type &&
        PRODUCTS[key].color === color
      )
      .reduce((sum, [, quantity]) => sum + quantity, 0);

  for (const [key, quantity] of quantities.entries()) {
    const product = PRODUCTS[key];

    if (
      product.type === 'garters' &&
      quantity > countByTypeAndColor('mesh', product.color)
    ) {
      return json({
        error: 'Leg garters are available together with the mesh legwear in the same colour.'
      }, 400);
    }
  }

  const checkoutItems = [];

  for (const [productKey, quantity] of quantities.entries()) {
    const selectedProduct = PRODUCTS[productKey];

    if (MESH_DELIVERY_KEYS.includes(productKey) && deliveryQuantities.has(productKey)) {
      for (const [delivery, deliveryQuantity] of deliveryQuantities.get(productKey)) {
        const rowKey = delivery > 1 ? `po${delivery}-${productKey}` : `po-${productKey}`;
        const row = await env.DB
          .prepare('SELECT stock FROM inventory WHERE product_key = ?')
          .bind(rowKey)
          .first();
        const label = `${selectedProduct.name} (Delivery ${delivery}, ${MESH_DELIVERY_NOTES[delivery]})`;

        if (!row || Number(row.stock) < deliveryQuantity) {
          return json({
            error: !row || Number(row.stock) <= 0
              ? `${selectedProduct.name}, Delivery ${delivery} is sold out.`
              : `${selectedProduct.name}, Delivery ${delivery}: only ${Number(row.stock)} left.`
          }, 400);
        }

        checkoutItems.push({
          ...selectedProduct,
          name: label,
          productKey,
          delivery,
          quantity: deliveryQuantity
        });
      }
      continue;
    }

    if (isPreorder(productKey)) {
      /*
        December batch cap (Nov 2026): if an inventory row
        'po-<key>' exists, it limits how many can be pre-ordered.
        No row = no limit (as before).
      */
      const capRow = await env.DB
        .prepare('SELECT stock FROM inventory WHERE product_key = ?')
        .bind(`po-${productKey}`)
        .first();

      if (capRow && Number(capRow.stock) < quantity) {
        return json({
          error: Number(capRow.stock) <= 0
            ? `${selectedProduct.name} is sold out.`
            : `${selectedProduct.name}: only ${Number(capRow.stock)} left.`
        }, 400);
      }

      checkoutItems.push({
        ...selectedProduct,
        name: selectedProduct.name,
        productKey,
        quantity
      });
      continue;
    }

    const stockRow = await env.DB
      .prepare(
        'SELECT stock FROM inventory WHERE product_key = ?'
      )
      .bind(productKey)
      .first();

    if (!stockRow) {
      return json({
        error: `Inventory not found for ${selectedProduct.name}`
      }, 400);
    }

    const stock = Number(stockRow.stock);

    if (stock <= 0) {
      return json({
        error: `${selectedProduct.name} is sold out`
      }, 400);
    }

    if (quantity > stock) {
      return json({
        error: `Only ${stock} available for ${selectedProduct.name}`
      }, 400);
    }

    checkoutItems.push({
      ...selectedProduct,
      productKey,
      quantity
    });
  }

  const lineItems = checkoutItems;

  /*
    UK order: gift garters go into the cart metadata only (so the
    webhook takes them off stock and lists them in the emails), not
    into the Stripe line items (so they are not charged).
    Skipped quietly if the garters are out of stock.
  */
  const metadataCart = checkoutItems.map(item => ({
    product: item.productKey,
    quantity: item.quantity,
    ...(item.delivery ? { delivery: item.delivery } : {})
  }));

  if (isUkOneTime) {
    const meshPairs = countByType('mesh');

    const garterRow = await env.DB
      .prepare(
        'SELECT stock FROM inventory WHERE product_key = ?'
      )
      .bind(UK_ORDER.giftGarters)
      .first();

    const giftQuantity = Math.min(
      meshPairs,
      Math.max(Number(garterRow?.stock) || 0, 0)
    );

    if (giftQuantity > 0) {
      metadataCart.push({
        product: UK_ORDER.giftGarters,
        quantity: giftQuantity,
        gift: true
      });

      const meshLine = lineItems.find(item => item.type === 'mesh');

      if (meshLine) {
        meshLine.name = `${meshLine.name} (+ leg garters as a gift)`;
      }
    }
  }

  /*
    US order: black garters as a gift (metadata only, not charged),
    plus the prepaid import duties as their own line item.
  */
  if (isUsOneTime) {
    for (const [meshKey, garterKey] of Object.entries(US_ORDER.giftGarters)) {
      const pairs = quantities.get(meshKey) || 0;

      if (pairs > 0) {
        metadataCart.push({ product: garterKey, quantity: pairs, gift: true });

        const meshLine = lineItems.find(item => item.productKey === meshKey);

        if (meshLine) {
          meshLine.name = `${meshLine.name} (+ leg garters as a gift)`;
        }
      }
    }

    lineItems.push({
      name: US_ORDER.dutiesName,
      amount: US_ORDER.dutiesPerPair,
      productKey: 'us-import-duties',
      quantity: countByType('mesh')
    });
  }

  if (isCaOneTime) {
    for (const [meshKey, garterKey] of Object.entries(CA_ORDER.giftGarters)) {
      const pairs = quantities.get(meshKey) || 0;

      if (pairs > 0) {
        metadataCart.push({ product: garterKey, quantity: pairs, gift: true });

        const meshLine = lineItems.find(item => item.productKey === meshKey);

        if (meshLine) {
          meshLine.name = `${meshLine.name} (+ leg garters as a gift)`;
        }
      }
    }
  }

  if (isUsSleeves && countByType('mesh') > 0) {
    lineItems.push({
      name: 'US import duties for mesh legwear (prepaid)',
      amount: US_PREORDER.dutiesPerPair,
      productKey: 'us-import-duties',
      quantity: countByType('mesh')
    });
  }

  if (isUsPreorder) {
    lineItems.push({
      name: US_PREORDER.dutiesName,
      amount: US_PREORDER.dutiesPerPair,
      productKey: 'us-import-duties',
      quantity: countByType('mesh')
    });
  }

  /*
    Pre-order gift: off-white garters with cream, until the cut-off.
  */
  const creamPairs = quantities.get(PREORDER.giftFor) || 0;

  if (giftActive && creamPairs > 0) {
    metadataCart.push({
      product: PREORDER.giftGarters,
      quantity: creamPairs,
      gift: true
    });

    const creamLine =
      lineItems.find(item => item.productKey === PREORDER.giftFor);

    if (creamLine) {
      creamLine.name = `${creamLine.name} + off-white leg garters as a gift`;
    }
  }

  const subtotal = lineItems
    .filter(item => item.productKey !== 'us-import-duties')
    .reduce((sum, item) => sum + item.amount * item.quantity, 0);

  const qualifiesForFreeShipping =
    subtotal >= FREE_SHIPPING_FROM;

  const ukPairs = countByType('mesh');

  const shipping = isCaPreorder
    ? {
        amount: CA_PREORDER_SHIPPING[Math.min(countByType('mesh'), 3) - 1],
        name: 'Tracked shipping to Canada (from Amsterdam)'
      }
    : isCaOneTime
    ? {
        amount: CA_ORDER.shippingByPairs[Math.min(countByType('mesh'), 3) - 1],
        name: CA_ORDER.shippingName
      }
    : isUsPreorder
    ? {
        amount: US_PREORDER.shippingByPairs[Math.min(Math.max(countByType('mesh'), 1), US_PREORDER.shippingByPairs.length) - 1],
        name: US_PREORDER.shippingName
      }
    : isHkPreorder
    ? {
        amount: HK_PREORDER_SHIPPING.byItems[Math.min(Math.max(countByType('mesh'), 1), HK_PREORDER_SHIPPING.byItems.length) - 1],
        name: HK_PREORDER_SHIPPING.name
      }
    : isUsOneTime
    ? { amount: US_ORDER.shippingByPairs[countByType('mesh')], name: US_ORDER.shippingName }
    : isUsSleeves
    ? { amount: US_SLEEVES.shipping, name: US_SLEEVES.shippingName }
    : isUkOneTime
    ? { amount: UK_ORDER.amount, name: UK_ORDER.name }
    : isUkPreorder
      ? {
          amount: UK_PREORDER_SHIPPING.byPairs[Math.max(1, ukPairs)],
          name: UK_PREORDER_SHIPPING.name
        }
    : isCzPreorder
      ? (qualifiesForFreeShipping
          ? { amount: 0, name: 'Free shipping' }
          : {
              amount: CZ_PREORDER_SHIPPING.byPairs[Math.max(1, ukPairs)] || CZ_PREORDER_SHIPPING.more,
              name: CZ_PREORDER_SHIPPING.name
            })
    : qualifiesForFreeShipping
      ? { amount: 0, name: 'Free shipping' }
      : {
          amount: EU_COUNTRIES[country][
            countByType('mesh') + countByType('sleeves') >= 2 ? 1 : 0
          ],
          name: SHIPPING[country].name
        };

  const origin = new URL(request.url).origin;

  const params = new URLSearchParams();

  params.append('mode', 'payment');
  if (isUsOneTime) {
    params.append('metadata[us_duties]', String(US_ORDER.dutiesPerPair * countByType('mesh')));
  }

  if (isUsSleeves && countByType('mesh') > 0) {
    params.append('metadata[us_duties]', String(US_PREORDER.dutiesPerPair * countByType('mesh')));
  }

  if (isUsPreorder) {
    params.append('metadata[us_duties]', String(US_PREORDER.dutiesPerPair * countByType('mesh')));
  }

  params.append(
    'metadata[cart]',
    JSON.stringify(metadataCart)
  );
  params.append(
  'success_url',
  `${origin}/success.html`
);

  params.append(
    'cancel_url',
    isCaOneTime
      ? `${origin}${CA_ORDER.page}?checkout=cancelled`
      : isUsSleeves && usSleeves === true
      ? `${origin}${US_SLEEVES.page}?checkout=cancelled`
      : isUsOneTime
      ? `${origin}${quantities.has('mesh-cream') ? '/us-personal-order-b3c8.html' : US_ORDER.page}?checkout=cancelled`
      : isUkOneTime
      ? `${origin}${UK_ORDER.page}?checkout=cancelled`
      : hasPreorderItem
        ? `${origin}/collection.html?product=mesh&checkout=cancelled`
        : `${origin}/collection.html?checkout=cancelled`
  );

  lineItems.forEach((item, index) => {
    params.append(
      `line_items[${index}][price_data][currency]`,
      'eur'
    );

    params.append(
      `line_items[${index}][price_data][product_data][name]`,
      item.name
    );

    params.append(
      `line_items[${index}][price_data][unit_amount]`,
      String(item.amount)
    );

    params.append(
      `line_items[${index}][quantity]`,
      String(item.quantity)
    );

    params.append(
      `line_items[${index}][price_data][product_data][metadata][product_key]`,
      item.productKey
    );
  });

  /*
    Pickup: no address or shipping options, just name, email and
    phone so the pickup can be arranged. Marked in the metadata.
  */
  if (isPickup) {
    params.append('metadata[delivery]', 'pickup');
    params.append('phone_number_collection[enabled]', 'true');

    /* How to arrange the pickup: email or Instagram DM (+ handle) */
    params.append('custom_fields[0][key]', 'contact');
    params.append('custom_fields[0][type]', 'dropdown');
    params.append('custom_fields[0][label][type]', 'custom');
    params.append('custom_fields[0][label][custom]', 'How should we contact you about pickup?');
    params.append('custom_fields[0][dropdown][options][0][label]', 'Email');
    params.append('custom_fields[0][dropdown][options][0][value]', 'email');
    params.append('custom_fields[0][dropdown][options][1][label]', 'Instagram DM');
    params.append('custom_fields[0][dropdown][options][1][value]', 'instagram');

    params.append('custom_fields[1][key]', 'instagram');
    params.append('custom_fields[1][type]', 'text');
    params.append('custom_fields[1][optional]', 'true');
    params.append('custom_fields[1][label][type]', 'custom');
    params.append('custom_fields[1][label][custom]', 'Instagram handle (if you chose DM)');
  } else {
  params.append(
    'shipping_address_collection[allowed_countries][0]',
    country
  );

  /*
    UK orders: phone number required, so Royal Mail can text the
    customer about import VAT (email is always collected by Stripe).
  */
  if (isUkOneTime || isUkPreorder || isUsOneTime || isUsSleeves || isUsPreorder || isHkPreorder || isCaOneTime || isCaPreorder) {
    params.append('phone_number_collection[enabled]', 'true');
  }

  params.append(
    'shipping_options[0][shipping_rate_data][type]',
    'fixed_amount'
  );

  params.append(
    'shipping_options[0][shipping_rate_data][fixed_amount][amount]',
    String(shipping.amount)
  );

  params.append(
    'shipping_options[0][shipping_rate_data][fixed_amount][currency]',
    'eur'
  );

  params.append(
    'shipping_options[0][shipping_rate_data][display_name]',
    shipping.name
  );

  /*
    AMSTERDAM PICKUP (temporary, Nov 2026)
    Free second option for Netherlands orders. The webhook spots it
    via metadata[method]=pickup. To remove: delete this block.
  */
  if (country === 'NL' && !hasPreorderItem) {
    params.append('shipping_options[1][shipping_rate_data][type]', 'fixed_amount');
    params.append('shipping_options[1][shipping_rate_data][fixed_amount][amount]', '0');
    params.append('shipping_options[1][shipping_rate_data][fixed_amount][currency]', 'eur');
    params.append(
      'shipping_options[1][shipping_rate_data][display_name]',
      'Pickup in Amsterdam · we’ll message you to arrange'
    );
    params.append('shipping_options[1][shipping_rate_data][metadata][method]', 'pickup');
  }
  }

  try {
    const response = await fetch(
      'https://api.stripe.com/v1/checkout/sessions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: params
      }
    );

    const session = await response.json();

    if (!response.ok) {
      console.error('Stripe error:', session);

      return json({
        error:
          session?.error?.message ||
          'Checkout could not be created. Please try again.'
      }, 502);
    }

    return json({
      url: session.url
    });

  } catch (error) {
    console.error('Checkout error:', error);

    return json({
      error: 'Checkout session could not be created'
    }, 502);
  }
}
