import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import path from 'path';
import { fileURLToPath } from 'url';

const { Schema, model } = mongoose;
const Shop = model('Shop', new Schema({
  name: String, slug: { type: String, unique: true }, email: { type: String, unique: true },
  hash: String, phone: String, active: { type: Boolean, default: true },
  open: { type: String, default: '09:00' }, close: { type: String, default: '21:00' },
  slot: { type: Number, default: 20 },
  staff: { type: [{ name: String }], default: () => [{ name: 'Barber 1' }] },
  services: { type: [{ name: String, minutes: Number, price: Number }],
    default: () => [{ name: 'Haircut', minutes: 20, price: 100 }, { name: 'Beard', minutes: 20, price: 50 }] }
}, { timestamps: true }));
const Appt = model('Appt', new Schema({
  shop: { type: Schema.Types.ObjectId, ref: 'Shop', index: true },
  name: String, phone: String, service: String, price: Number, minutes: Number,
  staff: String, staffName: String, date: String, time: String, note: String,
  source: { type: String, default: 'owner' },
  status: { type: String, default: 'booked' } // booked | started | done | noshow | cancelled
}, { timestamps: true }));
const BUSY = ['booked', 'started', 'done'];

const app = express();
app.use(cors(), express.json());
app.get('/api/health', (q, s) => s.json({ ok: true }));
const sign = (p) => jwt.sign(p, process.env.JWT_SECRET, { expiresIn: '30d' });
const wrap = (f) => (q, s, n) => f(q, s, n).catch((e) => s.status(500).json({ error: e.message }));
const auth = (role) => (q, s, n) => {
  try { const u = jwt.verify((q.headers.authorization || '').slice(7), process.env.JWT_SECRET);
    if (u.role !== role) throw 0; q.user = u; n(); } catch { s.status(401).json({ error: 'Please log in again' }); }
};
const toMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
const hit = (x, t, m) => toMin(x.time) < toMin(t) + m && toMin(t) < toMin(x.time) + x.minutes;
const ensure = async (id) => { const sh = await Shop.findById(id); if (!sh.staff.length) { sh.staff.push({ name: 'Barber 1' }); await sh.save(); } return sh; };

// ---- auth (one login for super admin and shop owners)
app.post('/api/login', wrap(async (q, s) => {
  const { email = '', password = '' } = q.body; const e = email.trim().toLowerCase();
  if (e === process.env.SUPER_EMAIL.toLowerCase() && password === process.env.SUPER_PASS)
    return s.json({ token: sign({ role: 'super' }), role: 'super' });
  const shop = await Shop.findOne({ email: e });
  if (!shop || !(await bcrypt.compare(password, shop.hash))) return s.status(400).json({ error: 'Wrong email or password' });
  if (!shop.active) return s.status(403).json({ error: 'This shop is paused. Contact support.' });
  s.json({ token: sign({ role: 'shop', id: shop._id }), role: 'shop' });
}));

// ---- super admin
app.get('/api/super/shops', auth('super'), wrap(async (q, s) => s.json(await Shop.find().select('-hash').sort('-createdAt'))));
app.post('/api/super/shops', auth('super'), wrap(async (q, s) => {
  const { name, email, password, phone } = q.body;
  if (!name || !email || !password) return s.status(400).json({ error: 'Name, email and password are required' });
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Math.random().toString(36).slice(2, 5);
  try { s.json(await Shop.create({ name, phone, slug, email: email.toLowerCase().trim(), hash: await bcrypt.hash(password, 10) })); }
  catch { s.status(400).json({ error: 'That email is already used' }); }
}));
app.patch('/api/super/shops/:id', auth('super'), wrap(async (q, s) => {
  const d = {}; if ('active' in q.body) d.active = q.body.active;
  if (q.body.password) d.hash = await bcrypt.hash(q.body.password, 10);
  s.json(await Shop.findByIdAndUpdate(q.params.id, d, { new: true }).select('-hash'));
}));

// ---- shop owner (every query is scoped by shop id = separate data per salon)
const mine = auth('shop');
app.get('/api/shop', mine, wrap(async (q, s) => { const sh = await ensure(q.user.id); const o = sh.toObject(); delete o.hash; s.json(o); }));
app.patch('/api/shop', mine, wrap(async (q, s) => {
  const { name, phone, open, close, services, slot } = q.body;
  const staff = (q.body.staff || []).filter((x) => x.name?.trim());
  if (!staff.length) return s.status(400).json({ error: 'Keep at least one barber' });
  s.json(await Shop.findByIdAndUpdate(q.user.id, { name, phone, open, close, services, staff, slot: [15, 20, 30].includes(+slot) ? +slot : 20 }, { new: true }).select('-hash'));
}));
app.get('/api/appts', mine, wrap(async (q, s) => s.json(await Appt.find({ shop: q.user.id, date: q.query.date }).sort('time'))));
app.get('/api/report', mine, wrap(async (q, s) =>
  s.json(await Appt.find({ shop: q.user.id, date: { $gte: q.query.from, $lte: q.query.to } }).sort('date time').limit(3000))));
