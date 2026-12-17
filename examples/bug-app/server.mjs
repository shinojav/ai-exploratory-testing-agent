import { createServer } from 'node:http';

const nav = '<nav><a href="/">Home</a> | <a href="/about">About</a> | <a href="/contact">Contact</a></nav>';
const wrap = (title, body) =>
  '<!doctype html><html><head><meta charset="utf-8"><title>' + title + '</title></head><body>' + nav + body + '</body></html>';

const home = wrap('Demo Shop', `
<h1>Demo Shop</h1>
<img src="/images/logo-missing.png" alt="Shop logo">
<section>
  <h2>Orders</h2>
  <button id="orders">Load orders</button>
  <p id="orders-out"></p>
</section>
<section>
  <h2>Coupon</h2>
  <button id="coupon">Apply coupon</button>
</section>
<section>
  <h2>Newsletter</h2>
  <label>Email <input id="email" placeholder="Your email"></label>
  <button id="subscribe">Subscribe</button>
  <p id="sub-out"></p>
</section>
<script>
document.getElementById('orders').onclick = async () => {
  const r = await fetch('/api/orders');
  document.getElementById('orders-out').textContent = r.ok ? 'Orders loaded' : 'Could not load orders';
};
document.getElementById('coupon').onclick = () => {
  const coupon = undefined;
  document.getElementById('coupon').textContent = coupon.code;
};
document.getElementById('subscribe').onclick = () => {
  const email = document.getElementById('email').value;
  if (!email) { console.error('Validation crashed: empty email'); return; }
  document.getElementById('sub-out').textContent = 'Subscribed ' + email;
};
</script>`);

const about = wrap('About', '<h1>About us</h1><p>We sell demo things.</p>');

createServer((req, res) => {
  const url = (req.url ?? '/').split('?')[0];
  if (url === '/') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(home); }
  else if (url === '/about') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(about); }
  else if (url === '/api/orders') { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{"error":"db down"}'); }
  else { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); }
}).listen(4000, () => console.log('Buggy demo app running on http://localhost:4000'));