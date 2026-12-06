/**
 * Tiny element builder. Text is always inserted as text nodes, never as HTML.
 *
 * h('button', { class: 'x', onclick: fn, disabled: true }, 'Label')
 *
 * - class, text, dataset are handled specially
 * - on* functions become event listeners
 * - booleans and numbers go to DOM properties when the element has them
 * - value is applied last, after children (so <select> can pick its option)
 */
export function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    let value;

    for (const [key, val] of Object.entries(props || {})) {
        if (val === undefined || val === null) continue;
        if (key === 'value') { value = val; continue; }
        if (key === 'class') { el.className = val; continue; }
        if (key === 'text') { el.textContent = val; continue; }
        if (key === 'dataset') { Object.assign(el.dataset, val); continue; }
        if (key.startsWith('on') && typeof val === 'function') {
            el.addEventListener(key.slice(2).toLowerCase(), val);
            continue;
        }
        if (typeof val === 'boolean') {
            if (key in el) el[key] = val;
            else if (val) el.setAttribute(key, '');
            continue;
        }
        if (typeof val === 'number' && key in el) { el[key] = val; continue; }
        el.setAttribute(key, String(val));
    }

    for (const child of children.flat(Infinity)) {
        if (child === null || child === undefined || child === false) continue;
        el.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }

    if (value !== undefined) el.value = String(value);
    return el;
}

/** Font Awesome icon, hidden from screen readers. */
export function icon(name) {
    return h('i', { class: `fa-solid ${name}`, 'aria-hidden': 'true' });
}

/** Copies text to the clipboard, with a fallback for older browsers. */
export async function copyText(text) {
    try {
        // Some browsers never answer a clipboard permission request; don't wait forever.
        const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('Clipboard timed out')), 1000));
        await Promise.race([navigator.clipboard.writeText(text), timeout]);
        return true;
    } catch {
        const area = h('textarea', { value: text, style: 'position:fixed;opacity:0;' });
        document.body.append(area);
        area.select();
        const ok = document.execCommand('copy');
        area.remove();
        return ok;
    }
}
