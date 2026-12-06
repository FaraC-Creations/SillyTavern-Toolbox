/**
 * Tool Responses: the configuration window, the character button, the /toolresponse command and
 * the list in the Toolbox drawer.
 *
 * The window is the Toolbox's tool panel for one character: pick a tool, then every setting the
 * tool has in the Toolbox (request, options, prompt role, reasoning, visibility, prompt and chat
 * message format). "Post to chat as" is locked to the character. Context isn't set here: tools
 * with a context section use this chat's context for that tool. Save keeps it for the character
 * (every chat); the switch at the top turns it on or off in this chat.
 */

import { h, icon } from './dom.js';
import { getTool, onToolsChanged } from './registry.js';
import { resolve, sanitizeValue } from './settings.js';
import { macros, getChatActors, isChatCompletion } from './generate.js';
import { buildOption, openToolbox } from './popup.js';
import { REASONING_MODES, toolboxReasoning, toolReasons, toolboxContinues } from './reasoning.js';
import { createPopup } from './windowing.js';
import {
    getToolResponse, saveToolResponse, removeToolResponse, isToolResponseOn, setToolResponseOn,
    toolResponseTools, canBeToolResponse, draftFor, isInOpenChat, characterName, toolResponseAvatars,
    onToolResponsesChanged,
} from './toolresponse.js';
import { EXT, fw, toast } from './fw.js';

const ctx = () => SillyTavern.getContext();
const TITLE = 'Toolbox: Tool Response';

/** Whether a tool has a context section of its own (Picture, custom tools with a context selector). */
const hasContext = (tool) => typeof tool.renderExtra === 'function' && typeof tool.buildMessages === 'function';

let open = null;

/**
 * Opens a character's Tool Response window.
 * @param {string} avatar The character's avatar file name.
 */
