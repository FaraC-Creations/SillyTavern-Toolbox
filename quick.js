/**
 * How a tool opens. Each way of starting a tool (slash command, quick-bar button,
 * big button in the Toolbox) is paired with one of three interfaces:
 * - instant: runs at once with the tool's saved settings;
 * - quick:   a small pop-up with the request and the tool's essential options;
 * - full:    the Toolbox with the tool's whole panel.
 */

import { h, icon } from './dom.js';
import { getTool } from './registry.js';
import { getSettings, getToolState, saveSettings, INTERFACES } from './settings.js';
import { getChatActors, macros } from './generate.js';
import { createPopup } from './windowing.js';
import { buildOption, openToolbox, closeToolbox, runToolCommand } from './popup.js';

const ctx = () => SillyTavern.getContext();

export const ENTRY_POINTS = [
    { key: 'command', label: 'Slash commands' },
    { key: 'quick', label: 'Quick-bar buttons' },
    { key: 'button', label: 'Big buttons in the Toolbox' },
];
export const INTERFACE_LABELS = { instant: 'Instant', quick: 'Quick pop-up', full: 'Full Toolbox' };

/** The interface for a way of starting tools. */
export function interfaceFor(entry) {
    const value = getSettings().interfaces?.[entry];
    return INTERFACES.includes(value) ? value : { command: 'instant', quick: 'quick', button: 'full' }[entry] ?? 'full';
}

/**
 * Starts a tool the way the user chose for this entry point.
 * @param {string} toolId
 * @param {'command'|'quick'|'button'} entry
 * @param {string} [text] Text typed after a slash command.
 */
export async function launchTool(toolId, entry, text = '') {
    const mode = interfaceFor(entry);
    if (mode === 'instant') return runToolCommand(toolId, text);
    if (mode === 'quick') return quickPopup(toolId, text);
    return openToolbox(toolId, { request: text });
}

let open = null;

/**
 * The quick pop-up: the tool's name, the request (with the character picker for
 * tools that have one) and a few essential options. Generate runs the tool as an
 * instant run would, with what was chosen here (saved like the full panel saves).
 * @param {string} toolId
 * @param {string} [text] Request to fill in.
 */
export async function quickPopup(toolId, text = '') {
    const tool = getTool(toolId);
    if (!tool) return;
    if (open) {
        try { open.complete(ctx().POPUP_RESULT.CANCELLED); } catch { /* already closing */ }
        open = null;
    }
    const c = ctx();
    const state = getToolState(tool);
    const fid = (part) => `tb-quick-${tool.id}-${part}`;
    const save = () => saveSettings();
    const typed = String(text ?? '').trim();
    let go = false;

    const request = h('input', {
        type: 'text',
        id: fid('request'),
        class: 'text_pole',
        placeholder: macros(tool.request.placeholder),
        autocomplete: 'off',
        enterkeyhint: 'go',
        value: typed || state.request,
        oninput: () => { if (pickerSelect) pickerSelect.value = matchActor(); },
        onkeydown: (e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                go = true;
                popup.complete(c.POPUP_RESULT.AFFIRMATIVE);
            }
        },
    });

    // Character or persona picker, for tools that have one.
    const picker = tool.request.picker;
    const actors = picker ? getChatActors() : [];
    const matchActor = () => {
        const effective = (request.value.trim() || macros(tool.request.default ?? '')).trim().toLowerCase();
        return actors.find((a) => a.name.toLowerCase() === effective)?.key ?? '';
    };
    let pickerSelect = null;
    let pickerField = null;
    if (picker && actors.length) {
        const personas = actors.filter((a) => a.kind === 'persona');
        const characters = actors.filter((a) => a.kind === 'character');
        pickerSelect = h('select', {
            id: fid('picker'),
            class: 'text_pole',
            onchange: (e) => {
                const actor = actors.find((a) => a.key === e.target.value);
                if (!actor) { request.focus(); return; }
                request.value = actor.name;
                if (picker.syncPostAs) {
                    state.postAs = actor.postAs;
                    save();
                }
            },
        },
        h('option', { value: '' }, 'Someone else (type a name below)'),
        personas.length ? h('optgroup', { label: 'Persona' }, personas.map((a) => h('option', { value: a.key }, a.name))) : null,
        characters.length ? h('optgroup', { label: characters.length > 1 ? 'Characters' : 'Character' }, characters.map((a) => h('option', { value: a.key }, a.name))) : null);
        pickerSelect.value = matchActor();
        pickerField = h('div', { class: 'tb-field tb-picker' }, h('label', { for: fid('picker') }, picker.label || 'Character or persona'), pickerSelect);
    }

    // Essential options, without their explanations.
    const fields = new Map();
    const applyShowIf = () => {
        for (const opt of tool.options) {
            const field = fields.get(opt.id);
            if (field && typeof opt.showIf === 'function') field.hidden = !opt.showIf(state.values);
        }
    };
    const quickOptions = tool.options.filter((o) => tool.quick.includes(o.id));
    const optionEls = quickOptions.map((opt) => {
        const field = buildOption(opt, state, fid, () => { save(); applyShowIf(); });
        field.querySelectorAll('.tb-hint').forEach((el) => el.remove());
        fields.set(opt.id, field);
        return field;
    });
    applyShowIf();

    const more = h('button', {
        type: 'button',
        class: 'menu_button tb-icon-btn tb-quick-more',
        title: 'All settings for this tool (opens the full Toolbox)',
        'aria-label': 'All settings',
        onclick: () => {
            state.request = request.value;
            save();
            popup.complete(c.POPUP_RESULT.CANCELLED);
            openToolbox(tool.id);
        },
    }, icon('fa-sliders'));

    const root = h('div', { class: 'tb-root tb-shell tb-quick' },
        h('div', { class: 'tb-quick-header tb-drag-area', title: 'Drag to move' },
            h('h3', { class: 'tb-quick-title' }, icon(tool.icon), tool.name),
            more),
        pickerField,
        h('div', { class: 'tb-field tb-request' }, h('label', { for: fid('request') }, tool.request.label), request),
        optionEls.length ? h('div', { class: 'tb-inline-fields tb-quick-options' }, optionEls.filter((el) => !el.classList.contains('tb-check'))) : null,
        h('div', { class: 'tb-checks' }, optionEls.filter((el) => el.classList.contains('tb-check'))),
    );
    root.style.setProperty('--tb-scale', String(getSettings().scale));

    const popup = createPopup(root, 'quick', {
        okButton: 'Generate',
        cancelButton: 'Cancel',
        onClosing: (p) => {
            if (p.result === c.POPUP_RESULT.AFFIRMATIVE) go = true;
            return true;
        },
    });
    open = popup;
    const shown = popup.show();
    setTimeout(() => request.focus(), 0);
    await shown;
    if (open === popup) open = null;
    if (!go) return;
    state.request = request.value;
    save();
    closeToolbox();
    await runToolCommand(tool.id, request.value);
}
