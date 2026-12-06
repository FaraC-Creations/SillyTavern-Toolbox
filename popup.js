/**
 * The Toolbox pop-up: a grid of large tool buttons that expands into the
 * selected tool's request line, options, prompt editor and results.
 *
 * Generation state lives at module level, so a run keeps going (and posts its
 * result) even if the pop-up is closed part-way through.
 */

import { launchTool, interfaceFor } from './quick.js';
import { h, icon, copyText } from './dom.js';
import { getTools, getTool, onToolsChanged } from './registry.js';
import {
    getSettings, saveSettings, getToolState, getPrompt, getTemplate, isCustomized,
    isToolEnabled, sanitizeValue, getChoices, resolve,
} from './settings.js';
import {
    runTool, stopRun, resolveRequest, formatOutput, postToChat, parseChoices,
    triggerReply, macros, isChatCompletion, assertReady,
    getChatActors, getPostAsChoices, displayPostAs, isStreaming, streamToChat, onActivity, lastReasoning,
} from './generate.js';
import { REASONING_MODES, toolboxReasoning, toolReasons, toolboxContinues } from './reasoning.js';
import { createPopup } from './windowing.js';
import { openCustomToolEditor, confirmDelete } from './customtools.js';
import { EXT, fw, toast, reasoningBox, continueText, answerNowButton } from './fw.js';

const ctx = () => SillyTavern.getContext();

/** @type {{ busy: boolean, toolId: string|null, stopped: boolean, results: Record<string, any> }} */
const run = { busy: false, toolId: null, stopped: false, results: {} };

let popup = null;
/** @type {null | { root: HTMLElement, grid: HTMLElement, detail: HTMLElement, toolId: string|null, refs: Record<string, any> }} */
let ui = null;

/* ------------------------------------------------------------------ scale -- */

/** Smaller / larger buttons for the Toolbox's header: the framework's, setting the Toolbox's own size. */
function buildScaleControl() {
    return fw().dialogs.scaleControls(EXT);
}

/* ------------------------------------------------------------------ shell -- */

export function isOpen() {
    return !!popup;
}

/** Whether a Toolbox tool is generating right now (one at a time). */
export function isToolboxBusy() {
    return run.busy;
}

/**
 * Opens the Toolbox, optionally with a tool already selected.
 * @param {string} [toolId]
 * @param {{ request?: string }} [opts] Text for the tool's request line.
 */
export async function openToolbox(toolId, { request } = {}) {
    const typed = String(request ?? '').trim();
    if (toolId && typed) {
        const tool = getTool(toolId);
        if (tool) {
            getToolState(tool).request = typed;
            saveSettings();
        }
    }
    if (popup) {
        if (toolId) selectTool(toolId);
        return;
    }
    ui = { toolId: null, refs: {} };
    ui.root = buildShell();

    popup = createPopup(ui.root, 'main', {
        okButton: 'Close',
        wide: true,
        allowVerticalScrolling: true,
        onClose: () => { popup = null; ui = null; run.results = {}; },
    });

    const stopListening = onToolsChanged(() => {
        if (!ui) return;
        if (ui.toolId && !getTool(ui.toolId)) selectTool(null);
        else if (ui.toolId) selectTool(ui.toolId); // e.g. an edited custom tool: show its new controls
        else renderGrid();
    });
    if (toolId) selectTool(toolId);

    try {
        await popup.show();
    } finally {
        stopListening();
        popup = null;
        ui = null;
        run.results = {}; // the next time the Toolbox opens, it starts clean
    }
}

/** Closes the pop-up if it is open. */
export function closeToolbox() {
    if (!popup) return;
    try {
        popup.complete(ctx().POPUP_RESULT.AFFIRMATIVE);
    } catch (err) {
        console.warn('[Toolbox] could not close the pop-up', err);
    }
}

function buildShell() {
    const root = h('div', { class: 'tb-root tb-shell' });
    root.style.setProperty('--tb-scale', String(getSettings().scale));

    const header = h('div', { class: 'tb-shell-header tb-drag-area', title: 'Drag to move' },
        h('h3', { class: 'tb-shell-title' }, icon('fa-toolbox'), 'Toolbox'),
        buildScaleControl(),
    );
    ui.grid = h('div', { class: 'tb-tool-grid', role: 'group', 'aria-label': 'Tools' });
    ui.detail = h('section', { class: 'tb-detail', hidden: true });
    root.append(header, ui.grid, ui.detail);
    ui.root = root;
    renderGrid();
    return root;
}

function renderGrid() {
    if (!ui) return;
    const tools = getTools().filter((t) => isToolEnabled(t.id));
    const mode = interfaceFor('button');
    const onTile = (tool) => {
        if (mode === 'full') return selectTool(ui.toolId === tool.id ? null : tool.id);
        closeToolbox();
        return launchTool(tool.id, 'button');
    };
    ui.grid.replaceChildren(...tools.map((tool) => {
        const tile = h('button', {
            type: 'button',
            class: 'menu_button tb-btn tb-btn--tool',
            'aria-pressed': String(ui.toolId === tool.id),
            dataset: { tool: tool.id },
            title: tool.summary || tool.name,
            onclick: () => onTile(tool),
        },
        icon(tool.icon),
        h('span', { class: 'tb-tool-name' }, tool.name),
        tool.summary ? h('span', { class: 'tb-tool-summary' }, tool.summary) : null);
        if (mode === 'full') return tile;
        // Big buttons start the tool; the small button opens its full panel here.
        return h('div', { class: 'tb-tool-cell' }, tile, h('button', {
            type: 'button',
            class: 'tb-tool-settings',
            title: `All settings for ${tool.name}`,
            'aria-label': `All settings for ${tool.name}`,
            'aria-pressed': String(ui.toolId === tool.id),
            dataset: { settingsFor: tool.id },
            onclick: (e) => { e.stopPropagation(); selectTool(ui.toolId === tool.id ? null : tool.id); },
        }, icon('fa-sliders')));
    }));
    if (!tools.length) {
        ui.grid.append(h('p', { class: 'tb-empty' }, 'All tools are turned off. Turn them on in Extensions → Toolbox.'));
    }
    // Only in the full Toolbox: create a custom tool.
    ui.grid.append(h('button', {
        type: 'button',
        class: 'menu_button tb-btn tb-btn--tool tb-btn--add',
        title: 'Create your own tool',
        onclick: async () => {
            const id = await openCustomToolEditor();
            if (id && ui) selectTool(id);
        },
    }, icon('fa-plus'), h('span', { class: 'tb-tool-name' }, 'Custom tool'), h('span', { class: 'tb-tool-summary' }, 'Make your own')));
    ui.root.classList.toggle('tb-has-tool', !!ui.toolId);
}

/** Selects a tool (or clears the selection with null). */
function selectTool(id) {
    if (!ui) return;
    const tool = id ? getTool(id) : null;
    ui.toolId = tool && isToolEnabled(tool.id) ? tool.id : null;
    renderGrid();
    if (!ui.toolId) {
        ui.detail.hidden = true;
        ui.detail.replaceChildren();
        ui.refs = {};
        return;
    }
    renderDetail(tool);
    ui.detail.hidden = false;
    if (!ctx().isMobile?.()) ui.refs.request?.focus({ preventScroll: true });
    ui.detail.scrollIntoView?.({ block: 'nearest' });
}

const isShowing = (toolId) => !!ui && ui.toolId === toolId && !!ui.refs.results;

/* ----------------------------------------------------------------- detail -- */