export async function openToolResponse(avatar) {
    const c = ctx();
    const character = c.characters?.find((ch) => ch.avatar === avatar);
    if (!character) {
        toast.warning('That character no longer exists.', TITLE);
        return;
    }
    if (open) {
        if (open.avatar === avatar) return;
        try { open.popup.complete(c.POPUP_RESULT.CANCELLED); } catch { /* closing */ }
    }
    const name = character.name;
    const record = getToolResponse(avatar);
    const inChat = isInOpenChat(avatar);
    /** Settings per tool while the window is open, so switching tools doesn't lose edits. */
    const drafts = new Map();
    if (record && getTool(record.tool)) drafts.set(record.tool, structuredClone(record.state));
    let toolId = record && canBeToolResponse(getTool(record.tool)) ? record.tool : null;
    const draft = (tool) => {
        if (!drafts.has(tool.id)) drafts.set(tool.id, draftFor(tool, avatar));
        const d = drafts.get(tool.id);
        d.values ??= {};
        for (const opt of tool.options) {
            if (opt.persist !== false) d.values[opt.id] = sanitizeValue(opt, d.values[opt.id]);
        }
        return d;
    };

    const status = h('div', { class: 'tb-status', role: 'status', 'aria-live': 'polite' });
    const setStatus = (text, type = 'info') => {
        status.dataset.type = type;
        const iconName = { error: 'fa-triangle-exclamation', warn: 'fa-circle-exclamation', ok: 'fa-check' }[type];
        status.replaceChildren(...(text ? [iconName ? icon(iconName) : null, text].filter(Boolean) : []));
    };

    // On in this chat
    const onBox = h('input', { type: 'checkbox', id: 'tb-tr-on', checked: record ? isToolResponseOn(avatar) : true, disabled: !inChat });
    const onRow = h('label', { class: 'checkbox_label tb-check tb-tr-on', for: 'tb-tr-on' },
        onBox,
        h('span', {}, 'On in this chat'),
        h('small', { class: 'tb-hint' }, inChat
            ? `Off: ${name} replies normally in this chat. Saved with the chat; other chats have their own switch.`
            : `${name} isn't in the open chat. Open a chat with them to switch it on there.`));
    // The switch works straight away for a saved Tool Response; for a new one it applies on Save.
    onBox.addEventListener('change', () => {
        if (!getToolResponse(avatar)) return;
        setToolResponseOn(avatar, onBox.checked);
        toast.info(onBox.checked ? `${name}'s Tool Response is on in this chat.` : `${name}'s Tool Response is off in this chat: they reply normally.`, TITLE);
    });

    const grid = h('div', { class: 'tb-tool-grid', role: 'group', 'aria-label': 'Tool' });
    const detail = h('section', { class: 'tb-detail tb-tr-detail', hidden: true });
    const saveButton = h('button', { type: 'button', class: 'menu_button tb-btn tb-btn--primary', disabled: true }, icon('fa-floppy-disk'), 'Save Tool Response');
    const removeButton = record ? h('button', { type: 'button', class: 'menu_button tb-btn tb-btn--danger' }, icon('fa-trash-can'), 'Remove Tool Response') : null;

    function renderGrid() {
        const tools = toolResponseTools();
        grid.replaceChildren(...tools.map((tool) => h('button', {
            type: 'button',
            class: 'menu_button tb-btn tb-btn--tool',
            'aria-pressed': String(toolId === tool.id),
            dataset: { tool: tool.id },
            title: tool.summary || tool.name,
            onclick: () => select(tool.id),
        }, icon(tool.icon), h('span', { class: 'tb-tool-name' }, tool.name), tool.summary ? h('span', { class: 'tb-tool-summary' }, tool.summary) : null)));
        if (!tools.length) grid.append(h('p', { class: 'tb-empty' }, 'No tools can be used: turn tools on in Extensions → Toolbox.'));
        root.classList.toggle('tb-has-tool', !!toolId);
    }

    function select(id) {
        toolId = id;
        renderGrid();
        const tool = id ? getTool(id) : null;
        saveButton.disabled = !tool;
        if (!tool) {
            detail.hidden = true;
            detail.replaceChildren();
            return;
        }
        detail.replaceChildren(...renderForm(tool, draft(tool), { name, avatar }));
        detail.hidden = false;
        setStatus('');
    }

    saveButton.addEventListener('click', () => {
        const tool = toolId ? getTool(toolId) : null;
        if (!tool) return;
        const d = draft(tool);
        if (tool.request.required && !String(d.request ?? '').trim() && !String(tool.request.default ?? '').trim()) {
            setStatus(`Please fill in “${tool.request.label}”.`, 'warn');
            return;
        }
        const wasNew = !getToolResponse(avatar);
        saveToolResponse(avatar, tool.id, d);
        if (inChat && (wasNew || onBox.checked !== isToolResponseOn(avatar))) setToolResponseOn(avatar, onBox.checked);
        const on = isToolResponseOn(avatar);
        toast.success(on
            ? `${name} now uses ${tool.name} whenever they would reply in this chat.`
            : `Saved ${name}'s Tool Response (${tool.name}). It's off in this chat.`, TITLE);
        popup.complete(c.POPUP_RESULT.AFFIRMATIVE);
    });
    removeButton?.addEventListener('click', async () => {
        const confirm = createPopup(h('div', { class: 'tb-root tb-shell tb-mini' },
            h('h3', { class: 'tb-drag-area' }, `Remove ${name}'s Tool Response?`),
            h('p', {}, `${name} will reply normally in every chat. You can set it up again at any time.`)), 'confirm', { okButton: 'Remove', cancelButton: 'Cancel' }, 'CONFIRM');
        if (await confirm.show() !== c.POPUP_RESULT.AFFIRMATIVE) return;
        removeToolResponse(avatar);
        toast.info(`Removed ${name}'s Tool Response.`, TITLE);
        popup.complete(c.POPUP_RESULT.AFFIRMATIVE);
    });

    const thumb = (() => {
        try { return c.getThumbnailUrl('avatar', avatar); } catch { return null; }
    })();
    const root = h('div', { class: 'tb-root tb-shell tb-tr' },
        h('div', { class: 'tb-shell-header tb-drag-area', title: 'Drag to move' },
            h('h3', { class: 'tb-shell-title' }, icon('fa-toolbox'), `Tool Response: ${name}`)),
        h('div', { class: 'tb-tr-intro' },
            thumb ? h('img', { class: 'tb-tr-avatar', src: thumb, alt: '' }) : null,
            h('p', { class: 'tb-hint' }, `Whenever ${name} would reply in the chat, the tool below runs instead and posts as ${name}. Choose the tool and its settings as in the Toolbox, then save.`)),
        onRow,
        grid,
        detail,
        h('div', { class: 'tb-button-bar tb-actions' }, saveButton, removeButton),
        status,
    );
    renderGrid();
    if (toolId) select(toolId);

    const stop = onToolsChanged(() => {
        if (toolId && !getTool(toolId)) toolId = null;
        select(toolId);
    });
    const popup = createPopup(root, 'toolresponse', { okButton: 'Close', wide: true, allowVerticalScrolling: true });
    open = { avatar, popup };
    try {
        await popup.show();
    } finally {
        stop();
        if (open?.popup === popup) open = null;
    }
}

