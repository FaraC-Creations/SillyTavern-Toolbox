/**
 * Custom tools: tools the user builds in the Toolbox (name, icon, prompt with
 * placeholders, visibility, optional controls and custom drop-downs).
 * Stored in settings.customTools; each one is registered like a built-in tool,
 * so it appears in the Toolbox, the quick bar and as a slash command.
 */

import { h, icon } from './dom.js';
import { createPopup } from './windowing.js';
import { getTools, registerTool, unregisterTool, getTool } from './registry.js';
import { getSettings, saveSettings, getPrompt } from './settings.js';
import { contextPlaceholder, contextSection } from './context.js';
import { macros } from './generate.js';
import { detailOption, wordOption, PAUSE } from './tools/shared.js';
import { isCommandTaken } from './commands.js';
import { toast } from './fw.js';

const ctx = () => SillyTavern.getContext();
const RESERVED_IDS = new Set(['request', 'output', 'detail', 'words', 'context']);
/** Lengths: generous, only to stop extreme bloat (e.g. a damaged import). Prompts 100,000 characters, other texts 20,000. */
const MAX = { name: 40, summary: 80, label: 40, text: 20000, prompt: 100000, dropdowns: 8, options: 30 };
export const EXPORT_TYPE = 'sillytavern-toolbox-custom-tools';

/** A starter set of icons for the picker. Any Font Awesome solid icon name also works. */
export const ICONS = [
    'fa-wand-magic-sparkles', 'fa-star', 'fa-bolt', 'fa-feather-pointed', 'fa-scroll', 'fa-book-open',
    'fa-dragon', 'fa-ghost', 'fa-hat-wizard', 'fa-masks-theater', 'fa-eye', 'fa-comment-dots',
    'fa-envelope', 'fa-newspaper', 'fa-map', 'fa-compass', 'fa-dice', 'fa-gem',
    'fa-crown', 'fa-skull', 'fa-heart', 'fa-music', 'fa-cloud-sun-rain', 'fa-tree',
    'fa-fire', 'fa-moon', 'fa-sun', 'fa-hourglass-half', 'fa-flask', 'fa-shield-halved',
    'fa-utensils', 'fa-shirt', 'fa-paw', 'fa-landmark', 'fa-ship', 'fa-lightbulb',
];

/** Same rule as the slash command: lowercase, letters/numbers/-/_ only. */
export const commandFor = (name) => String(name ?? '').toLowerCase().replace(/[^a-z0-9_-]/g, '');

