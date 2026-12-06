/**
 * Built-in tools. To add one, create a file in this folder that exports a tool
 * definition (see README.md) and add it to the list below.
 *
 * Picture and Character (portraits) use the Extension Framework's picture module.
 */
import cyoa from './cyoa.js';
import snapshot from './snapshot.js';
import mindview from './mindview.js';
import fastforward from './fastforward.js';
import lore from './lore.js';
import direct from './direct.js';
/** All built-in tools, in Toolbox order. */
export async function loadBuiltinTools() {
    const [{ default: character }, { default: picture }] = await Promise.all([import('./character.js'), import('./picture.js')]);
    return [cyoa, snapshot, mindview, fastforward, direct, lore, character, picture];
}
