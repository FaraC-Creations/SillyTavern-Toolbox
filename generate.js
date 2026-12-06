/**
 * Prompt building, generation and posting results to the chat.
 *
 * Tools are sent "in the story" through the Extension Framework (sendInStory): SillyTavern's full
 * chat prompt (character card, persona, world info, history, preset) with the tool prompt as the
 * final instruction, in the speaker role chosen for the tool. Tools with their own message list
 * (Picture, custom tools with a context selector) and the picture module's requests are "focused" requests
 * (the framework's send, with the Toolbox's connection setting). The framework handles streaming,
 * reasoning, the strict message layout and Stop.
 */

import { getSettings, getPrompt, getTemplate, getChoices, resolve, getToolState } from './settings.js';
import { getTool } from './registry.js';
import { toolReasoning, toolContinues } from './reasoning.js';
import { fitContext, describeTrim, getHistoryEnd } from './context.js';
import { constantsModule } from './st.js';
import { EXT, fw, toast, continueText } from './fw.js';

const ctx = () => SillyTavern.getContext();

/** Aborts the Toolbox's running request, if one is running. */
let currentAbort = null;
/** True while a result streams into the chat (SillyTavern's Stop then stops it). */
let streamingToChat = false;

/** Placeholder pattern: {{name}} with optional spaces, case-insensitive. */
const placeholder = (name) => new RegExp(`\\{\\{\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\}\\}`, 'gi');

/**
 * Text an option contributes to its {{placeholder}}.
 * @param {object} opt Option definition.
 * @param {any} value Current value.
 */
export function optionText(opt, value) {
    switch (opt.type) {
        case 'select': {
            const choices = getChoices(opt);
            const choice = choices.find((c) => c.value === value) ?? choices[0];
            if (!choice) return '';
            return choice.prompt ?? choice.label ?? String(choice.value);
        }
        case 'checkbox':
            return value ? (opt.prompt ?? 'yes') : (opt.promptOff ?? '');
        case 'number':
            if (typeof opt.format === 'function') return opt.format(value);
            return String(value ?? '');
        default:
            return String(value ?? '');
    }
}

/**
 * Replaces the tool's own placeholders. Pure: no SillyTavern macros here.
 * @param {string} text Template text.
 * @param {object} tool Tool definition.
 * @param {Record<string, any>} values Option values.
 * @param {string} request Request text.
 */
export function fillPlaceholders(text, tool, values, request, extra = {}) {
    let out = String(text ?? '');
    // The tool's own placeholders win over an option with the same name.
    for (const [name, value] of Object.entries(extra || {})) {
        out = out.replace(placeholder(name), () => String(value ?? ''));
    }
    for (const opt of tool.options) {
        if (opt.noPlaceholder) continue;
        out = out.replace(placeholder(opt.id), () => optionText(opt, values[opt.id]));
    }
    out = out.replace(placeholder('request'), () => request);
    // Lines left empty by unused placeholders collapse to one blank line.
    return out.replace(/\n{3,}/g, '\n\n').trim();
}

/** Runs SillyTavern macros ({{char}}, {{user}}, ...) over a string. */
export function macros(text) {
    try {
        return ctx().substituteParams(String(text ?? ''));
    } catch {
        return String(text ?? '');
    }
}

/**
 * Resolves the request text: user input, else the tool default.
 * @returns {string} The request, with macros applied. Empty if none.
 */
export function resolveRequest(tool, raw) {
    const text = String(raw ?? '').trim() || String(tool.request.default ?? '').trim();
    return text ? macros(text) : '';
}

/** The tool's own extra placeholders ({{name}} → text), which may depend on its options. */
export async function toolPlaceholders(tool, values, request) {
    if (typeof tool.placeholders !== 'function') return {};
    try {
        return (await tool.placeholders(values, request)) || {};
    } catch (err) {
        console.error(`[Toolbox] ${tool.id}: placeholders failed`, err);
        return {};
    }
}

