/**
 * Persistent settings, stored in SillyTavern's extension_settings.toolbox.
 * Per-tool state keeps only what the user changed; a prompt or template of
 * null means "use the tool's current default", so default improvements in
 * later versions reach users who never edited them.
 */

import { getChatValue, setChatValue } from './chatstate.js';
import { EXT, fw } from './fw.js';

export const MODULE = 'toolbox';

const DEFAULTS = Object.freeze({
    showInputButton: false,
    narratorName: 'Narrator',
    deleteSoloAfterConvert: true,
    disabledTools: [],
    promptOpen: true,
    tools: {},
    /** User-made tools (see customtools.js). */
    customTools: [],
    /** Tool Responses (see toolresponse.js): character avatar → { tool, state }. On/off is per chat. */
    toolResponses: {},
    /** Which interface each way of starting a tool opens: 'instant', 'quick' or 'full'. */
    interfaces: { command: 'instant', quick: 'quick', button: 'full' },
});

export const INTERFACES = ['instant', 'quick', 'full'];

const ctx = () => SillyTavern.getContext();

/** @returns {typeof DEFAULTS & Record<string, any>} */
export function getSettings() {
    const all = ctx().extensionSettings;
    if (!all[MODULE] || typeof all[MODULE] !== 'object') all[MODULE] = {};
    const s = all[MODULE];
    for (const [key, value] of Object.entries(DEFAULTS)) {
        if (s[key] === undefined) s[key] = structuredClone(value);
    }
    if (!Array.isArray(s.disabledTools)) s.disabledTools = [];
    if (!s.tools || typeof s.tools !== 'object') s.tools = {};
    if (!Array.isArray(s.customTools)) s.customTools = [];
    if (!s.toolResponses || typeof s.toolResponses !== 'object' || Array.isArray(s.toolResponses)) s.toolResponses = {};
    if (!s.interfaces || typeof s.interfaces !== 'object') s.interfaces = {};
    for (const [key, value] of Object.entries(DEFAULTS.interfaces)) {
        if (!INTERFACES.includes(s.interfaces[key])) s.interfaces[key] = value;
    }
    // The interface size is the framework's (per device).
    if (!Object.getOwnPropertyDescriptor(s, 'scale')?.get) {
        delete s.scale;
        Object.defineProperty(s, 'scale', { get: () => fw().settings.get(EXT, 'scale'), enumerable: false, configurable: true });
    }
    return s;
}

export function saveSettings() {
    ctx().saveSettingsDebounced();
}


/**
 * Returns the saved state of one tool, filling any gaps from the tool's defaults.
 * @param {object} tool Normalised tool definition.
 */
export function getToolState(tool) {
    const s = getSettings();
    const state = s.tools[tool.id] && typeof s.tools[tool.id] === 'object' ? s.tools[tool.id] : (s.tools[tool.id] = {});

    if (state.prompt !== null && typeof state.prompt !== 'string') state.prompt = null;
    if (state.template !== null && typeof state.template !== 'string') state.template = null;
    // Hidden controls always use the tool's defaults.
    if (tool.ui?.speaker === false || !['system', 'user', 'assistant'].includes(state.role)) state.role = tool.defaultRole;
    if (!isValidPostAs(state.postAs)) state.postAs = resolve(tool.output.postAs, state.values ?? {}) ?? 'narrator';
    if (typeof state.visibleUser !== 'boolean') state.visibleUser = tool.output.visibleToUser;
    if (typeof state.visibleAI !== 'boolean') state.visibleAI = tool.output.visibleToAI;
    if (typeof state.autoReply !== 'boolean') state.autoReply = false;
    if (typeof state.review !== 'boolean') state.review = !!tool.defaults?.review;
    if (!['default', 'off', 'low', 'chat'].includes(state.reasoning)) state.reasoning = 'default';
    // Continue unfinished reasoning for this tool: null = the Toolbox's setting.
    if (!(Number.isInteger(state.continues) && state.continues >= 0)) state.continues = null;
    if (typeof state.closeEarly !== 'boolean') state.closeEarly = tool.defaults?.close !== false;
    // The request line belongs to the chat: kept in the chat file, empty in a new chat.
    if (!Object.getOwnPropertyDescriptor(state, 'request')?.get) {
        delete state.request;
        Object.defineProperty(state, 'request', {
            get: () => { const v = getChatValue(tool.id, 'request'); return typeof v === 'string' ? v : ''; },
            set: (v) => { const text = String(v ?? ''); if (text !== (getChatValue(tool.id, 'request') ?? '')) setChatValue(tool.id, 'request', text || undefined); },
            enumerable: false,
            configurable: true,
        });
    }
    if (!state.values || typeof state.values !== 'object') state.values = {};

    for (const opt of tool.options) {
        if (opt.persist === false) defineSessionValue(tool, opt, state.values);
        else state.values[opt.id] = sanitizeValue(opt, state.values[opt.id]);
    }
    // A hidden "Post to chat as" always uses the tool's default (which may depend on its options).
    if (tool.ui?.postAs === false) {
        const forced = resolve(tool.output.postAs, state.values);
        state.postAs = isValidPostAs(forced) ? forced : 'narrator';
    }
    return state;
}

