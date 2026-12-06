/**
 * Swipes and "Regenerate" for messages the Toolbox posted.
 *
 * - Swiping right past the last swipe of a Toolbox message runs the same tool again
 *   (with the settings stored on the message and the tool's current prompt) and puts
 *   the result in the new swipe, instead of an ordinary roleplay reply.
 * - Every Toolbox message gets a "Regenerate" button among its message buttons. On the
 *   last message (not your own) it adds a new swipe; on your persona's messages, or on
 *   older messages that SillyTavern can't swipe, it replaces the text (with Undo).
 */

import { getTool } from './registry.js';
import { getToolState, resolve } from './settings.js';
import { withHistoryEnd } from './context.js';
import { runTool, formatOutput, attachImage, onActivity, lastReasoning, setMessageReasoning } from './generate.js';
import { choicePopup } from './popup.js';
import { scriptModule } from './st.js';
import { toast } from './fw.js';
import { interceptTurn, responseStateForMessage } from './toolresponse.js';

const ctx = () => SillyTavern.getContext();
const BUTTON_CLASS = 'tb-regen-button';

let busy = false;
/** A swipe SillyTavern is about to generate for a Toolbox message. */
let pending = null;

/** The tool that made a message, or null. */
function toolOf(message) {
    const meta = message?.extra?.toolbox;
    return meta?.tool ? getTool(meta.tool) : null;
}

/** What a message was made from, including the picture prompt for older Picture messages. */
function metaOf(message) {
    const meta = structuredClone(message.extra.toolbox);
    if (!meta.prompt) {
        const extras = [message.extra, ...(message.swipe_info ?? []).map((i) => i?.extra)];
        meta.prompt = extras.map((x) => x?.media?.[0]?.title).find(Boolean) ?? meta.prompt;
    }
    return meta;
}

/** Copies an object with its hidden (session-only) properties. */
const cloneWithHidden = (obj) => Object.defineProperties({}, Object.getOwnPropertyDescriptors(obj ?? {}));

/**
 * The tool's state for a regeneration: current settings with the message's stored values on top.
 * A Tool Response's message uses that character's Tool Response settings. Not saved.
 */
function regenState(tool, meta) {
    const base = responseStateForMessage(tool, meta) ?? getToolState(tool);
    const state = cloneWithHidden(base);
    state.values = cloneWithHidden(base.values);
    Object.assign(state.values, meta.values ?? {});
    if (meta.role) state.role = meta.role;
    // Who posts it and who it's about follow the message's own values (Direct: the persona), not
    // the tool's current ones.
    if (meta.postAs) state.postAs = meta.postAs;
    else if (tool.ui?.postAs === false) state.postAs = resolve(tool.output.postAs, state.values) || state.postAs;
    state.review = false;
    return state;
}

/**
 * Makes the tool's result again.
 * @returns {Promise<{ text: string, image?: { url: string, title: string }, stopped?: boolean }>}
 */
async function produce(tool, meta, state, onUpdate) {
    const request = meta.request ?? '';
    if (typeof tool.regenerate === 'function') {
        return tool.regenerate({ tool, meta, state, request, onUpdate, format: (t) => formatOutput(tool, request, t, state) });
    }
    if (tool.output.kind === 'choices') {
        // Choice tools (CYOA): fresh options to pick from; closing without a pick keeps the old text.
        let picked = null;
        await choicePopup(tool, request, null, (u) => runTool(tool, state, request, { onUpdate: u }), null, {
            state,
            onChosen: async (text) => {
                const clean = String(text ?? '').trim();
                if (!clean) return false;
                picked = clean;
                return true;
            },
        });
        if (!picked) throw Object.assign(new Error('No option was picked.'), { name: 'AbortError' });
        return { text: formatOutput(tool, request, picked, state), reasoning: lastReasoning() };
    }
    if (tool.output.kind !== 'post') throw new Error(`${tool.name} results can't be regenerated this way.`);
    const finalize = (t) => formatOutput(tool, request, typeof tool.transformOutput === 'function' ? tool.transformOutput(t, state.values) : t, state);
    try {
        const raw = await runTool(tool, state, request, { onUpdate: (t) => onUpdate?.(t ? finalize(t) : '…'), inChat: true });
        if (!String(raw ?? '').trim()) throw new Error('The AI returned an empty response.');
        return { text: finalize(String(raw).trim()), reasoning: lastReasoning() };
    } catch (err) {
        if (err?.name === 'AbortError' && String(err.partial ?? '').trim()) {
            return { text: finalize(String(err.partial).trim()), stopped: true, reasoning: lastReasoning() };
        }
        throw err;
    }
}