/** Builds the final prompt string for a tool. */
export async function buildPrompt(tool, state, request) {
    const extra = await toolPlaceholders(tool, state.values, request);
    let text = getPrompt(tool, state);
    // Options such as the word target still apply when an edited prompt lost their placeholder.
    for (const opt of tool.options) {
        if (!opt.appendIfMissing || placeholder(opt.id).test(text)) continue;
        const add = opt.id in extra ? String(extra[opt.id] ?? '') : optionText(opt, state.values[opt.id]);
        if (add.trim()) text = `${text.trimEnd()}\n\n${add.trim()}`;
    }
    return macros(fillPlaceholders(text, tool, state.values, request, extra));
}

/** Tokens a tool's answer needs for its word target, or 0 without one. */
export function wordTokens(tool, values) {
    const opt = tool.options.find((o) => o.id === 'words' && typeof o.tokens === 'function');
    const n = Number(values?.words);
    if (!opt || values?.words === '' || !Number.isFinite(n) || n <= 0) return 0;
    return opt.tokens(n, values);
}

/**
 * Fills the output template with the request and the model's output.
 * @param {object} [state] Whose format and option values to use (default: the tool's saved settings).
 */
export function formatOutput(tool, request, output, state = null) {
    const template = state ? getTemplate(tool, state) : getTemplate(tool);
    const values = state?.values ?? getStateValuesSafe(tool);
    // {{output}} is replaced last and literally, so text inside it is never re-processed.
    const withRequest = macros(fillPlaceholders(template, tool, values, request).replace(placeholder('output'), '\u0000OUT\u0000'));
    return withRequest.replace(/\u0000OUT\u0000/g, () => output);
}

function getStateValuesSafe(tool) {
    const s = getSettings();
    return s.tools?.[tool.id]?.values ?? {};
}

/** Checks that a generation can start. Throws a readable error if not. */
export function assertReady() {
    const c = ctx();
    if (c.characterId === undefined && !c.groupId) throw new Error('Open a chat first.');
    if (c.onlineStatus === 'no_connection') throw new Error('Not connected to an API. Connect in API Connections first.');
}

/** True when Chat Completion is the active API (speaker roles only work there). */
export function isChatCompletion() {
    return ctx().mainApi === 'openai';
}

/** True when replies should stream: Chat Completion with streaming switched on. */
export function isStreaming() {
    const c = ctx();
    return c.mainApi === 'openai' && !!c.chatCompletionSettings?.stream_openai;
}

/** Removes reasoning blocks some models write inline (the framework's). */
export const stripReasoning = (text) => fw().generation.stripReasoning(text);

/*
 * Reasoning activity, for the "Thinking…" status and the reasoning boxes:
 * { phase: 'thinking'|'writing'|'retry'|'continue'|'waiting', words, text, seconds, reason, attempt, of }.
 * 'thinking' and 'continue' carry all the reasoning so far in `text`.
 */
export const activity = new EventTarget();
function emitActivity(phase, words = 0, extra = {}) {
    activity.dispatchEvent(new CustomEvent('activity', { detail: { phase, words, ...extra } }));
}
/** Listens to reasoning activity; returns a function that stops listening. */
export function onActivity(listener) {
    const handler = (e) => listener(e.detail);
    activity.addEventListener('activity', handler);
    return () => activity.removeEventListener('activity', handler);
}
/** The reasoning of the latest tool run ('' when the model didn't reason). */
let runThought = '';
/** The tool and settings of the latest run (kept on the message it posts). */
let lastRun = null;
export const lastReasoning = () => runThought;
const reportReasoning = (r) => {
    if ((r?.phase === 'thinking' || r?.phase === 'continue') && r.text) runThought = String(r.text);
    emitActivity(r?.phase ?? 'writing', r?.words ?? 0, { seconds: r?.seconds, reason: r?.reason, text: r?.text, attempt: r?.attempt, of: r?.of, answerNow: r?.answerNow ?? null });
};

/** Puts reasoning in a chat message, where SillyTavern shows it in its own reasoning block (it follows Auto-Expand). */
export function setMessageReasoning(message, reasoning) {
    message.extra = message.extra ?? {};
    const r = String(reasoning ?? '').trim();
    if (r) message.extra.reasoning = r;
    else delete message.extra.reasoning;
}

