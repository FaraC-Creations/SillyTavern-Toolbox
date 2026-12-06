/**
 * Chosen context for tools that write with a focused prompt instead of the full roleplay prompt
 * (Picture, and custom tools with a context selector): recent messages, character cards,
 * personas and lorebook entries. The panel is the Extension Framework's "Context sent to the AI"
 * (decision D31): lorebook chips that open their entries, characters and personas, the message
 * slider and a token estimate. The choice is kept per tool in the chat file; until you change
 * it, a default is used (see defaultContext). Lorebooks start with their constant entries and
 * the entries the recent chat would trigger (Toolbox tools are about the chat).
 */

import { h, icon } from './dom.js';
import { lorebookNames, globalLorebooks, chatLorebook, characterLorebooks } from './lorebooks.js';
import { getChatValue, setChatValue } from './chatstate.js';
import { NARRATOR_NAMES, narratorName } from './generate.js';
import { EXT, fw } from './fw.js';

const ctx = () => SillyTavern.getContext();

/** Recent messages included by default. */
export const DEFAULT_MESSAGES = 5;

/** Key for the open chat. */
export function chatKey() {
    const c = ctx();
    let id = '';
    try { id = c.getCurrentChatId?.() ?? ''; } catch { /* no chat */ }
    if (!id) id = c.chatId ?? '';
    const owner = c.groupId ? `group:${c.groupId}` : (c.characterId !== undefined && c.characterId !== null ? `char:${c.characters?.[c.characterId]?.avatar ?? c.characterId}` : '');
    return `${owner}|${id}`;
}

const strings = (list) => (Array.isArray(list) ? [...new Set(list.filter((x) => typeof x === 'string'))] : []);

/** Whether a name is a narrator's ("Narrator", "Game Master", "GM", "DM"…, or the narrator name). */
function isNarratorName(name) {
    const n = String(name ?? '').trim().toLowerCase();
    return NARRATOR_NAMES.includes(n) || n === narratorName().toLowerCase();
}

/** The current persona's id, or null. */
const currentPersona = () => fw().context.currentPersona();

/**
 * The default context for a chat: the last 5 messages, your persona, every character except
 * narrators, and the global, chat and those characters' lorebooks. Recalculated each time, so
 * characters added to the chat are included.
 */
export function defaultContext() {
    const chars = chatCharacters().filter((ch) => !isNarratorName(ch.name));
    const books = [...globalLorebooks(), chatLorebook(), ...chars.flatMap((ch) => characterLorebooks(ch.avatar))].filter(Boolean);
    const persona = currentPersona();
    return fw().context.normalizeContextOptions({
        chat: true,
        chatMessages: DEFAULT_MESSAGES,
        chars: chars.map((ch) => ch.avatar),
        personas: persona ? [persona] : [],
        books: strings(books),
        picks: {},
    });
}

/**
 * A tool's context choice in this chat (the framework's context options): what you chose
 * (saved in the chat once you change anything), or the default. `custom` says which.
 */
export function getContextSelection(toolId) {
    const saved = getChatValue(toolId, 'context');
    if (saved && typeof saved === 'object') {
        return { ...fw().context.normalizeContextOptions(saved), custom: true };
    }
    return { ...defaultContext(), custom: false };
}

/** Saves a tool's context choice for this chat (null goes back to the default). */
export function setContextSelection(toolId, sel) {
    if (!sel) {
        setChatValue(toolId, 'context', undefined);
        return;
    }
    const { custom: _custom, ...options } = sel;
    setChatValue(toolId, 'context', structuredClone(fw().context.normalizeContextOptions(options)));
}

/** Characters in the current chat: [{ avatar, name }]. */
export function chatCharacters() {
    const c = ctx();
    if (c.groupId) {
        const group = c.groups?.find((g) => String(g.id) === String(c.groupId));
        return (group?.members ?? []).map((avatar) => {
            const ch = c.characters?.find((x) => x.avatar === avatar);
            return ch ? { avatar, name: ch.name } : null;
        }).filter(Boolean);
    }
    const ch = c.characters?.[c.characterId];
    return ch ? [{ avatar: ch.avatar, name: ch.name }] : [];
}

function substitute(text, charName) {
    const c = ctx();
    try {
        return c.substituteParams(String(text ?? ''), c.name1, charName);
    } catch {
        return String(text ?? '');
    }
}

const stripMarkup = (text) => String(text ?? '')
    .replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/**
 * Where the chat ends for the run in progress: regenerating a message sees only the messages
 * before it, as when it was first made. null = the whole chat.
 */
