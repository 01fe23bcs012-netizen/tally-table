import React, { useEffect, useState } from 'react';
import { api, rupees } from '../api.js';

/** Manager / Owner: add dishes, change prices, switch items on/off, edit recipes. */
export default function MenuAdmin({ notify }) {
  const [items, setItems] = useState([]);
  const [cats, setCats] = useState([]);
  const [ings, setIngs] = useState([]);
  const [form, setForm] = useState({ name: '', categoryId: '', size: 'M', price: '' });
  const [recipeFor, setRecipeFor] = useState(null);
  const [lines, setLines] = useState([]);
  const [q, setQ] = useState('');
  const load = () => api('/menu/admin').then(setItems).catch((e) => notify(e.message, true));
  useEffect(() => { load(); api('/menu/categories').then(setCats); api('/menu/ingredients').then(setIngs); }, []);

  async function create(e) {
    e.preventDefault();
    try {
      const r = await api('/menu', { method: 'POST', body: { ...form, categoryId: +form.categoryId, price: +form.price } });
      notify(`${form.name} added - now add its recipe`); setForm({ ...form, name: '', price: '' }); await load();
      openRecipe({ id: r.id, name: form.name, size: form.size });
    } catch (err) { notify(err.message, true); }
  }
  async function patch(m, body, msg) {
    try { await api(`/menu/${m.id}`, { method: 'PATCH', body }); notify(msg); load(); } catch (e) { notify(e.message, true); }
  }
  function changePrice(m) {
    const v = window.prompt(`New price for ${m.name} (${m.size || ''})`, m.price);
    if (v !== null && v !== '') patch(m, { price: +v }, 'Price updated - recorded in the audit log');
  }
  async function openRecipe(m) {
    setRecipeFor(m);
    try {
      const r = await api(`/menu/${m.id}/recipe`);
      setLines(r.length ? r.map((x) => ({ ingredientId: x.ingredient_id, qty: x.qty_per_unit })) : [{ ingredientId: '', qty: '' }]);
    } catch (e) { notify(e.message, true); }
  }
  async function saveRecipe() {
    try {
      await api(`/menu/${recipeFor.id}/recipe`, { method: 'PUT', body: { lines: lines.map((l) => ({ ingredientId: +l.ingredientId, qty: +l.qty })) } });
      notify('Recipe saved - stock will be deducted using it'); setRecipeFor(null); load();
    } catch (e) { notify(e.message, true); }
  }
  const shown = items.filter((m) => !q || `${m.name} ${m.category}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <>
      <h1>Menu</h1>
      <p className="lead">Add dishes, change prices, and switch items off when they run out. Every change is written to the audit log. The recipe decides how much stock each sale takes out.</p>
      <form className="panel row" style={{ marginBottom: 16, alignItems: 'end' }} onSubmit={create}>
        <label className="field">Dish name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required placeholder="e.g. Paneer Tikka Pizza" /></label>
        <label className="field">Category
          <select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} required>
            <option value="">Choose…</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="field">Size
          <select value={form.size} onChange={(e) => setForm({ ...form, size: e.target.value })}>
            {['S', 'M', 'L', 'XL'].map((s) => <option key={s}>{s}</option>)}</select></label>
        <label className="field">Price (₹)<input type="number" min="1" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} required style={{ width: 110 }} /></label>
        <button className="btn" type="submit">Add dish</button>
      </form>

      {recipeFor && (
        <div className="modal-back" role="dialog" aria-modal="true">
          <div className="modal">
            <h2 style={{ marginTop: 0 }}>Recipe · {recipeFor.name} ({recipeFor.size})</h2>
            <p className="lead" style={{ marginBottom: 12 }}>Grams of each store item used for ONE portion.</p>
            {lines.map((l, i) => (
              <div className="row" key={i} style={{ marginBottom: 8 }}>
                <select value={l.ingredientId} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, ingredientId: e.target.value } : x)))} style={{ flex: 1 }}>
                  <option value="">Choose store item…</option>{ings.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
                <input type="number" min="1" placeholder="grams" value={l.qty} style={{ width: 110 }}
                  onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
                <button className="btn ghost small" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove ingredient">✕</button>
              </div>))}
            <button className="btn ghost small" onClick={() => setLines([...lines, { ingredientId: '', qty: '' }])}>+ Add ingredient</button>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
              <button className="btn ghost" onClick={() => setRecipeFor(null)}>Cancel</button>
              <button className="btn" onClick={saveRecipe}>Save recipe</button>
            </div>
          </div>
        </div>)}

      <div className="row" style={{ marginBottom: 12 }}>
        <input placeholder="Search the menu…" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 260 }} />
        <span className="meta">{items.filter((m) => m.active).length} of {items.length} dishes on sale</span>
      </div>
      <div className="tablewrap"><table>
        <thead><tr><th>Dish</th><th>Category</th><th className="right">Price</th><th className="right">Sold (7 days)</th><th>Recipe</th><th>On sale</th><th /></tr></thead>
        <tbody>{shown.map((m) => (
          <tr key={m.id} style={m.active ? null : { opacity: 0.55 }}>
            <td>{m.name} <span className="chip">{m.size}</span></td><td>{m.category}</td>
            <td className="right num"><button className="btn ghost small" onClick={() => changePrice(m)} title="Change price">{rupees(m.price)}</button></td>
            <td className="right num">{m.sold_7d}</td>
            <td>{Number(m.recipe_lines) ? <span className="chip ready">{m.recipe_lines} items</span> : <span className="chip flag">missing</span>}</td>
            <td><label className="switch"><input type="checkbox" checked={!!m.active}
              onChange={(e) => patch(m, { active: e.target.checked }, e.target.checked ? `${m.name} is back on sale` : `${m.name} switched off`)} />
              <span>{m.active ? 'Yes' : 'No'}</span></label></td>
            <td className="right"><button className="btn small ghost" onClick={() => openRecipe(m)}>Edit recipe</button></td>
          </tr>))}
        </tbody></table></div>
    </>
  );
}
