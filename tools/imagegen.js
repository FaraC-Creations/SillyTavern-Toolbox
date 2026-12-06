/**
 * Image pieces for the Toolbox (Picture and Character portraits).
 *
 * The shared parts come from the Extension Framework's picture module, which other extensions use too.
 */

import { getKit } from '../kitloader.js';

const kit = getKit();
export const kitReady = () => !!getKit();
const need = () => {
    const k = getKit();
    if (!k) throw new Error('The Extension Framework\'s picture module is not available.');
    return k;
};

// Lists (taken when this module loads, after the kit).
export const SYSTEM = kit?.SYSTEM ?? '';
export const FORMAT_CHOICES = kit?.FORMAT_CHOICES ?? [];
export const ART_STYLES = kit?.ART_STYLES ?? [];
export const FILTERS = kit?.FILTERS ?? [];
export const FRAMING_CHOICES = kit?.FRAMING_CHOICES ?? [];
export const ASPECT_CHOICES = kit?.ASPECT_CHOICES ?? [];

// Functions: always the newest installed kit.
export const styleLine = (...a) => (getKit() ? getKit().styleLine(...a) : '');
export const applyStyle = (prompt, ...a) => (getKit() ? getKit().applyStyle(prompt, ...a) : String(prompt ?? ''));
export const imageGenerationAvailable = () => !!getKit() && getKit().imageGenerationAvailable();
export const imageOptionsSupported = () => !!getKit() && getKit().imageOptionsSupported();
export const sizeFor = (...a) => need().sizeFor(...a);
export const imageArgs = (...a) => (getKit() ? getKit().imageArgs(...a) : {});
export const cleanImagePrompt = (text) => (getKit() ? getKit().cleanImagePrompt(text) : String(text ?? '').trim());
export const drawImage = (...a) => need().drawImage(...a);
export const filePath = (url) => (getKit() ? getKit().filePath(url) : String(url));
export const createWorkbench = (...a) => need().createWorkbench(...a);
export const describeImage = (...a) => need().describeImage(...a);
export const convertDescription = (...a) => need().convertDescription(...a);
export const descriptionLengthText = (words) => (getKit() ? getKit().descriptionLengthText(words) : '');
export const stageLengths = (words) => need().stageLengths(words);

/**
 * Options shared by Picture and Character portraits.
 * @param {{ prefix?: string, aspect?: string, showIf?: (values: object) => boolean, section?: string }} [opts]
 *   prefix: option id prefix (Character uses 'portrait'); aspect: default aspect ratio.
 */
export function imageOptions({ prefix = '', aspect = 'auto', showIf = () => true, section = 'Image settings' } = {}) {
    const id = (name) => (prefix ? `${prefix}${name[0].toUpperCase()}${name.slice(1)}` : name);
    const supported = (v) => showIf(v) && imageOptionsSupported();
    const number = (name, label, hint, extra) => ({
        id: id(name), type: 'number', allowEmpty: true, default: '', noPlaceholder: true,
        label, hint, placeholder: 'Image Generation setting', section, showIf: supported, ...extra,
    });
    return [
        {
            id: id('aspect'), type: 'select', noPlaceholder: true, default: aspect, section,
            label: 'Aspect ratio',
            hint: 'Keeps the number of pixels of your Image Generation size. Some sources only allow certain sizes.',
            choices: prefix ? ASPECT_CHOICES.filter((c) => c.value !== 'auto') : ASPECT_CHOICES,
            showIf: supported,
        },
        number('steps', 'Steps', 'Empty uses your Image Generation setting. Ignored by some sources.', { min: 1, max: 150, step: 1 }),
        number('cfg', 'CFG scale', 'How closely to follow the prompt. Empty uses your setting.', { min: 0, max: 30, step: 0.5 }),
        number('seed', 'Seed', 'The same seed and prompt give the same picture. Empty uses your setting (usually random).', { min: -1, max: 4294967295, step: 1 }),
    ];
}

/** Values for imageArgs() from options made with a prefix. */
export function prefixedImageValues(values, prefix) {
    const get = (name) => values[`${prefix}${name[0].toUpperCase()}${name.slice(1)}`];
    return { aspect: get('aspect'), framing: 'portrait', steps: get('steps'), cfg: get('cfg'), seed: get('seed') };
}