const clip = (v, n) => String(v ?? '').slice(0, n);
const uid = () => `custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** Accepts "fa-anchor", "anchor" or "fa-solid fa-anchor"; returns a safe "fa-…" class or the default. */
export function safeIcon(value) {
    const name = String(value ?? '').trim().toLowerCase().split(/\s+/).filter((c) => c !== 'fa-solid').pop() ?? '';
    const full = name.startsWith('fa-') ? name : `fa-${name}`;
    return /^fa-[a-z0-9-]{1,40}$/.test(full) && full !== 'fa-' ? full : 'fa-wand-magic-sparkles';
}

/** Turns a label into a placeholder name: "Weather type" → "weather_type". */
export function slugId(label) {
    let id = String(label ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!/^[a-z]/.test(id)) id = `choice_${id}`.replace(/_+$/, '');
    return id.slice(0, 30);
}

export function newCustomTool() {
    return {
        id: uid(),
        name: '',
        icon: 'fa-wand-magic-sparkles',
        summary: '',
        request: { label: 'Request', placeholder: '', default: '' },
        prompt: `${PAUSE}\nWrite about: {{request}}.\nLength: {{detail}}\n{{words}}\n\nReply with the text only.`,
        template: '{{output}}',
        visibleToUser: true,
        visibleToAI: false,
        defaultRole: 'system',
        postAs: 'narrator',
        controls: { picker: false, pickerSetsPostAs: false, detail: true, words: true, context: false, speaker: true, postAs: true },
        dropdowns: [],
    };
}

/**
 * Cleans a stored or imported custom tool definition. Never throws; fills gaps.
 * @param {any} raw
 * @param {{ keepId?: boolean }} [opts]
 */
export function normalizeCustom(raw, { keepId = true } = {}) {
    const d = newCustomTool();
    const src = raw && typeof raw === 'object' ? raw : {};
    if (keepId && typeof src.id === 'string' && /^custom-[a-z0-9]+$/i.test(src.id)) d.id = src.id;
    d.name = clip(src.name, MAX.name).trim();
    d.icon = safeIcon(src.icon);
    d.summary = clip(src.summary, MAX.summary).trim();
    d.request = {
        label: clip(src.request?.label, MAX.label).trim() || 'Request',
        placeholder: clip(src.request?.placeholder, MAX.text),
        default: clip(src.request?.default, MAX.text),
    };
    d.prompt = clip(src.prompt ?? d.prompt, MAX.prompt);
    d.template = clip(src.template ?? d.template, MAX.text) || '{{output}}';
    d.visibleToUser = src.visibleToUser !== false;
    d.visibleToAI = !!src.visibleToAI;
    d.defaultRole = ['system', 'user', 'assistant'].includes(src.defaultRole) ? src.defaultRole : 'system';
    d.postAs = ['narrator', 'character', 'user'].includes(src.postAs) ? src.postAs : 'narrator';
    const c = src.controls && typeof src.controls === 'object' ? src.controls : {};
    d.controls = {
        picker: !!c.picker,
        pickerSetsPostAs: !!c.pickerSetsPostAs,
        detail: c.detail !== false,
        words: c.words !== false,
        context: c.context === true,
        speaker: c.speaker !== false,
        postAs: c.postAs !== false,
    };
    const seen = new Set();
    d.dropdowns = (Array.isArray(src.dropdowns) ? src.dropdowns : []).slice(0, MAX.dropdowns).map((dd) => {
        const label = clip(dd?.label, MAX.label).trim() || 'Choice';
        let id = slugId(dd?.id || label) || 'choice';
        while (seen.has(id) || RESERVED_IDS.has(id)) id = `${id}_2`;
        seen.add(id);
        const options = (Array.isArray(dd?.options) ? dd.options : []).slice(0, MAX.options)
            .map((o) => ({ label: clip(o?.label, MAX.label).trim(), text: clip(o?.text, MAX.text) }))
            .filter((o) => o.label);
        return { id, label, options: options.length ? options : [{ label: 'Option', text: '' }] };
    });
    return d;
}

/** Converts a custom tool definition into a registry tool. */
/** The system message for custom tools that use a focused prompt. */
const FOCUSED_SYSTEM = 'You are helping with an ongoing roleplay story between {{user}} and {{char}}. Follow the instructions below exactly, using the context provided.';

/**
 * A custom tool with a context selector: instead of the roleplay prompt, it sends only its
 * own prompt and the context chosen in its "Context" section. {{context}} is filled in,
 * or added at the end if the prompt doesn't use it.
 */
function focusedContext(id) {
    return {
        placeholderDocs: [{ id: 'context', label: 'The context chosen in the tool\'s Context section' }],
        // Filled in just before sending, with as much as fits in your Max context.
        placeholders: async (_values, request) => ({ context: contextPlaceholder(id, request) }),
        buildMessages: async (prompt, _values, request, state) => {
            let text = prompt;
            const tool = getTool(id) ?? { id };
            if (!/\{\{\s*context\s*\}\}/i.test(state ? getPrompt(tool, state) : getPrompt(tool))) {
                text = `${text.trimEnd()}\n\n## Context\n${contextPlaceholder(id, request)}`;
            }
            return [{ role: 'system', content: macros(FOCUSED_SYSTEM) }, { role: 'user', content: text }];
        },
        renderExtra: ({ fid }) => contextSection(id, fid('context')),
    };
}

export function toTool(def, index = 0) {
    const options = [];
    if (def.controls.detail) options.push(detailOption('moderate'));
    if (def.controls.words) options.push(wordOption());
    for (const dd of def.dropdowns) {
        options.push({
            id: dd.id,
            type: 'select',
            label: dd.label,
            choices: dd.options.map((o) => ({ value: o.label, label: o.label, prompt: o.text })),
            default: dd.options[0]?.label,
        });
    }
    return {
        id: def.id,
        custom: true,
        name: def.name,
        icon: def.icon,
        order: 1000 + index,
        summary: def.summary,
        description: def.summary || 'A custom tool.',
        request: {
            label: def.request.label,
            placeholder: def.request.placeholder || def.request.default,
            default: def.request.default,
            picker: def.controls.picker
                ? { label: 'Character or persona', syncPostAs: def.controls.pickerSetsPostAs && def.controls.postAs }
                : undefined,
        },
        options,
        defaultRole: def.defaultRole,
        defaultPrompt: def.prompt,
        output: { kind: 'post', template: def.template, visibleToUser: def.visibleToUser, visibleToAI: def.visibleToAI, postAs: def.postAs },
        ui: { speaker: def.controls.speaker, postAs: def.controls.postAs },
        ...(def.controls.context ? focusedContext(def.id) : {}),
    };
}

