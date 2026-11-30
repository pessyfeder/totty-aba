// "Edit layout" mode: drag an element to move it, drag its corner to resize it.
// Positions and sizes are remembered on this device. They apply on wide screens only (see styles.css).
export function layoutEditor(h, key) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(key)) ?? {}; } catch { /* nothing remembered */ }
  const save = () => { try { localStorage.setItem(key, JSON.stringify(saved)); } catch { /* not remembered */ } };
  const items = [];
  let editing = false;

  const apply = ({ id, el }) => {
    const { x = 0, y = 0, w, h: tall } = saved[id] ?? {};
    el.classList.toggle('moved', Boolean(x || y));
    el.classList.toggle('sized-w', w != null);
    el.classList.toggle('sized-h', tall != null);
    for (const [prop, v] of [['--x', x], ['--y', y], ['--w', w], ['--h', tall]]) {
      if (v == null) el.style.removeProperty(prop);
      else el.style.setProperty(prop, `${v}px`);
    }
  };
  const change = (item, patch) => {
    saved[item.id] = { ...saved[item.id], ...patch };
    apply(item);
  };
  const box = (el) => el.getBoundingClientRect();

  /** Wraps `content` so it can be moved and resized. `id` names it in the saved layout. */
  const wrap = (id, label, content) => {
    const grip = h('div', { class: 'layout-grip', 'aria-hidden': 'true' });
    const el = h('div', { class: 'layout-item', 'data-label': label }, content, grip);
    const item = { id, el };
    items.push(item);
    apply(item);

    el.addEventListener('pointerdown', (e) => {
      if (!editing || e.button !== 0) return;
      e.preventDefault();
      el.focus();
      const resizing = e.target === grip;
      const { x = 0, y = 0 } = saved[id] ?? {};
      const { width, height } = box(el);
      const move = (ev) => {
        const dx = ev.clientX - e.clientX;
        const dy = ev.clientY - e.clientY;
        change(item, resizing
          ? { w: Math.max(60, Math.round(width + dx)), h: Math.max(24, Math.round(height + dy)) }
          : { x: Math.round(x + dx), y: Math.round(y + dy) });
      };
      const stop = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('lostpointercapture', stop);
        save();
      };
      el.setPointerCapture(e.pointerId);
      el.addEventListener('pointermove', move);
      el.addEventListener('lostpointercapture', stop);
    });

    // Keyboard: arrows move, Shift+arrows resize.
    el.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key];
      if (!editing || !step) return;
      e.preventDefault();
      const [dx, dy] = step;
      const { x = 0, y = 0 } = saved[id] ?? {};
      if (!e.shiftKey) change(item, { x: x + dx, y: y + dy });
      else if (dx) change(item, { w: Math.max(60, Math.round(box(el).width) + dx) });
      else change(item, { h: Math.max(24, Math.round(box(el).height) + dy) });
      save();
    });
    return el;
  };

  const hint = h('span', { class: 'muted', hidden: true }, 'Drag to move, drag the corner to resize.');
  const reset = h('button', { type: 'button', class: 'link', hidden: true, onclick: () => {
    saved = {};
    save();
    items.forEach(apply);
  } }, 'Reset layout');
  const toggle = h('button', { type: 'button', class: 'link', 'aria-pressed': 'false', onclick: () => {
    editing = !editing;
    toggle.textContent = editing ? 'Done' : 'Edit layout';
    toggle.setAttribute('aria-pressed', String(editing));
    hint.hidden = reset.hidden = !editing;
    for (const { el } of items) {
      el.classList.toggle('editing', editing);
      if (editing) el.tabIndex = 0;
      else el.removeAttribute('tabindex');
      // The contents are inert while editing, so a drag never presses a button underneath.
      el.firstElementChild.inert = editing;
    }
  } }, 'Edit layout');

  return { wrap, toolbar: h('div', { class: 'layout-bar' }, hint, reset, toggle) };
}
