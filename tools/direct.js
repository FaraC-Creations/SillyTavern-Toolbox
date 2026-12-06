/**
 * Direct: tell someone what to do next.
 * - A character (including a character named "Narrator") replies through
 *   SillyTavern's own reply generation, with the direction added for that one
 *   reply. Swiping that reply later uses the same direction again.
 * - Your persona, or the narrator, gets a message written by the Toolbox.
 */

import { buildPrompt, getChatActors, narratorCharacter, narratorName } from '../generate.js';
import { wordOption, wordText } from './shared.js';
import { toast } from '../fw.js';
import { holdToolResponses } from '../turns.js';

const ctx = () => SillyTavern.getContext();
const KEY = 'toolbox_direct';
const META = 'toolbox_direct';
const IN_CHAT = 1;
const ROLE = { system: 0, user: 1, assistant: 2 };

/** Who can be directed: you, the narrator, and the chat's characters. */
function targets() {
    const c = ctx();
    const list = [{ value: 'user', label: `${c.name1} (you)` }, { value: 'narrator', label: narratorCharacter()?.name ?? narratorName() }];
    for (const a of getChatActors()) {
        if (a.kind === 'character' && !a.narrator) list.push({ value: a.postAs, label: a.name });
    }
    return list;
}

function defaultTarget() {
    return targets().find((t) => t.value !== 'user' && t.value !== 'narrator')?.value ?? 'narrator';
}

/** The character a target value speaks as, or null for you / a plain narrator. */
function targetCharacter(value) {
    const c = ctx();
    if (value === 'narrator') {
        const n = narratorCharacter();
        return n ? { name: n.name, avatar: n.avatar } : null;
    }
    if (value === 'character') return c.characterId !== undefined ? { name: c.name2 } : null;
    if (String(value).startsWith('member:')) {
        const avatar = String(value).slice('member:'.length);
        const ch = c.characters?.find((x) => x.avatar === avatar);
        return ch ? { name: ch.name, avatar } : null;
    }
    return null;
}

function targetName(value) {
    if (value === 'user') return ctx().name1;
    if (value === 'narrator' && !narratorCharacter()) return 'the narrator';
    return targetCharacter(value)?.name ?? 'the narrator';
}

const quote = (name) => `"${String(name).replace(/"/g, '\\"')}"`;

/** Remembers a directed reply so its swipes get the same direction. */
function remember(id, name, instruction, role) {
    const c = ctx();
    if (!c.chatMetadata) return;
    c.chatMetadata[META] ??= {};
    c.chatMetadata[META][id] = { name, instruction, role };
    try { c.saveMetadataDebounced?.(); } catch { /* saved with the chat */ }
}

/** A character replies through SillyTavern, with the direction for this one reply. */
async function directCharacter(character, instruction, role) {
    const roleNum = ROLE[role] ?? 0;
    const first = await triggerOnce(character, instruction, roleNum);
    if (first.ok || first.stopped || roleNum === ROLE.user) return first.ok;
    // Some providers refuse a System message in the middle of the chat (a 400 error).
    // Try once more with the direction as a User message.
    console.info('[Toolbox] Direct: no reply was added; trying once more with the direction as a User message.');
    const second = await triggerOnce(character, instruction, ROLE.user);
    if (second.ok) {
        toast.info(`Your AI provider seems to refuse System messages in the middle of the chat, so the direction was sent as a User message. You can set Direct's prompt role to User to skip the failed first try.`, 'Toolbox: Direct');
    } else if (!second.stopped) {
        toast.warning(`${character.name} did not reply. If SillyTavern showed an error, your AI provider may not accept the chat in this form; check the SillyTavern console for the details.`, 'Toolbox: Direct');
    }
    return second.ok;
}

/** One reply through SillyTavern with the direction in place. */
async function triggerOnce(character, instruction, roleNum) {
    const c = ctx();
    const before = c.chat.length;
    let stopped = false;
    const onStop = () => { stopped = true; };
    const stopEvent = c.eventTypes?.GENERATION_STOPPED;
    if (stopEvent) c.eventSource.on(stopEvent, onStop);
    c.setExtensionPrompt(KEY, instruction, IN_CHAT, 0, false, roleNum);
    try {
        const command = c.groupId ? `/trigger await=true ${quote(character.name)}` : '/trigger await=true';
        // A directed character replies in their own voice, even if they have a Tool Response.
        await holdToolResponses(() => c.executeSlashCommandsWithOptions(command, { handleParserErrors: true, handleExecutionErrors: true }));
    } finally {
        c.setExtensionPrompt(KEY, '', IN_CHAT, 0);
        if (stopEvent) c.eventSource.removeListener?.(stopEvent, onStop);
    }
    const now = ctx();
    const id = now.chat.length - 1;
    const message = now.chat[id];
    if (id >= before && message && !message.is_user && message.name === character.name) {
        remember(id, message.name, instruction, roleNum);
        return { ok: true, stopped };
    }
    return { ok: false, stopped };
}