async function refreshSwipes(id) {
    try {
        const st = await scriptModule();
        st.refreshSwipeButtons?.();
        st.showSwipeButtons?.();
        await st.updateSwipeCounter?.(id);
    } catch { /* buttons refresh on the next render */ }
}

async function redraw(id, message, { media = false } = {}) {
    const c = ctx();
    try { c.updateMessageBlock(id, message); } catch { /* message gone */ }
    if (!media) return;
    try {
        const st = await scriptModule();
        const el = document.querySelector(`#chat .mes[mesid="${id}"]`);
        el?.querySelectorAll('.mes_media_wrapper, .mes_img_container').forEach((x) => x.remove());
        if (el && typeof st.appendMediaToMessage === 'function') st.appendMediaToMessage(message, window.jQuery?.fn ? window.jQuery(el) : el);
    } catch (err) {
        console.warn('[Toolbox] Could not show the new picture right away', err);
    }
}

/**
 * Streams into a message with throttled redraws. The reasoning goes into the message's own
 * reasoning block as it arrives (call stop() when done).
 */
function streamer(id, message) {
    let timer = null;
    let last = 0;
    const redraw = () => {
        if (timer) return;
        timer = setTimeout(() => {
            timer = null;
            last = Date.now();
            try { ctx().updateMessageBlock(id, message); } catch { /* gone */ }
        }, Math.max(0, 100 - (Date.now() - last))); // at most 10 redraws a second
    };
    const stopListening = onActivity((a) => {
        if ((a.phase === 'thinking' || a.phase === 'continue') && a.text) {
            setMessageReasoning(message, a.text);
            redraw();
        }
    });
    const update = (text) => {
        message.mes = text || '…';
        redraw();
    };
    update.stop = () => { stopListening(); clearTimeout(timer); timer = null; };
    return update;
}

/**
 * Fills a new swipe on the last message with a fresh result.
 * @param {number} id
 * @param {{ prepared?: boolean }} opts prepared: SillyTavern already opened the new swipe.
 */
async function newSwipe(id, { prepared = false } = {}) {
    const c = ctx();
    const message = c.chat[id];
    const tool = toolOf(message);
    if (!tool) return;
    const meta = metaOf(message);
    if (busy) {
        toast.warning('The Toolbox is already regenerating a message.', 'Toolbox');
        if (prepared) await revert(id, message);
        return;
    }

    if (!prepared) {
        // The same steps SillyTavern takes before a swipe.
        if (!Array.isArray(message.swipes) || message.swipe_id === undefined) {
            message.swipe_id = 0;
            message.swipes = [message.mes];
            message.swipe_info = [{ send_date: message.send_date, gen_started: message.gen_started, gen_finished: message.gen_finished, extra: structuredClone(message.extra ?? {}) }];
        } else {
            message.swipes[message.swipe_id] = message.mes;
            message.swipe_info ??= [];
            message.swipe_info[message.swipe_id] = { ...(message.swipe_info[message.swipe_id] ?? {}), extra: structuredClone(message.extra ?? {}) };
        }
        message.swipe_id = message.swipes.length;
        for (const key of ['media', 'inline_image', 'media_display', 'media_index', 'display_text', 'title', 'reasoning']) delete message.extra[key];
        message.mes = '…';
        await redraw(id, message);
    }
    const slot = message.swipe_id;

    busy = true;
    try { c.deactivateSendButtons?.(); } catch { /* optional */ }
    const started = new Date().toISOString();
    const stream = streamer(id, message);
    try {
        if (prepared) setMessageReasoning(message, '');
        // The tool sees the chat as it was before this message.
        const result = await withHistoryEnd(id, () => produce(tool, meta, regenState(tool, meta), stream));
        stream.stop();
        message.mes = result.text;
        setMessageReasoning(message, result.reasoning ?? '');
        message.extra.toolbox = { ...meta, stopped: !!result.stopped || undefined };
        if (result.image) await attachImage(message, result.image);
        message.gen_started = started;
        message.gen_finished = new Date().toISOString();
        message.swipes[slot] = message.mes;
        message.swipe_info ??= [];
        message.swipe_info[slot] = { send_date: message.send_date, gen_started: message.gen_started, gen_finished: message.gen_finished, extra: structuredClone(message.extra) };
        await redraw(id, message, { media: !!result.image });
        await refreshSwipes(id);
        await c.saveChat();
    } catch (err) {
        if (err?.name !== 'AbortError') {
            console.error('[Toolbox] Regenerate failed', err);
            toast.error(err?.message || String(err), `Toolbox: ${tool.name}`);
        }
        await revert(id, message);
    } finally {
        stream.stop();
        busy = false;
        try { c.activateSendButtons?.(); } catch { /* optional */ }
    }
}