function renderDetail(tool) {
    const c = ctx();
    const s = getSettings();
    const state = getToolState(tool);
    const refs = ui.refs = {};
    const fid = (part) => `tb-${tool.id}-${part}`;
    const save = () => saveSettings();
    const updateBadge = () => { refs.badge.hidden = !isCustomized(tool); };

    refs.badge = h('span', { class: 'tb-badge tb-custom-badge', hidden: !isCustomized(tool), title: 'The prompt or output format has been edited' }, 'Custom');

    const customActions = tool.custom ? h('div', { class: 'tb-custom-actions' },
        h('button', {
            type: 'button', class: 'menu_button tb-btn', title: 'Change this tool\'s name, icon, prompt and controls',
            onclick: async () => {
                const id = await openCustomToolEditor(tool.id);
                if (id && ui) selectTool(id);
            },
        }, icon('fa-pen'), 'Edit tool'),
        h('button', {
            type: 'button', class: 'menu_button tb-btn tb-btn--danger',
            onclick: async () => { if (await confirmDelete(tool.id) && ui) selectTool(null); },
        }, icon('fa-trash-can'), 'Delete tool'),
    ) : null;
    const header = h('div', { class: 'tb-detail-head' },
        h('div', { class: 'tb-detail-title-row' },
            h('h3', { class: 'tb-gen-title' }, icon(tool.icon), tool.name, refs.badge),
            customActions),
        tool.description ? h('p', { class: 'tb-hint tb-description' }, macros(tool.description)) : null,
        isChatCompletion() ? null : h('p', { class: 'tb-notice' }, 'Toolbox is designed for Chat Completion. With the current API the speaker setting has no effect.'),
    );

    // Per-tool run options, at the top.
    // Small, on one line; the explanation is a tooltip.
    const runOption = (key, label, hint) => {
        const id = fid(`run-${key}`);
        return h('label', { class: 'checkbox_label tb-check tb-run-option', for: id, title: hint || '' },
            h('input', { type: 'checkbox', id, checked: !!state[key], onchange: (e) => { state[key] = e.target.checked; save(); refs.workspace?.refresh?.(); } }),
            h('span', {}, label));
    };
    const runOptions = h('div', { class: 'tb-run-options', role: 'group', 'aria-label': 'How this tool runs' },
        // Choice tools (CYOA) always show their options for you to pick from: no Review switch.
        tool.output.kind === 'choices' ? null : runOption('review', tool.reviewLabel || 'Review before posting', resolve(tool.reviewHint) || 'Shows the result for you to check and edit before it is used.'),
        runOption('closeEarly', 'Close immediately', 'Closes the Toolbox as soon as the request is sent. The result goes to the chat, or opens in a pop-up for review.'),
    );

    // Request line
    refs.request = h('input', {
        type: 'text',
        id: fid('request'),
        class: 'text_pole',
        placeholder: macros(tool.request.placeholder),
        autocomplete: 'off',
        enterkeyhint: 'go',
        'aria-describedby': tool.request.hint ? fid('request-hint') : null,
        'aria-required': tool.request.required ? 'true' : null,
        value: state.request,
        oninput: (e) => {
            state.request = e.target.value;
            if (refs.picker) refs.picker.value = matchActor();
            save();
        },
        onkeydown: (e) => {
            // Keep Enter from reaching the pop-up (which would close it) and run the tool instead.
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                onGenerate(tool);
            }
        },
    });
    // Optional character/persona picker above the request line.
    const picker = tool.request.picker;
    const actors = picker ? getChatActors() : [];
    function matchActor() {
        const effective = (state.request.trim() || macros(tool.request.default ?? '')).trim().toLowerCase();
        return actors.find((a) => a.name.toLowerCase() === effective)?.key ?? '';
    }
    let pickerField = null;
    if (picker && actors.length) {
        const personas = actors.filter((a) => a.kind === 'persona');
        const characters = actors.filter((a) => a.kind === 'character');
        refs.picker = h('select', {
            id: fid('picker'),
            class: 'text_pole',
            'aria-describedby': fid('picker-hint'),
            value: matchActor(),
            onchange: (e) => {
                const actor = actors.find((a) => a.key === e.target.value);
                if (!actor) {
                    refs.request.focus();
                    return;
                }
                state.request = actor.name;
                refs.request.value = actor.name;
                if (picker.syncPostAs) {
                    state.postAs = actor.postAs;
                    if (refs.postAs) refs.postAs.value = displayPostAs(actor.postAs);
                }
                save();
            },
        },
        h('option', { value: '' }, 'Someone else (type a name below)'),
        personas.length ? h('optgroup', { label: 'Persona' }, personas.map((a) => h('option', { value: a.key }, a.name))) : null,
        characters.length ? h('optgroup', { label: characters.length > 1 ? 'Characters' : 'Character' }, characters.map((a) => h('option', { value: a.key }, a.name))) : null,
        );
        pickerField = h('div', { class: 'tb-field tb-picker' },
            h('label', { for: fid('picker') }, picker.label || 'Character or persona'),
            refs.picker,
            h('small', { class: 'tb-hint', id: fid('picker-hint') }, picker.syncPostAs
                ? `Fills in “${tool.request.label}” and “Post to chat as”.`
                : `Fills in “${tool.request.label}”.`),
        );
    }

    const requestField = h('div', { class: 'tb-field tb-request' },
        h('label', { for: fid('request') }, tool.request.label, tool.request.required ? h('span', { class: 'tb-required', 'aria-hidden': 'true' }, ' *') : null),
        refs.request,
        tool.request.hint ? h('small', { class: 'tb-hint', id: fid('request-hint') }, macros(tool.request.hint)) : null,
    );

    // Tool options, speaker and poster
    const roleHint = h('small', { class: 'tb-hint tb-warning', hidden: state.role !== 'assistant' },
        'Some models treat a final Assistant message as the start of their own reply.');
    const speaker = h('div', { class: 'tb-field' },
        h('label', { for: fid('role') }, 'Prompt spoken by'),
        h('select', {
            id: fid('role'),
            class: 'text_pole',
            value: state.role,
            onchange: (e) => { state.role = e.target.value; roleHint.hidden = state.role !== 'assistant'; save(); },
        },
        h('option', { value: 'system' }, 'System'),
        h('option', { value: 'user' }, `User (${c.name1})`),
        h('option', { value: 'assistant' }, `Assistant (${c.name2})`),
        ),
        roleHint,
    );

    refs.postAs = h('select', {
        id: fid('postas'),
        class: 'text_pole',
        value: displayPostAs(state.postAs),
        onchange: (e) => { state.postAs = e.target.value; save(); },
    }, getPostAsChoices().map((choice) => h('option', { value: choice.value }, choice.label)));
    const postAs = h('div', { class: 'tb-field' },
        h('label', { for: fid('postas') }, 'Post to chat as'),
        refs.postAs,
    );

    // Tool options. Options with showIf(values) are shown or hidden as other values change.
    const fieldFor = new Map();
    const applyShowIf = () => {
        for (const opt of tool.options) {
            if (typeof opt.showIf !== 'function') continue;
            const field = fieldFor.get(opt.id);
            if (field) field.hidden = !opt.showIf(state.values);
        }
        // A section with nothing to show is hidden too.
        for (const [section, opts] of sectionOpts) {
            sectionEls.get(section).hidden = opts.every((o) => fieldFor.get(o.id)?.hidden);
        }
    };
    const build = (opt) => {
        const field = buildOption(opt, state, fid, () => { save(); applyShowIf(); refs.workspace?.refresh?.(); });
        fieldFor.set(opt.id, field);
        return field;
    };
    // Options with a section go in a collapsed section of their own (e.g. Picture's Image settings).
    const sectionOpts = new Map();
    for (const opt of tool.options.filter((o) => o.section)) {
        if (!sectionOpts.has(opt.section)) sectionOpts.set(opt.section, []);
        sectionOpts.get(opt.section).push(opt);
    }
    const sectionEls = new Map();
    for (const [section, opts] of sectionOpts) {
        sectionEls.set(section, h('details', { class: 'tb-section tb-option-section' },
            h('summary', {}, section),
            h('div', { class: 'tb-section-body tb-inline-fields' }, opts.map(build))));
    }
    const optionGrid = h('div', { class: 'tb-inline-fields' },
        tool.options.filter((o) => o.type !== 'checkbox' && !o.section).map(build),
        tool.ui.speaker ? speaker : null,
        tool.ui.postAs ? postAs : null,
    );
    // Reasoning for this tool: the Extensions setting, or a choice of its own.
    {
        const rid = fid('reasoning');
        const globalLabel = () => `Default (${REASONING_MODES.find((m) => m.value === toolboxReasoning())?.label ?? 'Off where possible'})`;
        // The Extensions setting can change while the panel is open: name it afresh when the list opens.
        const relabel = (e) => { e.currentTarget.options[0].textContent = globalLabel(); };
        optionGrid.append(h('div', { class: 'tb-field tb-field--reasoning', title: 'Whether the AI may reason ("think") before answering for this tool. Default uses Extensions → Toolbox → Reasoning.' },
            h('label', { for: rid }, 'Reasoning'),
            h('select', {
                id: rid,
                class: 'text_pole',
                value: state.reasoning,
                onchange: (e) => { state.reasoning = e.target.value; save(); syncContinues(); },
                onfocus: relabel,
                onpointerdown: relabel,
            },
            h('option', { value: 'default' }, globalLabel()),
            REASONING_MODES.map((m) => h('option', { value: m.value }, m.label)))));
        // Continue unfinished reasoning for this tool: empty = the Toolbox's setting. Only shown
        // while this tool reasons (its own choice, or the Toolbox's, isn't Off).
        const cid = fid('continues');
        const continuesInput = h('input', {
            id: cid,
            type: 'number',
            class: 'text_pole',
            min: '0',
            step: '1',
            value: state.continues ?? '',
            onchange: (e) => {
                const raw = String(e.target.value).trim();
                const n = Math.round(Number(raw));
                state.continues = raw === '' || !Number.isFinite(n) ? null : Math.max(0, n);
                e.target.value = state.continues ?? '';
                save();
            },
            onfocus: (e) => { e.target.placeholder = `Default (${toolboxContinues()})`; },
        });
        continuesInput.placeholder = `Default (${toolboxContinues()})`;
        const continuesField = h('div', { class: 'tb-field tb-field--continues', title: 'Continue unfinished reasoning for this tool: how many times to ask the AI to carry on when it reasons but gives no answer. Empty uses Extensions → Toolbox → Continue unfinished reasoning.' },
            h('label', { for: cid }, 'Continues'),
            continuesInput);
        const syncContinues = () => { continuesField.hidden = !toolReasons(state); };
        syncContinues();
        optionGrid.append(continuesField);
    }
    // Checkbox options, grouped under an optional heading (opt.group).
    const checkGroups = new Map();
    for (const opt of tool.options.filter((o) => o.type === 'checkbox' && !o.section)) {
        const key = opt.group ?? '';
        if (!checkGroups.has(key)) checkGroups.set(key, []);
        checkGroups.get(key).push(opt);
    }
    const optionChecks = [...checkGroups].map(([group, opts]) => h('div', {
        class: `tb-check-group${group ? ' tb-check-group--titled' : ''}`,
        role: 'group',
        'aria-label': group || 'Options',
    }, group ? h('div', { class: 'tb-subhead' }, group) : null, opts.map(build)));

    // Visibility
    const checks = h('div', { class: 'tb-checks' }, optionChecks);
    let aiBox;
    const showVisibility = tool.ui.visibility !== false;
    if (showVisibility && tool.output.kind === 'post') {
        const onlyHere = h('small', { class: 'tb-hint' }, 'The result is only shown here, not posted to the chat.');
        onlyHere.hidden = state.visibleUser;
        const userBox = h('input', {
            type: 'checkbox',
            id: fid('vis-user'),
            checked: state.visibleUser,
            onchange: (e) => {
                state.visibleUser = e.target.checked;
                aiBox.disabled = !state.visibleUser;
                onlyHere.hidden = state.visibleUser;
                save();
            },
        });
        checks.append(h('label', { class: 'checkbox_label tb-check', for: fid('vis-user') }, userBox, h('span', {}, 'Visible to you (post in the chat)'), onlyHere));
    }
    aiBox = h('input', {
        type: 'checkbox',
        id: fid('vis-ai'),
        checked: state.visibleAI,
        disabled: tool.output.kind === 'post' && !state.visibleUser,
        onchange: (e) => { state.visibleAI = e.target.checked; save(); },
    });
    if (showVisibility) {
        checks.append(h('label', { class: 'checkbox_label tb-check', for: fid('vis-ai') }, aiBox,
            h('span', {}, 'Visible to the AI'),
            h('small', { class: 'tb-hint' }, 'When off, the message is hidden from the AI (you can unhide it later with the eye icon).'),
        ));
    }
    if (tool.output.kind === 'choices') {
        checks.append(h('label', { class: 'checkbox_label tb-check', for: fid('autoreply') },
            h('input', { type: 'checkbox', id: fid('autoreply'), checked: state.autoReply, onchange: (e) => { state.autoReply = e.target.checked; save(); } }),
            h('span', {}, 'Ask the AI to reply after posting'),
        ));
    }

    // Actions, status, results
    refs.generate = h('button', { type: 'button', class: 'menu_button tb-btn tb-btn--primary', onclick: () => onGenerate(tool) }, icon('fa-wand-magic-sparkles'), 'Generate');
    refs.stop = h('button', { type: 'button', class: 'menu_button tb-btn tb-btn--danger', hidden: true, onclick: onStop }, icon('fa-stop'), 'Stop');
    // Answer now: only while the tool's AI is thinking (see withBusy).
    refs.answerNow = answerNowButton({ className: 'tb-btn' });
    refs.status = h('div', { class: 'tb-status', role: 'status', 'aria-live': 'polite' });
    // "Thinking… (N words)" while the model reasons (see withBusy).
    refs.activity = h('div', { class: 'tb-status tb-activity', 'data-type': 'busy', hidden: true });
    refs.results = h('div', { class: 'tb-results' });
    // The model's reasoning for the result: hidden until there is some, collapsed (framework box).
    refs.reasoning = reasoningBox();
    const actions = h('div', { class: 'tb-button-bar tb-actions' }, refs.generate, refs.stop, refs.answerNow.el);
    // A tool's own work area under the Generate button (Picture: prompt, picture, Post).
    if (typeof tool.renderWorkspace === 'function') {
        refs.workspace = tool.renderWorkspace({
            state,
            actions,
            fid,
            generate: () => onGenerate(tool),
            api: () => makeApi(tool, state, resolveRequest(tool, state.request), 'panel'),
        }) ?? null;
    }

    // Prompt editor
    const promptArea = h('textarea', {
        id: fid('prompt'),
        class: 'text_pole tb-prompt-area',
        rows: 9,
        spellcheck: false,
        value: getPrompt(tool),
        oninput: (e) => {
            state.prompt = e.target.value === tool.defaultPrompt ? null : e.target.value;
            updateBadge();
            save();
        },
    });
    const promptLegend = h('ul', { class: 'tb-legend' },
        h('li', {}, h('code', {}, '{{request}}'), ` — ${tool.request.label}`),
        tool.options.filter((o) => !o.noPlaceholder).map((o) => h('li', {}, h('code', {}, `{{${o.id}}}`), ` — ${resolve(o.label)}`)),
        tool.placeholderDocs.map((d) => h('li', {}, h('code', {}, `{{${d.id}}}`), ` — ${d.label}`)),
        h('li', {}, 'SillyTavern macros such as ', h('code', {}, '{{char}}'), ' and ', h('code', {}, '{{user}}'), ' also work.'),
    );
    const promptSection = h('details', {
        class: 'tb-section',
        open: !!s.promptOpen,
        ontoggle: (e) => { getSettings().promptOpen = e.target.open; save(); },
    },
    h('summary', {}, 'Prompt'),
    h('div', { class: 'tb-section-body' },
        h('label', { for: fid('prompt'), class: 'tb-sr-only' }, 'Prompt'),
        promptArea,
        h('div', { class: 'tb-subhead' }, 'Placeholders'),
        promptLegend,
        h('div', { class: 'tb-button-bar' },
            h('button', {
                type: 'button',
                class: 'menu_button tb-btn',
                onclick: () => { state.prompt = null; promptArea.value = tool.defaultPrompt; updateBadge(); save(); },
            }, icon('fa-rotate-left'), 'Reset prompt'),
        ),
    ),
    );

    // Output format editor
    const templateArea = h('textarea', {
        id: fid('template'),
        class: 'text_pole tb-prompt-area tb-template-area',
        rows: 4,
        spellcheck: false,
        value: getTemplate(tool),
        oninput: (e) => {
            state.template = e.target.value === tool.output.template ? null : e.target.value;
            updateBadge();
            save();
        },
    });
    const templateSection = h('details', { class: 'tb-section' },
        h('summary', {}, 'Chat message format'),
        h('div', { class: 'tb-section-body' },
            h('label', { for: fid('template'), class: 'tb-sr-only' }, 'Chat message format'),
            templateArea,
            h('ul', { class: 'tb-legend' },
                h('li', {}, h('code', {}, '{{output}}'), tool.output.kind === 'choices' ? ' — the option you pick' : ' — the AI\'s response'),
                h('li', {}, h('code', {}, '{{request}}'), ` — ${tool.request.label}`),
            ),
            h('div', { class: 'tb-button-bar' },
                h('button', {
                    type: 'button',
                    class: 'menu_button tb-btn',
                    onclick: () => { state.template = null; templateArea.value = tool.output.template; updateBadge(); save(); },
                }, icon('fa-rotate-left'), 'Reset format'),
            ),
        ),
    );

    ui.detail.replaceChildren(...[
        header,
        runOptions,
        pickerField,
        requestField,
        optionGrid,
        checks,
        ...sectionEls.values(),
        typeof tool.renderExtra === 'function' ? tool.renderExtra({ state, save, fid }) : null,
        actions,
        refs.status,
        refs.activity,
        refs.workspace?.element ?? null,
        refs.reasoning.el,
        refs.results,
        promptSection,
        tool.ui.template === false ? null : templateSection,
    ].filter(Boolean)); // DOM would render null as the text "null"
    applyShowIf();

    renderResults(tool);
    if (!(run.busy && run.toolId === tool.id)) refs.reasoning.set(run.results[tool.id]?.reasoning ?? '');
    syncBusy();
    if (run.busy && run.toolId === tool.id && !workspaceShowsProgress(tool.id)) setStatus('Generating…', 'busy', tool.id);
    else if (run.results[tool.id]?.status) setStatus(run.results[tool.id].status, 'ok', tool.id);
}