app.get('/api/clients', mine, wrap(async (q, s) => s.json(await Appt.aggregate([
  { $match: { shop: new mongoose.Types.ObjectId(q.user.id) } },
  { $group: { _id: '$phone', name: { $last: '$name' }, visits: { $sum: 1 }, last: { $max: '$date' } } }, { $sort: { last: -1 } }]))));

// books the requested barber, or the free barber with the lightest day when staff is "any"
async function create(shopId, b, source) {
  const sh = await ensure(shopId); const sv = sh.services.find((x) => x.name === b.service) || {};
  const minutes = sv.minutes || sh.slot;
  if (!b.name || !b.phone || !b.date || !b.time) throw new Error('Name, phone, date and time are required');
  if (b.time < sh.open || toMin(b.time) + minutes > toMin(sh.close)) throw new Error(`Shop is open ${sh.open}–${sh.close}`);
  const day = await Appt.find({ shop: shopId, date: b.date, status: { $in: BUSY } });
  const free = (id) => !day.some((x) => x.staff === id && hit(x, b.time, minutes));
  const load = (id) => day.filter((x) => x.staff === id).length;
  let st;
  if (b.staff && b.staff !== 'any') {
    st = sh.staff.find((x) => String(x._id) === b.staff); if (!st) throw new Error('Barber not found');
    if (!free(b.staff)) throw new Error(`${st.name} is busy at ${b.time}`);
  } else st = [...sh.staff].sort((a, c) => load(String(a._id)) - load(String(c._id))).find((x) => free(String(x._id)));
  if (!st) throw new Error('No barber is free at that time. Pick another time.');
  return Appt.create({ shop: shopId, name: b.name.trim(), phone: b.phone.trim(), note: b.note, date: b.date, time: b.time,
    service: b.service, price: sv.price || 0, minutes, staff: String(st._id), staffName: st.name, source });
}
app.post('/api/appts', mine, async (q, s) => { try { s.json(await create(q.user.id, q.body, 'owner')); } catch (e) { s.status(400).json({ error: e.message }); } });
app.patch('/api/appts/:id', mine, wrap(async (q, s) => {
  const a = await Appt.findOne({ _id: q.params.id, shop: q.user.id }); if (!a) return s.status(404).json({ error: 'Not found' });
  const st = q.body.status;
  if (st && BUSY.includes(st) && !BUSY.includes(a.status)) { // un-cancelling must not double-book the barber
    const c = (await Appt.find({ shop: a.shop, date: a.date, staff: a.staff, status: { $in: BUSY }, _id: { $ne: a._id } })).find((x) => hit(x, a.time, a.minutes));
    if (c) return s.status(400).json({ error: `${a.staffName} already has ${c.name} at ${c.time}` });
  }
  if (st) a.status = st; s.json(await a.save());
}));

// ---- public booking page for customers (auto-picks a free barber)
app.get('/api/public/:slug', wrap(async (q, s) => {
  const sh = await Shop.findOne({ slug: q.params.slug, active: true }).select('name phone open close slot staff services');
  if (!sh) return s.status(404).json({ error: 'Shop not found' });
  const taken = q.query.date ? (await Appt.find({ shop: sh._id, date: q.query.date, status: { $in: BUSY } })).map((x) => ({ time: x.time, minutes: x.minutes, staff: x.staff })) : [];
  s.json({ shop: sh, taken });
}));
app.post('/api/public/:slug', async (q, s) => {
  try { const sh = await Shop.findOne({ slug: q.params.slug, active: true }); if (!sh) throw new Error('Shop not found');
    await create(sh._id, { ...q.body, staff: 'any' }, 'online'); s.json({ ok: 1 }); } catch (e) { s.status(400).json({ error: e.message }); }
});

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '../client/dist');
app.use(express.static(dist));
app.get('*', (q, s) => s.sendFile(path.join(dist, 'index.html'), (e) => e && s.status(404).send('Run the client build first')));

await mongoose.connect(process.env.MONGO_URI);
app.listen(process.env.PORT || 5000, () => console.log('Server running'));