let swipeArmed = false;
let hooked = false;

/**
 * Swipes on a directed reply: put the same direction back for that generation.
 * SillyTavern announces the swipe before it reads extension prompts.
 */
export function installDirectSwipeHook() {
    if (hooked) return;
    const { eventSource, eventTypes } = ctx();
    if (!eventSource || !eventTypes?.GENERATION_STARTED) return;
    hooked = true;
    eventSource.on(eventTypes.GENERATION_STARTED, (type, _params, dryRun) => {
        if (dryRun || type !== 'swipe') return;
        const c = ctx();
        const id = c.chat.length - 1;
        const message = c.chat[id];
        const record = c.chatMetadata?.[META]?.[id];
        if (!record || !message || message.is_user || message.name !== record.name) return;
        c.setExtensionPrompt(KEY, record.instruction, IN_CHAT, 0, false, record.role ?? 0);
        swipeArmed = true;
    });
    const clear = () => {
        if (!swipeArmed) return;
        swipeArmed = false;
        ctx().setExtensionPrompt(KEY, '', IN_CHAT, 0);
    };
    if (eventTypes.GENERATION_ENDED) eventSource.on(eventTypes.GENERATION_ENDED, clear);
    if (eventTypes.GENERATION_STOPPED) eventSource.on(eventTypes.GENERATION_STOPPED, clear);
}

export default {
    id: 'direct',
    name: 'Direct',
    icon: 'fa-bullhorn',
    order: 45,
    defaults: { review: false, close: true },
    // Options shown in the quick pop-up.
    quick: ['target'],
    reviewHint: 'Applies when you direct yourself or the narrator. Characters always reply in the chat themselves.',
    summary: 'Tell someone what to do next',
    description: 'Pick who acts next and tell them what to do. A character replies as usual, following your direction (swiping that reply keeps the direction). Your persona or the narrator gets a message written for them.',
    request: {
        label: 'What should they do?',
        placeholder: 'Take the most sensible action for the current situation.',
        default: 'Take the most sensible action for the current situation.',
        hint: 'Leave empty to let them do whatever fits the moment.',
    },
    options: [
        {
            id: 'target',
            type: 'select',
            label: 'Who acts',
            noPlaceholder: true,
            choices: targets,
            default: defaultTarget,
        },
        wordOption(),
    ],
    placeholderDocs: [{ id: 'target', label: 'The name of whoever acts ("the narrator" for the narrator)' }],
    placeholders: (values) => {
        const words = wordText(values.words);
        return { target: targetName(values.target), words: words ? ` ${words}` : '' };
    },
    ui: { postAs: false, visibility: false, template: false },
    // Direct makes a character act in their own voice: it can't be a Tool Response.
    toolResponse: false,
    defaultRole: 'system',
    defaultPrompt: `[Direction for the next message: {{target}} acts next. {{request}}
Write only {{target}}'s next message, in the same style, format and voice as the story so far. Do not write actions, dialogue or thoughts for anyone else.{{words}}]`,
    output: {
        kind: 'post',
        template: '{{output}}',
        visibleToUser: true,
        visibleToAI: true,
        // Your persona and the narrator post as themselves.
        postAs: (values) => (values?.target === 'user' ? 'user' : 'narrator'),
    },
    /** Some models start with "Name:"; drop it. */
    transformOutput(raw, values) {
        const name = targetName(values.target).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return String(raw).replace(new RegExp(`^\\s*(\\*\\*)?${name}(\\*\\*)?:\\s*`, 'i'), '').trim();
    },

    /** Characters reply through SillyTavern; you and the narrator use the normal flow. */
    async execute(api) {
        const character = targetCharacter(api.values.target);
        if (!character) return false;
        const instruction = await buildPrompt(api.tool, api.state, api.request);
        api.setStatus(`${character.name} is replying…`, 'busy');
        const ok = await directCharacter(character, instruction, api.state.role);
        if (ok && api.surface === 'panel') api.close();
        else if (api.isOpen()) api.setStatus(ok ? `${character.name} replied.` : 'No reply was added.', ok ? 'ok' : 'info');
        return true;
    },
};