/** Goes back to the last finished swipe after a failed or empty one. */
async function revert(id, message) {
    const done = Math.min(message.swipes?.length ?? 1, message.swipe_info?.length ?? 1);
    message.swipes.length = done;
    if (message.swipe_info) message.swipe_info.length = done;
    message.swipe_id = done - 1;
    message.mes = message.swipes[message.swipe_id] ?? '';
    const info = message.swipe_info?.[message.swipe_id];
    if (info?.extra) message.extra = structuredClone(info.extra);
    await redraw(id, message, { media: !!message.extra?.media?.length });
    await refreshSwipes(id);
    try { await ctx().saveChat(); } catch { /* ignore */ }
}

/** Replaces the text of a message that can't get a new swipe (yours, or an older one). Offers Undo. */
async function replace(id) {
    const c = ctx();
    const message = c.chat[id];
    const tool = toolOf(message);
    if (!tool) return;
    if (busy) {
        toast.warning('The Toolbox is already regenerating a message.', 'Toolbox');
        return;
    }
    const meta = metaOf(message);
    const before = { mes: message.mes, extra: structuredClone(message.extra) };
    const state = regenState(tool, meta);
    const title = `Toolbox: ${tool.name}`;

    const apply = async (text, image, reasoning = '') => {
        message.mes = text;
        setMessageReasoning(message, reasoning);
        if (image) await attachImage(message, image);
        if (Array.isArray(message.swipes) && message.swipe_id !== undefined) {
            message.swipes[message.swipe_id] = message.mes;
            if (message.swipe_info?.[message.swipe_id]) message.swipe_info[message.swipe_id].extra = structuredClone(message.extra);
        }
        await redraw(id, message, { media: !!image });
        await c.saveChat();
        const undo = async () => {
            if (c.chat[id] !== message) return;
            message.mes = before.mes;
            message.extra = structuredClone(before.extra);
            if (Array.isArray(message.swipes) && message.swipe_id !== undefined) message.swipes[message.swipe_id] = message.mes;
            await redraw(id, message, { media: !!message.extra?.media?.length });
            await c.saveChat();
            toast.info('Restored the previous text.', title);
        };
        toast.success('Replaced the message. Click here to undo.', title, { onClick: undo });
    };

    // Choice tools (CYOA): pick again from fresh options.
    if (tool.output.kind === 'choices') {
        const request = meta.request ?? '';
        await choicePopup(tool, request, null, (onUpdate) => withHistoryEnd(id, () => runTool(tool, state, request, { onUpdate })), null, {
            state,
            onChosen: async (text) => {
                const clean = String(text ?? '').trim();
                if (!clean) return false;
                await apply(formatOutput(tool, request, clean, state), null, lastReasoning());
                return true;
            },
        });
        return;
    }

    busy = true;
    const stream = streamer(id, message);
    try { c.deactivateSendButtons?.(); } catch { /* optional */ }
    try {
        const result = await withHistoryEnd(id, () => produce(tool, meta, state, stream));
        stream.stop();
        await apply(result.text, result.image, result.reasoning ?? '');
    } catch (err) {
        stream.stop();
        message.mes = before.mes;
        message.extra = structuredClone(before.extra);
        await redraw(id, message);
        if (err?.name !== 'AbortError') {
            console.error('[Toolbox] Regenerate failed', err);
            toast.error(err?.message || String(err), title);
        }
    } finally {
        busy = false;
        try { c.activateSendButtons?.(); } catch { /* optional */ }
    }
}