let historyEnd = null;

/** The index the chat is cut at for this run (null: none). */
export const getHistoryEnd = () => historyEnd;

/** Runs fn with the chat cut before message `index` (for regenerations). */
export async function withHistoryEnd(index, fn) {
    const before = historyEnd;
    historyEnd = Number.isInteger(index) ? index : null;
    try {
        return await fn();
    } finally {
        historyEnd = before;
    }
}

/** The last n messages the AI can see, oldest first, as "Name: text". */
function recentMessages(n) {
    if (n <= 0) return [];
    const c = ctx();
    const out = [];
    const end = historyEnd === null ? c.chat.length : Math.min(historyEnd, c.chat.length);
    for (let i = end - 1; i >= 0 && out.length < n; i--) {
        const m = c.chat[i];
        if (!m || m.is_system) continue;
        const text = stripMarkup(m.mes);
        if (text) out.unshift(`${m.name || (m.is_user ? c.name1 : c.name2)}: ${text}`);
    }
    return out;
}

async function characterCard(avatar) {
    const c = ctx();
    const index = c.characters.findIndex((x) => x.avatar === avatar);
    if (index === -1) return null;
    try { await c.unshallowCharacter?.(String(index)); } catch { /* shallow data is enough */ }
    const ch = c.characters[index];
    const data = ch.data || {};
    const parts = [`### ${ch.name}`];
    const description = data.description ?? ch.description;
    const personality = data.personality ?? ch.personality;
    const scenario = data.scenario ?? ch.scenario;
    if (description) parts.push(substitute(description, ch.name).trim());
    if (personality) parts.push(`Personality: ${substitute(personality, ch.name).trim()}`);
    if (scenario) parts.push(`Scenario: ${substitute(scenario, ch.name).trim()}`);
    return parts.join('\n');
}

function personaCard() {
    const c = ctx();
    const description = String(c.powerUserSettings?.persona_description ?? '').trim();
    return `### ${c.name1} (the player's character)\n${substitute(description, c.name2).trim() || '(no description)'}`;
}

/** The chosen context as separate items: { messages (oldest first), cards, persona, lore (most important first) }. */
async function gatherContext(toolId) {
    const sel = getContextSelection(toolId);
    const messages = sel.chat ? recentMessages(sel.chatMessages) : [];
    const here = new Set(chatCharacters().map((x) => x.avatar));
    const cards = [];
    // Characters in this chat; others chosen in the panel too (their cards, like UniversalGenerator).
    for (const avatar of sel.chars) {
        const card = here.has(avatar) ? await characterCard(avatar) : await otherCharacterCard(avatar);
        if (card) cards.push(card);
    }
    const personas = sel.personas.map((id) => (id === currentPersona() ? personaCard() : fw().context.personaCard(id))).filter(Boolean);
    const lore = [];
    const names = new Set(lorebookNames());
    const scan = fw().context.chatScanner();
    for (const book of sel.books.filter((b) => names.has(b))) {
        lore.push(...(await fw().context.lorebookItems(book, { picks: sel.picks[book], related: true, scan })).map((item) => item.text));
    }
    return { messages, cards, persona: personas.length ? personas.join('\n\n') : null, lore };
}

/** A character outside this chat, as the framework writes cards. */
async function otherCharacterCard(avatar) {
    const c = ctx();
    const index = c.characters.findIndex((x) => x.avatar === avatar);
    if (index === -1) return null;
    try { await c.unshallowCharacter?.(String(index)); } catch { /* shallow data is enough */ }
    return fw().context.characterCard(c.characters[index]);
}

/** The context text from its parts. The persona goes with the character cards, after them. */
function assembleContext({ messages = [], cards = [], persona = null, lore = [] }) {
    const people = [...cards, ...(persona ? [persona] : [])];
    const sections = [];
    if (people.length) sections.push(`## Characters\n${people.join('\n\n')}`);
    if (lore.length) sections.push(`## World information\n${lore.join('\n\n')}`);
    if (messages.length) sections.push(`## Recent chat\n${messages.join('\n\n')}`);
    return sections.join('\n\n') || '(no context selected)';
}

/** The chosen context as text, in full (nothing trimmed). */
export async function buildContext(toolId) {
    return assembleContext(await gatherContext(toolId));
}

/* ---- Fitting the context into the model's context window ---- */

/** Tokens in a text (SillyTavern's tokenizer, estimated if unavailable). */
export const countTokens = (text) => fw().tokens.countTokens(text);

