/**
 * Lazy access to SillyTavern core modules that are not part of getContext()
 * (lorebooks, personas, group chats). They are imported only when a tool needs
 * them, so if a future SillyTavern version moves something, only the Lore or
 * Character tool reports an error and the rest of the Toolbox keeps working.
 *
 * Paths are relative to /scripts/extensions/third-party/<this folder>/.
 */

const cache = new Map();

async function load(path, label) {
    if (!cache.has(path)) {
        cache.set(path, import(path).catch((err) => {
            cache.delete(path);
            console.error(`[Toolbox] Could not load SillyTavern's ${label} module`, err);
            throw new Error(`This tool needs SillyTavern's ${label} module, which could not be loaded in this version.`);
        }));
    }
    return cache.get(path);
}

export const worldInfoModule = () => load('../../../world-info.js', 'World Info');
export const personasModule = () => load('../../../personas.js', 'persona');
export const groupChatsModule = () => load('../../../group-chats.js', 'group chat');
export const scriptModule = () => load('../../../../script.js', 'core');
export const openaiModule = () => load('../../../openai.js', 'Chat Completion');
export const bookmarksModule = () => load('../../../bookmarks.js', 'chat branching');
export const constantsModule = () => load('../../../constants.js', 'constants');

/**
 * Checks that a module provides the named exports.
 * @param {object} mod
 * @param {string[]} names
 * @param {string} label
 */
export function need(mod, names, label) {
    const missing = names.filter((n) => mod?.[n] === undefined);
    if (missing.length) {
        throw new Error(`This SillyTavern version is missing ${label} features the tool needs (${missing.join(', ')}).`);
    }
    return mod;
}
