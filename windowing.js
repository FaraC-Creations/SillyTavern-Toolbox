/**
 * Toolbox pop-ups as Extension Framework windows.
 *
 * createPopup() keeps its old signature; showing the pop-up hands it to the framework, which
 * makes it movable and resizable (remembered per device, per pop-up kind) and turns its title
 * into a header bar at the top of the window that it moves by, with an × that closes it.
 * Bottom "Close" buttons are gone: the × does that (decision D11).
 */

import { EXT, fw } from './fw.js';

const ctx = () => SillyTavern.getContext();

/** The Toolbox's interface size (the framework's; the Toolbox's own unless it follows the default). */
export const toolboxScale = () => fw().settings.get(EXT, 'scale');

/** Applies the interface size to everything of the Toolbox's on screen. */
export function applyScale() {
    const v = String(toolboxScale());
    document.querySelectorAll('.tb-root, .tb-quickbar').forEach((node) => node.style.setProperty('--tb-scale', v));
}

/** The pop-up's top bar: its header, or the title at its top made into one. */
function headerOf(content) {
    const bar = content.querySelector(':scope > .tb-shell-header, :scope > .tb-quick-header');
    if (bar) {
        bar.classList.add('stf-dialog-header');
        return bar;
    }
    const title = content.querySelector(':scope > h3.tb-drag-area, :scope > .tb-gen-title');
    if (!title) return null;
    const strip = document.createElement('div');
    strip.className = 'stf-dialog-header tb-dialog-header';
    title.classList.add('stf-dialog-title');
    title.replaceWith(strip);
    strip.append(title);
    return strip;
}

/** Forgets every remembered pop-up position and size (on this device). */
export function resetAllGeometry() {
    fw().settings.resetWindowGeometry(`${EXT}:`);
}

/**
 * Creates a SillyTavern Popup that opens as a framework window.
 * @param {HTMLElement} content
 * @param {string} kind Geometry key.
 * @param {object} [options] Popup options.
 * @param {'TEXT'|'CONFIRM'} [type]
 */
export function createPopup(content, kind, options = {}, type = 'TEXT') {
    const c = ctx();
    const opts = { ...options };
    // The × in the header closes; a bottom Close button would only repeat it.
    if (opts.okButton === 'Close' && !opts.cancelButton && !opts.customButtons) opts.okButton = false;
    content.classList.add('tb-root');
    content.style.setProperty('--tb-scale', String(toolboxScale()));
    const header = headerOf(content);
    const popup = new c.Popup(content, c.POPUP_TYPE[type] ?? c.POPUP_TYPE.TEXT, null, opts);
    popup.dlg.classList.add('tb-dialog');
    const show = popup.show.bind(popup);
    popup.show = () => {
        popup.show = show;
        const shown = fw().dialogs.showPopup(popup, { ext: EXT, kind, dragArea: header });
        // The header moved to the window's top keeps the Toolbox's look and size.
        const bar = popup.dlg.querySelector(':scope > .stf-topbar');
        if (bar) {
            bar.classList.add('tb-root', 'tb-shell', 'tb-topbar');
            bar.style.setProperty('--tb-scale', String(toolboxScale()));
        }
        return shown;
    };
    return popup;
}