/**
 * The tool's settings for a Tool Response: the Toolbox panel's controls, on the draft.
 * @returns {HTMLElement[]}
 */
function renderForm(tool, st, { name, avatar }) {
    const c = ctx();
    const fid = (part) => `tb-tr-${tool.id}-${part}`;
    const save = () => { /* kept in the draft until Save */ };
    const nodes = [];

    nodes.push(h('div', { class: 'tb-detail-head' },
        h('h3', { class: 'tb-gen-title' }, icon(tool.icon), tool.name),
        tool.description ? h('p', { class: 'tb-hint tb-description' }, macros(tool.description)) : null,
        isChatCompletion() ? null : h('p', { class: 'tb-notice' }, 'Toolbox is designed for Chat Completion. With the current API the speaker setting has no effect.')));

    // Review (choice tools always let you pick).
    if (tool.output.kind === 'choices') {
        nodes.push(h('p', { class: 'tb-hint tb-tr-note' }, icon('fa-hand-pointer'), ` When it's ${name}'s turn, the options open in a pop-up and you pick the one ${name} does. The chat waits for you.`));
    } else {
        const rid = fid('review');
        nodes.push(h('div', { class: 'tb-run-options' },
            h('label', { class: 'checkbox_label tb-check tb-run-option', for: rid, title: resolve(tool.reviewHint) || 'Shows the result for you to check and edit before it is posted. The chat (and a group\'s next speaker) waits for you.' },
                h('input', { type: 'checkbox', id: rid, checked: !!st.review, onchange: (e) => { st.review = e.target.checked; } }),
                h('span', {}, tool.reviewLabel || 'Review before posting'))));
    }

    // Request, with the character picker for tools that have one.
    const requestInput = h('input', {
        type: 'text',
        id: fid('request'),
        class: 'text_pole',
        placeholder: macros(tool.request.placeholder),
        autocomplete: 'off',
        value: st.request ?? '',
        oninput: (e) => { st.request = e.target.value; if (pickerSelect) pickerSelect.value = matchActor(); },
        onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } },
    });
    let pickerSelect = null;
    const actors = (() => {
        // The character first, then everyone else in the open chat.
        const list = [{ key: `self:${avatar}`, name, kind: 'character' }];
        for (const a of getChatActors()) if (a.name !== name) list.push(a);
        return list;
    })();
    function matchActor() {
        const effective = String(st.request ?? '').trim().toLowerCase() || macros(tool.request.default ?? '').trim().toLowerCase();
        return actors.find((a) => a.name.toLowerCase() === effective)?.key ?? '';
    }
    if (tool.request.picker) {
        const personas = actors.filter((a) => a.kind === 'persona');
        const characters = actors.filter((a) => a.kind === 'character');
        pickerSelect = h('select', {
            id: fid('picker'),
            class: 'text_pole',
            value: matchActor(),
            onchange: (e) => {
                const actor = actors.find((a) => a.key === e.target.value);
                if (!actor) { requestInput.focus(); return; }
                st.request = actor.name;
                requestInput.value = actor.name;
            },
        },
        h('option', { value: '' }, 'Someone else (type a name below)'),
        h('optgroup', { label: 'Character' }, characters.map((a) => h('option', { value: a.key }, a.key.startsWith('self:') ? `${a.name} (this character)` : a.name))),
        personas.length ? h('optgroup', { label: 'Persona' }, personas.map((a) => h('option', { value: a.key }, a.name))) : null);
        nodes.push(h('div', { class: 'tb-field tb-picker' },
            h('label', { for: fid('picker') }, tool.request.picker.label || 'Character or persona'),
            pickerSelect,
            h('small', { class: 'tb-hint' }, `Fills in “${tool.request.label}”. The result is always posted as ${name}.`)));
    }
    nodes.push(h('div', { class: 'tb-field tb-request' },
        h('label', { for: fid('request') }, tool.request.label, tool.request.required ? h('span', { class: 'tb-required', 'aria-hidden': 'true' }, ' *') : null),
        requestInput,
        tool.request.hint ? h('small', { class: 'tb-hint' }, macros(tool.request.hint)) : null));

    // Options (with sections and show-if), speaker, poster, reasoning.
    const fieldFor = new Map();
    const sectionOpts = new Map();
    for (const opt of tool.options.filter((o) => o.section && o.persist !== false)) {
        if (!sectionOpts.has(opt.section)) sectionOpts.set(opt.section, []);
        sectionOpts.get(opt.section).push(opt);
    }
    const sectionEls = new Map();
    const applyShowIf = () => {
        for (const opt of tool.options) {
            if (typeof opt.showIf !== 'function') continue;
            const field = fieldFor.get(opt.id);
            if (field) field.hidden = !opt.showIf(st.values);
        }
        for (const [section, opts] of sectionOpts) sectionEls.get(section).hidden = opts.every((o) => fieldFor.get(o.id)?.hidden);
    };
    const build = (opt) => {
        const field = buildOption(opt, st, fid, () => { save(); applyShowIf(); });
        fieldFor.set(opt.id, field);
        return field;
    };
    for (const [section, opts] of sectionOpts) {
        sectionEls.set(section, h('details', { class: 'tb-section tb-option-section' },
            h('summary', {}, section),
            h('div', { class: 'tb-section-body tb-inline-fields' }, opts.map(build))));
    }
    const grid = h('div', { class: 'tb-inline-fields' },
        tool.options.filter((o) => o.type !== 'checkbox' && !o.section && o.persist !== false).map(build));
    if (tool.ui.speaker !== false) {
        const roleHint = h('small', { class: 'tb-hint tb-warning', hidden: st.role !== 'assistant' }, 'Some models treat a final Assistant message as the start of their own reply.');
        grid.append(h('div', { class: 'tb-field' },
            h('label', { for: fid('role') }, 'Prompt spoken by'),
            h('select', {
                id: fid('role'),
                class: 'text_pole',
                value: st.role,
                onchange: (e) => { st.role = e.target.value; roleHint.hidden = st.role !== 'assistant'; },
            },
            h('option', { value: 'system' }, 'System'),
            h('option', { value: 'user' }, `User (${c.name1})`),
            h('option', { value: 'assistant' }, `Assistant (${name})`)),
            roleHint));
    }
    // Post to chat as: always the character.
    grid.append(h('div', { class: 'tb-field', title: `A Tool Response always posts as ${name}.` },
        h('label', { for: fid('postas') }, 'Post to chat as'),
        h('select', { id: fid('postas'), class: 'text_pole', disabled: true }, h('option', {}, `${name} (locked)`))));
    {
        const rid = fid('reasoning');
        const globalLabel = () => `Default (${REASONING_MODES.find((m) => m.value === toolboxReasoning())?.label ?? 'Off where possible'})`;
        const continuesInput = h('input', {
            id: fid('continues'),
            type: 'number',
            class: 'text_pole',
            min: '0',
            step: '1',
            value: st.continues ?? '',
            placeholder: `Default (${toolboxContinues()})`,
            onchange: (e) => {
                const raw = String(e.target.value).trim();
                const n = Math.round(Number(raw));
                st.continues = raw === '' || !Number.isFinite(n) ? null : Math.max(0, n);
                e.target.value = st.continues ?? '';
            },
        });
        const continuesField = h('div', { class: 'tb-field tb-field--continues', title: 'Continue unfinished reasoning: how many times to ask the AI to carry on when it reasons but gives no answer. Empty uses Extensions → Toolbox.' },
            h('label', { for: fid('continues') }, 'Continues'), continuesInput);
        const sync = () => { continuesField.hidden = !toolReasons(st); };
        grid.append(h('div', { class: 'tb-field tb-field--reasoning', title: 'Whether the AI may reason ("think") before answering. Default uses Extensions → Toolbox → Reasoning.' },
            h('label', { for: rid }, 'Reasoning'),
            h('select', { id: rid, class: 'text_pole', value: st.reasoning ?? 'default', onchange: (e) => { st.reasoning = e.target.value; sync(); } },
                h('option', { value: 'default' }, globalLabel()),
                REASONING_MODES.map((m) => h('option', { value: m.value }, m.label)))), continuesField);
        sync();
    }
    nodes.push(grid);

    // Checkbox options and visibility.
    const checks = h('div', { class: 'tb-checks' },
        tool.options.filter((o) => o.type === 'checkbox' && !o.section && o.persist !== false).map(build));
    if (tool.ui.visibility !== false) {
        checks.append(h('label', { class: 'checkbox_label tb-check', for: fid('vis-ai') },
            h('input', { type: 'checkbox', id: fid('vis-ai'), checked: !!st.visibleAI, onchange: (e) => { st.visibleAI = e.target.checked; } }),
            h('span', {}, 'Visible to the AI'),
            h('small', { class: 'tb-hint' }, 'When off, the message is hidden from the AI (you can unhide it later with the eye icon).')));
    }
    nodes.push(checks, ...sectionEls.values());

    // Context: the chat's own, for this tool.
    if (hasContext(tool)) {
        nodes.push(h('div', { class: 'tb-notice tb-tr-context' },
            icon('fa-circle-info'), ` Context: ${tool.name} uses this chat's current context for ${tool.name} (in the Toolbox, ${tool.name} → its context section), whatever was ticked there when ${name}'s turn comes.`,
            h('button', { type: 'button', class: 'menu_button tb-btn', onclick: () => openToolbox(tool.id) }, icon('fa-toolbox'), `Open ${tool.name} in the Toolbox`)));
    }

    // Prompt and chat message format: the Tool Response's own copies.
    const badge = h('span', { class: 'tb-badge tb-custom-badge' }, 'Custom');
    const syncBadge = () => {
        badge.hidden = !((st.prompt !== null && st.prompt !== undefined && st.prompt !== tool.defaultPrompt)
            || (st.template !== null && st.template !== undefined && st.template !== tool.output.template));
    };
    syncBadge();
    const promptArea = h('textarea', {
        id: fid('prompt'), class: 'text_pole tb-prompt-area', rows: 9, spellcheck: false,
        value: st.prompt ?? tool.defaultPrompt,
        oninput: (e) => { st.prompt = e.target.value === tool.defaultPrompt ? null : e.target.value; syncBadge(); },
    });
    nodes.push(h('details', { class: 'tb-section' },
        h('summary', {}, 'Prompt ', badge),
        h('div', { class: 'tb-section-body' },
            h('label', { for: fid('prompt'), class: 'tb-sr-only' }, 'Prompt'),
            promptArea,
            h('div', { class: 'tb-subhead' }, 'Placeholders'),
            h('ul', { class: 'tb-legend' },
                h('li', {}, h('code', {}, '{{request}}'), ` — ${tool.request.label}`),
                tool.options.filter((o) => !o.noPlaceholder).map((o) => h('li', {}, h('code', {}, `{{${o.id}}}`), ` — ${resolve(o.label)}`)),
                tool.placeholderDocs.map((d) => h('li', {}, h('code', {}, `{{${d.id}}}`), ` — ${d.label}`)),
                h('li', {}, 'SillyTavern macros such as ', h('code', {}, '{{char}}'), ` (${name} on their turn) and `, h('code', {}, '{{user}}'), ' also work.')),
            h('div', { class: 'tb-button-bar' },
                h('button', { type: 'button', class: 'menu_button tb-btn', onclick: () => { st.prompt = null; promptArea.value = tool.defaultPrompt; syncBadge(); } }, icon('fa-rotate-left'), 'Reset prompt')))));
    if (tool.ui.template !== false) {
        const templateArea = h('textarea', {
            id: fid('template'), class: 'text_pole tb-prompt-area tb-template-area', rows: 4, spellcheck: false,
            value: st.template ?? tool.output.template,
            oninput: (e) => { st.template = e.target.value === tool.output.template ? null : e.target.value; syncBadge(); },
        });
        nodes.push(h('details', { class: 'tb-section' },
            h('summary', {}, 'Chat message format'),
            h('div', { class: 'tb-section-body' },
                h('label', { for: fid('template'), class: 'tb-sr-only' }, 'Chat message format'),
                templateArea,
                h('ul', { class: 'tb-legend' },
                    h('li', {}, h('code', {}, '{{output}}'), tool.output.kind === 'choices' ? ' — the option you pick' : ' — the AI\'s response'),
                    h('li', {}, h('code', {}, '{{request}}'), ` — ${tool.request.label}`)),
                h('div', { class: 'tb-button-bar' },
                    h('button', { type: 'button', class: 'menu_button tb-btn', onclick: () => { st.template = null; templateArea.value = tool.output.template; syncBadge(); } }, icon('fa-rotate-left'), 'Reset format')))));
    }
    applyShowIf();
    return nodes;
}

