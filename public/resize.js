// Drag handle and collapse/expand button for the client list's width. The width is remembered on this device.
// Dragging below `compactBelow` snaps to the narrow icons-only view (`min` wide).
export function resizeHandle(target, { key, prop, compactClass, label, min, compactBelow, max, initial }) {
  const handle = document.createElement('div');
  handle.className = 'resize-handle';
  handle.tabIndex = 0;
  handle.title = `Drag to resize the ${label}; double-click to reset`;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-label', `Resize ${label}`);
  handle.setAttribute('aria-valuemin', String(min));
  handle.setAttribute('aria-valuemax', String(max));

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'collapse-toggle';

  let width = initial;
  let openWidth = initial; // what the expand button goes back to
  const set = (w) => {
    width = w < compactBelow ? min : Math.min(Math.round(w), max);
    target.style.setProperty(prop, `${width}px`);
    target.classList.toggle(compactClass, width === min);
    handle.setAttribute('aria-valuenow', String(width));
    const compact = width === min;
    if (!compact) openWidth = width;
    toggle.textContent = compact ? '»' : '«';
    toggle.title = `${compact ? 'Expand' : 'Collapse'} the ${label}`;
    toggle.setAttribute('aria-label', toggle.title);
  };
  const save = () => {
    try {
      localStorage.setItem(key, String(width));
      localStorage.setItem(`${key}-open`, String(openWidth));
    } catch { /* not remembered */ }
  };
  let saved = 0;
  try {
    saved = Number(localStorage.getItem(key));
    openWidth = Number(localStorage.getItem(`${key}-open`)) || initial;
  } catch { /* no storage: start at the default */ }
  set(saved > 0 ? saved : initial);

  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    // Start from what is on screen, which a small window may have capped below the saved width.
    const startW = handle.parentElement.getBoundingClientRect().width;
    const startX = e.clientX;
    const wasCompact = width === min;
    const move = (ev) => {
      const dx = ev.clientX - startX;
      // From icons-only, a short pull outward opens it at the normal width.
      set(wasCompact && dx > 8 ? Math.max(startW + dx, initial) : startW + dx);
    };
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('lostpointercapture', stop);
      document.body.classList.remove('resizing');
      save();
    };
    handle.setPointerCapture(e.pointerId);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', stop);
    document.body.classList.add('resizing');
  });
  handle.addEventListener('dblclick', () => { set(initial); save(); });
  handle.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    if (e.key === 'ArrowRight') set(width === min ? compactBelow : width + 16);
    else set(width - 16);
    save();
  });
  toggle.addEventListener('click', () => { set(width === min ? openWidth : min); save(); });
  const controls = document.createDocumentFragment();
  controls.append(toggle, handle);
  return controls;
}