/**
 * Limits how often streamed text is shown to 10 times a second (each update redraws the
 * window, which some blurred themes make expensive). flush() shows the latest at once and
 * must be called before the final text is set, so a late update can't overwrite it.
 */
export function throttle(fn, ms = 100) {
    let last = 0;
    let timer = null;
    let pending;
    const run = () => {
        timer = null;
        last = Date.now();
        fn(pending);
    };
    const call = (value) => {
        pending = value;
        if (timer) return;
        timer = setTimeout(run, Math.max(0, ms - (Date.now() - last)));
    };
    call.flush = () => {
        if (!timer) return;
        clearTimeout(timer);
        run();
    };
    call.cancel = () => {
        clearTimeout(timer);
        timer = null;
    };
    return call;
}

/**
 * Sends a focused message list (the Toolbox's connection and reasoning settings). Streams when
 * streaming is on. Resolves to the text (reasoning removed); a stop throws an AbortError whose
 * `partial` holds the text so far.
 * @param {object[]} messages
 * @param {{ responseLength?: number, onUpdate?: (text: string) => void, signal?: AbortSignal, reasoning?: string, inChat?: boolean, label?: string }} [opts]
 */
export async function sendMessages(messages, { responseLength, onUpdate, signal, reasoning, inChat = streamingToChat, label = '', continues } = {}) {
    return fw().generation.sendText(messages, {
        ext: EXT, responseLength, onUpdate, onReasoning: reportReasoning, signal, reasoning, inChat, label,
        ...(continues !== undefined ? { continues } : {}),
    });
}

/** Who a tool run is about, for other extensions (decision C3): its subject character or persona. */
function runAbout(tool, state, request) {
    const c = ctx();
    const actors = getChatActors();
    const toPerson = (actor) => {
        if (!actor) return null;
        if (actor.kind === 'persona') return { kind: 'persona' };
        if (actor.key === 'character') return c.characters?.[c.characterId]?.avatar ? { kind: 'character', id: c.characters[c.characterId].avatar } : null;
        if (actor.key.startsWith('member:')) return { kind: 'character', id: actor.key.slice(7) };
        return null;
    };
    const about = [];
    if (tool.request?.picker) {
        // Mindview, CYOA: the character or persona picked for the request (empty: you).
        const name = String(request ?? '').trim().toLowerCase();
        const actor = name ? actors.find((a) => a.name.trim().toLowerCase() === name) : actors.find((a) => a.kind === 'persona');
        const person = toPerson(actor);
        if (person) about.push(person);
    }
    const target = state.values?.target;
    if (typeof target === 'string') {
        // Direct: the one being directed.
        const person = target === 'user' ? { kind: 'persona' } : toPerson(actors.find((a) => a.key === target || a.postAs === target));
        if (person) about.push(person);
    }
    return about;
}

/** Who posts the result, as the framework's story runs describe it. */
function postedAsFor(postAs) {
    const c = ctx();
    if (postAs === 'user') return { kind: 'persona' };
    if (postAs === 'character') return { kind: 'character', id: c.characters?.[c.characterId]?.avatar };
    if (typeof postAs === 'string' && postAs.startsWith('member:')) return { kind: 'character', id: postAs.slice(7) };
    return { kind: 'narrator' };
}

/**
 * Generates a tool's output.
 * - Tools with buildMessages() (Picture, custom tools with context) send their own focused
 *   message list, with the chosen context fitted into your Max context.
 * - Otherwise the prompt goes "in the story" (the framework's sendInStory).
 * @param {object} tool
 * @param {object} state
 * @param {string} request
 * @param {{ onUpdate?: (text: string) => void, inChat?: boolean }} [opts] inChat: shown in the chat, so SillyTavern's Stop stops it.
 * @returns {Promise<string>} Cleaned model output. Throws AbortError (with .partial) if stopped.
 */
