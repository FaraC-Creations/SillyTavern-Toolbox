/**
 * Tool registry. Built-in tools register themselves at start-up; other
 * extensions can add their own through window.Toolbox.registerTool(def).
 *
 * See README.md ("Writing a tool") for the full definition format.
 */

const tools = new Map();
const listeners = new Set();

const OPTION_TYPES = new Set(['select', 'number', 'checkbox', 'text']);
const OUTPUT_KINDS = new Set(['post', 'choices']);
/** Placeholder names an option may not use. */
export const RESERVED = new Set(['request', 'output']);
const ROLES = new Set(['system', 'user', 'assistant']);
const POST_AS = new Set(['narrator', 'character', 'user']);

/**
 * Fills in defaults and checks a tool definition.
 * @param {object} def Raw tool definition.
 * @returns {object} Normalised definition.
 */
function normalize(def) {
    if (!def || typeof def !== 'object') throw new Error('Toolbox: tool definition must be an object.');
    if (!def.id || !/^[a-z0-9_-]+$/i.test(def.id)) throw new Error('Toolbox: tool id must be letters, numbers, "-" or "_".');
    if (!def.name) throw new Error(`Toolbox: tool "${def.id}" needs a name.`);
    if (typeof def.defaultPrompt !== 'string') throw new Error(`Toolbox: tool "${def.id}" needs a defaultPrompt string.`);

    const options = (def.options || []).map((opt) => {
        if (!opt.id || !OPTION_TYPES.has(opt.type)) {
            throw new Error(`Toolbox: tool "${def.id}" has an option with a missing id or unknown type.`);
        }
        if (RESERVED.has(opt.id)) throw new Error(`Toolbox: "${opt.id}" is reserved (tool "${def.id}").`);
        // choices, default, label and hint may also be functions, evaluated when the tool is shown or run.
        if (opt.type === 'select' && typeof opt.choices !== 'function' && !(opt.choices?.length)) {
            throw new Error(`Toolbox: select option "${opt.id}" in tool "${def.id}" needs choices.`);
        }
        const firstChoice = Array.isArray(opt.choices) ? opt.choices[0]?.value : undefined;
        const fallback = { select: firstChoice, number: opt.min ?? 0, checkbox: false, text: '' }[opt.type];
        return { label: opt.id, ...opt, default: opt.default ?? fallback };
    });

    const output = {
        kind: 'post',
        template: '{{output}}',
        visibleToUser: true,
        visibleToAI: false,
        postAs: 'narrator',
        ...(def.output || {}),
    };
    if (!OUTPUT_KINDS.has(output.kind) && typeof def.handleResult !== 'function') {
        throw new Error(`Toolbox: tool "${def.id}" has unknown output kind "${output.kind}".`);
    }
    if (typeof output.postAs !== 'function' && !POST_AS.has(output.postAs)) output.postAs = 'narrator';

    return {
        icon: 'fa-wand-magic-sparkles',
        summary: '',
        description: '',
        order: 100,
        defaultRole: 'system',
        ...def,
        defaultRole: ROLES.has(def.defaultRole) ? def.defaultRole : 'system',
        request: { label: 'Request', placeholder: '', default: '', required: false, hint: '', ...(def.request || {}) },
        options,
        output,
        // Default "Review before posting" and "Close immediately" for this tool.
        defaults: { review: false, close: true, ...(def.defaults || {}) },
        // Which standard controls the tool panel shows. Hidden ones use the tool's defaults.
        ui: { speaker: true, postAs: true, visibility: true, template: true, ...(def.ui || {}) },
        // Extra {{placeholders}} the tool fills itself: [{ id, label }] for the legend.
        placeholderDocs: Array.isArray(def.placeholderDocs) ? def.placeholderDocs : [],
        // Option ids shown in the quick pop-up (default: the level of detail, if the tool has one).
        quick: (Array.isArray(def.quick) ? def.quick : ['detail']).filter((id) => options.some((o) => o.id === id)),
    };
}

/**
 * Adds or replaces a tool.
 * @param {object} def Tool definition.
 * @returns {object} The normalised tool.
 */
export function registerTool(def) {
    const tool = normalize(def);
    tools.set(tool.id, tool);
    listeners.forEach((fn) => {
        try { fn(); } catch (err) { console.error('[Toolbox] listener failed', err); }
    });
    return tool;
}

/** @param {string} id */
export function unregisterTool(id) {
    if (tools.delete(id)) listeners.forEach((fn) => fn());
}

/** @returns {object[]} All tools, sorted by order then name. */
export function getTools() {
    return [...tools.values()].sort((a, b) => (a.order - b.order) || a.name.localeCompare(b.name));
}

/** @param {string} id */
export function getTool(id) {
    return tools.get(id);
}

/** @param {() => void} fn Called whenever the tool list changes. */
export function onToolsChanged(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}