/** Regenerates a Toolbox message: a new swipe where SillyTavern allows one, otherwise a replacement. */
export async function regenerateMessage(id) {
    const c = ctx();
    const message = c.chat[id];
    if (!toolOf(message)) return;
    // A choice tool's message posted by a character (a Tool Response) can get a new swipe too.
    const swipeable = id === c.chat.length - 1 && !message.is_user;
    return swipeable ? newSwipe(id) : replace(id);
}

/* ---------------------------------------------------------- message buttons -- */

function decorate(id) {
    const c = ctx();
    const message = c.chat[id];
    const el = document.querySelector(`#chat .mes[mesid="${id}"]`);
    if (!el) return;
    const existing = el.querySelector(`.${BUTTON_CLASS}`);
    const tool = toolOf(message);
    if (!tool) {
        existing?.remove();
        return;
    }
    const swipes = id === c.chat.length - 1 && !message.is_user && tool.output.kind !== 'choices';
    const title = swipes ? `Regenerate with Toolbox (${tool.name}) as a new swipe` : `Regenerate with Toolbox (${tool.name}), replacing this text`;
    if (existing) {
        existing.title = title;
        return;
    }
    const host = el.querySelector('.extraMesButtons') ?? el.querySelector('.mes_buttons');
    if (!host) return;
    const button = document.createElement('div');
    button.className = `mes_button ${BUTTON_CLASS} fa-solid fa-arrows-rotate interactable`;
    button.tabIndex = 0;
    button.setAttribute('role', 'button');
    button.title = title;
    host.prepend(button);
}

function decorateAll() {
    const c = ctx();
    document.querySelectorAll(`#chat .${BUTTON_CLASS}`).forEach((b) => b.remove());
    for (let i = 0; i < (c.chat?.length ?? 0); i++) decorate(i);
}

/** Wires swipes, the message buttons and the generation interceptor. */
export function installSwipes() {
    const c = ctx();
    const { eventSource, eventTypes } = c;
    if (!eventSource || !eventTypes) return;

    // Called by SillyTavern before every generation that isn't a dry run (see manifest.json).
    // A character's turn may be a Tool Response (toolresponse.js); swipes of Toolbox messages
    // run the tool again.
    globalThis.toolboxGenerateInterceptor = async (_chat, _contextSize, abort, type) => {
        if (type !== 'swipe') {
            pending = null;
            await interceptTurn(abort, type);
            return;
        }
        if (!pending) return;
        const now = ctx();
        const id = now.chat.length - 1;
        const p = pending;
        pending = null;
        if (p.id !== id || p.message !== now.chat[id]) return;
        abort(true);
        // Let SillyTavern finish cancelling its own generation first.
        setTimeout(() => { newSwipe(id, { prepared: true }); }, 0);
    };

    if (eventTypes.MESSAGE_SWIPED) {
        eventSource.on(eventTypes.MESSAGE_SWIPED, (mesId) => {
            const now = ctx();
            const id = Number(mesId);
            const message = now.chat[id];
            pending = null;
            // A new swipe is being opened: its slot doesn't exist yet.
            if (message && toolOf(message) && id === now.chat.length - 1 && message.swipe_id >= (message.swipes?.length ?? 1)) {
                pending = { id, message };
            }
            setTimeout(() => decorate(id), 0);
        });
    }
    const later = (id) => setTimeout(() => (id === undefined ? decorateAll() : (decorate(Number(id)), decorate(Number(id) - 1))), 0);
    for (const name of ['CHARACTER_MESSAGE_RENDERED', 'USER_MESSAGE_RENDERED', 'MESSAGE_UPDATED', 'MESSAGE_EDITED']) {
        if (eventTypes[name]) eventSource.on(eventTypes[name], (id) => later(id));
    }
    for (const name of ['CHAT_CHANGED', 'MORE_MESSAGES_LOADED', 'MESSAGE_DELETED']) {
        if (eventTypes[name]) eventSource.on(eventTypes[name], () => later());
    }

    const onActivate = (e) => {
        const button = e.target.closest?.(`.${BUTTON_CLASS}`);
        if (!button) return;
        if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation();
        const id = Number(button.closest('.mes')?.getAttribute('mesid'));
        if (Number.isInteger(id)) regenerateMessage(id);
    };
    document.addEventListener('click', onActivate, true);
    document.addEventListener('keydown', onActivate, true);
    decorateAll();
}