export async function runTool(tool, state, request, { onUpdate, inChat = streamingToChat } = {}) {
    assertReady();
    runThought = '';
    lastRun = { toolId: tool.id, values: state.values, role: state.role };
    const prompt = await buildPrompt(tool, state, request);
    const options = { ...(resolve(tool.generateOptions, state.values) || {}) };
    const forWords = wordTokens(tool, state.values);
    if (forWords) options.responseLength = atLeastTokens(Math.max(Number(options.responseLength) || 0, forWords));
    const controller = new AbortController();
    currentAbort = controller;
    const reasoning = toolReasoning(state);
    const continues = toolContinues(state);
    const story = fw().hooks.beginStoryRun({
        ext: EXT,
        tool: tool.id,
        about: runAbout(tool, state, request),
        spokenAs: state.role,
        postedAs: tool.output?.kind === 'post' ? postedAsFor(state.postAs) : null,
    });
    const io = { responseLength: options.responseLength, onUpdate, signal: controller.signal, reasoning, inChat, label: tool.name, continues };
    try {
        if (typeof tool.buildMessages === 'function') {
            const raw = await tool.buildMessages(prompt, state.values, request, state);
            const reserve = fw().tokens.answerRoom(options.responseLength, { ext: EXT });
            let fitted = await fitContext(raw, { reserve });
            reportTrim(tool, fitted);
            let text;
            try {
                text = await sendMessages(fitted.messages, io);
            } catch (err) {
                if (!fitted.used || controller.signal.aborted || !fw().errors.isContextTooLong(err)) throw err;
                // The provider says the request is longer than the model takes (Max context set too high?):
                // once more with less room for the context.
                console.warn('[Toolbox] The request was too long for the model; trying again with a shorter context.', err);
                fitted = await fitContext(raw, { reserve, scale: 0.6 });
                toast.warning(`The model said the request was too long for it, so ${tool.name ?? 'the tool'} tried again with a shorter context. Your Max context setting (${fitted.max.toLocaleString()} tokens) may be higher than this model accepts.${describeTrim(fitted.report) ? ` ${describeTrim(fitted.report)}` : ''}`, 'Toolbox');
                text = await sendMessages(fitted.messages, io);
            }
            return cleanOutput(text);
        }
        const text = await fw().generation.sendInStoryText(prompt, {
            ext: EXT,
            role: state.role,
            responseLength: options.responseLength,
            generateOptions: options,
            onUpdate,
            onReasoning: reportReasoning,
            signal: controller.signal,
            reasoning,
            inChat,
            label: tool.name,
            // A regeneration sees the chat only up to the message it replaces.
            before: getHistoryEnd(),
            ...(continues !== undefined ? { continues } : {}),
        });
        return cleanOutput(text);
    } finally {
        story.end();
        if (currentAbort === controller) currentAbort = null;
    }
}

/** Whether an error says the request is longer than the model's context window. */
export const isContextTooLong = (err) => fw().errors.isContextTooLong(err);

/** Tells the user (once per run) what was left out to fit the context. */
function reportTrim(tool, fitted) {
    const what = describeTrim(fitted.report);
    if (!what) return;
    console.info(`[Toolbox] ${tool.id}: context trimmed to fit ${fitted.budget} tokens (Max context ${fitted.max}).`, fitted.report);
    toast.info(`The chosen context was longer than fits in your Max context (${fitted.max.toLocaleString()} tokens), so some was trimmed. ${what}`, `${tool.name ?? 'Toolbox'}: context trimmed`);
}

/**
 * Sends a message list for the picture module (Picture's two stages, portraits) with the
 * Toolbox's settings. Stop (the panel's) stops it too.
 * @param {object[]} messages
 * @param {{ onUpdate?: (text: string) => void, onReasoning?: Function, signal?: AbortSignal, reasoning?: string, responseLength?: number }} [opts]
 */
export async function sendForKit(messages, { onUpdate, onReasoning, signal, reasoning, responseLength = 800 } = {}) {
    const stopListening = onReasoning ? onActivity((a) => onReasoning(a)) : null;
    const controller = new AbortController();
    const forward = () => controller.abort();
    signal?.addEventListener('abort', forward, { once: true });
    if (signal?.aborted) controller.abort();
    const previous = currentAbort;
    currentAbort = controller;
    try {
        return await sendMessages(messages, { responseLength: atLeastTokens(responseLength), onUpdate, signal: controller.signal, reasoning, label: 'Picture' });
    } finally {
        stopListening?.();
        signal?.removeEventListener('abort', forward);
        if (currentAbort === controller) currentAbort = previous;
    }
}