/** Shortens a text to about `tokens` tokens (of its `total`), at a word break, saying so. */
function shorten(text, tokens, total) {
    const chars = Math.max(0, Math.floor(text.length * (tokens / Math.max(1, total)) * 0.95) - 30);
    const cut = text.slice(0, chars);
    const at = cut.lastIndexOf(' ');
    return `${(at > chars * 0.8 ? cut.slice(0, at) : cut).trimEnd()} […shortened to fit]`;
}

const titleOf = (item) => String(item).split('\n')[0].replace(/^###\s*/, '').trim();

/**
 * Fits the parts into `budget` tokens. Everything goes in when it fits. Otherwise, by priority:
 * the persona and character cards, the recent messages (newest first; an older one is never
 * kept without the newer ones), then lorebook entries (most important first). An item that
 * doesn't fit is skipped and smaller ones after it still go in. A card (or the persona) too
 * long to fit whole is shortened rather than left out, keeping room for the recent messages.
 * @returns {Promise<{ text: string, report: { left: { lore: number, messages: number, cards: string[] }, shortened: string[] } | null }>}
 */
async function fitParts(parts, budget) {
    const whole = assembleContext(parts);
    if (await countTokens(whole) <= budget) return { text: whole, report: null };

    const cost = async (item) => (await countTokens(item)) + 2;
    let room = budget - 40; // section headings
    const report = { left: { lore: 0, messages: 0, cards: [] }, shortened: [] };

    // The persona first, then the cards, in their order. Too long to fit whole: shortened below.
    const people = [...(parts.persona ? [{ text: parts.persona, persona: true }] : []), ...parts.cards.map((text) => ({ text }))];
    const kept = new Map();
    const tooLong = [];
    for (const p of people) {
        p.cost = await cost(p.text);
        if (p.cost <= room) { kept.set(p, p.text); room -= p.cost; } else tooLong.push(p);
    }
    const messageCosts = await Promise.all(parts.messages.map(cost));
    if (tooLong.length) {
        const forMessages = Math.min(messageCosts.reduce((a, b) => a + b, 0), Math.floor(room * 0.5));
        const share = Math.floor((room - forMessages) / tooLong.length);
        for (const p of tooLong) {
            if (share < 150) { report.left.cards.push(titleOf(p.text)); continue; }
            const short = shorten(p.text, share - 10, p.cost);
            kept.set(p, short);
            room -= await cost(short);
            report.shortened.push(titleOf(p.text));
        }
    }
    // Recent messages, newest first, without gaps.
    const messages = [];
    for (let i = parts.messages.length - 1; i >= 0; i--) {
        if (messageCosts[i] > room) { report.left.messages = i + 1; break; }
        messages.unshift(parts.messages[i]);
        room -= messageCosts[i];
    }
    // Lorebook entries, most important first; one that doesn't fit is skipped.
    const lore = [];
    const loreCosts = await Promise.all(parts.lore.map(cost));
    parts.lore.forEach((entry, i) => {
        if (loreCosts[i] <= room) { lore.push(entry); room -= loreCosts[i]; } else report.left.lore++;
    });
    const persona = people.find((p) => p.persona);
    return {
        text: assembleContext({
            messages,
            cards: people.filter((p) => !p.persona && kept.has(p)).map((p) => kept.get(p)),
            persona: persona && kept.has(persona) ? kept.get(persona) : null,
            lore,
        }),
        report,
    };
}

/* Placeholders: the context is filled in just before sending, once the rest of the request is known. */
const MARK = /\u27E6tb-context:(\d+)\u27E7/g;
const marks = new Map();
let markSeq = 0;

/**
 * A stand-in for a tool's context in its prompt. fitContext() replaces it with the context,
 * fitted to the room left in your Max context.
 */
export function contextPlaceholder(toolId, request = '') {
    const id = ++markSeq;
    marks.set(id, { toolId, request });
    if (marks.size > 50) marks.delete(marks.keys().next().value);
    return `\u27E6tb-context:${id}\u27E7`;
}

/** Whether a text holds a context stand-in. */
export const hasContextPlaceholder = (text) => new RegExp(MARK.source).test(String(text ?? ''));

/**
 * Replaces context stand-ins in a message list with the chosen context, as much as fits:
 * your Max context, minus the room for the answer (`reserve`), minus the rest of the
 * request (counted), minus a small safety margin. Nothing is cut when it all fits.
 * @param {{ role: string, content: string }[]} messages
 * @param {{ reserve: number, scale?: number }} opts scale < 1 shrinks the room (after the provider says it's too long).
 * @returns {Promise<{ messages: object[], used: boolean, report: object|null, budget: number, max: number }>}
 */
export async function fitContext(messages, { reserve = 0, scale = 1 } = {}) {
    const found = [];
    for (const m of messages) {
        for (const match of String(m?.content ?? '').matchAll(new RegExp(MARK.source, 'g'))) found.push(Number(match[1]));
    }
    if (!found.length) return { messages, used: false, report: null, budget: 0, max: 0 };
    const max = fw().generation.getMaxContext();
    const rest = messages.map((m) => String(m?.content ?? '').replace(new RegExp(MARK.source, 'g'), '')).join('\n');
    const overhead = (await countTokens(rest)) + messages.length * 4 + 3;
    const available = Math.max(0, max - reserve - overhead - fw().tokens.marginTokens(max));
    const budget = Math.max(200, Math.floor((available * scale) / found.length));
    const filled = new Map();
    let report = null;
    for (const id of new Set(found)) {
        const mark = marks.get(id);
        if (!mark) { filled.set(id, '(no context selected)'); continue; }
        const fitted = await fitParts(await gatherContext(mark.toolId), budget);
        filled.set(id, fitted.text);
        if (fitted.report) report = mergeReports(report, fitted.report);
    }
    const out = messages.map((m) => (typeof m?.content === 'string'
        ? { ...m, content: m.content.replace(new RegExp(MARK.source, 'g'), (_, id) => filled.get(Number(id)) ?? '') }
        : m));
    return { messages: out, used: true, report, budget, max };
}

function mergeReports(a, b) {
    if (!a) return b;
    return {
        left: { lore: a.left.lore + b.left.lore, messages: a.left.messages + b.left.messages, cards: [...a.left.cards, ...b.left.cards] },
        shortened: [...a.shortened, ...b.shortened],
    };
}

/** A plain-words line about what was trimmed, or '' if nothing was. */
export function describeTrim(report) {
    if (!report) return '';
    const left = [];
    if (report.left.cards.length) left.push(report.left.cards.join(', '));
    if (report.left.messages) left.push(`${report.left.messages} older message${report.left.messages === 1 ? '' : 's'}`);
    if (report.left.lore) left.push(`${report.left.lore} lorebook entr${report.left.lore === 1 ? 'y' : 'ies'}`);
    const bits = [];
    if (left.length) bits.push(`Left out: ${left.join('; ')}.`);
    if (report.shortened.length) bits.push(`Shortened: ${report.shortened.join(', ')}.`);
    return bits.join(' ');
}

/**
 * The "Context sent to the AI" section for a tool panel (the framework's panel). The choice is
 * kept for this tool in this chat; until you change something here, the default is used (and
 * follows the chat, e.g. characters added to a group).
 * @param {string} toolId
 * @param {string} [_idPrefix] (unused; accepted so custom tools can pass it)
 * @param {{ title?: string, hint?: string }} [_opts] (unused)
 */
export function contextSection(toolId, _idPrefix, _opts = {}) {
    // The framework's styles apply inside its own root (with the Toolbox's interface size).
    const wrap = fw().dialogs.makeRoot(EXT, 'tb-section tb-context');
    let open = false;
    const build = () => {
        let sel = getContextSelection(toolId);
        const options = { ...sel };
        delete options.custom;
        const panel = fw().context.contextPanel({
            ext: EXT,
            options,
            related: true,
            open,
            onChange: () => {
                setContextSelection(toolId, options);
                if (!sel.custom) { sel = { ...options, custom: true }; showReset(); }
            },
            estimate: async () => {
                const text = await buildContext(toolId);
                const budget = fw().tokens.contextBudget(0, { ext: EXT });
                const tokens = await countTokens(text);
                return { tokens, budget, note: tokens > budget ? 'Some of it will be trimmed to fit.' : '' };
            },
        });
        panel.element.querySelector('details')?.addEventListener('toggle', (e) => { open = e.target.open; });
        const reset = h('button', {
            type: 'button', class: 'menu_button tb-btn tb-ctx-reset',
            title: 'Forget the choice for this chat and use the default again: the last 5 messages, your persona, every character except the narrator, and the global, chat and character lorebooks',
            onclick: () => { setContextSelection(toolId, null); build(); },
        }, icon('fa-rotate-left'), 'Use the default');
        const showReset = () => { reset.hidden = false; };
        reset.hidden = !sel.custom;
        wrap.replaceChildren(panel.element, reset);
    };
    build();
    return wrap;
}

export { icon };
