import React, { useState, useEffect, useRef, useCallback } from 'react';

const api = async (url, method = 'GET', body) => {
  const r = await fetch('/api' + url, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.token || '') }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && localStorage.token) { localStorage.clear(); location.reload(); }
  if (!r.ok) throw new Error(d.error || 'Something went wrong');
  return d;
};
const BUSY = ['booked', 'started', 'done'];
const ymd = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const shift = (s, n) => { const d = new Date(s + 'T00:00'); d.setDate(d.getDate() + n); return ymd(d); };
const nice = (s) => new Date(s + 'T00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const h12 = (t) => { const [h, m] = t.split(':'); return `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`; };
const mm = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
const hhmm = (x) => String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0');
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const waLink = (p, t) => `https://wa.me/91${p.replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(t)}`;
// free start times for a barber (or any barber) that fit `dur` minutes
const slotsFor = (sh, taken, dur, staff = 'any', after = 0) => {
  const ids = staff === 'any' ? sh.staff.map((s) => String(s._id)) : [staff]; const out = [];
  for (let x = mm(sh.open); x + dur <= mm(sh.close); x += sh.slot) {
    if (x + sh.slot <= after) continue;
    if (ids.some((id) => !taken.some((k) => k.staff === id && x < mm(k.time) + k.minutes && mm(k.time) < x + dur))) out.push(hhmm(x));
  } return out;
};

export default function App() {
  const slug = location.pathname.startsWith('/book/') ? location.pathname.split('/')[2] : null;
  const [role, setRole] = useState(localStorage.role || '');
  if (slug) return <Public slug={slug} />;
  if (!role) return <Login onIn={(r) => { localStorage.role = r; setRole(r); }} />;
  const out = () => { localStorage.clear(); setRole(''); };
  return role === 'super' ? <Super out={out} /> : <Shop out={out} />;
}

function Login({ onIn }) {
  const [f, setF] = useState({ email: '', password: '' }); const [err, setErr] = useState('');
  const go = async (e) => { e.preventDefault(); try { const d = await api('/login', 'POST', f); localStorage.token = d.token; onIn(d.role); } catch (x) { setErr(x.message); } };
  return <form className="wrap" onSubmit={go} style={{ paddingTop: 72 }}>
    <h1>Welcome back</h1><p className="mute" style={{ marginBottom: 24 }}>Log in to manage today's appointments.</p>
    <label>Email</label><input type="email" autoComplete="username" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
    <label>Password</label><input type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required />
    {err && <p className="err">{err}</p>}<button className="btn p full">Log in</button></form>;
}

function Super({ out }) {
  const [shops, setShops] = useState([]); const [f, setF] = useState({ name: '', email: '', password: '', phone: '' }); const [err, setErr] = useState('');
  const load = () => api('/super/shops').then(setShops); useEffect(() => { load(); }, []);
  const add = async (e) => { e.preventDefault(); try { await api('/super/shops', 'POST', f); setF({ name: '', email: '', password: '', phone: '' }); setErr(''); load(); } catch (x) { setErr(x.message); } };
  return <div className="wrap"><div className="bar"><h1>All shops</h1><button className="btn s" onClick={out}>Log out</button></div>
    <form className="card" onSubmit={add}><h2 style={{ marginTop: 0 }}>Add a shop</h2>
      <input placeholder="Shop name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <input placeholder="Owner phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
      <input placeholder="Login email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
      <input placeholder="Login password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
      {err && <p className="err">{err}</p>}<button className="btn p full">Create shop</button></form>
    {shops.map((s) => <div className="card" key={s._id}><div className="row"><div className="grow"><b>{s.name}</b><div className="mute">{s.email}<br />/book/{s.slug}</div></div>
      <span className={'tag ' + (s.active ? 'done' : '')}>{s.active ? 'Active' : 'Paused'}</span></div>
      <div className="row" style={{ marginTop: 10 }}><button className="btn s" onClick={() => api('/super/shops/' + s._id, 'PATCH', { active: !s.active }).then(load)}>{s.active ? 'Pause' : 'Resume'}</button>
        <button className="btn s" onClick={() => { const p = prompt('New password for ' + s.name); if (p) api('/super/shops/' + s._id, 'PATCH', { password: p }).then(() => alert('Password changed')); }}>Reset password</button></div></div>)}
    {!shops.length && <p className="mute">No shops yet. Add your first one above.</p>}</div>;
}

function Shop({ out }) {
  const [tab, setTab] = useState('today'); const [view, setView] = useState('slots'); const [shop, setShop] = useState(null); const [date, setDate] = useState(ymd());
  const [list, setList] = useState([]); const [add, setAdd] = useState(null); const [pickId, setPickId] = useState(null); const [now, setNow] = useState(Date.now()); const rung = useRef({});
  const load = useCallback(() => api('/appts?date=' + date).then(setList), [date]);
  useEffect(() => { api('/shop').then(setShop); }, []); useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setInterval(() => { setNow(Date.now()); load(); }, 30000); return () => clearInterval(t); }, [load]);
  useEffect(() => { if (view === 'slots' && tab === 'today' && shop) setTimeout(() => document.querySelector('.tm.now')?.scrollIntoView({ block: 'center' }), 60); }, [view, tab, date, !shop]);
  const isToday = date === ymd(); const nowM = nowMin();
  const soon = isToday ? list.filter((a) => { if (a.status !== 'booked') return false; const d = (new Date(a.date + 'T' + a.time) - now) / 6e4; return d <= 10 && d > -15; }) : [];
  useEffect(() => { soon.forEach((a) => { if (rung.current[a._id]) return; rung.current[a._id] = 1; navigator.vibrate?.([300, 150, 300]);
    try { const c = new AudioContext(), o = c.createOscillator(); o.connect(c.destination); o.frequency.value = 880; o.start(); o.stop(c.currentTime + .4); } catch {}
    if (window.Notification?.permission === 'granted') new Notification('Appointment soon', { body: `${a.name} at ${h12(a.time)}` }); }); });
  const set = (id, d) => api('/appts/' + id, 'PATCH', d).then(() => { setPickId(null); load(); }).catch((e) => alert(e.message));
  if (!shop) return <div className="wrap mute">Loading…</div>;
  const names = Object.fromEntries(shop.staff.map((s) => [s._id, s.name]));
  const due = list.filter((a) => a.status === 'booked' && (!isToday || mm(a.time) <= nowM + 10));
  const later = list.filter((a) => a.status === 'booked' && !due.includes(a));
  const chair = list.filter((a) => a.status === 'started'); const done = list.filter((a) => a.status === 'done');
  const fin = list.filter((a) => ['done', 'noshow', 'cancelled'].includes(a.status));
  const card = (a) => <ApptCard key={a._id} a={a} shop={shop} names={names} soon={soon.includes(a)} set={set} />;
  const walk = () => setAdd({ time: isToday ? hhmm(Math.max(mm(shop.open), mm(shop.open) + Math.floor((nowM - mm(shop.open)) / shop.slot) * shop.slot)) : shop.open, staff: 'any' });
  const pa = list.find((a) => a._id === pickId);
  return <div className="wrap">
    <div className="bar"><h1>{shop.name}</h1><button className="btn s" onClick={out}>Log out</button></div>
    {tab === 'today' && <>
      {window.Notification?.permission === 'default' && <button className="btn s full" style={{ marginBottom: 10 }} onClick={() => Notification.requestPermission().then(() => setNow(Date.now()))}>Turn on reminder alerts</button>}
      {soon.map((a) => <div className="alert" key={a._id}><b>{a.name}</b> at {h12(a.time)} · {a.service} · {names[a.staff] || a.staffName}
        <div className="row" style={{ marginTop: 8 }}><a className="btn s grow" href={'tel:' + a.phone}>Call now</a><a className="btn s grow" href={waLink(a.phone, `Hi ${a.name}, your appointment at ${shop.name} is at ${h12(a.time)}. See you soon!`)} target="_blank" rel="noreferrer">WhatsApp</a></div></div>)}
      <div className="row"><button className="btn s" onClick={() => setDate(shift(date, -1))}>‹</button><input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ margin: 0 }} /><button className="btn s" onClick={() => setDate(shift(date, 1))}>›</button></div>
      <div className="stats"><div className="stat"><b>{due.length}</b><span className="mute">Waiting</span></div><div className="stat"><b>{chair.length}</b><span className="mute">In chair</span></div><div className="stat"><b>{done.length}</b><span className="mute">Done</span></div><div className="stat"><b>₹{done.reduce((a, x) => a + x.price, 0)}</b><span className="mute">Earned</span></div></div>
      <div className="seg"><button className={view === 'slots' ? 'on' : ''} onClick={() => setView('slots')}>Slots</button><button className={view === 'queue' ? 'on' : ''} onClick={() => setView('queue')}>Queue</button></div>
      {view === 'slots' && <Timeline shop={shop} list={list} isToday={isToday} nowM={nowM} onFree={(time, staff) => setAdd({ time, staff })} onPick={(a) => setPickId(a._id)} />}
      {view === 'queue' && <>
        {!!chair.length && <><h2>In chair ({chair.length})</h2>{chair.map(card)}</>}
        {!!due.length && <><h2>{isToday ? 'Waiting now' : 'Booked'} ({due.length})</h2>{due.map(card)}</>}
        {!!later.length && <><h2>Coming up ({later.length})</h2>{later.map(card)}</>}
        {!!fin.length && <><h2>Finished ({fin.length})</h2>{fin.map(card)}</>}
        {!list.length && <p className="mute" style={{ textAlign: 'center', marginTop: 40 }}>No appointments for {nice(date)}.</p>}</>}
      <button className="btn p fab" onClick={walk}>+ Walk-in</button>
      {add && <AddSheet shop={shop} date={date} init={add} close={() => setAdd(null)} saved={() => { setAdd(null); load(); }} />}
      {pa && <div className="sheet" onClick={() => setPickId(null)}><div className="panel" onClick={(e) => e.stopPropagation()}>{card(pa)}<button className="btn full" onClick={() => setPickId(null)}>Close</button></div></div>}</>}
    {tab === 'reports' && <Reports />}
    {tab === 'clients' && <Clients shop={shop} />}
    {tab === 'settings' && <Settings shop={shop} setShop={setShop} />}
    <div className="nav"><div>{[['today', 'Today'], ['reports', 'Reports'], ['clients', 'Clients'], ['settings', 'Settings']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div></div></div>;
}

function Timeline({ shop, list, isToday, nowM, onFree, onPick }) {
  const o = mm(shop.open), step = shop.slot, rows = Math.max(0, Math.ceil((mm(shop.close) - o) / step));
  const busy = list.filter((a) => BUSY.includes(a.status)); const cols = { gridTemplateColumns: `42px repeat(${shop.staff.length},minmax(0,1fr))` }; const cells = [];
  for (let r = 0; r < rows; r++) {
    const s = o + r * step, e = s + step, past = isToday && e <= nowM;
    cells.push(<div key={'t' + r} className={'tm' + (isToday && s <= nowM && nowM < e ? ' now' : '')} style={{ gridRow: r + 1, gridColumn: 1 }}>{h12(hhmm(s)).replace(' AM', 'a').replace(' PM', 'p')}</div>);
    shop.staff.forEach((st, j) => { const id = String(st._id);
      if (busy.some((a) => a.staff === id && mm(a.time) < e && mm(a.time) + a.minutes > s)) return;
      cells.push(past ? <div key={r + id} className="cell past" style={{ gridRow: r + 1, gridColumn: j + 2 }} />
        : <button key={r + id} className="cell" style={{ gridRow: r + 1, gridColumn: j + 2 }} aria-label={`Book ${st.name} at ${h12(hhmm(s))}`} onClick={() => onFree(hhmm(s), id)}>+</button>); });
  }
  busy.forEach((a) => { const j = shop.staff.findIndex((x) => String(x._id) === a.staff); if (j < 0) return;
    const r0 = Math.max(0, Math.floor((mm(a.time) - o) / step)), r1 = Math.ceil((mm(a.time) + a.minutes - o) / step);
    cells.push(<button key={a._id} className={'blk ' + a.status} style={{ gridRow: `${r0 + 1} / span ${Math.max(1, r1 - r0)}`, gridColumn: j + 2 }} onClick={() => onPick(a)}><b>{a.name}</b><span>{a.service}</span></button>); });
  return <><div className="tl hd" style={cols}><div />{shop.staff.map((s) => <div className="sh" key={s._id}>{s.name}</div>)}</div><div className="tl" style={cols}>{cells}</div></>;
}

function ApptCard({ a, shop, names, soon, set }) {
  const st = a.status;
  return <div className={'card appt ' + st}><div className="time">{h12(a.time)}</div>
    <div className="grow"><b>{a.name}</b> {a.source === 'online' && <span className="tag">Online</span>} {soon && <span className="tag soon">Soon</span>} {st === 'started' && <span className="tag soon">In chair</span>} {st === 'done' && <span className="tag done">Done</span>}
      <div className="mute">{a.service} · ₹{a.price} · {a.minutes} min · {names[a.staff] || a.staffName}<br />{a.phone}{a.note ? ' · ' + a.note : ''}</div>
      <div className="row wrapr" style={{ marginTop: 8 }}>
        <a className="btn s" href={'tel:' + a.phone}>Call</a>
        {st === 'booked' && <><button className="btn s p" onClick={() => set(a._id, { status: 'started' })}>Start</button><button className="btn s" onClick={() => set(a._id, { status: 'noshow' })}>No-show</button><button className="btn s r" onClick={() => confirm('Cancel this appointment?') && set(a._id, { status: 'cancelled' })}>Cancel</button></>}
        {st === 'started' && <><button className="btn s p" onClick={() => set(a._id, { status: 'done' })}>Done</button><button className="btn s" onClick={() => set(a._id, { status: 'booked' })}>Back to waiting</button></>}
        {['done', 'noshow', 'cancelled'].includes(st) && <button className="btn s" onClick={() => set(a._id, { status: 'booked' })}>Undo</button>}</div></div></div>;
}

function AddSheet({ shop, date, init, close, saved }) {
  const [taken, setTaken] = useState([]); const [err, setErr] = useState('');
  const [f, setF] = useState({ name: '', phone: '', service: shop.services[0]?.name, date, time: init.time, staff: init.staff, note: '' });
  useEffect(() => { api('/appts?date=' + f.date).then((l) => setTaken(l.filter((a) => BUSY.includes(a.status)))); }, [f.date]);
  const dur = shop.services.find((s) => s.name === f.service)?.minutes || shop.slot;
  const slots = slotsFor(shop, taken, dur, f.staff, f.date === ymd() ? nowMin() : 0);
  const t = slots.includes(f.time) ? f.time : (slots.find((x) => x >= f.time) || '');
  const save = async (e) => { e.preventDefault(); if (!t) return setErr('No free time for this choice. Try another barber or date.'); try { await api('/appts', 'POST', { ...f, time: t }); saved(); } catch (x) { setErr(x.message); } };
  return <div className="sheet" onClick={close}><form onClick={(e) => e.stopPropagation()} onSubmit={save}><h2 style={{ marginTop: 0 }}>New appointment</h2>
    <label>Customer name</label><input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
    <label>Phone number</label><input type="tel" inputMode="numeric" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required />
    <div className="g2"><div><label>Service</label><select value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })}>{shop.services.map((s) => <option key={s.name}>{s.name}</option>)}</select></div>
      <div><label>Date</label><input type="date" min={ymd()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div></div>
    <label>Barber</label><div className="chips">{[{ _id: 'any', name: 'Any free' }, ...shop.staff].map((s) => <button type="button" key={s._id} className={'chip' + (f.staff === s._id ? ' on' : '')} onClick={() => setF({ ...f, staff: s._id })}>{s.name}</button>)}</div>
    <label>Free times ({slots.length})</label><div className="chips">{slots.map((x) => <button type="button" key={x} className={'chip' + (x === t ? ' on' : '')} onClick={() => setF({ ...f, time: x })}>{h12(x)}</button>)}{!slots.length && <span className="mute">Nothing free. Try another barber or date.</span>}</div>
    <label>Note (optional)</label><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
    {err && <p className="err">{err}</p>}<div className="row"><button type="button" className="btn grow" onClick={close}>Cancel</button><button className="btn p grow">{t ? `Book ${h12(t)}` : 'Book'}</button></div></form></div>;
}