/** Stops the running generation (the Toolbox's, or SillyTavern's quiet one). */
export function stopRun() {
    currentAbort?.abort();
    try {
        ctx().stopGeneration();
    } catch (err) {
        console.warn('[Toolbox] stopGeneration failed', err);
    }
}

/**
 * A response length of at least `tokens`, never less than the preset's own setting.
 * Used by tools whose single answer is long (Lore, Character).
 */
export function atLeastTokens(tokens) {
    const preset = Number(ctx().chatCompletionSettings?.openai_max_tokens) || 0;
    return Math.max(preset, Math.round(tokens));
}

/**
 * Reads <tag>…</tag> from a model answer. Tolerates a missing closing tag
 * (stops at the next known tag or the end), stray whitespace and case.
 * @param {string} text
 * @param {string} tag
 * @param {string[]} [others] Other tag names that end an unclosed section.
 * @returns {string|null} The trimmed text, or null if the tag is absent.
 */
export function extractTag(text, tag, others = []) {
    const src = String(text ?? '');
    const open = new RegExp(`<\\s*${tag}\\s*>`, 'i').exec(src);
    if (!open) return null;
    const rest = src.slice(open.index + open[0].length);
    const ends = [new RegExp(`<\\s*/\\s*${tag}\\s*>`, 'i'), ...others.map((o) => new RegExp(`<\\s*/?\\s*${o}\\s*>`, 'i'))];
    let end = rest.length;
    for (const re of ends) {
        const m = re.exec(rest);
        if (m && m.index < end) end = m.index;
    }
    return rest.slice(0, end).trim();
}

/** Trims whitespace and stray surrounding code fences. */
export function cleanOutput(text) {
    let out = String(text ?? '').trim();
    const fence = out.match(/^```[a-z]*\n([\s\S]*?)\n```$/i);
    if (fence) out = fence[1].trim();
    return out;
}

/**
 * Splits a list-style answer into separate options.
 * @param {string} text Model output.
 * @param {number} count Maximum number of options.
 * @returns {string[]}
 */
