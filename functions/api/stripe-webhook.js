function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    }
  });
}

function hexFromBuffer(buffer) {
  return [...new Uint8Array(buffer)]
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyStripeSignature(
  rawBody,
  signatureHeader,
  secret
) {
  if (!signatureHeader || !secret) {
    return false;
  }

  const parts = signatureHeader.split(',');

  let timestamp = null;
  const signatures = [];

  for (const part of parts) {
    const [key, value] = part.split('=');

    if (key === 't') {
      timestamp = value;
    }

    if (key === 'v1') {
      signatures.push(value);
    }
  }

  if (!timestamp || signatures.length === 0) {
    return false;
  }

  const age =
    Math.abs(Date.now() / 1000 - Number(timestamp));

  if (age > 300) {
    return false;
  }

  const signedPayload =
    `${timestamp}.${rawBody}`;

  const encoder = new TextEncoder();

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    {
      name: 'HMAC',
      hash: 'SHA-256'
    },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    encoder.encode(signedPayload)
  );

  const expectedSignature =
    hexFromBuffer(signature);

  return signatures.includes(expectedSignature);
}

function escapeHtml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

/*
  PRE-ORDER (Nov 2026)
  Keep in sync with PREORDER in create-checkout.js and check-stock.js.
  These products have no stock rows yet: they are not checked or
  reduced here, and are marked "pre-order" in the emails.
*/
const PREORDER_KEYS = ['mesh-long', 'mesh-short', 'mesh-cream', 'leg-garters-white'];
const PREORDER_SHIPS_BY = '15 December';

function formatProductName(productKey) {
  const productNames = {
    'black-s': 'Patent Leather Leg Sleeves · Black · Size S',
    'black-m': 'Patent Leather Leg Sleeves · Black · Size M',
    'black-l': 'Patent Leather Leg Sleeves · Black · Size L',

    'white-s': 'Patent Leather Leg Sleeves · White · Size S',
    'white-m': 'Patent Leather Leg Sleeves · White · Size M',
    'white-l': 'Patent Leather Leg Sleeves · White · Size L',

    'red-s': 'Patent Leather Leg Sleeves · Red · Size S',
    'red-m': 'Patent Leather Leg Sleeves · Red · Size M',
    'red-l': 'Patent Leather Leg Sleeves · Red · Size L',

    'mesh-long': 'Sheer Mesh Legwear · Black',
    'mesh-short': 'Sheer Mesh Legwear · Black · Short (80 cm)',
    'mesh-cream': 'Sheer Mesh Legwear · Cream',
    'leg-garters': 'Leg Garters · Black',
    'leg-garters-white': 'Leg Garters · Off-white'
  };

  return productNames[productKey] || productKey;
}

async function sendEmail(env, {
  to,
  subject,
  html,
  idempotencyKey
}) {
  if (!env.RESEND_API_KEY || !to) {
    return false;
  }

  try {
    const response = await fetch(
      'https://api.resend.com/emails',
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey
        },
        body: JSON.stringify({
          from: 'Leg Theory <hello@legtheory.com>',
          to: [to],
          subject,
          html
        })
      }
    );

    if (!response.ok) {
      const error = await response.text();
      console.error('Resend error:', error);
      return false;
    }

    return true;

  } catch (error) {
    console.error('Email sending failed:', error);
    return false;
  }
}