export function buildOption(opt, state, fid, save) {
    const id = fid(`opt-${opt.id}`);
    const hintText = resolve(opt.hint);
    const hint = hintText ? h('small', { class: 'tb-hint' }, macros(hintText)) : null;
    const label = macros(resolve(opt.label) ?? opt.id);

    if (opt.type === 'checkbox') {
        return h('label', { class: 'checkbox_label tb-check', for: id },
            h('input', { type: 'checkbox', id, checked: !!state.values[opt.id], onchange: (e) => { state.values[opt.id] = e.target.checked; save(); } }),
            h('span', {}, label),
            hint,
        );
    }

    let control;
    if (opt.type === 'select') {
        control = h('select', {
            id,
            class: 'text_pole',
            value: state.values[opt.id],
            onchange: (e) => { state.values[opt.id] = e.target.value; save(); },
        }, getChoices(opt).map((choice) => h('option', { value: choice.value, disabled: !!choice.disabled }, choice.label ?? choice.value)));
    } else if (opt.type === 'number') {
        control = h('input', {
            type: 'number',
            id,
            class: 'text_pole',
            inputmode: 'numeric',
            min: opt.min,
            max: opt.max,
            step: opt.step ?? 1,
            placeholder: opt.placeholder ?? '',
            value: state.values[opt.id],
            onchange: (e) => {
                const v = sanitizeValue(opt, e.target.value);
                state.values[opt.id] = v;
                e.target.value = String(v);
                save();
            },
        });
    } else {
        control = h('input', {
            type: 'text',
            id,
            class: 'text_pole',
            placeholder: macros(opt.placeholder ?? ''),
            value: state.values[opt.id],
            oninput: (e) => { state.values[opt.id] = e.target.value; save(); },
            onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } },
        });
    }
    return h('div', { class: 'tb-field' }, h('label', { for: id }, label), control, hint);
}