export function getCustomTools() {
    const s = getSettings();
    if (!Array.isArray(s.customTools)) s.customTools = [];
    return s.customTools;
}

/** Registers every saved custom tool and removes tools that no longer exist. */
export function syncCustomTools() {
    const defs = getCustomTools();
    const ids = new Set(defs.map((d) => d.id));
    for (const tool of getTools()) {
        if (tool.custom && !ids.has(tool.id)) unregisterTool(tool.id);
    }
    defs.forEach((def, i) => {
        try {
            registerTool(toTool(normalizeCustom(def), i));
        } catch (err) {
            console.error(`[Toolbox] Custom tool "${def?.name}" could not be loaded`, err);
        }
    });
}

/**
 * Problems that stop a definition from being saved.
 * @returns {string[]}
 */
export function validateCustom(def) {
    const problems = [];
    const name = def.name.trim();
    if (!name) problems.push('Give the tool a name.');
    const cmd = commandFor(name);
    if (name && !cmd) problems.push('The name needs at least one letter or number (it becomes the slash command).');
    const clash = getTools().find((t) => t.id !== def.id && t.name.trim().toLowerCase() === name.toLowerCase());
    if (clash) problems.push(`There is already a tool called "${clash.name}".`);
    else if (cmd && getTools().some((t) => t.id !== def.id && commandFor(t.command ?? t.name) === cmd)) problems.push(`Another tool already uses /${cmd}.`);
    else if (cmd && isCommandTaken(cmd, def.id)) problems.push(`/${cmd} is already a SillyTavern command. Choose a different name.`);
    if (!def.prompt.trim()) problems.push('Write a prompt.');
    const ids = new Set();
    for (const dd of def.dropdowns) {
        if (!dd.label.trim()) problems.push('Every drop-down needs a label.');
        if (!/^[a-z][a-z0-9_]*$/.test(dd.id)) problems.push(`"${dd.id}" is not a valid placeholder name (lowercase letters, numbers and _; start with a letter).`);
        else if (RESERVED_IDS.has(dd.id)) problems.push(`{{${dd.id}}} is reserved. Choose another placeholder name.`);
        else if (ids.has(dd.id)) problems.push(`Two drop-downs use {{${dd.id}}}.`);
        ids.add(dd.id);
        const labels = dd.options.map((o) => o.label.trim());
        if (!labels.length) problems.push(`The drop-down "${dd.label}" needs at least one option.`);
        if (labels.some((l) => !l)) problems.push(`Every option in "${dd.label}" needs a label.`);
        if (new Set(labels.map((l) => l.toLowerCase())).size !== labels.length) problems.push(`Two options in "${dd.label}" have the same label.`);
    }
    return [...new Set(problems)];
}

/** Saves (adds or replaces) a custom tool. Resets its remembered panel settings. */
export function saveCustom(def) {
    const list = getCustomTools();
    const clean = normalizeCustom(def);
    const at = list.findIndex((d) => d.id === clean.id);
    if (at === -1) list.push(clean);
    else list[at] = clean;
    const s = getSettings();
    const state = s.tools[clean.id];
    // The editor's prompt, format and defaults win over older panel edits.
    s.tools[clean.id] = state?.request ? { request: state.request } : {};
    saveSettings();
    syncCustomTools();
    return clean;
}

export function deleteCustom(id) {
    const s = getSettings();
    s.customTools = getCustomTools().filter((d) => d.id !== id);
    delete s.tools[id];
    s.disabledTools = s.disabledTools.filter((t) => t !== id);
    saveSettings();
    syncCustomTools();
}