function Reports() {
  const [from, setFrom] = useState(ymd()); const [to, setTo] = useState(ymd()); const [rows, setRows] = useState([]);
  useEffect(() => { api(`/report?from=${from}&to=${to}`).then(setRows); }, [from, to]);
  const done = rows.filter((r) => r.status === 'done'); const sum = (a) => a.reduce((x, r) => x + (r.price || 0), 0);
  const by = (k) => Object.entries(done.reduce((m, r) => { const key = r[k] || '—'; (m[key] = m[key] || { n: 0, v: 0 }).n++; m[key].v += r.price || 0; return m; }, {}));
  const days = [...new Set(rows.map((r) => r.date))].reverse(); const miss = rows.filter((r) => r.status === 'noshow' || r.status === 'cancelled').length;
  const label = { booked: 'Booked', started: 'In chair', done: 'Done', noshow: 'No-show', cancelled: 'Cancelled' };
  return <><div className="row wrapr" style={{ marginBottom: 10 }}>{[['Today', 0], ['7 days', 6], ['30 days', 29]].map(([l, n]) => <button key={l} className="btn s" onClick={() => { setFrom(shift(ymd(), -n)); setTo(ymd()); }}>{l}</button>)}</div>
    <div className="g2"><div><label>From</label><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div><div><label>To</label><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div></div>
    <div className="stats" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}><div className="stat"><b>{done.length}</b><span className="mute">Done</span></div><div className="stat"><b>₹{sum(done)}</b><span className="mute">Earned</span></div><div className="stat"><b>{miss}</b><span className="mute">No-show / cancelled</span></div></div>
    <h2>By barber</h2>{by('staffName').map(([k, v]) => <div className="li" key={k}><span>{k}</span><span>{v.n} clients · ₹{v.v}</span></div>)}{!done.length && <p className="mute">Finished appointments will show here.</p>}
    <h2>By service</h2>{by('service').map(([k, v]) => <div className="li" key={k}><span>{k}</span><span>{v.n} · ₹{v.v}</span></div>)}
    <h2>Day by day</h2>{days.map((d) => { const r = rows.filter((x) => x.date === d); const dn = r.filter((x) => x.status === 'done');
      return <details key={d}><summary><span>{nice(d)}</span><span className="mute">{dn.length}/{r.length} done · ₹{sum(dn)}</span></summary>
        {r.map((x) => <div className="li" key={x._id}><span>{h12(x.time)} · {x.name} · {x.service} · {x.staffName}</span><span className={'tag' + (x.status === 'done' ? ' done' : '')}>{label[x.status]}</span></div>)}</details>; })}
    {!days.length && <p className="mute">No appointments in this period.</p>}</>;
}