export function parseChoices(text, count = 4) {
    const lines = String(text ?? '')
        .split(/\r?\n/)
        .map((line) => line.trim()
            .replace(/^(?:[-*•–]+|\d+\s*[.):-]|\(?[a-h][.)]|option\s*\d+\s*[:.-])\s*/i, '')
            .replace(/^\*\*(.+)\*\*$/, '$1')
            .replace(/^["“”'[(]+|["“”'\])]+$/g, '')
            .trim())
        .filter((line) => line && !/:$/.test(line) && line.length > 3);
    return [...new Set(lines)].slice(0, Math.max(1, count));
}

let timestampFn = null;
async function timestamp() {
    if (!timestampFn) {
        try {
            const mod = await import('../../../RossAscends-mods.js');
            timestampFn = typeof mod.getMessageTimeStamp === 'function' ? mod.getMessageTimeStamp : null;
        } catch {
            timestampFn = null;
        }
        timestampFn ??= () => new Date().toISOString();
    }
    return timestampFn();
}

/** Builds a chat message object for a poster value ('narrator', 'user', 'character', 'member:…'). */
/**
 * The tool's settings at the time of posting, kept with the message so a swipe
 * or "Regenerate" can make it again the same way.
 */
/**
 * What a posted message keeps for regenerating it: the values and role of the run that made it
 * (a Tool Response's or a quick pop-up's, not only the saved settings), and who posted it.
 */
function withSettings(meta, as) {
    const out = { ...meta };
    const tool = out.tool ? getTool(out.tool) : null;
    if (tool && out.values === undefined) {
        try {
            const state = lastRun?.toolId === tool.id ? lastRun : getToolState(tool);
            out.values = JSON.parse(JSON.stringify(state.values ?? {}));
            out.role = state.role;
        } catch { /* regenerates with the current settings */ }
    }
    if (tool && out.postAs === undefined && typeof as === 'string' && as) out.postAs = as;
    return out;
}

async function buildMessage({ text, as, hiddenFromAI, meta = {}, reasoning = '' }) {
    const c = ctx();
    if (c.characterId === undefined && !c.groupId) throw new Error('Open a chat first.');
    const poster = resolvePoster(as);
    const message = {
        name: '',
        is_user: poster.kind === 'user',
        is_system: !!hiddenFromAI,
        send_date: await timestamp(),
        mes: text,
        extra: { toolbox: withSettings(meta, as) },
    };
    setMessageReasoning(message, reasoning);
    if (poster.kind === 'user') {
        message.name = c.name1;
    } else if (poster.kind === 'character') {
        message.name = poster.name;
        if (poster.avatar) {
            message.original_avatar = poster.avatar;
            try { message.force_avatar = c.getThumbnailUrl('avatar', poster.avatar); } catch { /* use default avatar */ }
        }
    } else {
        message.name = narratorName();
        message.force_avatar = 'img/five.png';
        message.extra.type = 'narrator';
    }
    return message;
}

async function announce(message, id) {
    const { eventSource, eventTypes } = ctx();
    await eventSource.emit(message.is_user ? eventTypes.MESSAGE_SENT : eventTypes.MESSAGE_RECEIVED, id, 'extension');
}

async function announceRendered(message, id) {
    const { eventSource, eventTypes } = ctx();
    await eventSource.emit(message.is_user ? eventTypes.USER_MESSAGE_RENDERED : eventTypes.CHARACTER_MESSAGE_RENDERED, id, 'extension');
}

/**
 * Adds a message to the current chat.
 * @param {object} args
 * @param {string} args.text Message text.
 * @param {string} args.as Who posts it ('narrator', 'user', 'character', 'member:<avatar>').
 * @param {boolean} args.hiddenFromAI Hide from the AI (a "ghost" message the user can unhide).
 * @param {object} [args.meta] Extra info saved in message.extra.toolbox.
 * @param {{ url: string, title?: string }} [args.image] An image to attach (shown like Image Generation's pictures).
 * @param {string} [args.reasoning] The model's reasoning for it (SillyTavern's reasoning block).
 * @returns {Promise<number>} The new message id.
 */
export async function postToChat({ text, as, hiddenFromAI, meta = {}, image = null, reasoning = '' }) {
    const c = ctx();
    const message = await buildMessage({ text, as, hiddenFromAI, meta, reasoning });
    if (image?.url) await attachImage(message, image);
    c.chat.push(message);
    const id = c.chat.length - 1;
    await announce(message, id);
    c.addOneMessage(message);
    await announceRendered(message, id);
    await c.saveChat();
    if (image?.url) {
        try { c.scrollOnMediaLoad?.(); } catch { /* not important */ }
    }
    return id;
}

/** Adds an image to a message in SillyTavern's media format (as Image Generation does). */
export async function attachImage(message, { url, title = '' }) {
    let k = {};
    try {
        k = await constantsModule();
    } catch { /* use the plain values */ }
    message.extra.media = [{
        url,
        type: k.MEDIA_TYPE?.IMAGE ?? 'image',
        title,
        source: k.MEDIA_SOURCE?.GENERATED ?? 'generated',
    }];
    message.extra.media_display = k.MEDIA_DISPLAY?.GALLERY ?? 'gallery';
    message.extra.media_index = 0;
    message.extra.inline_image = false;
}

/**
 * Streams a new message into the chat as it is written.
 * Shows SillyTavern's Stop button while it runs; Stop keeps what was written so far.
 * @param {object} args
 * @param {string} args.as Poster value.
 * @param {boolean} args.hiddenFromAI
 * @param {object} [args.meta]
 * @param {(onUpdate: (text: string) => void) => Promise<string>} args.generate Produces the text.
 * @param {(text: string) => string} [args.finalize] Applied once the text is complete (wrappers etc.).
 * @param {boolean} [args.keepButtons] Leave SillyTavern's send/stop buttons alone (inside a character's turn).
 * @returns {Promise<number|null>} The message id, or null if nothing was written.
 */
export async function streamToChat({ as, hiddenFromAI, meta = {}, generate, finalize = (t) => t, keepButtons = false }) {
    const c = ctx();
    const message = await buildMessage({ text: '…', as, hiddenFromAI, meta });
    c.chat.push(message);
    const id = c.chat.length - 1;
    c.addOneMessage(message);
    // keepButtons: during a character's turn (a Tool Response), SillyTavern's own generation owns the buttons.
    if (!keepButtons) {
        try { c.deactivateSendButtons?.(); } catch { /* optional */ }
    }

    let last = 0;
    let timer = null;
    const render = () => {
        timer = null;
        last = Date.now();
        try { c.updateMessageBlock(id, message); } catch { /* message removed */ }
    };
    // While the model reasons, the message says so: "Thinking… (120 words)".
    let thinkingLabel = '';
    const onUpdate = (text) => {
        message.mes = text || thinkingLabel || '…';
        if (timer) return;
        timer = setTimeout(render, Math.max(0, 100 - (Date.now() - last)));
    };
    const stopListening = onActivity((a) => {
        // The reasoning goes in the message's own reasoning block, as it arrives.
        if ((a.phase === 'thinking' || a.phase === 'continue') && a.text) {
            setMessageReasoning(message, a.text);
            if (!timer) timer = setTimeout(render, Math.max(0, 100 - (Date.now() - last)));
        }
        if (a.phase === 'thinking') thinkingLabel = `*Thinking… (${a.words} ${a.words === 1 ? 'word' : 'words'})*`;
        else if (a.phase === 'waiting') thinkingLabel = `*No response for ${a.seconds} s…*`;
        else if (a.phase === 'continue') thinkingLabel = `*${continueText(a)}*`;
        else if (a.phase === 'retry') {
            thinkingLabel = a.reason === 'stall' ? '*The AI stopped responding; sending again…*'
                : a.reason === 'cutoff' ? '*Little room was left after reasoning; asking for the answer without it…*'
                    : '*No answer after reasoning; asking again without it…*';
        }
        else thinkingLabel = '';
        if (thinkingLabel && (message.mes === '…' || /^\*(Thinking|No answer after reasoning|No response for|The AI stopped responding|Reasoning stopped before an answer|Little room was left after reasoning)/.test(message.mes))) onUpdate('');
    });

    let text = '';
    let stopped = false;
    const wasStreaming = streamingToChat;
    streamingToChat = true; // SillyTavern's Stop stops it (decision D26)
    try {
        text = await generate(onUpdate);
    } catch (err) {
        if (err?.name !== 'AbortError') {
            if (timer) clearTimeout(timer);
            removeMessage(id);
            throw err;
        }
        stopped = true;
        text = err.partial ?? '';
    } finally {
        streamingToChat = wasStreaming;
        stopListening();
        if (timer) clearTimeout(timer);
        if (!keepButtons) {
            try { c.activateSendButtons?.(); } catch { /* optional */ }
        }
    }
    if (!String(text).trim()) {
        removeMessage(id);
        return null;
    }
    message.mes = finalize(String(text).trim());
    // The settings of the run that wrote it (the message was made before the run started).
    if (meta.values === undefined && message.extra.toolbox?.tool) {
        const kept = withSettings({ tool: message.extra.toolbox.tool }, as);
        Object.assign(message.extra.toolbox, { values: kept.values, role: kept.role });
    }
    if (stopped) message.extra.toolbox.stopped = true;
    try { c.updateMessageBlock(id, message); } catch { /* ignore */ }
    await announce(message, id);
    await announceRendered(message, id);
    await c.saveChat();
    return id;
}

function removeMessage(id) {
    const c = ctx();
    try {
        if (id === c.chat.length - 1 && typeof c.deleteLastMessage === 'function') {
            c.deleteLastMessage();
            return;
        }
    } catch { /* fall through */ }
    c.chat.splice(id, 1);
    document.querySelector(`#chat .mes[mesid="${id}"]`)?.remove();
}

/** Name shown on Narrator messages. */
export function narratorName() {
    return getSettings().narratorName?.trim() || 'Narrator';
}

/** Character names that count as the narrator (besides the narrator name from the settings). */
export const NARRATOR_NAMES = ['narrator', 'game master', 'gm', 'dungeon master', 'dm', 'storyteller'];

/**
 * A character in this chat who is the narrator (named "Narrator", "Game Master", "GM",
 * "Dungeon Master", "DM", "Storyteller", or the narrator name from the settings).
 * Narrator posts then come from them.
 * @returns {{ name: string, avatar?: string } | null}
 */
export function narratorCharacter() {
    const c = ctx();
    const names = new Set([...NARRATOR_NAMES, narratorName().toLowerCase()]);
    if (c.groupId) {
        const group = c.groups?.find((g) => String(g.id) === String(c.groupId));
        for (const avatar of group?.members ?? []) {
            const ch = c.characters?.find((x) => x.avatar === avatar);
            if (ch?.name && names.has(ch.name.trim().toLowerCase())) return { name: ch.name, avatar };
        }
        return null;
    }
    if (c.characterId !== undefined && c.name2 && names.has(c.name2.trim().toLowerCase())) return { name: c.name2 };
    return null;
}

/**
 * People in the current chat: the active persona plus the chat's character(s).
 * Each entry says which "post as" value speaks as that person.
 * @returns {{ key: string, name: string, kind: 'persona'|'character', postAs: string }[]}
 */
export function getChatActors() {
    const c = ctx();
    const actors = [];
    if (c.name1) actors.push({ key: 'persona', name: c.name1, kind: 'persona', postAs: 'user' });
    const narrator = narratorCharacter();
    const isNarrator = (name) => !!narrator && name === narrator.name;
    if (c.groupId) {
        const group = c.groups?.find((g) => String(g.id) === String(c.groupId));
        for (const avatar of group?.members ?? []) {
            const ch = c.characters?.find((x) => x.avatar === avatar);
            if (!ch?.name) continue;
            // A "Narrator" character speaks through the Narrator option.
            actors.push(isNarrator(ch.name)
                ? { key: `member:${avatar}`, name: ch.name, kind: 'character', postAs: 'narrator', narrator: true }
                : { key: `member:${avatar}`, name: ch.name, kind: 'character', postAs: `member:${avatar}` });
        }
    } else if (c.characterId !== undefined && c.name2) {
        actors.push(isNarrator(c.name2)
            ? { key: 'character', name: c.name2, kind: 'character', postAs: 'narrator', narrator: true }
            : { key: 'character', name: c.name2, kind: 'character', postAs: 'character' });
    }
    return actors;
}

/**
 * The "post to chat as" choices for the current chat.
 * @returns {{ value: string, label: string }[]}
 */
export function getPostAsChoices() {
    const c = ctx();
    const name = narratorName();
    const choices = [{ value: 'narrator', label: name === 'Narrator' ? 'Narrator' : `Narrator (${name})` }];
    for (const a of getChatActors()) {
        if (a.kind === 'character' && !a.narrator) choices.push({ value: a.postAs, label: `Character (${a.name})` });
    }
    choices.push({ value: 'user', label: `User (${c.name1})` });
    return choices;
}

/** The choice to show for a saved poster value when it doesn't exist in this chat. */
export function displayPostAs(value) {
    const values = getPostAsChoices().map((x) => x.value);
    if (values.includes(value)) return value;
    if (String(value).startsWith('member:') && values.includes('character')) return 'character';
    return 'narrator';
}

/**
 * Works out who actually posts for a saved poster value in the current chat.
 * @param {string} as
 * @returns {{ kind: 'narrator'|'user'|'character', name?: string, avatar?: string }}
 */
export function resolvePoster(as) {
    const c = ctx();
    const value = displayPostAs(as);
    if (value === 'user') return { kind: 'user' };
    if (value === 'narrator') {
        const narrator = narratorCharacter();
        return narrator ? { kind: 'character', ...narrator } : { kind: 'narrator' };
    }
    if (value === 'character') return { kind: 'character', name: c.name2 };
    if (value.startsWith('member:')) {
        const avatar = value.slice('member:'.length);
        const ch = c.characters?.find((x) => x.avatar === avatar);
        if (ch) return { kind: 'character', name: ch.name, avatar };
    }
    return { kind: 'narrator' };
}

/** Asks the AI for its normal next reply. */
export function triggerReply() {
    try {
        ctx().generate('normal');
    } catch (err) {
        console.error('[Toolbox] could not trigger a reply', err);
    }
}
