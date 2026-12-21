/**
 * src/lib/invoice.js
 * Printable invoice for a paid online order. Opens in a new tab and starts the
 * browser's print dialog, where the customer can "Save as PDF".
 * Prices are what the customer paid (the store does not charge GST separately).
 */
import { store } from '../config/store.js';

const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const money = (n) =>
  `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function canDownloadInvoice(order) {
  return order?.payment_status === 'PAID';
}

export function buildInvoiceHtml(order) {
  const items = Array.isArray(order.items) ? order.items : [];
  const subtotal = Number(order.subtotal || items.reduce((s, it) => s + Number(it.line_total || 0), 0));
  const shipping = Number(order.shipping_amount ?? order.shippingFee ?? 0);
  const total = Number(order.grand_total ?? order.total ?? 0);
  const discount = Math.max(0, Math.round((subtotal + shipping - total) * 100) / 100);
  // Split the discount into offer lines (Buy X Get Y, bundles) and the coupon
  const offers = Array.isArray(order.applied_offers) ? order.applied_offers.filter((o) => Number(o.discount) > 0) : [];
  const offerTotal = Math.min(
    discount,
    Number(order.offer_discount_amount || offers.reduce((s, o) => s + Number(o.discount || 0), 0))
  );
  const otherDiscount = Math.max(0, Math.round((discount - offerTotal) * 100) / 100);
  const discountRows = [
    ...offers.map((o) => `<div><span>Offer: ${esc(o.name)}</span><span>−${money(o.discount)}</span></div>`),
    otherDiscount > 0
      ? `<div><span>${order.coupon_code ? `Coupon (${esc(order.coupon_code)})` : 'Discount'}</span><span>−${money(otherDiscount)}</span></div>`
      : '',
  ].join('');
  const date = order.payment_verified_at || order.created_at || order.createdAt;
  const dateText = date
    ? new Date(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : '';
  const contact = order.contact || {};
  const orderNo = order.order_number || order.orderId || '';

  const rows = items
    .map((it, i) => {
      const details = [it.mobile_model || it.selected_model, it.color].filter(Boolean).join(' · ');
      const offerNote = Number(it.offer_discount) > 0 ? `<div class="sub off">Offer −${money(it.offer_discount)}</div>` : '';
      return `<tr>
        <td>${i + 1}</td>
        <td><div class="nm">${esc(it.product_name || it.name)}</div>${details ? `<div class="sub">${esc(details)}</div>` : ''}${offerNote}</td>
        <td class="r">${esc(it.quantity)}</td>
        <td class="r">${money(it.unit_price ?? it.price)}</td>
        <td class="r">${money(it.line_total)}</td>
      </tr>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<title>Invoice ${esc(orderNo)} · ${esc(store.name)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  *{box-sizing:border-box} body{font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#141414;margin:0;padding:32px;font-size:13px;line-height:1.45}
  .wrap{max-width:720px;margin:0 auto}
  header{display:flex;justify-content:space-between;align-items:flex-start;gap:24px;border-bottom:2px solid #141414;padding-bottom:16px}
  h1{font-size:22px;letter-spacing:.04em;margin:0 0 4px;text-transform:uppercase}
  .muted{color:#6B6B6B} .r{text-align:right}
  .meta{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin:20px 0}
  .label{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#6B6B6B;margin-bottom:4px}
  table{width:100%;border-collapse:collapse;margin-top:8px}
  th{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#6B6B6B;text-align:left;border-bottom:1px solid #E5E5E3;padding:8px 6px}
  td{border-bottom:1px solid #F0EFEC;padding:9px 6px;vertical-align:top}
  .nm{font-weight:500} .sub{color:#6B6B6B;font-size:12px} .sub.off{color:#047857;font-weight:600}
  .totals{margin-left:auto;width:280px;margin-top:12px}
  .totals div{display:flex;justify-content:space-between;padding:4px 0}
  .totals .save{color:#047857;font-weight:600}
  .totals .grand{border-top:2px solid #141414;margin-top:6px;padding-top:8px;font-weight:700;font-size:15px}
  footer{margin-top:32px;border-top:1px solid #E5E5E3;padding-top:12px;font-size:12px;color:#6B6B6B}
  .bar{max-width:720px;margin:0 auto 16px;display:flex;justify-content:flex-end}
  .bar button{font:inherit;font-weight:600;padding:8px 16px;border:1px solid #141414;background:#141414;color:#fff;border-radius:6px;cursor:pointer}
  @media print{body{padding:0}.bar{display:none}}
</style></head>
<body>
<div class="bar"><button onclick="window.print()">Download / Print</button></div>
<div class="wrap">
  <header>
    <div>
      <h1>${esc(store.name)}</h1>
      <div class="muted">${store.addressLines.map(esc).join('<br>')}<br>${esc(store.phoneDisplay)}</div>
    </div>
    <div class="r">
      <h1>Invoice</h1>
      <div>Order <strong>#${esc(orderNo)}</strong></div>
      ${dateText ? `<div class="muted">${esc(dateText)}</div>` : ''}
    </div>
  </header>
  <div class="meta">
    <div>
      <div class="label">Billed and shipped to</div>
      ${contact.name ? `<div><strong>${esc(contact.name)}</strong></div>` : ''}
      <div>${esc(order.shipping_address || '')}</div>
      ${contact.phone ? `<div class="muted">${esc(contact.phone)}</div>` : ''}
      ${contact.email ? `<div class="muted">${esc(contact.email)}</div>` : ''}
    </div>
    <div>
      <div class="label">Payment</div>
      <div>Paid online${order.payment_method ? ` (${esc(order.payment_method)})` : ''}</div>
      ${order.razorpay_payment_id ? `<div class="muted">Payment ID: ${esc(order.razorpay_payment_id)}</div>` : ''}
    </div>
  </div>
  <table>
    <thead><tr><th>#</th><th>Item</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Amount</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="totals">
    <div><span>Subtotal</span><span>${money(subtotal)}</span></div>
    ${discountRows}
    ${discount > 0 ? `<div class="save"><span>You saved</span><span>${money(discount)}</span></div>` : ''}
    <div><span>Shipping</span><span>${shipping > 0 ? money(shipping) : 'Free'}</span></div>
    <div class="grand"><span>Total paid</span><span>${money(total)}</span></div>
  </div>
  <footer>Thank you for shopping with ${esc(store.name)}. For help with this order, call or WhatsApp ${esc(store.phoneDisplay)}.</footer>
</div>
<script>window.addEventListener('load',function(){setTimeout(function(){window.print()},300)})</script>
</body></html>`;
}

/** Call from a click handler so the browser allows the new tab. */
export function openInvoice(order) {
  const win = window.open('', '_blank');
  if (!win) return false;
  win.document.open();
  win.document.write(buildInvoiceHtml(order));
  win.document.close();
  return true;
}
