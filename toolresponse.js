/**
 * Tool Responses: a character uses a tool instead of replying.
 *
 * Whenever a character with a Tool Response that is on in this chat would reply (a normal reply,
 * a group turn, auto-mode, Regenerate, the "reply now" buttons), the Toolbox stops SillyTavern's
 * reply and runs the configured tool instead, posting as that character. It runs inside
 * SillyTavern's own generation (a generation interceptor, see swipes.js), so a group waits for
 * it before the next member replies, and SillyTavern's Stop stops it.
 *
 * - Configured per character (every chat), switched on and off per chat (the chat file).
 * - Settings are the Toolbox's tool settings, kept as the Tool Response's own copy. Context is
 *   not part of it: tools with a context section use this chat's context for that tool.
 * - "Post to chat as" is always the character.
 * - Not for: Continue, swipes of ordinary messages, Impersonate, quiet requests, or a character
 *   being directed (Direct holds Tool Responses back, turns.js). A tool you run yourself with
 *   "Post to chat as" set to the character is simply posted: it never goes through here.
 * - Choice tools (CYOA): you always pick the option.
 */

import { getTool, getTools } from './registry.js';
import { getSettings, saveSettings, getToolState, sanitizeValue, isToolEnabled, resolve } from './settings.js';
import { resolveRequest, getChatActors } from './generate.js';
import { runToolCommand, isToolboxBusy } from './popup.js';
import { toolResponsesHeld } from './turns.js';
import { EXT, fw, toast } from './fw.js';

const ctx = () => SillyTavern.getContext();
const ROLES = new Set(['system', 'user', 'assistant']);
const REASONING = new Set(['default', 'off', 'low', 'chat']);
/** Generation types that are a character's turn. */
const TURN_TYPES = new Set(['normal', 'regenerate', 'group_chat', undefined, null, '']);

/* ------------------------------------------------------------- listeners -- */

const listeners = new Set();