function Clients({ shop }) {
  const [c, setC] = useState([]); const [q, setQ] = useState(''); useEffect(() => { api('/clients').then(setC); }, []);
  return <><input placeholder="Search name or number" value={q} onChange={(e) => setQ(e.target.value)} />
    {c.filter((x) => (x.name + x._id).toLowerCase().includes(q.toLowerCase())).map((x) => <div className="card row" key={x._id}><div className="grow"><b>{x.name}</b><div className="mute">{x._id} · {x.visits} visits · last {nice(x.last)}</div></div>
      <a className="btn s" href={'tel:' + x._id}>Call</a><a className="btn s" target="_blank" rel="noreferrer" href={waLink(x._id, `Hi ${x.name}, it's ${shop.name}. We'd love to see you again!`)}>WhatsApp</a></div>)}
    {!c.length && <p className="mute">Your customers will show up here after the first booking.</p>}</>;
}

function Settings({ shop, setShop }) {
  const [f, setF] = useState(shop); const [msg, setMsg] = useState('');
  const upd = (i, k, v) => setF({ ...f, services: f.services.map((s, j) => j === i ? { ...s, [k]: k === 'name' ? v : +v } : s) });
  const save = async () => { try { setShop(await api('/shop', 'PATCH', f)); setMsg('Saved'); } catch (e) { setMsg(e.message); } setTimeout(() => setMsg(''), 2000); };
  return <><label>Shop name</label><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
    <label>Phone</label><input value={f.phone || ''} onChange={(e) => setF({ ...f, phone: e.target.value })} />
    <div className="g2"><div><label>Opens</label><input type="time" value={f.open} onChange={(e) => setF({ ...f, open: e.target.value })} /></div><div><label>Closes</label><input type="time" value={f.close} onChange={(e) => setF({ ...f, close: e.target.value })} /></div></div>
    <label>Slot length</label><div className="chips">{[15, 20, 30].map((n) => <button key={n} className={'chip' + (f.slot === n ? ' on' : '')} onClick={() => setF({ ...f, slot: n })}>{n} min</button>)}</div>
    <h2>Barbers</h2>{f.staff.map((s, i) => <div className="row" key={s._id || i}><input value={s.name} onChange={(e) => setF({ ...f, staff: f.staff.map((x, j) => j === i ? { ...x, name: e.target.value } : x) })} />
      <button className="btn s r" style={{ marginBottom: 10 }} onClick={() => f.staff.length > 1 && confirm(`Remove ${s.name}? Their upcoming appointments will stop showing on the timeline.`) && setF({ ...f, staff: f.staff.filter((_, j) => j !== i) })}>✕</button></div>)}
    <button className="btn full" onClick={() => setF({ ...f, staff: [...f.staff, { name: 'Barber ' + (f.staff.length + 1) }] })}>Add barber</button>
    <h2>Services</h2>{f.services.map((s, i) => <div className="row" key={i}><input style={{ flex: 3 }} value={s.name} onChange={(e) => upd(i, 'name', e.target.value)} /><input style={{ flex: 1 }} type="number" title="Minutes" value={s.minutes} onChange={(e) => upd(i, 'minutes', e.target.value)} /><input style={{ flex: 1 }} type="number" title="Price" value={s.price} onChange={(e) => upd(i, 'price', e.target.value)} />
      <button className="btn s r" style={{ marginBottom: 10 }} onClick={() => setF({ ...f, services: f.services.filter((_, j) => j !== i) })}>✕</button></div>)}
    <p className="mute">Columns: name, minutes, price (₹)</p>
    <button className="btn full" onClick={() => setF({ ...f, services: [...f.services, { name: 'New service', minutes: 20, price: 100 }] })}>Add service</button>
    <p className="mute" style={{ margin: '16px 0' }}>Customer booking link:<br /><b>{location.origin}/book/{shop.slug}</b></p>
    <button className="btn p full" onClick={save}>{msg || 'Save changes'}</button></>;
}