/* -------------------------------------------------------- character button -- */

/** The Tool Response button on every character (the framework's character actions). */
export function registerCharacterButton() {
    fw().entry.addCharacterAction({
        ext: EXT,
        id: 'toolbox-tool-response',
        icon: 'fa-toolbox',
        label: 'Tool Response',
        priority: 50,
        state: (avatar) => {
            const record = getToolResponse(avatar);
            const name = characterName(avatar);
            if (!record) return { title: `Tool Response: ${name} replies normally. Click to make them use a Toolbox tool instead.` };
            const tool = getTool(record.tool);
            const on = isToolResponseOn(avatar);
            const inChat = isInOpenChat(avatar);
            return {
                configured: true,
                on,
                title: `Tool Response: ${tool?.name ?? 'missing tool'}, ${on ? 'on' : 'off'}${inChat ? ' in this chat' : ''}. Click to change it or switch it ${on ? 'off' : 'on'}.`,
            };
        },
        onClick: (avatar) => openToolResponse(avatar),
    });
    return true;
}

/* --------------------------------------------------------------- command -- */

/** /toolresponse [state=on|off|toggle] [name] */
export function registerToolResponseCommand() {
    const { SlashCommandArgument, SlashCommandNamedArgument, ARGUMENT_TYPE } = ctx();
    if (!SlashCommandArgument) return;
    fw().entry.registerCommand(EXT, {
        name: 'toolresponse',
        helpString: 'Switches a character\'s Tool Response on or off in this chat (<code>state=on|off|toggle</code>, toggle by default), or opens its window if it has none yet. Name a character in a group chat; in a one-on-one chat it is the chat\'s character. Example: <code>/toolresponse state=off Mira</code>',
        namedArgumentList: SlashCommandNamedArgument ? [
            SlashCommandNamedArgument.fromProps({ name: 'state', description: 'on, off or toggle', typeList: [ARGUMENT_TYPE.STRING], defaultValue: 'toggle', enumList: ['on', 'off', 'toggle'] }),
        ] : [],
        unnamedArgumentList: [
            SlashCommandArgument.fromProps({ description: 'character name', typeList: [ARGUMENT_TYPE.STRING], isRequired: false }),
        ],
        callback: async (args, value) => {
            const avatar = findCharacter(String(value ?? '').trim());
            if (!avatar) {
                toast.warning(String(value ?? '').trim() ? `No character called "${value}" in this chat.` : 'Name a character in this chat.', TITLE);
                return '';
            }
            if (!getToolResponse(avatar)) {
                await openToolResponse(avatar);
                return '';
            }
            const name = characterName(avatar);
            const wanted = String(args?.state ?? 'toggle').toLowerCase();
            const on = wanted === 'on' ? true : wanted === 'off' ? false : !isToolResponseOn(avatar);
            setToolResponseOn(avatar, on);
            toast.info(on ? `${name}'s Tool Response is on in this chat.` : `${name}'s Tool Response is off in this chat.`, TITLE);
            return '';
        },
    });
}

