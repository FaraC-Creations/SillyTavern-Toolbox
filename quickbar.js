/**
 * Quick bar: a row of tool buttons that opens above the input-bar Toolbox button.
 *
 * - Mouse: hover the button for 0.5 s. The bar stays open while the pointer is
 *   over the button, the bar, or the gap between them; it closes shortly after
 *   the pointer leaves both.
 * - Touch / pen: press and hold the button for 0.5 s (a normal tap still opens
 *   the Toolbox).
 * - Keyboard: focus the button and press Arrow Up. Arrow keys move between tools,
 *   Escape closes.
 *
 * Each tool button runs that tool exactly like its slash command with no text.
 */

import { h, icon } from './dom.js';
import { getTools } from './registry.js';
import { getSettings, isToolEnabled } from './settings.js';
import { launchTool } from './quick.js';

const OPEN_DELAY = 500;
const CLOSE_DELAY = 350;
const BAR_ID = 'toolbox_quickbar';

let bar = null;
let anchor = null;
let openTimer = null;
let closeTimer = null;
let pressTimer = null;
let suppressClick = false;

const clear = (t) => { if (t) clearTimeout(t); return null; };

function cancelClose() {
    closeTimer = clear(closeTimer);
}

function scheduleClose() {
    cancelClose();
    closeTimer = setTimeout(() => closeQuickBar('the pointer left the button and the bar'), CLOSE_DELAY);
}

export function isQuickBarOpen() {
    return !!bar;
}

export function closeQuickBar(reason = 'closed') {
    openTimer = clear(openTimer);
    cancelClose();
    if (!bar) return;
    // Logged so a bar that vanishes at once can be diagnosed from the browser console (F12).
    console.info(`[Toolbox] Quick bar closed: ${typeof reason === 'string' ? reason : 'closed'}`);
    bar.remove();
    bar = null;
    anchor?.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutsidePointer, true);
    document.removeEventListener('keydown', onDocKey, true);
    window.removeEventListener('resize', onResize);
}

function onOutsidePointer(e) {
    if (bar?.contains(e.target) || anchor?.contains(e.target)) return;
    closeQuickBar('clicked or tapped elsewhere');
}

/**
 * Firefox on some setups (display scaling or zoom other than 100 %, resist-fingerprinting)
 * sends resize events when nothing really changed, which used to close the bar the moment
 * it opened. Only a real change in window size closes it; otherwise it is just re-placed.
 */
let openSize = { w: 0, h: 0 };
const RESIZE_TOLERANCE = 48;
function onResize() {
    if (!bar) return;
    const dw = Math.abs(window.innerWidth - openSize.w);
    const dh = Math.abs(window.innerHeight - openSize.h);
    if (dw > RESIZE_TOLERANCE || dh > RESIZE_TOLERANCE) {
        closeQuickBar(`the window was resized (${openSize.w}×${openSize.h} → ${window.innerWidth}×${window.innerHeight})`);
        return;
    }
    position();
}

function onDocKey(e) {
    if (e.key === 'Escape' && bar) {
        e.stopPropagation();
        closeQuickBar('Escape pressed');
        anchor?.focus();
    }
}