/* ----------------------------------------------------------------- status -- */

function setStatus(text, type = 'info', toolId = ui?.toolId) {
    if (run.results[toolId] && type === 'ok') run.results[toolId].status = text;
    if (!isShowing(toolId)) return;
    const el = ui.refs.status;
    el.dataset.type = type;
    const iconName = { busy: 'fa-spinner fa-spin', error: 'fa-triangle-exclamation', warn: 'fa-circle-exclamation', ok: 'fa-check' }[type];
    el.replaceChildren(...(text ? [iconName ? icon(iconName) : null, text].filter(Boolean) : []));
}

function syncBusy() {
    if (!ui?.refs?.generate) return;
    ui.refs.generate.disabled = run.busy;
    ui.refs.stop.hidden = !(run.busy && run.toolId === ui.toolId);
    if (!run.busy) ui.refs.answerNow?.hide();
    ui.root.querySelectorAll('.tb-result-action').forEach((b) => { b.disabled = run.busy; });
}

/* ------------------------------------------------------------- generation -- */

/** True when a tool's result goes straight to the chat with no pop-up (no review). */
function postsDirectly(tool, state) {
    if (tool.output.kind === 'post') return !state.review && state.visibleUser;
    if (tool.postsDirectly !== undefined) return !!resolve(tool.postsDirectly, state.values, state);
    return !state.review;
}

/** Status text for reasoning activity, or '' once the answer is being written. */
export function activityText(a) {
    if (a?.phase === 'thinking') return `Thinking… (${a.words} ${a.words === 1 ? 'word' : 'words'} of reasoning)`;
    if (a?.phase === 'waiting') return `No response for ${a.seconds} s…`;
    if (a?.phase === 'continue') return continueText(a);
    if (a?.phase === 'retry') {
        if (a.reason === 'stall') return 'The AI stopped responding; sending the request again…';
        if (a.reason === 'cutoff') return 'Little room was left after reasoning; asking for the answer without it…';
        return 'No answer after reasoning; asking again without it…';
    }
    return '';
}

/**
 * Whether the tool's work area (Picture's workbench) is showing and shows its own progress, one
 * stage at a time: then the Toolbox's own busy line and reasoning line stay out of the way.
 */
function workspaceShowsProgress(toolId) {
    return isShowing(toolId) && !!ui?.refs?.workspace?.active?.();
}

/** Runs fn with the shared busy flag set (one generation at a time). */
async function withBusy(tool, fn) {
    if (run.busy) throw Object.assign(new Error('Another Toolbox tool is still generating.'), { name: 'BusyError' });
    run.busy = true;
    run.toolId = tool.id;
    run.stopped = false;
    syncBusy();
    const stopListening = onActivity((a) => {
        if (!isShowing(tool.id) || workspaceShowsProgress(tool.id)) return;
        ui.refs.reasoning?.track(a);
        ui.refs.answerNow?.track(a);
        const text = activityText(a);
        ui.refs.activity.hidden = !text;
        ui.refs.activity.replaceChildren(...(text ? [icon('fa-spinner fa-spin'), text] : []));
    });
    try {
        return await fn();
    } finally {
        stopListening();
        if (isShowing(tool.id)) ui.refs.activity.hidden = true;
        run.busy = false;
        run.toolId = null;
        syncBusy();
    }
}

/** Shows streamed text in the open tool panel. */
function showLive(toolId, text) {
    if (!isShowing(toolId)) return;
    const box = ui.refs.results;
    let live = box.querySelector('.tb-live');
    if (!live) {
        box.replaceChildren();
        live = h('div', { class: 'tb-item-text tb-live', 'aria-busy': 'true', 'aria-label': 'Result so far' });
        box.append(live);
    }
    live.textContent = text; // no auto-scroll: read at your own pace
}

