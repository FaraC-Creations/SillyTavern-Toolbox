/**
 * Creating characters and personas, and putting a new character in a group chat.
 * Uses the same server endpoints as SillyTavern's own UI.
 */

import { personasModule, groupChatsModule, bookmarksModule, scriptModule, need } from './st.js';
import { getSettings } from './settings.js';

const ctx = () => SillyTavern.getContext();
const DEFAULT_PERSONA_AVATAR = 'img/user-default.png';

/** Waits until SillyTavern is not generating or saving (best effort, max ~5 s). */
async function settle(ms = 150) {
    await new Promise((r) => setTimeout(r, ms));
}

/** Fetches an image URL as a File, for use as an avatar. */
async function imageFile(url, name = 'avatar.png') {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The picture could not be loaded (${response.status}).`);
    const blob = await response.blob();
    return new File([blob], name, { type: blob.type || 'image/png' });
}

/**
 * Creates a character card, with the portrait as its avatar if one is given
 * (otherwise SillyTavern's default avatar).
 * @param {{ name: string, description: string, mesExample?: string, imageUrl?: string, inGroup?: boolean }} card
 *   inGroup: don't refresh SillyTavern's whole character list. In a group chat that
 *   refresh can switch SillyTavern to a one-on-one chat; the new character is added to
 *   the list directly instead.
 * @returns {Promise<string>} The new character's avatar file name (its id).
 */
export async function createCharacter({ name, description, mesExample, imageUrl = null, inGroup = false }) {
    const c = ctx();
    const form = new FormData();
    if (imageUrl) form.append('avatar', await imageFile(imageUrl));
    form.append('ch_name', name);
    form.append('description', description);
    form.append('mes_example', mesExample || '');
    form.append('first_mes', '');
    form.append('personality', '');
    form.append('scenario', '');
    form.append('creator_notes', 'Created with Toolbox.');
    form.append('tags', '');
    form.append('talkativeness', '0.5');
    form.append('fav', 'false');
    const response = await fetch('/api/characters/create', {
        method: 'POST',
        headers: c.getRequestHeaders({ omitContentType: true }),
        body: form,
        cache: 'no-cache',
    });
    if (!response.ok) throw new Error(`The server could not create the character (${response.status}).`);
    const avatar = (await response.text()).trim();
    if (!avatar) throw new Error('The server did not return the new character.');
    if (inGroup) await addToCharacterList(avatar);
    else await c.getCharacters();
    return avatar;
}

/** Loads one new character into SillyTavern's list without the full refresh. */
async function addToCharacterList(avatar) {
    const c = ctx();
    if (c.characters.some((x) => x.avatar === avatar)) return;
    const response = await fetch('/api/characters/get', {
        method: 'POST',
        headers: c.getRequestHeaders(),
        body: JSON.stringify({ avatar_url: avatar }),
    });
    if (!response.ok) throw new Error(`The new character could not be loaded (${response.status}).`);
    const data = await response.json();
    data.chat = String(data.chat || `${data.name} - ${c.humanizedDateTime?.() ?? Date.now()}`);
    c.characters.push(data);
    try {
        (await scriptModule()).printCharactersDebounced?.(); // show them in the character list
    } catch { /* the list updates on the next refresh */ }
}

/**
 * Creates a persona with the default persona image, optionally switching to it.
 * @returns {Promise<string>} The persona's avatar id.
 */
export async function createPersona({ name, description, switchTo, imageUrl = null }) {
    const ps = need(await personasModule(), ['initPersona'], 'persona');
    const c = ctx();
    const avatarId = `${Date.now()}-${name.replace(/[^a-zA-Z0-9]/g, '') || 'persona'}.png`;
    const form = new FormData();
    form.append('avatar', await imageFile(imageUrl || DEFAULT_PERSONA_AVATAR));
    form.append('overwrite_name', avatarId);
    const response = await fetch('/api/avatars/upload', {
        method: 'POST',
        headers: c.getRequestHeaders({ omitContentType: true }),
        body: form,
        cache: 'no-cache',
    });
    if (!response.ok) throw new Error(`The persona image could not be saved (${response.status}).`);
    const data = await response.json().catch(() => ({}));
    const id = data?.path || avatarId;
    await ps.initPersona(id, name, description, '');
    await ps.getUserAvatars?.(true, id);
    if (switchTo && typeof ps.setUserAvatar === 'function') {
        await ps.setUserAvatar(id, { toastPersonaNameChange: false });
    }
    return id;
}

/**
 * Adds a character to a group chat: the group that was open when the tool started.
 * Saves without SillyTavern's full refresh (which can switch chats), then makes sure
 * that group chat is still the one open.
 */
export async function addToGroup(groupId, avatar) {
    const gc = need(await groupChatsModule(), ['editGroup'], 'group chat');
    const c = ctx();
    const group = c.groups.find((g) => String(g.id) === String(groupId));
    if (!group) throw new Error('The group could not be found.');
    if (!group.members.includes(avatar)) group.members.push(avatar);
    await gc.editGroup(group.id, true, false);
    if (String(ctx().groupId) !== String(group.id) && typeof gc.openGroupById === 'function') {
        await gc.openGroupById(group.id);
    }
    return { shown: await refreshGroupMembers(gc, group.id, avatar) };
}

/**
 * Shows the new member in SillyTavern's lists without the full character reload
 * (which can take you out of the group). Re-renders the group panel if it is open.
 * @returns {Promise<boolean>} False if the member list may still be out of date.
 */
async function refreshGroupMembers(gc, groupId, avatar) {
    try {
        (await scriptModule()).printCharactersDebounced?.();
    } catch { /* the list updates on the next refresh */ }
    const c = ctx();
    const character = c.characters.find((x) => x.avatar === avatar);
    if (!character) return false;
    const panel = document.getElementById('rm_group_chats_block');
    const panelOpen = !!panel && panel.offsetParent !== null && getComputedStyle(panel).display !== 'none';
    if (!panelOpen) return true; // drawn from the up-to-date list when it is next opened
    try {
        if (typeof gc.select_group_chats !== 'function') return false;
        await gc.select_group_chats(groupId, true);
        await new Promise((r) => setTimeout(r, 50));
        const chid = c.characters.indexOf(character);
        return !!document.querySelector(`.rm_group_members [data-chid="${chid}"], #rm_group_members [data-chid="${chid}"]`);
    } catch (err) {
        console.warn('[Toolbox] Could not refresh the group member list', err);
        return false;
    }
}