/** Asks for confirmation, then deletes. @returns {Promise<boolean>} */
export async function confirmDelete(id) {
    const def = getCustomTools().find((d) => d.id === id);
    if (!def) return false;
    const c = ctx();
    const root = h('div', { class: 'tb-root tb-shell tb-mini' },
        h('h3', { class: 'tb-drag-area' }, `Delete “${def.name}”?`),
        h('p', {}, 'The tool, its prompt and its settings are removed. This cannot be undone.'));
    const popup = createPopup(root, 'confirm', { okButton: 'Delete', cancelButton: 'Cancel' }, 'CONFIRM');
    if (await popup.show() !== c.POPUP_RESULT.AFFIRMATIVE) return false;
    deleteCustom(id);
    toast.success(`Deleted “${def.name}”.`, 'Toolbox');
    return true;
}

/* ------------------------------------------------------------------ editor -- */

/** Inserts text at the cursor of a textarea or input. */
function insertAtCursor(el, text) {
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    el.value = el.value.slice(0, start) + text + el.value.slice(end);
    el.selectionStart = el.selectionEnd = start + text.length;
    el.focus();
    el.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Opens the custom tool editor.
 * @param {string} [id] Tool to edit; omit to create a new one.
 * @returns {Promise<string|null>} The saved tool's id, or null if cancelled.
 */
export async function openCustomToolEditor(id) {
    const c = ctx();
    const existing = id ? getCustomTools().find((d) => d.id === id) : null;
    const draft = normalizeCustom(existing ?? newCustomTool());
    const fid = (x) => `tb-ct-${x}`;
    let lastFocusedText = null; // where placeholder chips insert

    const field = (label, control, hint, forId) => h('div', { class: 'tb-field' },
        h('label', { for: forId ?? control.id }, label), control, hint ? h('small', { class: 'tb-hint' }, hint) : null);
    const text = (key, path, props = {}) => {
        const get = () => path.reduce((o, k) => o[k], draft)[key];
        const el = h(props.multiline ? 'textarea' : 'input', {
            type: props.multiline ? undefined : 'text',
            id: fid([...path, key].join('-')),
            class: `text_pole${props.mono ? ' tb-prompt-area' : ''}`,
            rows: props.rows,
            spellcheck: props.mono ? false : undefined,
            placeholder: props.placeholder ?? '',
            maxlength: props.max,
            value: get() ?? '',
            oninput: (e) => {
                path.reduce((o, k) => o[k], draft)[key] = e.target.value;
                props.onInput?.();
            },
            onfocus: (e) => { if (props.mono) lastFocusedText = e.target; },
            onkeydown: (e) => { if (!props.multiline && e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } },
        });
        return el;
    };
    const check = (key, label, hint, onChange, tooltip = '') => {
        const box = h('input', {
            type: 'checkbox',
            id: fid(`ctl-${key}`),
            checked: !!draft.controls[key],
            onchange: (e) => { draft.controls[key] = e.target.checked; onChange?.(); },
        });
        return h('label', { class: 'checkbox_label tb-check', for: box.id, title: tooltip || null }, box, h('span', {}, label), hint ? h('small', { class: 'tb-hint' }, hint) : null);
    };

    // Name and command preview
    const cmdPreview = h('small', { class: 'tb-hint', id: fid('cmd') });
    const updateCmd = () => {
        const cmd = commandFor(draft.name);
        cmdPreview.textContent = cmd ? `Slash command: /${cmd}` : 'The name also becomes the slash command.';
    };
    const nameInput = text('name', [], { max: MAX.name, placeholder: 'e.g. Weather', onInput: updateCmd });
    updateCmd();

    // Icon picker
    const iconPreview = h('span', { class: 'tb-ct-icon-preview', 'aria-hidden': 'true' }, icon(draft.icon));
    const iconInput = h('input', {
        type: 'text', id: fid('icon'), class: 'text_pole', value: draft.icon, placeholder: 'fa-wand-magic-sparkles',
        oninput: (e) => setIcon(e.target.value, false),
        onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } },
    });
    const iconGrid = h('div', { class: 'tb-ct-icons', role: 'radiogroup', 'aria-label': 'Icon' });
    function setIcon(value, fromGrid) {
        draft.icon = safeIcon(value);
        iconPreview.replaceChildren(icon(draft.icon));
        if (fromGrid) iconInput.value = draft.icon;
        iconGrid.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.icon === draft.icon)));
    }
    for (const name of ICONS) {
        iconGrid.append(h('button', {
            type: 'button', class: 'tb-ct-icon', role: 'radio', title: name.replace(/^fa-/, ''),
            'aria-label': name.replace(/^fa-/, '').replace(/-/g, ' '), 'aria-checked': String(name === draft.icon),
            dataset: { icon: name }, onclick: () => setIcon(name, true),
        }, icon(name)));
    }

    // Placeholder key (clickable: inserts into the last focused prompt/format box)
    const keyList = h('div', { class: 'tb-ct-key' });
    const promptArea = text('prompt', [], { multiline: true, mono: true, rows: 9, max: MAX.prompt });
    const templateArea = text('template', [], { multiline: true, mono: true, rows: 3, max: MAX.text });
    lastFocusedText = promptArea;
    const renderKey = () => {
        const items = [
            ['{{request}}', draft.request.label || 'Request'],
            ...(draft.controls.detail ? [['{{detail}}', 'Level of detail']] : []),
            ...(draft.controls.words ? [['{{words}}', 'Word target (empty when none is set)']] : []),
            ...(draft.controls.context ? [['{{context}}', 'The chosen context (added at the end if not used)']] : []),
            ...draft.dropdowns.map((dd) => [`{{${dd.id}}}`, dd.label || 'Drop-down']),
            ['{{output}}', 'The AI\'s answer (chat message format only)'],
            ['{{char}}', 'The character\'s name'],
            ['{{user}}', 'Your persona\'s name'],
            ['{{lastMessage}}', 'The latest chat message'],
        ];
        keyList.replaceChildren(...items.map(([ph, label]) => h('button', {
            type: 'button', class: 'tb-ct-chip', title: `Insert ${ph}`,
            onclick: () => insertAtCursor(lastFocusedText ?? promptArea, ph),
        }, h('code', {}, ph), h('span', {}, label))));
    };

    // Speaker / post-as defaults (used when the control is hidden, or as its starting value)
    const roleSelect = h('select', { id: fid('role'), class: 'text_pole', value: draft.defaultRole, onchange: (e) => { draft.defaultRole = e.target.value; } },
        h('option', { value: 'system' }, 'System'), h('option', { value: 'user' }, 'User'), h('option', { value: 'assistant' }, 'Assistant'));
    const postSelect = h('select', { id: fid('postas'), class: 'text_pole', value: draft.postAs, onchange: (e) => { draft.postAs = e.target.value; } },
        h('option', { value: 'narrator' }, 'Narrator'), h('option', { value: 'character' }, 'Character'), h('option', { value: 'user' }, 'User (you)'));
    const syncBox = check('pickerSetsPostAs', 'Picking someone also sets "Post to chat as"');
    const updateControls = () => {
        syncBox.hidden = !(draft.controls.picker && draft.controls.postAs);
        renderKey();
    };

    // Visibility
    const visUser = h('input', { type: 'checkbox', id: fid('vis-user'), checked: draft.visibleToUser, onchange: (e) => { draft.visibleToUser = e.target.checked; visAI.disabled = !e.target.checked; } });
    const visAI = h('input', { type: 'checkbox', id: fid('vis-ai'), checked: draft.visibleToAI, disabled: !draft.visibleToUser, onchange: (e) => { draft.visibleToAI = e.target.checked; } });

    // Custom drop-downs
    const ddBox = h('div', { class: 'tb-ct-dropdowns' });
    const renderDropdowns = () => {
        ddBox.replaceChildren(...draft.dropdowns.map((dd, di) => {
            const idInput = h('input', {
                type: 'text', id: fid(`dd${di}-id`), class: 'text_pole tb-ct-id', value: dd.id, maxlength: 30,
                oninput: (e) => { dd.id = e.target.value.trim(); dd.idEdited = true; renderKey(); },
                onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } },
            });
            const labelInput = h('input', {
                type: 'text', id: fid(`dd${di}-label`), class: 'text_pole', value: dd.label, maxlength: MAX.label, placeholder: 'e.g. Weather type',
                oninput: (e) => {
                    dd.label = e.target.value;
                    if (!dd.idEdited) { dd.id = slugId(dd.label) || 'choice'; idInput.value = dd.id; }
                    renderKey();
                },
                onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } },
            });
            const rows = dd.options.map((o, oi) => h('div', { class: 'tb-ct-option' },
                h('input', {
                    type: 'text', class: 'text_pole', value: o.label, maxlength: MAX.label, placeholder: 'Option label',
                    'aria-label': `Option ${oi + 1} label`, oninput: (e) => { o.label = e.target.value; },
                    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } },
                }),
                h('input', {
                    type: 'text', class: 'text_pole', value: o.text, maxlength: MAX.text, placeholder: 'Text inserted into the prompt',
                    'aria-label': `Option ${oi + 1} text`, oninput: (e) => { o.text = e.target.value; },
                    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } },
                }),
                h('button', {
                    type: 'button', class: 'menu_button tb-btn tb-btn--icon', title: 'Remove option', 'aria-label': `Remove option ${oi + 1}`,
                    disabled: dd.options.length <= 1,
                    onclick: () => { dd.options.splice(oi, 1); renderDropdowns(); },
                }, icon('fa-xmark')),
            ));
            return h('fieldset', { class: 'tb-ct-dropdown' },
                h('legend', {}, `Drop-down ${di + 1}`),
                h('div', { class: 'tb-inline-fields' },
                    field('Label', labelInput),
                    field('Placeholder', idInput, `Use {{${dd.id || '…'}}} in the prompt.`)),
                h('div', { class: 'tb-subhead' }, 'Options (the first is the default)'),
                rows,
                h('div', { class: 'tb-button-bar' },
                    h('button', {
                        type: 'button', class: 'menu_button tb-btn', disabled: dd.options.length >= MAX.options,
                        onclick: () => { dd.options.push({ label: '', text: '' }); renderDropdowns(); },
                    }, icon('fa-plus'), 'Add option'),
                    h('button', {
                        type: 'button', class: 'menu_button tb-btn tb-btn--danger',
                        onclick: () => { draft.dropdowns.splice(di, 1); renderDropdowns(); renderKey(); },
                    }, icon('fa-trash-can'), 'Remove drop-down')),
            );
        }));
    };
    const addDropdown = h('button', {
        type: 'button', class: 'menu_button tb-btn',
        onclick: () => {
            if (draft.dropdowns.length >= MAX.dropdowns) return;
            const n = draft.dropdowns.length + 1;
            draft.dropdowns.push({ id: `choice_${n}`, label: '', options: [{ label: '', text: '' }] });
            renderDropdowns();
            renderKey();
        },
    }, icon('fa-plus'), 'Add drop-down');

    renderKey();
    renderDropdowns();
    updateControls();

    const error = h('div', { class: 'tb-status', 'data-type': 'error', role: 'alert' });
    const root = h('div', { class: 'tb-root tb-shell tb-ct-editor' },
        h('h3', { class: 'tb-gen-title tb-drag-area', title: 'Drag to move' }, icon('fa-screwdriver-wrench'), existing ? `Edit “${existing.name}”` : 'New custom tool'),
        h('div', { class: 'tb-inline-fields' },
            h('div', { class: 'tb-field' }, h('label', { for: nameInput.id }, 'Name'), nameInput, cmdPreview),
            field('Short description (optional)', text('summary', [], { max: MAX.summary, placeholder: 'Shown under the name' }))),
        h('div', { class: 'tb-field' },
            h('label', { for: iconInput.id }, 'Icon'),
            h('div', { class: 'tb-ct-icon-row' }, iconPreview, iconInput),
            iconGrid,
            h('small', { class: 'tb-hint' }, 'Pick one, or type any Font Awesome icon name.')),
        h('div', { class: 'tb-subhead' }, 'Request line'),
        h('div', { class: 'tb-inline-fields' },
            field('Label', text('label', ['request'], { max: MAX.label, onInput: renderKey })),
            field('Default (used when left empty)', text('default', ['request'], { max: MAX.text, placeholder: 'optional' }))),
        h('div', { class: 'tb-subhead' }, 'Prompt'),
        h('label', { for: promptArea.id, class: 'tb-sr-only' }, 'Prompt'),
        promptArea,
        h('small', { class: 'tb-hint' }, 'Placeholders (click one to insert it):'),
        keyList,
        h('div', { class: 'tb-subhead' }, 'Controls shown in the tool'),
        h('div', { class: 'tb-checks' },
            check('picker', 'Character or persona picker', 'A drop-down above the request line that fills it with a name.', updateControls),
            syncBox,
            check('detail', 'Level of detail', 'Adds {{detail}}: Brief, Moderate, Detailed or Exhaustive.', updateControls),
            check('context', 'Context selector', 'Adds a collapsible Context section and {{context}}; the tool then sends a focused prompt (hover for details).', updateControls,
                'With this on, the tool no longer uses SillyTavern\'s roleplay prompt. It sends only a short system message, this tool\'s prompt and the context ticked in its Context section (recent messages, character and persona descriptions, lorebook entries).\n\nThings to know:\n• Your preset\'s instructions (main prompt, style and formatting rules, jailbreak) and the character\'s system prompt are not sent, so write any style rules you need into this tool\'s prompt.\n• The request starts differently from your chat, so prompt caching (e.g. Claude\'s) won\'t reuse your chat\'s cache: it may cost more and start slower than a tool using the roleplay prompt.\n• Some providers are stricter without your preset.\n• Lorebook entries are included when constant or when their keywords appear in the request or the recent messages.'),
            check('words', 'Word target', 'An optional number box. Fills {{words}}, or is added to the end of the prompt if {{words}} is missing.', updateControls),
            check('speaker', '"Prompt spoken by"', null, updateControls),
            check('postAs', '"Post to chat as"', null, updateControls)),
        h('div', { class: 'tb-inline-fields' },
            field('Prompt spoken by (default)', roleSelect, 'Used when the control is hidden.'),
            field('Post to chat as (default)', postSelect, 'Used when the control is hidden.')),
        h('div', { class: 'tb-subhead' }, 'Custom drop-downs'),
        h('small', { class: 'tb-hint' }, 'Like Snapshot\'s Distance: each option inserts its text into the prompt.'),
        ddBox,
        h('div', { class: 'tb-button-bar' }, addDropdown),
        h('div', { class: 'tb-subhead' }, 'Output'),
        h('div', { class: 'tb-checks' },
            h('label', { class: 'checkbox_label tb-check', for: visUser.id }, visUser, h('span', {}, 'Visible to you (post in the chat)')),
            h('label', { class: 'checkbox_label tb-check', for: visAI.id }, visAI, h('span', {}, 'Visible to the AI'))),
        field('Chat message format', templateArea, 'How the result appears in the chat. {{output}} is the AI\'s answer.'),
        error,
    );

    let savedId = null;
    const popup = createPopup(root, 'editor', {
        okButton: existing ? 'Save tool' : 'Create tool',
        cancelButton: 'Cancel',
        wide: true,
        allowVerticalScrolling: true,
        onClosing: (p) => {
            if (p.result !== c.POPUP_RESULT.AFFIRMATIVE) return true;
            const candidate = { ...draft, dropdowns: draft.dropdowns.map(({ idEdited, ...dd }) => dd) };
            const problems = validateCustom(candidate);
            if (problems.length) {
                error.replaceChildren(...problems.map((m) => h('div', {}, m)));
                error.scrollIntoView?.({ block: 'nearest' });
                return false;
            }
            savedId = saveCustom(candidate).id;
            return true;
        },
    });
    setTimeout(() => nameInput.focus(), 50);
    await popup.show();
    if (savedId) toast.success(existing ? `Saved “${draft.name}”.` : `Created “${draft.name}”. Find it in the Toolbox, the quick bar and as /${commandFor(draft.name)}.`, 'Toolbox');
    return savedId;
}