async function onGenerate(tool) {
    if (run.busy) {
        if (run.toolId !== tool.id) setStatus('Another tool is still generating.', 'warn', tool.id);
        return;
    }
    const state = getToolState(tool);
    const request = resolveRequest(tool, state.request);
    if (!request && tool.request.required) {
        setStatus(`Please fill in “${tool.request.label}”.`, 'warn', tool.id);
        ui?.refs.request?.focus();
        return;
    }
    try {
        assertReady();
    } catch (err) {
        setStatus(err.message, 'error', tool.id);
        return;
    }

    // "Close immediately": close now. The result goes to the chat (streaming into it
    // when streaming is on), or opens in a pop-up for review, exactly like the slash command.
    if (state.closeEarly) {
        closeToolbox();
        await runToolCommand(tool.id, null, { request });
        return;
    }

    delete run.results[tool.id];
    renderResults(tool);
    ui?.refs?.reasoning?.clear();
    try {
        await withBusy(tool, async () => {
            if (!workspaceShowsProgress(tool.id)) setStatus('Generating…', 'busy', tool.id);
            if (typeof tool.execute === 'function') {
                const handled = await tool.execute(makeApi(tool, state, request, 'panel'));
                if (handled !== false) return;
            }
            let raw;
            try {
                raw = await runTool(tool, state, request, { onUpdate: (t) => showLive(tool.id, t) });
            } catch (err) {
                if (err?.name !== 'AbortError') throw err;
                handleStopped(tool, state, request, err.partial);
                return;
            }
            // Finished writing: the preview stops showing a cursor.
            const live = ui?.refs?.results?.querySelector('.tb-live');
            if (live) { live.classList.remove('tb-live'); live.removeAttribute('aria-busy'); }
            if (run.stopped) {
                handleStopped(tool, state, request, raw);
                return;
            }
            if (!raw) throw new Error('The AI returned an empty response. Try again, or check your connection and preset.');
            if (!ui) {
                // The Toolbox was closed while this was generating: show the result on its own.
                await deliverDetached(tool, state, request, raw);
                return;
            }
            await handleResult(tool, state, request, raw);
        });
    } catch (err) {
        console.error('[Toolbox]', err);
        const message = err?.message || String(err);
        setStatus(`Error: ${message}`, 'error', tool.id);
        if (!isShowing(tool.id)) toast.error(message, `Toolbox: ${tool.name}`);
    }
}

/** After Stop: keep what was written so far, so it can still be used. */
function handleStopped(tool, state, request, partial) {
    const text = String(partial ?? '').trim();
    if (text && tool.output.kind === 'post' && ui) {
        showResult(tool, request, text, 'review', 'Stopped. You can still post what was written.');
        return;
    }
    if (text && !ui) {
        toast.info('Stopped.', `Toolbox: ${tool.name}`);
        return;
    }
    renderResults(tool);
    setStatus('Stopped.', 'info', tool.id);
}

function onStop() {
    if (!run.busy) return;
    run.stopped = true;
    setStatus('Stopping…', 'busy', run.toolId);
    stopRun();
}

async function handleResult(tool, state, request, raw) {
    if (typeof tool.handleResult === 'function') {
        await tool.handleResult(raw, makeApi(tool, state, request, 'panel'));
        return;
    }
    if (tool.output.kind === 'choices') {
        const items = parseToolChoices(tool, state, raw);
        if (!items.length) throw new Error('Could not find any options in the response. Try again.');
        // Always yours to pick (never the first option posted by itself).
        showChoices(tool, request, items);
        return;
    }
    const text = typeof tool.transformOutput === 'function' ? tool.transformOutput(raw, state.values) : raw;
    if (state.review && state.visibleUser) {
        showResult(tool, request, text, 'review', 'Review the result, then post it.');
        return;
    }
    await publish(tool, request, text);
}

function parseToolChoices(tool, state, raw) {
    const count = Number(state.values.count) || 4;
    const parse = typeof tool.parseChoices === 'function' ? tool.parseChoices : parseChoices;
    return parse(raw, count);
}

/** A finished result whose Toolbox was closed: shown in its own pop-up (or posted). */
async function deliverDetached(tool, state, request, raw) {
    if (typeof tool.handleResult === 'function') {
        await tool.handleResult(raw, makeApi(tool, state, request, 'command'));
        return;
    }
    if (tool.output.kind === 'choices') {
        const items = parseToolChoices(tool, state, raw);
        if (!items.length) throw new Error('Could not find any options in the response. Try again.');
        await choicePopup(tool, request, state.postAs, items, (onUpdate) => runTool(tool, state, request, { onUpdate }));
        return;
    }
    await deliverPost(tool, state, request, raw, state.postAs);
}

/** Posts a 'post' tool's text, or shows it for review / read-only first, per the settings. */
async function deliverPost(tool, state, request, raw, postAs) {
    const output = typeof tool.transformOutput === 'function' ? tool.transformOutput(raw, state.values) : raw;
    if (!state.visibleUser) {
        await textPopup(tool, output, { editable: false, regenerate: (onUpdate) => runTool(tool, state, request, { onUpdate }) });
        return;
    }
    let final = output;
    if (state.review) {
        final = await textPopup(tool, output, { editable: true, regenerate: (onUpdate) => runTool(tool, state, request, { onUpdate }) });
        if (!final) return;
    }
    await postToChat({
        text: formatOutput(tool, request, final),
        as: postAs ?? state.postAs,
        hiddenFromAI: !state.visibleAI,
        meta: { tool: tool.id, request },
        reasoning: lastReasoning(),
    });
}

/**
 * API handed to tools with their own handleResult(raw, api) or execute(api).
 * @param {'panel'|'command'|'turn'} surface Where the run started ('turn': a character's Tool Response).
 * @param {object} [metaExtra] Added to the data kept on posted messages.
 */
function makeApi(tool, state, request, surface = 'panel', metaExtra = {}) {
    return {
        tool,
        request,
        values: state.values,
        state,
        surface,
        workspace: surface === 'panel' && ui?.toolId === tool.id ? ui.refs.workspace ?? null : null,
        format: (output) => formatOutput(tool, request, output, state),
        post: (text, opts = {}) => postToChat({
            text,
            as: opts.as ?? state.postAs,
            hiddenFromAI: opts.hiddenFromAI ?? !state.visibleAI,
            meta: { tool: tool.id, request, ...metaExtra, ...(opts.meta || {}) },
            image: opts.image ?? null,
            reasoning: opts.reasoning ?? '',
        }),
        /** The model's reasoning for the latest result ('' when none). */
        reasoning: () => lastReasoning(),
        /**
         * A reasoning box for a tool's own window (framework box), showing the latest result's
         * reasoning; filled while `active()` says the window's own generation is running.
         * Call `box.stopListening()` when the window closes.
         */
        reasoningBox: ({ active = () => true, ...o } = {}) => {
            const box = reasoningBox(o);
            box.stopListening = onActivity((a) => { if (active()) box.track(a); });
            box.set(lastReasoning());
            return box;
        },
        /** Generates the tool's text again (same request and settings). */
        generate: (onUpdate) => runTool(tool, state, request, { onUpdate }),
        /** Shows text as it streams: in the panel, or nowhere for commands. */
        live: (text) => showLive(tool.id, text),
        showChoices: (items) => showChoices(tool, request, items),
        showText: (text) => showResult(tool, request, text, 'shown', ''),
        setStatus: surface === 'turn' ? () => {} : (text, type) => setStatus(text, type, tool.id),
        // A character's turn (Tool Response) leaves the Toolbox alone, open or not.
        close: surface === 'turn' ? () => {} : closeToolbox,
        isOpen: surface === 'turn' ? () => false : () => !!ui,
    };
}

/* ---------------------------------------------------------------- results -- */

function showChoices(tool, request, items) {
    run.results[tool.id] = { kind: 'choices', items, request, reasoning: lastReasoning() };
    renderResults(tool);
    if (isShowing(tool.id)) setStatus('Edit any option if you like, then post it.', 'info', tool.id);
    else toast.info('Your options are ready. Open the Toolbox to pick one.', `Toolbox: ${tool.name}`);
}