function Public({ slug }) {
  const [d, setD] = useState(null); const [err, setErr] = useState(''); const [ok, setOk] = useState(false);
  const [f, setF] = useState({ name: '', phone: '', service: '', date: ymd(), time: '' });
  useEffect(() => { api(`/public/${slug}?date=${f.date}`).then((r) => { setD(r); if (!f.service) setF((x) => ({ ...x, service: r.shop.services[0]?.name })); }).catch((e) => setErr(e.message)); }, [f.date]);
  if (err && !d) return <div className="wrap"><h1>Shop not found</h1><p className="mute">Check the link and try again.</p></div>;
  if (!d) return <div className="wrap mute">Loading…</div>;
  if (ok) return <div className="wrap" style={{ paddingTop: 72 }}><h1>You're booked</h1><p className="mute">{d.shop.name} will see you on {nice(f.date)} at {h12(f.time)}.</p></div>;
  const dur = d.shop.services.find((s) => s.name === f.service)?.minutes || d.shop.slot;
  const slots = slotsFor(d.shop, d.taken, dur, 'any', f.date === ymd() ? nowMin() : 0);
  const go = async (e) => { e.preventDefault(); if (!f.time) return setErr('Choose a time'); try { await api('/public/' + slug, 'POST', f); setOk(true); } catch (x) { setErr(x.message); } };
  return <form className="wrap" onSubmit={go}><h1>{d.shop.name}</h1><p className="mute" style={{ marginBottom: 16 }}>Book your slot. Open {h12(d.shop.open)} – {h12(d.shop.close)}</p>
    <label>Your name</label><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
    <label>Phone number</label><input type="tel" inputMode="numeric" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required />
    <label>Service</label><select value={f.service} onChange={(e) => setF({ ...f, service: e.target.value, time: '' })}>{d.shop.services.map((s) => <option key={s.name} value={s.name}>{s.name} · ₹{s.price}</option>)}</select>
    <label>Date</label><input type="date" min={ymd()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value, time: '' })} />
    <label>Time</label><div className="chips">{slots.map((x) => <button type="button" key={x} className={'chip' + (x === f.time ? ' on' : '')} onClick={() => setF({ ...f, time: x })}>{h12(x)}</button>)}{!slots.length && <span className="mute">No free times on this date.</span>}</div>
    {err && <p className="err">{err}</p>}<button className="btn p full">Book appointment</button></form>;
}