/* ---------------------------------------------------------- import / export -- */

/** Downloads the chosen custom tools as JSON. */
export function exportCustomTools(ids) {
    const tools = getCustomTools().filter((d) => ids.includes(d.id)).map((d) => {
        const { id, ...rest } = normalizeCustom(d);
        return rest;
    });
    const blob = new Blob([JSON.stringify({ type: EXPORT_TYPE, version: 1, tools }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: tools.length === 1 ? `${commandFor(tools[0].name) || 'tool'}.toolbox.json` : 'toolbox-custom-tools.json' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return tools.length;
}

/** Pop-up: tick which custom tools to export. */
export async function openExportDialog() {
    const c = ctx();
    const list = getCustomTools();
    if (!list.length) {
        toast.info('You have no custom tools yet. Create one with "+ Custom tool" in the Toolbox.', 'Toolbox');
        return;
    }
    const boxes = list.map((d) => h('input', { type: 'checkbox', id: `tb-exp-${d.id}`, checked: true, dataset: { id: d.id } }));
    const root = h('div', { class: 'tb-root tb-shell tb-mini' },
        h('h3', { class: 'tb-drag-area' }, icon('fa-file-export'), ' Export custom tools'),
        h('div', { class: 'tb-checks' }, list.map((d, i) => h('label', { class: 'checkbox_label tb-check', for: boxes[i].id }, boxes[i], icon(safeIcon(d.icon)), h('span', {}, d.name)))));
    const popup = createPopup(root, 'confirm', { okButton: 'Export', cancelButton: 'Cancel' }, 'CONFIRM');
    if (await popup.show() !== c.POPUP_RESULT.AFFIRMATIVE) return;
    const ids = boxes.filter((b) => b.checked).map((b) => b.dataset.id);
    if (!ids.length) return;
    const n = exportCustomTools(ids);
    toast.success(`Exported ${n} tool${n === 1 ? '' : 's'}.`, 'Toolbox');
}

/** Reads custom tools from parsed JSON (our export, an array, or a single tool). */
export function readImport(data) {
    const items = Array.isArray(data) ? data
        : Array.isArray(data?.tools) ? data.tools
            : data && typeof data === 'object' && data.prompt ? [data] : null;
    if (!items) throw new Error('This file does not contain Toolbox custom tools.');
    return items.filter((t) => t && typeof t === 'object' && String(t.name ?? '').trim() && String(t.prompt ?? '').trim())
        .map((t) => normalizeCustom(t, { keepId: false }));
}

function uniqueName(base) {
    const taken = (n) => getTools().some((t) => t.name.toLowerCase() === n.toLowerCase()) || isCommandTaken(commandFor(n));
    for (let i = 2; i < 100; i++) {
        const name = `${base.slice(0, MAX.name - 5)} (${i})`;
        if (!taken(name)) return name;
    }
    return `${base.slice(0, 30)} ${Date.now().toString(36)}`;
}

/** Asks what to do when an imported tool's name is taken. @returns {Promise<'replace'|'both'|'skip'>} */
async function askConflict(name, replaceable) {
    const c = ctx();
    const root = h('div', { class: 'tb-root tb-shell tb-mini' },
        h('h3', { class: 'tb-drag-area' }, `“${name}” already exists`),
        h('p', {}, replaceable
            ? 'Replace your tool with the imported one, or keep both (the imported one is renamed)?'
            : 'This name is used by a built-in tool or a SillyTavern command, so the imported tool will be renamed.'));
    const options = replaceable
        ? { okButton: 'Replace', cancelButton: 'Skip', customButtons: [{ text: 'Keep both', result: 2, classes: ['tb-keep-both'] }] }
        : { okButton: 'Import renamed', cancelButton: 'Skip' };
    const popup = createPopup(root, 'confirm', options);
    const result = await popup.show();
    if (result === c.POPUP_RESULT.AFFIRMATIVE) return replaceable ? 'replace' : 'both';
    if (result === 2) return 'both';
    return 'skip';
}

/** Imports custom tools from a File. */
export async function importCustomToolsFile(file) {
    let data;
    try {
        data = JSON.parse(await file.text());
    } catch {
        toast.error('That file is not valid JSON.', 'Toolbox');
        return 0;
    }
    let incoming;
    try {
        incoming = readImport(data);
    } catch (err) {
        toast.error(err.message, 'Toolbox');
        return 0;
    }
    if (!incoming.length) {
        toast.warning('No usable tools were found in that file.', 'Toolbox');
        return 0;
    }
    let added = 0;
    for (const def of incoming) {
        const sameName = getCustomTools().find((d) => d.name.toLowerCase() === def.name.toLowerCase());
        const builtinOrCommand = !sameName && (getTools().some((t) => t.name.toLowerCase() === def.name.toLowerCase()) || isCommandTaken(commandFor(def.name)));
        if (sameName || builtinOrCommand) {
            const choice = await askConflict(def.name, !!sameName);
            if (choice === 'skip') continue;
            if (choice === 'replace') def.id = sameName.id;
            else def.name = uniqueName(def.name);
        }
        const problems = validateCustom(def);
        if (problems.length) {
            toast.warning(`Skipped “${def.name}”: ${problems[0]}`, 'Toolbox');
            continue;
        }
        saveCustom(def);
        added += 1;
    }
    if (added) toast.success(`Imported ${added} tool${added === 1 ? '' : 's'}.`, 'Toolbox');
    return added;
}

export { getTool };