async function postJson(url, body) {
    const response = await fetch(url, { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify(body), cache: 'no-cache' });
    if (!response.ok) throw new Error(`${url} returned ${response.status}`);
    return await response.json();
}

const messagesOf = (data) => (Array.isArray(data) ? data.filter((m) => m && typeof m === 'object' && typeof m.mes === 'string') : []);

/**
 * Deletes the old one-on-one chat, but only if the group chat holds every one of
 * its messages (same text, same speaker side, same order).
 * @returns {Promise<boolean>} True if deleted.
 */
async function deleteSoloIfCopied(solo, group) {
    const [groupData, soloData] = await Promise.all([
        postJson('/api/chats/group/get', { id: group.chat_id }),
        postJson('/api/chats/get', { ch_name: solo.name, file_name: solo.chatName, avatar_url: solo.avatar }),
    ]);
    const inGroup = messagesOf(groupData);
    const inSolo = messagesOf(soloData);
    const copied = inSolo.length > 0
        && inGroup.length === inSolo.length
        && inSolo.length >= solo.count
        && inSolo.every((m, i) => m.mes === inGroup[i].mes && !!m.is_user === !!inGroup[i].is_user);
    if (!copied) {
        console.warn('[Toolbox] The group chat does not match the one-on-one chat; keeping it.', { group: inGroup.length, solo: inSolo.length });
        return false;
    }
    const script = need(await scriptModule(), ['deleteCharacterChatByName'], 'core');
    const chid = ctx().characters.findIndex((x) => x.avatar === solo.avatar);
    if (chid < 0) throw new Error('The character could not be found.');
    await script.deleteCharacterChatByName(String(chid), solo.chatName);
    return true;
}

/**
 * Turns the current one-on-one chat into a group chat with SillyTavern's own
 * "Convert to group" (which asks for confirmation and copies the messages and
 * chat settings), then adds the new character. If the setting is on, the old
 * one-on-one chat is deleted once the group chat is confirmed to hold all of it.
 * @returns {Promise<null | { name: string, deleted: boolean, kept: string }>} null if the user declined.
 */
export async function convertToGroupChat(newAvatar) {
    const bookmarks = need(await bookmarksModule(), ['convertSoloToGroupChat'], 'chat branching');
    const gc = need(await groupChatsModule(), ['editGroup'], 'group chat');
    const c = ctx();
    const current = c.characters[c.characterId];
    if (!current) throw new Error('No character chat is open.');

    await c.saveChat();
    const solo = { avatar: current.avatar, name: current.name, chatName: current.chat, count: c.chat.length };
    const known = new Set((c.groups ?? []).map((g) => String(g.id)));

    await bookmarks.convertSoloToGroupChat();
    await settle();

    const g = ctx();
    const group = g.groups?.find((x) => String(x.id) === String(g.groupId));
    if (!g.groupId || !group || known.has(String(group.id))) return null; // declined, or nothing changed

    if (!group.members.includes(newAvatar)) group.members.push(newAvatar);
    await gc.editGroup(group.id, true, true);

    let deleted = false;
    let kept = '';
    if (getSettings().deleteSoloAfterConvert !== false) {
        try {
            deleted = await deleteSoloIfCopied(solo, group);
            if (!deleted) kept = `The one-on-one chat "${solo.chatName}" was kept: the group chat doesn't match it exactly.`;
        } catch (err) {
            console.warn('[Toolbox] Could not remove the one-on-one chat', err);
            kept = `The one-on-one chat "${solo.chatName}" was kept: ${err?.message || err}`;
        }
    }
    return { name: group.name, deleted, kept };
}