function showResult(tool, request, text, kind, status) {
    run.results[tool.id] = { kind, text, request, reasoning: run.results[tool.id]?.reasoning ?? lastReasoning() };
    renderResults(tool);
    if (status) setStatus(status, 'info', tool.id);
    if (!isShowing(tool.id)) toast.info('The result is ready. Open the Toolbox to see it.', `Toolbox: ${tool.name}`);
}

async function publish(tool, request, text) {
    const state = getToolState(tool);
    if (!state.visibleUser) {
        showResult(tool, request, text, 'shown', '');
        setStatus('Shown here only (not posted to the chat).', 'ok', tool.id);
        return;
    }
    const reasoning = run.results[tool.id]?.reasoning ?? lastReasoning();
    await postToChat({
        text: formatOutput(tool, request, text),
        as: state.postAs,
        hiddenFromAI: !state.visibleAI,
        meta: { tool: tool.id, request },
        reasoning,
    });
    run.results[tool.id] = { kind: 'posted', text, request, reasoning };
    afterPost(tool, state.visibleAI ? 'Posted to the chat.' : 'Posted to the chat (hidden from the AI).');
}

/** After posting, the Toolbox always closes. */
function afterPost(tool, message) {
    if (ui) {
        toast.success(message, `Toolbox: ${tool.name}`);
        closeToolbox();
    }
}

/**
 * Posts one CYOA-style option using the tool's saved settings.
 * @returns {Promise<boolean>} True if posted.
 */
async function postChoice(tool, request, text, postAs, state = getToolState(tool), metaExtra = {}) {
    const clean = String(text ?? '').trim();
    if (!clean) {
        toast.warning('That option is empty.', `Toolbox: ${tool.name}`);
        return false;
    }
    await postToChat({
        text: formatOutput(tool, request ?? '', clean, state),
        as: postAs ?? state.postAs,
        hiddenFromAI: !state.visibleAI,
        meta: { tool: tool.id, request: request ?? '', ...metaExtra },
        reasoning: run.results[tool.id]?.reasoning ?? lastReasoning(),
    });
    if (state.autoReply && state.visibleAI) triggerReply();
    return true;
}

async function pickChoice(tool, text) {
    if (run.busy) return;
    const res = run.results[tool.id];
    try {
        if (!await postChoice(tool, res?.request ?? '', text)) return;
        delete run.results[tool.id];
        afterPost(tool, 'Posted to the chat.');
    } catch (err) {
        console.error('[Toolbox]', err);
        setStatus(`Error: ${err?.message || err}`, 'error', tool.id);
    }
}

/** Grows a textarea to fit its text (for browsers without field-sizing). */
function autoSize(area) {
    area.style.height = 'auto';
    area.style.height = `${area.scrollHeight + 2}px`;
}

/**
 * A list of editable options, each with its own Post button.
 * Edits are written back into `items`, so they survive re-renders.
 * @param {string[]} items Options (mutated as the user edits).
 * @param {(text: string) => void} onPick Called with the option's current text.
 * @param {{ disabled?: boolean, idPrefix?: string }} [opts]
 */
function buildChoiceList(items, onPick, { disabled = false, idPrefix = 'tb-choice' } = {}) {
    const list = h('ol', { class: 'tb-choices', 'aria-label': 'Options (editable)' });
    items.forEach((_, i) => {
        const id = `${idPrefix}-${i}`;
        const area = h('textarea', {
            id,
            class: 'text_pole tb-choice-edit',
            rows: 1,
            spellcheck: true,
            value: items[i],
            'aria-label': `Option ${i + 1} (editable)`,
            oninput: (e) => { items[i] = e.target.value; autoSize(e.target); },
            onkeydown: (e) => {
                // Enter posts this option; Shift+Enter adds a line break. Keep Enter away from the pop-up.
                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                    e.preventDefault();
                    e.stopPropagation();
                    onPick(items[i]);
                }
            },
        });
        list.append(h('li', { class: 'tb-choice-row' },
            h('label', { for: id, class: 'tb-choice-num', title: `Option ${i + 1}` }, String(i + 1)),
            area,
            h('button', {
                type: 'button',
                class: 'menu_button tb-btn tb-btn--primary tb-choice-post tb-result-action',
                title: 'Post this option to the chat',
                'aria-label': `Post option ${i + 1}`,
                disabled,
                onclick: () => onPick(items[i]),
            }, icon('fa-paper-plane'), h('span', { class: 'tb-choice-post-label' }, 'Post')),
        ));
        requestAnimationFrame(() => autoSize(area));
    });
    return list;
}

function renderResults(tool) {
    if (!isShowing(tool.id)) return;
    const box = ui.refs.results;
    const res = run.results[tool.id];
    box.replaceChildren();
    if (!res) return;

    const actionBtn = (label, iconName, onclick, extra = '') => h('button', {
        type: 'button',
        class: `menu_button tb-btn tb-result-action ${extra}`.trim(),
        disabled: run.busy,
        onclick,
    }, icon(iconName), label);

    if (res.kind === 'choices') {
        box.append(
            buildChoiceList(res.items, (text) => pickChoice(tool, text), { disabled: run.busy, idPrefix: `tb-${tool.id}-choice` }),
            h('div', { class: 'tb-button-bar' }, actionBtn('New options', 'fa-rotate', () => onGenerate(tool))),
        );
        return;
    }

    if (res.kind === 'review') {
        const area = h('textarea', {
            class: 'text_pole tb-output',
            rows: 8,
            'aria-label': 'Result (editable)',
            value: res.text,
            oninput: (e) => { res.text = e.target.value; },
        });
        box.append(area, h('div', { class: 'tb-button-bar' },
            actionBtn('Post to chat', 'fa-paper-plane', async () => {
                try {
                    await publish(tool, res.request, res.text.trim());
                } catch (err) {
                    setStatus(`Error: ${err?.message || err}`, 'error', tool.id);
                }
            }, 'tb-btn--primary'),
            actionBtn('Regenerate', 'fa-rotate', () => onGenerate(tool)),
            actionBtn('Discard', 'fa-trash-can', () => { delete run.results[tool.id]; renderResults(tool); setStatus('', 'info', tool.id); }),
        ));
        return;
    }

    // 'posted' or 'shown'
    box.append(
        h('div', { class: 'tb-item-text', tabindex: '0', 'aria-label': 'Result' }, res.text),
        h('div', { class: 'tb-button-bar' },
            actionBtn('Copy', 'fa-copy', async () => {
                const ok = await copyText(res.text);
                setStatus(ok ? 'Copied.' : 'Could not copy.', ok ? 'ok' : 'error', tool.id);
            }),
            res.kind === 'shown'
                ? actionBtn('Post to chat anyway', 'fa-paper-plane', async () => {
                    const state = getToolState(tool);
                    try {
                        await postToChat({ text: formatOutput(tool, res.request, res.text), as: state.postAs, hiddenFromAI: !state.visibleAI, meta: { tool: tool.id, request: res.request }, reasoning: res.reasoning ?? '' });
                        afterPost(tool, 'Posted to the chat.');
                    } catch (err) {
                        setStatus(`Error: ${err?.message || err}`, 'error', tool.id);
                    }
                })
                : null,
            actionBtn('Regenerate', 'fa-rotate', () => onGenerate(tool)),
        ),
    );
}

/* ---------------------------------------------------------- slash commands -- */