export async function onRequestPost({
  request,
  env
}) {
  if (!env.DB) {
    return json({
      error: 'Inventory database is not configured'
    }, 503);
  }

  if (
    !env.STRIPE_WEBHOOK_SECRET &&
    !env.STRIPE_TEST_WEBHOOK_SECRET
  ) {
    return json({
      error: 'Webhook secret is not configured'
    }, 503);
  }

  /*
    IMPORTANT:
    Stripe verification must use the raw body.
    Do not call request.json() before verification.
  */
  const rawBody = await request.text();

  const stripeSignature =
    request.headers.get('stripe-signature');

  const validLiveSignature =
    env.STRIPE_WEBHOOK_SECRET
      ? await verifyStripeSignature(
          rawBody,
          stripeSignature,
          env.STRIPE_WEBHOOK_SECRET
        )
      : false;

  const validTestSignature =
    env.STRIPE_TEST_WEBHOOK_SECRET
      ? await verifyStripeSignature(
          rawBody,
          stripeSignature,
          env.STRIPE_TEST_WEBHOOK_SECRET
        )
      : false;

  if (!validLiveSignature && !validTestSignature) {
    return json({
      error: 'Invalid Stripe signature'
    }, 400);
  }

  let event;

  try {
    event = JSON.parse(rawBody);
  } catch {
    return json({
      error: 'Invalid webhook payload'
    }, 400);
  }

  const supportedEvents = [
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded'
  ];

  if (!supportedEvents.includes(event.type)) {
    return json({
      received: true,
      ignored: true
    });
  }

  const session = event.data?.object;

  if (!session?.id) {
    return json({
      error: 'Stripe session missing'
    }, 400);
  }

  if (
    event.type === 'checkout.session.completed' &&
    session.payment_status !== 'paid'
  ) {
    return json({
      received: true,
      waiting_for_payment: true
    });
  }

  const alreadyProcessed = await env.DB
    .prepare(`
      SELECT event_id
      FROM processed_webhooks
      WHERE stripe_session_id = ?
      LIMIT 1
    `)
    .bind(session.id)
    .first();

  if (alreadyProcessed) {
    return json({
      received: true,
      already_processed: true
    });
  }

  const cartMetadata =
    session.metadata?.cart;

  if (!cartMetadata) {
    return json({
      error: 'Cart metadata missing'
    }, 400);
  }

  let cart;

  try {
    cart = JSON.parse(cartMetadata);
  } catch {
    return json({
      error: 'Invalid cart metadata'
    }, 400);
  }

  if (!Array.isArray(cart) || cart.length === 0) {
    return json({
      error: 'Cart metadata is empty'
    }, 400);
  }

  /*
    Validate everything before changing inventory.
  */
  for (const item of cart) {
    const quantity = Number(item.quantity);

    if (
      typeof item.product !== 'string' ||
      !Number.isInteger(quantity) ||
      quantity < 1
    ) {
      return json({
        error: 'Invalid cart item'
      }, 400);
    }

    if (PREORDER_KEYS.includes(item.product)) {
      continue;
    }

    const row = await env.DB
      .prepare(`
        SELECT stock
        FROM inventory
        WHERE product_key = ?
      `)
      .bind(item.product)
      .first();

    if (!row) {
      return json({
        error: `Inventory missing for ${item.product}`
      }, 400);
    }
  }

  /*
    Payment is confirmed.
    Reduce stock for each purchased SKU.
  */
  for (const item of cart) {
    if (PREORDER_KEYS.includes(item.product)) {
      /* December batch cap: reduce 'po-<key>' if that row exists
         (gifts count too, e.g. off-white garters given with cream) */
      {
        await env.DB
          .prepare(`
            UPDATE inventory
            SET
              stock = MAX(stock - ?, 0),
              updated_at = CURRENT_TIMESTAMP
            WHERE product_key = ?
          `)
          .bind(
            Number(item.quantity),
            /* Mesh deliveries (Jan 2027): 'po-' = delivery 1, 'po2-', 'po3-' */
            Number(item.delivery) > 1
              ? `po${Number(item.delivery)}-${item.product}`
              : `po-${item.product}`
          )
          .run();
      }
      continue;
    }

    const quantity = Number(item.quantity);

    await env.DB
      .prepare(`
        UPDATE inventory
        SET
          stock = MAX(stock - ?, 0),
          updated_at = CURRENT_TIMESTAMP
        WHERE product_key = ?
      `)
      .bind(
        quantity,
        item.product
      )
      .run();
  }

  /*
    Mark this Stripe Checkout Session as processed.
  */
  await env.DB
    .prepare(`
      INSERT INTO processed_webhooks (
        event_id,
        stripe_session_id
      )
      VALUES (?, ?)
    `)
    .bind(
      event.id,
      session.id
    )
    .run();

  /*
    Send order confirmation emails.
    Email failure must not invalidate an already-paid order.
  */

  const customerEmail =
    session.customer_details?.email ||
    session.customer_email ||
    '';

  const customerName =
    session.customer_details?.name ||
    'there';

  const safeCustomerName =
    escapeHtml(customerName);

  /*
    Phone is only collected for UK orders (for Royal Mail notices).
    Shown in both emails when present.
  */
  const customerPhone =
    session.customer_details?.phone ||
    session.collected_information?.shipping_details?.phone ||
    '';

  const safeCustomerPhone =
    escapeHtml(customerPhone);

  const orderLines = cart
    .map(item => {
      const friendlyProductName =
        escapeHtml(formatProductName(item.product));

      const quantity =
        Number(item.quantity);

      const giftNote = item.gift ? ' (gift)' : '';
      const MESH_DELIVERY_NOTES = {
        1: (Date.now() >= Date.UTC(2027, 0, 3, 23, 0)) ? 'in stock, ships within 1 working day' : 'ships from 4 January',
        2: 'ships from 17 January',
        3: 'ships from 8 February'
      };
      const preorderNote = MESH_DELIVERY_NOTES[Number(item.delivery)]
        ? ` (Delivery ${Number(item.delivery)}, ${MESH_DELIVERY_NOTES[Number(item.delivery)]})`
        : '';

      return `
        <li style="margin-bottom:8px;">
          ${friendlyProductName} × ${quantity}${preorderNote}${giftNote}
        </li>
      `;
    })
    .join('');

  const total =
    typeof session.amount_total === 'number'
      ? `€${(session.amount_total / 100).toFixed(2)}`
      : '';

  /*
    Shipping address + shipping cost (shared by both emails).
  */
  const shipping =
    session.collected_information?.shipping_details ||
    session.shipping_details ||
    session.customer_details;

  const address =
    shipping?.address || {};

  const COUNTRY_NAMES = {
    NL: 'the Netherlands',
    BE: 'Belgium',
    DE: 'Germany',
    FR: 'France',
    IT: 'Italy',
    GB: 'the United Kingdom',
    CZ: 'the Czech Republic',
    US: 'the United States',
    HK: 'Hong Kong',
    AU: 'Australia',
    SG: 'Singapore',
    CA: 'Canada',
    AT: 'Austria', IE: 'Ireland', LU: 'Luxembourg', ES: 'Spain',
    PT: 'Portugal', BG: 'Bulgaria', HR: 'Croatia', CY: 'Cyprus',
    DK: 'Denmark', EE: 'Estonia', FI: 'Finland', GR: 'Greece',
    HU: 'Hungary', LV: 'Latvia', LT: 'Lithuania', MT: 'Malta',
    PL: 'Poland', RO: 'Romania', SK: 'Slovakia', SI: 'Slovenia',
    SE: 'Sweden'
  };

  /* US personal order: prepaid import duties (cents), shown in both emails */
  const usDuties = Number(session.metadata?.us_duties) || 0;
  const dutiesLine = usDuties
    ? `<p style="margin:0;"><strong>US import duties (prepaid):</strong> €${(usDuties / 100).toFixed(2)}</p>`
    : '';

  /*
    Amsterdam pickup (temporary): the chosen Stripe shipping rate
    carries metadata.method = 'pickup'. If the lookup fails, the
    order is simply treated as a normal shipment.
  */
  let isPickup = session.metadata?.delivery === 'pickup';

  /* Pickup contact preference (Stripe custom fields), for the owner email */
  const customFields = Array.isArray(session.custom_fields) ? session.custom_fields : [];
  const contactField = customFields.find(field => field.key === 'contact');
  const instagramField = customFields.find(field => field.key === 'instagram');
  const contactChoice = contactField?.dropdown?.value === 'instagram' ? 'Instagram DM' : (contactField?.dropdown?.value ? 'Email' : '');
  const instagramHandle = instagramField?.text?.value || '';

  const pickupContactHtml = contactChoice
    ? `<p><strong>Pickup contact:</strong> ${escapeHtml(contactChoice)}${
        instagramHandle ? ` · Instagram: ${escapeHtml(instagramHandle)}` : ''
      }</p>`
    : '';
  const shippingRateId = session.shipping_cost?.shipping_rate;

  if (!isPickup && shippingRateId && env.STRIPE_SECRET_KEY) {
    try {
      const rateResponse = await fetch(
        `https://api.stripe.com/v1/shipping_rates/${encodeURIComponent(shippingRateId)}`,
        { headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` } }
      );

      if (rateResponse.ok) {
        const rate = await rateResponse.json();
        isPickup = rate?.metadata?.method === 'pickup';
      }
    } catch (error) {
      console.error('Shipping rate lookup failed:', error);
    }
  }

  /*
    UK orders: posted from Amsterdam; customer pays import VAT +
    Royal Mail handling fee on delivery.
  */
  const hasPreorder =
    cart.some(item => PREORDER_KEYS.includes(item.product));

  /* Mesh deliveries: ship date depends on the chosen delivery(s) */
  function meshShipNote() {
    const DATES = { 1: '4 January', 2: '17 January', 3: '8 February' };
    const deliveries = [...new Set(
      cart
        .filter(item => ['mesh-long', 'mesh-cream'].includes(item.product))
        .map(item => DATES[Number(item.delivery)] ? Number(item.delivery) : 1)
    )].sort();
    if (deliveries.length > 1) {
      const latest = DATES[deliveries[deliveries.length - 1]];
      return `Your order includes items from different deliveries. We'll ship
         everything together from ${latest}, the date of the latest delivery,
         and send you the tracking link as soon as it's on its way.`;
    }
    const n = deliveries[0] || 1;
    if (n === 1 && Date.now() >= Date.UTC(2027, 0, 3, 23, 0)) {
      return `Your order is part of Delivery 1, which is in stock, so we'll ship
       it within 1 working day and send you the tracking link as soon as it's on its way.`;
    }
    return `Your order is part of Delivery ${n} and ships from ${DATES[n]}.
       We'll send you the tracking link as soon as it's on its way.`;
  }

  const dispatchNote =
    isPickup
      ? (hasPreorder
          ? `You chose pickup in Amsterdam. We'll message you shortly to
             arrange a pickup time.`
          : `You chose pickup in Amsterdam. We'll message you shortly to
             arrange a pickup time.`)
      : hasPreorder
      ? meshShipNote() +
        (address.country === 'CA'
          ? ` Canada Post will collect import duty, HST and their handling
             fee when the parcel arrives.`
          : '') +
        (address.country === 'US'
          ? ` US import duties are prepaid by us, so there's nothing extra
             to pay on delivery.`
          : '') +
        (address.country === 'GB'
          ? ` Royal Mail (UK post) may contact you by email or text to pay UK
             import VAT and their handling fee before delivery. Please only
             pay through the official Royal Mail website.`
          : '')
      : address.country === 'GB'
      ? `We try to ship within 1 working day and will send you the
         tracking link as soon as your parcel is on its way. Royal Mail
         may contact you by email or text to pay UK import VAT and their
         handling fee before delivery. Please only pay through the
         official Royal Mail website.`
      : `We try to ship within 1 working day and will send you
         the tracking link as soon as your parcel is on its way.`;

  const countryLabel =
    COUNTRY_NAMES[address.country] || address.country || '';

  const shippingAddress = [
    shipping?.name,
    address.line1,
    address.line2,
    [address.postal_code, address.city].filter(Boolean).join(' '),
    address.state,
    countryLabel.replace(/^the /, 'The ')
  ]
    .filter(Boolean)
    .map(escapeHtml)
    .join('<br>');

  const shippingAmount =
    typeof session.shipping_cost?.amount_total === 'number'
      ? session.shipping_cost.amount_total
      : (typeof session.total_details?.amount_shipping === 'number'
          ? session.total_details.amount_shipping
          : null);

  const shippingLine =
    isPickup
      ? 'Pickup in Amsterdam'
      : shippingAmount === null
      ? ''
      : shippingAmount === 0
        ? `Free${countryLabel ? ` (to ${escapeHtml(countryLabel)})` : ''}`
        : `€${(shippingAmount / 100).toFixed(2)}${countryLabel ? ` to ${escapeHtml(countryLabel)}` : ''}`;

  /*
    CUSTOMER CONFIRMATION
  */
  if (customerEmail) {
    await sendEmail(env, {
      to: customerEmail,
      subject: 'Your Leg Theory order is confirmed ✨',
      idempotencyKey:
        `legtheory-customer-${session.id}`,
      html: `
        <div style="
          font-family:Arial,Helvetica,sans-serif;
          max-width:600px;
          margin:0 auto;
          padding:32px 20px;
          color:#111;
          line-height:1.6;
        ">

          <div style="
            font-size:13px;
            letter-spacing:0.18em;
            margin-bottom:36px;
          ">
            LEG THEORY
          </div>

          <h2 style="
            font-weight:400;
            margin-bottom:20px;
          ">
            Thank you for your order, ${safeCustomerName}.
          </h2>

          <p>
            Your payment was successful and we’ve received your order.
          </p>

          <p style="margin-top:24px;">
            <strong>Your order</strong>
          </p>

          <ul>
            ${orderLines}
          </ul>

          ${
            shippingLine
              ? `<p style="margin:0;"><strong>Shipping:</strong> ${shippingLine}</p>`
              : ''
          }

          ${dutiesLine}

          ${
            total
              ? `<p style="margin-top:4px;"><strong>Total paid:</strong> ${total}</p>`
              : ''
          }

          ${
            shippingAddress
              ? `<p style="margin-top:24px;">
                  <strong>Shipping to</strong><br>
                  ${shippingAddress}
                  ${safeCustomerPhone ? `<br>Phone: ${safeCustomerPhone}` : ''}
                </p>
                <p style="font-size:13px;color:#555;">
                  Something not right with the address? Just reply to this email.
                </p>`
              : ''
          }

          <p style="margin-top:24px;">
            ${dispatchNote}
          </p>

          <p style="margin-top:28px;">
            If you have any questions, simply reply to this email
            or message us on Instagram.
          </p>

          <p style="margin-top:32px;">
            Love,<br>
            Leg Theory
          </p>

        </div>
      `
    });
  }

  /*
    OWNER NOTIFICATION
  */
  if (env.ORDER_NOTIFICATION_EMAIL) {

    await sendEmail(env, {
      to: env.ORDER_NOTIFICATION_EMAIL,
      subject: `${isPickup ? 'PICKUP · ' : ''}New paid Leg Theory order${total ? ` — ${total}` : ''}`,
      idempotencyKey:
        `legtheory-owner-${session.id}`,
      html: `
        <div style="
          font-family:Arial,Helvetica,sans-serif;
          max-width:600px;
          margin:0 auto;
          padding:32px 20px;
          color:#111;
          line-height:1.6;
        ">

          <h2>
            New paid order 🎉
          </h2>

          <p>
            <strong>Customer:</strong>
            ${safeCustomerName}
          </p>

          <p>
            <strong>Email:</strong>
            ${escapeHtml(customerEmail || 'Not available')}
          </p>

          ${
            safeCustomerPhone
              ? `<p><strong>Phone:</strong> ${safeCustomerPhone}</p>`
              : ''
          }

          ${pickupContactHtml}

          <p>
            <strong>Shipping address:</strong><br>
            ${shippingAddress || 'Not available'}
          </p>

          ${
            shippingLine
              ? `<p><strong>Shipping:</strong> ${shippingLine}</p>`
              : ''
          }

          ${dutiesLine}

          ${
            total
              ? `<p><strong>Total paid:</strong> ${total}</p>`
              : ''
          }

          <p>
            <strong>Items:</strong>
          </p>

          <ul>
            ${orderLines}
          </ul>

          <p>
            <strong>Stripe Checkout Session:</strong><br>
            ${escapeHtml(session.id)}
          </p>

        </div>
      `
    });
  }

  return json({
    received: true,
    inventory_updated: true
  });
}