/**
 * Values of options with persist: false (e.g. the Lore tool's lorebook) live only
 * for the current chat. They are non-enumerable properties of state.values, so
 * reading and writing works as usual but they are never saved to settings.
 */
const sessionValues = new Map();

function defineSessionValue(tool, opt, values) {
    const own = Object.getOwnPropertyDescriptor(values, opt.id);
    if (own?.get) return;
    if (own) delete values[opt.id];
    Object.defineProperty(values, opt.id, {
        enumerable: false,
        configurable: true,
        get: () => {
            const map = sessionValues.get(tool.id);
            return sanitizeValue(opt, map && opt.id in map ? map[opt.id] : undefined);
        },
        set: (v) => {
            if (!sessionValues.has(tool.id)) sessionValues.set(tool.id, {});
            sessionValues.get(tool.id)[opt.id] = v;
        },
    });
}

/** Forgets per-chat option values (called when the chat changes). */
export function clearSessionValues() {
    sessionValues.clear();
}

/** Calls v(...args) if it is a function, otherwise returns v. */
export function resolve(v, ...args) {
    return typeof v === 'function' ? v(...args) : v;
}

/** The current choices of a select option ([{ value, label, prompt? }]). */
export function getChoices(opt) {
    try {
        const list = resolve(opt.choices);
        return Array.isArray(list) ? list : [];
    } catch (err) {
        console.error('[Toolbox] could not list choices', err);
        return [];
    }
}

/**
 * Poster values: 'narrator', 'user', 'character' (the chat's character), or
 * 'member:<avatar file>' for a specific character (used in group chats).
 */
export function isValidPostAs(value) {
    return ['narrator', 'character', 'user'].includes(value) || (typeof value === 'string' && /^member:.+/.test(value));
}

/**
 * Makes sure a stored option value is valid for its option.
 * @param {object} opt Option definition.
 * @param {any} value Stored value.
 */
export function sanitizeValue(opt, value) {
    switch (opt.type) {
        case 'select': {
            const choices = getChoices(opt);
            if (choices.some((c) => c.value === value)) return value;
            const fallback = resolve(opt.default);
            return choices.some((c) => c.value === fallback) ? fallback : (choices[0]?.value ?? '');
        }
        case 'number': {
            if (opt.allowEmpty && (value === undefined || value === null || String(value).trim() === '')) return '';
            let n = Number(value);
            if (value === undefined || value === null || value === '' || !Number.isFinite(n)) n = Number(resolve(opt.default));
            if (opt.min !== undefined) n = Math.max(opt.min, n);
            if (opt.max !== undefined) n = Math.min(opt.max, n);
            return n;
        }
        case 'checkbox':
            return typeof value === 'boolean' ? value : !!resolve(opt.default);
        default:
            return typeof value === 'string' ? value : String(resolve(opt.default) ?? '');
    }
}

/**
 * The tool's prompt: from the given state (a Tool Response's own copy, or a regeneration's),
 * else the tool's saved settings.
 * @param {object} tool
 * @param {object} [state]
 */
export function getPrompt(tool, state = getToolState(tool)) {
    return (typeof state?.prompt === 'string' ? state.prompt : null) ?? tool.defaultPrompt;
}

/**
 * The tool's chat message format, from the given state or the tool's saved settings.
 * @param {object} tool
 * @param {object} [state]
 */
export function getTemplate(tool, state = getToolState(tool)) {
    return (typeof state?.template === 'string' ? state.template : null) ?? tool.output.template;
}

/** @param {object} tool */
export function isCustomized(tool) {
    const state = getToolState(tool);
    return (state.prompt !== null && state.prompt !== tool.defaultPrompt)
        || (state.template !== null && state.template !== tool.output.template);
}

/** @param {string} id */
export function isToolEnabled(id) {
    return !getSettings().disabledTools.includes(id);
}

/** Clears every tool's custom prompt and output format. */
export function resetAllPrompts() {
    const s = getSettings();
    for (const state of Object.values(s.tools)) {
        if (state && typeof state === 'object') {
            state.prompt = null;
            state.template = null;
        }
    }
    saveSettings();
}