/** Slash command name for a tool: its name in lowercase with spaces (and symbols) removed. */
export function commandName(tool) {
    return String(tool.command ?? tool.name).toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

/** A small stand-alone pop-up that shares the Toolbox look and scale. */
function miniShell(tool, ...children) {
    const root = h('div', { class: 'tb-root tb-shell tb-mini' },
        h('h3', { class: 'tb-gen-title tb-drag-area', title: 'Drag to move' }, icon(tool.icon), tool.name),
        ...children,
    );
    root.style.setProperty('--tb-scale', String(getSettings().scale));
    return root;
}

/**
 * The options pop-up (/cyoa, quick bar, "Close immediately"). With a generator, it
 * opens at once and shows the answer as it streams, then turns it into editable
 * options. "New options" writes a fresh set.
 * @param {string[] | ((onUpdate: (t: string) => void) => Promise<string>)} source
 * @param {(onUpdate: (t: string) => void) => Promise<string>} [regenerate]
 */
export async function choicePopup(tool, request, postAs, source, regenerate = null, { onChosen = null, state = getToolState(tool), meta = {}, note = '' } = {}) {
    const c = ctx();
    let chosen = false;
    const generator = typeof source === 'function' ? source : regenerate;
    let popup;
    let posting = false;
    let generating = false;
    const onPick = async (text) => {
        if (posting || generating) return;
        posting = true;
        try {
            const done = onChosen ? await onChosen(text) : await postChoice(tool, request, text, postAs, state, meta);
            if (done) {
                chosen = true;
                popup.complete(c.POPUP_RESULT.AFFIRMATIVE);
            }
        } catch (err) {
            console.error('[Toolbox]', err);
            toast.error(err?.message || String(err), `Toolbox: ${tool.name}`);
        } finally {
            posting = false;
        }
    };
    const body = h('div', { class: 'tb-results' });
    const status = h('div', { class: 'tb-status', role: 'status', 'aria-live': 'polite' });
    const thoughts = reasoningBox();
    // Answer now: only while this pop-up's AI is thinking.
    const answer = answerNowButton({ className: 'tb-btn' });
    const stopThoughts = onActivity((a) => { if (generating) { thoughts.track(a); answer.track(a); } });
    const again = generator ? h('button', {
        type: 'button', class: 'menu_button tb-btn tb-regenerate', onclick: () => write(),
    }, icon('fa-rotate'), 'New options') : null;
    const showItems = (items) => body.replaceChildren(buildChoiceList(items, onPick, { idPrefix: `tb-cmd-${tool.id}-choice` }));
    async function write() {
        if (generating || posting || !generator) return;
        generating = true;
        if (again) again.disabled = true;
        status.dataset.type = 'busy';
        status.replaceChildren(icon('fa-spinner fa-spin'), 'Writing options…');
        thoughts.clear();
        const live = h('div', { class: 'tb-item-text tb-live', 'aria-busy': 'true' });
        body.replaceChildren(live);
        try {
            const raw = await withBusy(tool, () => generator((t) => { live.textContent = t; }));
            const items = parseToolChoices(tool, state, raw);
            if (!items.length) throw new Error('Could not find any options in the response. Try again.');
            status.replaceChildren();
            showItems(items);
        } catch (err) {
            if (err?.name === 'AbortError') {
                status.replaceChildren('Stopped.');
            } else {
                status.dataset.type = 'error';
                status.replaceChildren(icon('fa-triangle-exclamation'), `Error: ${err?.message || err}`);
            }
        } finally {
            generating = false;
            answer.hide();
            if (again) again.disabled = false;
        }
    }
    popup = createPopup(miniShell(tool, note ? h('p', { class: 'tb-hint tb-choice-note' }, note) : null, status, answer.el, thoughts.el, body, again ? h('div', { class: 'tb-button-bar' }, again) : null), 'choices', {
        okButton: 'Close',
        allowVerticalScrolling: true,
        onClosing: () => {
            if (generating) stopRun();
            return true;
        },
    });
    const shown = popup.show();
    if (typeof source === 'function') write();
    else showItems(source);
    try { await shown; } finally { stopThoughts(); }
    return chosen;
}

/**
 * Shows a 'post' result in a pop-up: editable with Post / Cancel, or read-only with Copy.
 * With a generator, it opens at once and the text streams in first. "Regenerate"
 * writes it again.
 * @param {string | ((onUpdate: (t: string) => void) => Promise<string>)} source
 * @param {{ editable: boolean, regenerate?: (onUpdate: (t: string) => void) => Promise<string> }} opts
 * @returns {Promise<string|null>} The (edited) text if Post was pressed, else null.
 */
async function textPopup(tool, source, { editable, regenerate = null, state: given = null, note = '' }) {
    const c = ctx();
    const generator = typeof source === 'function' ? source : regenerate;
    let generating = false;
    let current = typeof source === 'function' ? '' : String(source);
    const area = editable
        ? h('textarea', { class: 'text_pole tb-output', rows: 8, 'aria-label': 'Result (editable)', value: current, oninput: (e) => { current = e.target.value; } })
        : h('div', { class: 'tb-item-text', tabindex: '0' }, current);
    // No scrolling while text arrives: you can read and scroll at your own pace.
    const setText = (t) => {
        current = t;
        if (editable) area.value = t; else area.textContent = t;
    };
    const again = generator ? h('button', {
        type: 'button', class: 'menu_button tb-btn tb-regenerate', onclick: () => write(),
    }, icon('fa-rotate'), 'Regenerate') : null;
    const copy = editable ? null : h('button', {
        type: 'button',
        class: 'menu_button tb-btn',
        onclick: async () => { if (await copyText(current)) toast.success('Copied.', `Toolbox: ${tool.name}`); },
    }, icon('fa-copy'), 'Copy');
    const status = h('div', { class: 'tb-status', role: 'status', 'aria-live': 'polite' });
    const thoughts = reasoningBox();
    if (typeof source !== 'function') thoughts.set(lastReasoning());
    // Answer now: only while this pop-up's AI is thinking.
    const answer = answerNowButton({ className: 'tb-btn' });
    const stopThoughts = onActivity((a) => { if (generating) { thoughts.track(a); answer.track(a); } });
    const hint = h('p', { class: 'tb-hint' }, note ? `${note} ` : '', editable ? 'Edit the result if you like, then post it.' : 'Shown here only: "Visible to you" is off for this tool.');
    async function write() {
        if (generating || !generator) return;
        generating = true;
        if (again) again.disabled = true;
        if (editable) area.readOnly = true;
        status.dataset.type = 'busy';
        status.replaceChildren(icon('fa-spinner fa-spin'), 'Writing…');
        thoughts.clear();
        setText('');
        try {
            const raw = await withBusy(tool, () => generator(setText));
            const state = given ?? getToolState(tool);
            setText(typeof tool.transformOutput === 'function' ? tool.transformOutput(raw, state.values) : raw);
            status.replaceChildren();
        } catch (err) {
            if (err?.name === 'AbortError') {
                setText(err.partial ?? current);
                status.replaceChildren('Stopped.');
            } else {
                status.dataset.type = 'error';
                status.replaceChildren(icon('fa-triangle-exclamation'), `Error: ${err?.message || err}`);
            }
        } finally {
            generating = false;
            answer.hide();
            if (again) again.disabled = false;
            if (editable) area.readOnly = false;
        }
    }
    const popup = createPopup(miniShell(tool, hint, status, answer.el, thoughts.el, area, (again || copy) ? h('div', { class: 'tb-button-bar' }, again, copy) : null), 'text', {
        ...(editable ? { okButton: 'Post to chat', cancelButton: 'Cancel' } : { okButton: 'Close' }),
        allowVerticalScrolling: true,
        wide: true,
        onClosing: (p) => {
            if (!generating) return true;
            if (p.result === c.POPUP_RESULT.AFFIRMATIVE && editable) return false; // not finished yet
            stopRun();
            return true;
        },
    });
    const shown = popup.show();
    if (typeof source === 'function') write();
    let result;
    try { result = await shown; } finally { stopThoughts(); }
    return editable && result === c.POPUP_RESULT.AFFIRMATIVE && current.trim() ? current.trim() : null;
}

/**
 * A small pop-up that shows a result while it streams, for tools whose own
 * review pop-up opens afterwards (Lore, Character, Picture). Closing it stops.
 * @returns {Promise<string>} The finished text. Throws AbortError if stopped.
 */
async function livePopup(tool, generate) {
    const c = ctx();
    const live = h('div', { class: 'tb-item-text tb-live', 'aria-busy': 'true' });
    const status = h('div', { class: 'tb-status', role: 'status' }, icon('fa-spinner fa-spin'), 'Writing…');
    const thoughts = reasoningBox();
    let done = false;
    const answer = answerNowButton({ className: 'tb-btn' });
    const popup = createPopup(miniShell(tool, status, answer.el, thoughts.el, live), 'live', {
        okButton: 'Stop',
        allowVerticalScrolling: true,
        wide: true,
        onClosing: () => {
            if (!done) stopRun();
            return true;
        },
    });
    popup.show();
    const stopListening = onActivity((a) => {
        thoughts.track(a);
        answer.track(a);
        status.replaceChildren(icon('fa-spinner fa-spin'), activityText(a) || 'Writing…');
    });
    try {
        return await generate((t) => { live.textContent = t; });
    } finally {
        stopListening();
        done = true;
        if (popup.dlg?.isConnected !== false) {
            try { await popup.complete(c.POPUP_RESULT.AFFIRMATIVE); } catch { /* already closed */ }
        }
    }
}

/**
 * Asks for a required request that wasn't given (e.g. /fastforward with no text).
 * @returns {Promise<string|null>} The typed request, or null if cancelled.
 */
async function askRequest(tool) {
    const c = ctx();
    let popup;
    const input = h('input', {
        type: 'text',
        id: `tb-ask-${tool.id}`,
        class: 'text_pole',
        placeholder: macros(tool.request.placeholder),
        autocomplete: 'off',
        enterkeyhint: 'go',
        onkeydown: (e) => {
            if (e.key === 'Enter' && !e.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                popup.complete(c.POPUP_RESULT.AFFIRMATIVE);
            }
        },
    });
    const root = miniShell(tool,
        h('div', { class: 'tb-field tb-request' },
            h('label', { for: input.id }, tool.request.label),
            input,
            tool.request.hint ? h('small', { class: 'tb-hint' }, macros(tool.request.hint)) : null,
        ));
    popup = createPopup(root, 'ask', { okButton: 'Generate', cancelButton: 'Cancel' });
    setTimeout(() => input.focus(), 50);
    const result = await popup.show();
    const value = input.value.trim();
    return result === c.POPUP_RESULT.AFFIRMATIVE && value ? macros(value) : null;
}

/**
 * Runs a tool from its slash command or the quick bar (and from the Toolbox when it
 * closes straight away), using the tool's saved settings, falling back to defaults.
 * - The command text is the request. With no text, tools with a character picker use
 *   the person last picked in the Toolbox; other tools use their default request.
 * - 'post' tools without review stream into the chat (streaming on) or post when done.
 * - Choice tools (CYOA) always show their options in a pop-up for you to pick one.
 * - Everything else shows its result in a pop-up, streaming in as it is written.
 *
 * A Tool Response (toolresponse.js) runs a tool for a character's turn through here too, with
 * its own settings (`state`), the character as the poster (`postAs`), extra message data
 * (`meta`, kept for swipes) and `inTurn` (inside SillyTavern's own generation: its Stop stops
 * the request, and its buttons are left alone).
 * @param {string} toolId
 * @param {string|null} text Text typed after the command.
 * @param {{ request?: string, state?: object, postAs?: string, meta?: object, inTurn?: boolean, note?: string }} [opts]
 * @returns {Promise<'done'|'cancelled'|'stopped'|'busy'|'unready'|'error'>} How it ended.
 *   'busy' and 'unready' mean nothing was started.
 */
export async function runToolCommand(toolId, text, { request: given, state: ownState = null, postAs: ownPostAs = null, meta: ownMeta = null, inTurn = false, note = '' } = {}) {
    const tool = getTool(toolId);
    if (!tool) return 'unready';
    const title = `Toolbox: ${tool.name}`;
    if (run.busy) {
        toast.warning('Another Toolbox tool is still generating.', title);
        return 'busy';
    }
    const state = ownState ?? getToolState(tool);
    const typed = String(text ?? '').trim();
    let request = given ?? resolveRequest(tool, typed || (tool.request.picker ? state.request : ''));
    if (!request && tool.request.required) {
        request = await askRequest(tool);
        if (!request) return 'cancelled';
        if (run.busy) {
            toast.warning('Another Toolbox tool is still generating.', title);
            return 'busy';
        }
    }
    // With a "post as" picker, naming someone in the chat also posts as them (for this run only).
    let postAs = ownPostAs ?? state.postAs;
    if (!ownPostAs && typed && tool.request.picker?.syncPostAs) {
        const actor = getChatActors().find((a) => a.name.toLowerCase() === request.toLowerCase());
        if (actor) postAs = actor.postAs;
    }
    try {
        assertReady();
    } catch (err) {
        toast.error(err.message, title);
        return 'unready';
    }

    // A run with its own settings keeps them on the message, so swipes and Regenerate use them.
    const meta = ownMeta ? { ...ownMeta, values: JSON.parse(JSON.stringify(state.values ?? {})), role: state.role } : {};
    const runState = postAs === state.postAs ? state : Object.assign(Object.create(state), { postAs });
    const generate = (onUpdate) => runTool(tool, state, request, { onUpdate, ...(inTurn ? { inChat: true } : {}) });
    const format = (t) => formatOutput(tool, request, t, ownState ? state : null);
    try {
        if (typeof tool.execute === 'function') {
            const handled = await withBusy(tool, () => tool.execute(makeApi(tool, runState, request, inTurn ? 'turn' : 'command', meta)));
            if (handled !== false) return 'done';
        }

        if (tool.output.kind === 'choices') {
            // Always a selection window: you pick the option (Review doesn't apply).
            const chosen = await choicePopup(tool, request, postAs, generate, null, { state, meta, note });
            return chosen ? 'done' : 'cancelled';
        }

        if (tool.output.kind === 'post') {
            if (postsDirectly(tool, state)) {
                const finalize = (t) => format(typeof tool.transformOutput === 'function' ? tool.transformOutput(t, state.values) : t);
                const postMeta = { tool: tool.id, request, ...meta };
                if (isStreaming()) {
                    const id = await withBusy(tool, () => streamToChat({ as: postAs, hiddenFromAI: !state.visibleAI, meta: postMeta, generate, finalize, keepButtons: inTurn }));
                    return id === null ? 'stopped' : 'done';
                }
                const pending = toast.progress('Generating…', title);
                let raw;
                try {
                    raw = await withBusy(tool, () => generate());
                } finally {
                    toast.clear(pending);
                }
                if (!raw) throw new Error('The AI returned an empty response. Try again, or check your connection and preset.');
                await postToChat({ text: finalize(raw), as: postAs, hiddenFromAI: !state.visibleAI, meta: postMeta, reasoning: lastReasoning() });
                return 'done';
            }
            // Review, or "Visible to you" off: the result streams into a pop-up.
            const edited = await textPopup(tool, generate, { editable: state.visibleUser, state, note });
            if (edited && state.visibleUser) {
                await postToChat({ text: format(edited), as: postAs, hiddenFromAI: !state.visibleAI, meta: { tool: tool.id, request, ...meta }, reasoning: lastReasoning() });
                return 'done';
            }
            return 'cancelled';
        }

        // Tools with their own review pop-ups (Lore, Character, Picture).
        let raw;
        if (isStreaming() && !postsDirectly(tool, state)) {
            raw = await withBusy(tool, () => livePopup(tool, generate));
        } else {
            const pending = toast.progress('Generating…', title);
            try {
                raw = await withBusy(tool, () => generate());
            } finally {
                toast.clear(pending);
            }
        }
        if (!raw) throw new Error('The AI returned an empty response. Try again, or check your connection and preset.');
        await tool.handleResult(raw, makeApi(tool, runState, request, inTurn ? 'turn' : 'command', meta));
        return 'done';
    } catch (err) {
        if (err?.name === 'AbortError') return 'stopped';
        if (err?.name === 'BusyError') {
            toast.warning(err.message, title);
            return 'busy';
        }
        console.error('[Toolbox]', err);
        toast.error(err?.message || String(err), title);
        return 'error';
    }
}