function position() {
    if (!bar || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // The bar's edge touches the button; its transparent padding on that side is the
    // "bridge" the pointer crosses without leaving the hover zone.
    bar.style.left = '0px';
    bar.style.top = '';
    bar.style.bottom = '';
    bar.classList.remove('tb-quickbar--below');
    const { offsetWidth: width, offsetHeight: height } = bar;
    if (r.top >= height || r.top >= vh - r.bottom) {
        bar.style.bottom = `${Math.max(0, vh - r.top)}px`;
    } else {
        // Not enough room above (e.g. the input bar moved to the top of the screen).
        bar.classList.add('tb-quickbar--below');
        bar.style.top = `${r.bottom}px`;
    }
    const left = Math.min(Math.max(4, r.left + r.width / 2 - 24), Math.max(4, vw - width - 4));
    bar.style.left = `${left}px`;
}

/**
 * Opens the bar above the button.
 * @param {{ focus?: boolean }} [opts]
 */
export function openQuickBar({ focus = false } = {}) {
    openTimer = clear(openTimer);
    cancelClose();
    if (!anchor || anchor.hidden || !anchor.isConnected) {
        console.info('[Toolbox] Quick bar not opened: the Toolbox button is hidden or missing.');
        return;
    }
    if (bar) {
        if (focus) bar.querySelector('button')?.focus();
        return;
    }
    const tools = getTools().filter((t) => isToolEnabled(t.id));
    if (!tools.length) {
        console.info('[Toolbox] Quick bar not opened: no tools are turned on.');
        return;
    }

    const buttons = tools.map((tool) => h('button', {
        type: 'button',
        class: 'tb-quick-btn',
        role: 'menuitem',
        dataset: { tool: tool.id },
        title: `${tool.name}${tool.summary ? ` — ${tool.summary}` : ''}`,
        onclick: () => {
            closeQuickBar('a tool was chosen');
            launchTool(tool.id, 'quick');
        },
    }, icon(tool.icon), h('span', { class: 'tb-quick-label' }, tool.name)));

    bar = h('div', {
        id: BAR_ID,
        class: 'tb-root tb-quickbar',
        role: 'menu',
        'aria-label': 'Toolbox quick tools',
        onpointerenter: cancelClose,
        onpointerleave: (e) => { if (hoverPointer(e)) { lastPointerHover = Date.now(); scheduleClose(); } },
        onmouseenter: cancelClose,
        onmouseleave: () => { if (mouseFallback()) scheduleClose(); },
        onkeydown: (e) => {
            const i = buttons.indexOf(document.activeElement);
            const move = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
            if (move && i !== -1) {
                e.preventDefault();
                buttons[(i + move + buttons.length) % buttons.length].focus();
            } else if (e.key === 'Home' || e.key === 'End') {
                e.preventDefault();
                buttons[e.key === 'Home' ? 0 : buttons.length - 1].focus();
            } else if (e.key === 'Tab') {
                closeQuickBar('Tab moved focus away');
            }
        },
    }, h('div', { class: 'tb-quickbar-panel' }, buttons));
    bar.style.setProperty('--tb-scale', String(getSettings().scale));

    document.body.append(bar);
    position();
    anchor.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutsidePointer, true);
    document.addEventListener('keydown', onDocKey, true);
    openSize = { w: window.innerWidth, h: window.innerHeight };
    window.addEventListener('resize', onResize);
    if (focus) buttons[0].focus();
}

let lastTouch = 0;
let lastPointerHover = 0;
const noteTouch = (e) => { if (e.pointerType === 'touch') lastTouch = Date.now(); };
/** Whether a pointer event comes from something that hovers (mouse, trackpad, unknown). Touch never hovers. */
const hoverPointer = (e) => e.pointerType !== 'touch';
/**
 * Mouse events act only when the matching pointer event didn't (missing or misreported
 * pointer events), and never as the side effect of a touch.
 */
const mouseFallback = () => Date.now() - lastPointerHover > 100 && Date.now() - lastTouch > 1000;

/**
 * Wires the hover / long-press / keyboard behaviour onto the input-bar button.
 * The button's own click (open the Toolbox) is left as it is.
 * @param {HTMLElement} button
 */
export function attachQuickBar(button) {
    anchor = button;
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');

    // Hover: any pointer that can hover counts, not only one reported as a mouse.
    // (Some setups, e.g. Firefox on touchscreen or pen-equipped PCs, report the mouse
    // as something else, or send no pointer events at all; the mouse events below cover those.)
    const enter = () => {
        cancelClose();
        if (!bar && !openTimer) openTimer = setTimeout(() => openQuickBar(), OPEN_DELAY);
    };
    const leave = () => {
        openTimer = clear(openTimer);
        if (bar) scheduleClose();
    };
    button.addEventListener('pointerenter', (e) => {
        noteTouch(e);
        if (!hoverPointer(e)) return;
        lastPointerHover = Date.now();
        enter();
    });
    button.addEventListener('pointerleave', (e) => {
        if (!hoverPointer(e)) return;
        lastPointerHover = Date.now();
        leave();
    });
    button.addEventListener('mouseenter', () => { if (mouseFallback()) enter(); });
    button.addEventListener('mouseleave', () => { if (mouseFallback()) leave(); });

    // Touch and pen: press and hold.
    button.addEventListener('pointerdown', (e) => {
        noteTouch(e);
        if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
        pressTimer = clear(pressTimer);
        pressTimer = setTimeout(() => {
            pressTimer = null;
            suppressClick = true;
            openQuickBar();
        }, OPEN_DELAY);
    });
    const endPress = () => {
        pressTimer = clear(pressTimer);
        // Some browsers send no click after a long press; don't let the flag eat the next real tap.
        if (suppressClick) setTimeout(() => { suppressClick = false; }, 400);
    };
    button.addEventListener('pointerup', endPress);
    button.addEventListener('pointercancel', endPress);
    button.addEventListener('contextmenu', (e) => { if (suppressClick || bar) e.preventDefault(); });

    // A long press must not also open the Toolbox. Capture runs before the button's own click handler.
    button.addEventListener('click', (e) => {
        if (suppressClick) {
            suppressClick = false;
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }
        closeQuickBar('the Toolbox button was clicked');
    }, true);

    button.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowUp') {
            e.preventDefault();
            openQuickBar({ focus: true });
        }
    });
}
