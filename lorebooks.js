/**
 * Lorebook (World Info) helpers for the Lore tool.
 */

import { worldInfoModule, need } from './st.js';

const ctx = () => SillyTavern.getContext();

/** World Info module, loaded early so the synchronous helpers below can use it. */
let wi = null;
export function preloadWorldInfo() {
    worldInfoModule().then((m) => { wi = m; }).catch(() => { wi = null; });
}

/** All lorebook names, sorted. */
export function lorebookNames() {
    try {
        const names = ctx().getWorldInfoNames?.() ?? wi?.world_names ?? [];
        return [...names].sort((a, b) => a.localeCompare(b));
    } catch {
        return [];
    }
}

/** The lorebook bound to the current chat, if it exists. */
export function chatLorebook() {
    const key = wi?.METADATA_KEY ?? 'world_info';
    const name = ctx().chatMetadata?.[key];
    return name && lorebookNames().includes(name) ? name : '';
}

/** Globally active lorebooks, in the order SillyTavern lists them. */
export function globalLorebooks() {
    const names = lorebookNames();
    let active = Array.isArray(wi?.selected_world_info) ? [...wi.selected_world_info] : null;
    if (!active) {
        // Fallback: read the global selector in the World Info panel.
        const select = document.getElementById('world_info');
        active = select ? [...select.selectedOptions].map((o) => o.textContent.trim()) : [];
    }
    return active.filter((n) => names.includes(n));
}

/** Default target: the chat's lorebook, then the first active global one, else none. */
export function defaultLorebook() {
    return chatLorebook() || globalLorebooks()[0] || '';
}

/** Choices for a lorebook drop-down, with "(choose a lorebook)" first. */
export function lorebookChoices() {
    const chat = chatLorebook();
    const globals = new Set(globalLorebooks());
    return [
        { value: '', label: '(choose a lorebook)' },
        ...lorebookNames().map((n) => ({
            value: n,
            label: n === chat ? `${n} (this chat)` : globals.has(n) ? `${n} (active)` : n,
        })),
    ];
}

/** Titles of the entries already in a lorebook. */
export async function entryTitles(name) {
    if (!name) return [];
    try {
        const data = await ctx().loadWorldInfo(name);
        return Object.values(data?.entries ?? {})
            .map((e) => String(e.comment || (Array.isArray(e.key) ? e.key[0] : '') || '').trim())
            .filter(Boolean);
    } catch {
        return [];
    }
}

/** Splits a keyword line into a clean list. */
export function parseKeywords(text) {
    const seen = new Set();
    return String(text ?? '')
        .split(/[,\n;]+/)
        .map((k) => k.trim().replace(/^["'“”]+|["'“”]+$/g, ''))
        .filter((k) => k && !seen.has(k.toLowerCase()) && seen.add(k.toLowerCase()));
}

/**
 * Adds one entry to an existing lorebook and saves it.
 * @param {string} name Lorebook name.
 * @param {{ title: string, content: string, keywords: string[], constant: boolean }} entry
 * @returns {Promise<number>} The new entry's uid.
 */
export async function addLoreEntry(name, { title, content, keywords, constant }) {
    const mod = need(await worldInfoModule(), ['saveWorldInfo'], 'World Info');
    const c = ctx();
    if (!lorebookNames().includes(name)) throw new Error(`The lorebook "${name}" no longer exists.`);
    const data = await c.loadWorldInfo(name);
    if (!data || typeof data !== 'object') throw new Error(`Could not open the lorebook "${name}".`);
    data.entries ??= {};

    const existing = Object.values(data.entries);
    const uid = existing.reduce((max, e) => Math.max(max, Number(e.uid) || 0), -1) + 1;
    const displayIndex = existing.reduce((max, e) => Math.max(max, Number(e.displayIndex) || 0), -1) + 1;
    const template = mod.newWorldInfoEntryTemplate ? structuredClone(mod.newWorldInfoEntryTemplate) : {};

    data.entries[uid] = {
        ...template,
        uid,
        key: constant ? [] : [...keywords],
        keysecondary: [],
        comment: title,
        content,
        constant: !!constant,
        selective: true,
        addMemo: true,
        disable: false,
        order: 100,
        position: mod.world_info_position?.before ?? 0,
        displayIndex,
    };
    await mod.saveWorldInfo(name, data, true);
    try {
        c.reloadWorldInfoEditor?.(name);
    } catch { /* the editor shows another lorebook */ }
    return uid;
}

/** Lorebooks bound to a character: its main one and any additional ones. */
export function characterLorebooks(avatar) {
    const c = ctx();
    const ch = c.characters?.find((x) => x.avatar === avatar);
    if (!ch) return [];
    const books = [];
    const main = ch.data?.extensions?.world;
    if (main) books.push(main);
    const file = String(avatar).replace(/\.[^.]+$/, '');
    const extra = wi?.world_info?.charLore?.find((e) => e?.name === file)?.extraBooks;
    if (Array.isArray(extra)) books.push(...extra);
    const names = new Set(lorebookNames());
    return [...new Set(books)].filter((b) => names.has(b));
}

/** SillyTavern's global World Info matching settings (whole words, case-sensitive). */
export function matchingDefaults() {
    return {
        wholeWords: !!wi?.world_info_match_whole_words,
        caseSensitive: !!wi?.world_info_case_sensitive,
    };
}