/** Calls fn whenever a Tool Response is saved, removed, or switched on or off. */
export function onToolResponsesChanged(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

function changed() {
    for (const fn of listeners) {
        try { fn(); } catch (err) { console.error('[Toolbox] Tool Response listener failed', err); }
    }
    fw().entry.refreshCharacterActions();
}

/* --------------------------------------------------------------- storage -- */

/** Every configured Tool Response: avatar → { tool, state }. */
function all() {
    return getSettings().toolResponses;
}

/** A character's Tool Response, or null. @returns {{ tool: string, state: object } | null} */
export function getToolResponse(avatar) {
    const record = avatar ? all()[avatar] : null;
    return record && typeof record === 'object' && typeof record.tool === 'string' ? record : null;
}

/** Avatars with a Tool Response. */
export function toolResponseAvatars() {
    return Object.keys(all()).filter((a) => getToolResponse(a));
}

/**
 * Saves a character's Tool Response.
 * @param {string} avatar
 * @param {string} toolId
 * @param {object} state The tool settings (see draftFor).
 */
export function saveToolResponse(avatar, toolId, state) {
    all()[avatar] = { tool: toolId, state: storable(state) };
    saveSettings();
    changed();
}

/** Removes a character's Tool Response (in every chat). */
export function removeToolResponse(avatar) {
    delete all()[avatar];
    saveSettings();
    const data = chatFlags(false);
    if (data && avatar in data) {
        delete data[avatar];
        fw().chat.saveChatData();
    }
    changed();
}

/** Only what a Tool Response keeps (plain values; option values of the tool). */
function storable(state) {
    const out = {
        review: !!state.review,
        role: ROLES.has(state.role) ? state.role : 'system',
        visibleAI: !!state.visibleAI,
        reasoning: REASONING.has(state.reasoning) ? state.reasoning : 'default',
        continues: Number.isInteger(state.continues) && state.continues >= 0 ? state.continues : null,
        prompt: typeof state.prompt === 'string' ? state.prompt : null,
        template: typeof state.template === 'string' ? state.template : null,
        request: String(state.request ?? ''),
        values: JSON.parse(JSON.stringify(state.values ?? {})),
    };
    return out;
}

/* ----------------------------------------------------------- per chat on -- */

/** This chat's on/off switches: avatar → true. */
function chatFlags(create) {
    try {
        if (!fw().chat.hasChat()) return null;
        const root = fw().chat.chatData(EXT, { create });
        if (!root) return null;
        if (!root.toolResponses || typeof root.toolResponses !== 'object') {
            if (!create) return null;
            root.toolResponses = {};
        }
        return root.toolResponses;
    } catch {
        return null;
    }
}

/** Whether a character's Tool Response is on in the open chat. */
export function isToolResponseOn(avatar) {
    return !!getToolResponse(avatar) && chatFlags(false)?.[avatar] === true;
}

/** Switches a character's Tool Response on or off in the open chat. */
export function setToolResponseOn(avatar, on) {
    const data = chatFlags(true);
    if (!data) return false;
    if (on) data[avatar] = true;
    else delete data[avatar];
    fw().chat.saveChatData();
    changed();
    return true;
}

/* ------------------------------------------------------------------ chat -- */

/** Whether the character is in the open chat (the solo character, or a group member). */
export function isInOpenChat(avatar) {
    const c = ctx();
    if (c.groupId) {
        const group = c.groups?.find((g) => String(g.id) === String(c.groupId));
        return !!group?.members?.includes(avatar);
    }
    return c.characterId !== undefined && c.characters?.[c.characterId]?.avatar === avatar;
}

/** The character's display name. */
export function characterName(avatar) {
    return ctx().characters?.find((ch) => ch.avatar === avatar)?.name ?? String(avatar ?? '').replace(/\.[a-z0-9]+$/i, '');
}

/**
 * The "post to chat as" value that speaks as this character in the open chat (a "Narrator"
 * character posts as the narrator, which resolves to them), or null if they aren't in it.
 */
export function posterFor(avatar) {
    const c = ctx();
    const key = c.groupId ? `member:${avatar}` : 'character';
    if (!c.groupId && c.characters?.[c.characterId]?.avatar !== avatar) return null;
    return getChatActors().find((a) => a.key === key)?.postAs ?? null;
}

/* ----------------------------------------------------------------- tools -- */

/** Whether a tool can be a Tool Response: it posts to the chat (or picks an option to post). */
export function canBeToolResponse(tool) {
    if (!tool) return false;
    if (tool.toolResponse === false) return false;
    if (tool.toolResponse === true) return true;
    return tool.output.kind === 'post' || tool.output.kind === 'choices';
}

/** The tools a character can use as a Tool Response (enabled ones). */
export function toolResponseTools() {
    return getTools().filter((t) => canBeToolResponse(t) && isToolEnabled(t.id));
}

/**
 * A fresh set of settings for a Tool Response with this tool: the tool's current settings in the
 * Toolbox, with Review off, and (for tools with a character picker) the character as the subject.
 */
export function draftFor(tool, avatar) {
    const base = getToolState(tool);
    return {
        review: false,
        role: base.role,
        visibleAI: base.visibleAI,
        reasoning: base.reasoning,
        continues: base.continues,
        prompt: base.prompt,
        template: base.template,
        request: tool.request.picker ? characterName(avatar) : '',
        values: Object.fromEntries(tool.options.filter((o) => o.persist !== false).map((o) => [o.id, sanitizeValue(o, base.values[o.id])])),
    };
}

/**
 * The state a tool runs with for this Tool Response (shaped like the Toolbox's tool state).
 * @param {object} tool
 * @param {{ state: object }} record
 * @param {string} avatar
 */
export function responseState(tool, record, avatar) {
    const saved = record?.state ?? {};
    const values = {};
    for (const opt of tool.options) values[opt.id] = sanitizeValue(opt, saved.values?.[opt.id]);
    const postAs = posterFor(avatar) ?? resolve(tool.output.postAs, values) ?? 'narrator';
    return {
        values,
        role: tool.ui?.speaker === false || !ROLES.has(saved.role) ? tool.defaultRole : saved.role,
        prompt: typeof saved.prompt === 'string' ? saved.prompt : null,
        template: typeof saved.template === 'string' ? saved.template : null,
        review: tool.output.kind === 'choices' ? true : !!saved.review,
        visibleUser: true, // a Tool Response always posts
        visibleAI: typeof saved.visibleAI === 'boolean' ? saved.visibleAI : !!tool.output.visibleToAI,
        reasoning: REASONING.has(saved.reasoning) ? saved.reasoning : 'default',
        continues: Number.isInteger(saved.continues) && saved.continues >= 0 ? saved.continues : null,
        request: String(saved.request ?? ''),
        postAs,
        autoReply: false,
        closeEarly: true,
    };
}

/* ------------------------------------------------------------------ turns -- */

let turnRunning = false;
/** Avatars already told this session that their Tool Response's tool is missing. */
const warnedMissing = new Set();

/** The avatar of the character whose turn SillyTavern is generating. */
function speakingAvatar() {
    const c = ctx();
    if (c.characterId === undefined || c.characterId === null) return null;
    return c.characters?.[c.characterId]?.avatar ?? null;
}

/**
 * From the generation interceptor: if this is the turn of a character whose Tool Response is on,
 * stops SillyTavern's reply and runs the tool instead (awaited, so a group waits for it).
 * Falls back to the normal reply, with a notice, when the tool can't run.
 * @param {(immediately: boolean) => void} abort
 * @param {string} type SillyTavern's generation type.
 * @returns {Promise<boolean>} Whether the turn was taken over.
 */
export async function interceptTurn(abort, type) {
    if (!TURN_TYPES.has(type) || turnRunning || toolResponsesHeld()) return false;
    const avatar = speakingAvatar();
    if (!avatar || !isToolResponseOn(avatar) || !isInOpenChat(avatar)) return false;
    // Another extension runs this character's turn at the user's request (RPG Kit's Pick for me
    // or an action): the character replies to that, not with the tool.
    if (fw().turns.claimedBy(avatar)) return false;
    const record = getToolResponse(avatar);
    const name = characterName(avatar);
    const tool = getTool(record.tool);
    if (!tool || !canBeToolResponse(tool) || !isToolEnabled(tool.id)) {
        if (!warnedMissing.has(avatar)) {
            warnedMissing.add(avatar);
            toast.warning(`${name}'s Tool Response uses a tool that is missing or turned off, so ${name} replied normally. Set it up again from their Tool Response button.`, 'Toolbox: Tool Response');
        }
        return false;
    }
    if (isToolboxBusy()) {
        toast.warning(`Another Toolbox tool was still generating, so ${name} replied normally instead of using ${tool.name}.`, 'Toolbox: Tool Response');
        return false;
    }
    const state = responseState(tool, record, avatar);
    const request = resolveRequest(tool, state.request);
    if (!request && tool.request.required) {
        toast.warning(`${name}'s Tool Response (${tool.name}) needs “${tool.request.label}” filled in, so ${name} replied normally.`, 'Toolbox: Tool Response');
        return false;
    }

    abort(true); // SillyTavern's own reply is not made; it waits for this to finish first
    turnRunning = true;
    try {
        const outcome = await runToolCommand(tool.id, null, {
            request,
            state,
            postAs: state.postAs,
            meta: { responder: avatar },
            inTurn: true,
            note: `${name}'s turn (Tool Response).`,
        });
        if (outcome === 'cancelled') toast.info(`Nothing was posted for ${name}'s turn.`, 'Toolbox: Tool Response');
    } finally {
        turnRunning = false;
    }
    return true;
}

/** Whether a Tool Response turn is running right now. */
export const isTurnRunning = () => turnRunning;

/**
 * The settings to regenerate a Tool Response message with (swipes, Regenerate), or null when
 * the message isn't one or the character's Tool Response now uses another tool.
 */
export function responseStateForMessage(tool, meta) {
    const avatar = meta?.responder;
    const record = getToolResponse(avatar);
    if (!record || record.tool !== tool.id) return null;
    return responseState(tool, record, avatar);
}

/**
 * Tells other extensions which characters answer their turns with a Tool Response (the
 * framework's turn responders), so they don't act for them on their own (RPG Kit's automatic picks).
 */
export function registerTurnResponder() {
    fw().turns.setResponder(EXT, (avatar) => {
        if (!isToolResponseOn(avatar) || !isInOpenChat(avatar)) return false;
        const tool = getTool(getToolResponse(avatar)?.tool);
        return !!tool && canBeToolResponse(tool) && isToolEnabled(tool.id);
    });
}