/** A character in the open chat, by name (default: a one-on-one chat's character). */
function findCharacter(nameText) {
    const c = ctx();
    const members = c.groupId
        ? (c.groups?.find((g) => String(g.id) === String(c.groupId))?.members ?? [])
        : (c.characterId !== undefined ? [c.characters?.[c.characterId]?.avatar].filter(Boolean) : []);
    if (!nameText) return members.length === 1 ? members[0] : null;
    const lower = nameText.toLowerCase();
    return members.find((a) => characterName(a).toLowerCase() === lower) ?? null;
}

/* ---------------------------------------------------------------- drawer -- */

/**
 * The Tool Responses section of the Toolbox drawer: the characters who have one (with this
 * chat's switch), and a way to set one up for anyone in the open chat.
 */
export function toolResponseSection() {
    const list = h('div', { class: 'tb-tr-list' });
    const picker = h('select', { id: 'tb_set_tr_new', class: 'text_pole' });
    const render = () => {
        const avatars = toolResponseAvatars().sort((a, b) => characterName(a).localeCompare(characterName(b)));
        list.replaceChildren(...avatars.map((avatar) => {
            const record = getToolResponse(avatar);
            const tool = getTool(record.tool);
            const inChat = isInOpenChat(avatar);
            const id = `tb_set_tr_${avatar.replace(/[^a-z0-9_-]/gi, '_')}`;
            return h('div', { class: 'tb-tr-row' },
                h('label', { class: 'checkbox_label tb-check', for: id, title: inChat ? 'On in this chat' : 'Not in the open chat' },
                    h('input', { type: 'checkbox', id, checked: isToolResponseOn(avatar), disabled: !inChat, onchange: (e) => setToolResponseOn(avatar, e.target.checked) }),
                    h('span', { class: 'tb-tr-name' }, characterName(avatar)),
                    h('small', { class: 'tb-hint' }, tool ? `${tool.name}${inChat ? '' : ' (not in this chat)'}` : 'missing tool')),
                h('button', { type: 'button', class: 'menu_button tb-btn tb-btn--icon', title: `Change ${characterName(avatar)}'s Tool Response`, 'aria-label': `Change ${characterName(avatar)}'s Tool Response`, onclick: () => openToolResponse(avatar) }, icon('fa-pen')));
        }));
        if (!avatars.length) list.append(h('small', { class: 'tb-hint' }, 'No character has a Tool Response yet.'));
        // Set one up for someone in the open chat.
        const c = ctx();
        const members = c.groupId
            ? (c.groups?.find((g) => String(g.id) === String(c.groupId))?.members ?? [])
            : (c.characterId !== undefined ? [c.characters?.[c.characterId]?.avatar].filter(Boolean) : []);
        picker.replaceChildren(h('option', { value: '' }, members.length ? 'Set one up for…' : 'Open a chat to set one up'),
            ...members.filter((a) => c.characters?.some((ch) => ch.avatar === a)).map((a) => h('option', { value: a }, characterName(a))));
        picker.disabled = !members.length;
    };
    picker.addEventListener('change', () => {
        const avatar = picker.value;
        picker.value = '';
        if (avatar) openToolResponse(avatar);
    });
    render();
    onToolResponsesChanged(render);
    onToolsChanged(render);
    const { eventSource, eventTypes } = ctx();
    for (const name of ['CHAT_CHANGED', 'GROUP_UPDATED', 'CHARACTER_DELETED']) {
        if (eventTypes?.[name]) eventSource.on(eventTypes[name], () => setTimeout(render, 0));
    }
    return h('div', { class: 'tb-tr-section' },
        h('p', { class: 'tb-hint' }, 'A character with a Tool Response uses a Toolbox tool instead of replying, whenever they would reply. Set it up from the toolbox button on a character (group member lists, the character pop-up, the character editor), or here. The tick switches it on or off in this chat.'),
        list,
        h('div', { class: 'tb-field' }, h('label', { for: 'tb_set_tr_new', class: 'tb-sr-only' }, 'Set up a Tool Response for'), picker));
}
