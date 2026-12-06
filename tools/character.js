import { PAUSE, detailOption, wordOption } from './shared.js';
import { h, icon } from '../dom.js';
import { createPopup } from '../windowing.js';
import { atLeastTokens, extractTag, sendMessages, stripReasoning, stopRun, sendForKit } from '../generate.js';
import { getSettings } from '../settings.js';
import { createCharacter, createPersona, addToGroup, convertToGroupChat } from '../cards.js';
import {
    FORMAT_CHOICES, ART_STYLES, drawImage, imageGenerationAvailable, imageOptions, imageArgs, prefixedImageValues,
    kitReady, createWorkbench, describeImage, convertDescription, applyStyle, FILTERS,
} from './imagegen.js';
import { toolReasoning } from '../reasoning.js';
import { toast } from '../fw.js';

const ctx = () => SillyTavern.getContext();
const inGroup = () => !!ctx().groupId;
const soloHint = () => (getSettings().deleteSoloAfterConvert !== false
    ? 'Uses SillyTavern\'s Convert to group, which asks you to confirm. The one-on-one chat is then deleted if every message was copied (see the Toolbox settings).'
    : 'Uses SillyTavern\'s Convert to group, which asks you to confirm. The one-on-one chat is kept.');

/** Description sections, in card order. */
const SECTIONS = [
    { id: 'basics', heading: 'Basic Details', label: 'Basic details (age, gender, species, affiliations…)',
        task: 'BASIC DETAILS: a compact "Label: value" list covering, where they apply: Name (plus nicknames), Age, Gender and pronouns, Species, race or ancestry, Occupation or role, Affiliations, Origin and residence, and a one- or two-sentence Summary.' },
    { id: 'appearance', heading: 'Appearance', label: 'Appearance',
        task: 'APPEARANCE: build and height, face, hair, eyes, skin, distinguishing marks, typical clothing and accessories, posture and movement, voice, and what people notice first.' },
    { id: 'personality', heading: 'Personality', label: 'Personality',
        task: 'PERSONALITY: core traits, values and beliefs, motivations and fears, flaws, quirks and habits, likes and dislikes, how they treat different people, and how they behave under stress.' },
    { id: 'background', heading: 'Background', label: 'Background',
        task: 'BACKGROUND: upbringing, formative events, important relationships, how they came to be where they are now, their current situation, and their goals.' },
    { id: 'speech', heading: 'Speech Examples', label: 'Speech examples', task: null },
];
const TAGS = ['name', ...SECTIONS.map((s) => s.id)];
const SECTION_TOKENS = { brief: 150, moderate: 350, detailed: 700, exhaustive: 1300 };
const SPEECH_COUNT = { brief: 'two', moderate: 'three', detailed: 'four or five', exhaustive: 'six or more' };

function enabledSections(values) {
    const on = SECTIONS.filter((s) => values[s.id]);
    return on.length ? on : [SECTIONS[0]];
}

function speechTask(values) {
    const count = SPEECH_COUNT[values.detail] ?? 'three';
    const persona = !!values.persona;
    const other = persona ? 'the other characters' : '{{user}}';
    return `SPEECH EXAMPLES: ${count} short prose passages in which ${persona ? 'the persona' : 'the character'} speaks, showing their voice, vocabulary, rhythm, verbal tics, mannerisms and body language. Write in third person, past tense. Each example is one or two short paragraphs of narration with their dialogue in quotation marks; vary the situations and moods to show different sides of them. ${other} may be present or be spoken to, but never write ${other}'s dialogue, actions, thoughts or feelings. ${persona
        ? 'Separate the examples with a blank line. Do not use <START> tags.'
        : 'Begin every example with <START> on its own line.'}`;
}

/** Removes a first line that only repeats the section name ("## Appearance", "APPEARANCE:", "**Appearance**"). */
function stripHeading(text, section) {
    const lines = String(text ?? '').replace(/^\s+/, '').split('\n');
    const norm = (t) => t.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
    const target = norm(section.heading);
    while (lines.length && /^\s*(#{1,6}\s+|\*\*|__)?[\w\s]+(\*\*|__)?:?\s*$/.test(lines[0]) && norm(lines[0]).startsWith(target.split(' ')[0]) && norm(lines[0]).length <= target.length + 2) {
        lines.shift();
    }
    return lines.join('\n').trim();
}

/** Makes speech examples start with <START> lines (characters), or removes them (personas). */
function formatSpeech(text, persona) {
    let t = String(text ?? '').trim();
    if (!t) return '';
    if (persona) return t.replace(/^\s*<\s*start\s*>\s*$\n?/gim, '\n').replace(/\n{3,}/g, '\n\n').trim();
    t = t.replace(/^\s*<\s*start\s*>\s*$/gim, '<START>');
    if (!/^<START>/.test(t)) t = `<START>\n${t}`;
    return t;
}

/** Turns the model's answer into a name, description and example dialogue. */
export function assembleCard(raw, values) {
    const persona = !!values.persona;
    const parts = [];
    let speech = '';
    for (const section of enabledSections(values)) {
        const text = extractTag(raw, section.id, TAGS);
        if (!text) continue;
        if (section.id === 'speech') speech = formatSpeech(stripHeading(text, section), persona);
        else parts.push(`## ${section.heading}\n${stripHeading(text, section)}`);
    }
    let name = (extractTag(raw, 'name', TAGS) ?? '').replace(/[*_#"]/g, '').split('\n')[0].trim();
    if (!name) name = /^\s*Name:\s*(.+)$/im.exec(raw)?.[1]?.split(/[,(]/)[0].trim() ?? '';
    if (persona && speech) {
        // Personas have no example-dialogue field: speech goes at the end of the description.
        parts.push(`## Speech Examples\n${speech}`);
        speech = '';
    }
    return { name, description: parts.join('\n\n'), mesExample: speech };
}

/** What a portrait shows (stage 1 of the kit's two-stage prompt). */
const portraitDescribe = (name, description) => ({
    subject: `a portrait of ${name || 'this character'}, facing the viewer, with a simple background that suits them`,
    context: `Character description:\n${description}`,
    framing: 'portrait',
});
/** How the description becomes the prompt (stage 2). */
const portraitConvert = (values) => ({ format: values.portraitStyle, filter: values.portraitFilter, framing: 'portrait' });
/** The portrait's art style, added to the prompt when drawing. */
const portraitStyle = (values) => ({ format: values.portraitStyle, style: values.portraitArt });
/** Sends the kit's requests with the Character tool's reasoning choice. */
const sendFor = (state) => (messages, io) => sendForKit(messages, { ...io, reasoning: toolReasoning(state) });

/** Review off: both stages, then the picture. */
async function makePortrait(name, description, values, state) {
    const send = sendFor(state);
    const descriptionText = await describeImage({ ...portraitDescribe(name, description), send });
    const prompt = await convertDescription({ ...portraitConvert(values), description: descriptionText, send });
    const { format, style } = portraitStyle(values);
    return drawImage(applyStyle(prompt, format, style), imageArgs(prefixedImageValues(values, 'portrait')));
}

/** What the run should do with a new character, decided from the chat open when the tool started. */
function startingChat() {
    const c = ctx();
    return { groupId: c.groupId ?? null, characterId: c.characterId, characterName: c.name2 };
}

/**
 * Review pop-up. Each step can be edited and done again: the details (Regenerate),
 * the portrait prompt (Write / New prompt) and the portrait (Draw / Draw again).
 * Creates the card or persona when confirmed; a failure keeps the pop-up open.
 * @returns {Promise<null | { kind: 'character'|'persona', name: string, avatar: string, addToGroup: boolean, switched: boolean }>}
 */
async function reviewCard(card, values, api, started) {
    const c = ctx();
    const persona = !!values.persona;
    const portraitOn = !!values.portrait && imageGenerationAvailable();
    const id = (x) => `tb-char-review-${x}`;
    let busy = false;

    const nameInput = h('input', { type: 'text', id: id('name'), class: 'text_pole', value: card.name, placeholder: persona ? 'Persona name' : 'Character name' });
    const descArea = h('textarea', { id: id('desc'), class: 'text_pole tb-output', rows: 12, value: card.description });
    const exampleArea = h('textarea', { id: id('examples'), class: 'text_pole tb-output', rows: 8, value: card.mesExample });
    const groupBox = h('input', { type: 'checkbox', id: id('group'), checked: !!values.addToGroup });
    const switchBox = h('input', { type: 'checkbox', id: id('switch'), checked: !!values.switchPersona });
    const error = h('p', { class: 'tb-status', 'data-type': 'error', role: 'alert' });
    const status = h('div', { class: 'tb-status', role: 'status', 'aria-live': 'polite' });
    const setStatus = (text, type = 'info') => {
        status.dataset.type = type;
        status.replaceChildren(...(text ? [type === 'busy' ? icon('fa-spinner fa-spin') : null, text].filter(Boolean) : []));
    };
    const groupLabel = started.groupId ? 'Add to this group chat' : `Start a group chat with ${started.characterName} and the new character`;
    const buttons = [];
    const button = (label, iconName, onclick, extra = '') => {
        const b = h('button', { type: 'button', class: `menu_button tb-btn ${extra}`.trim(), onclick }, icon(iconName), h('span', {}, label));
        buttons.push(b);
        return b;
    };
    const setBusy = (on) => {
        busy = on;
        buttons.forEach((b) => { b.disabled = on; });
        [nameInput, descArea, exampleArea].forEach((el) => { if (el) el.readOnly = on; });
    };

    // The model's reasoning for the details: hidden until there is some, collapsed.
    const thoughts = api.reasoningBox?.({ active: () => busy }) ?? null;

    // Step 1: the details
    const regenerate = button('Regenerate details', 'fa-rotate', async () => {
        if (busy) return;
        setBusy(true);
        setStatus('Writing new details…', 'busy');
        thoughts?.clear();
        try {
            const raw = await api.generate((t) => { descArea.value = t; });
            const fresh = assembleCard(raw, values);
            if (!fresh.description && !fresh.mesExample) throw new Error('The response did not contain any character details.');
            nameInput.value = fresh.name || nameInput.value;
            descArea.value = fresh.description;
            exampleArea.value = fresh.mesExample;
            setStatus('New details written.', 'ok');
        } catch (err) {
            setStatus(err?.name === 'AbortError' ? 'Stopped.' : `Could not write new details: ${err?.message || err}`, err?.name === 'AbortError' ? 'info' : 'error');
        } finally {
            setBusy(false);
        }
    }, 'tb-regenerate');

    // The portrait: the picture module's workbench (description → prompt → picture), from the details above.
    let portraitSection = null;
    let useBox = null;
    let portrait = null;
    if (portraitOn) {
        useBox = h('input', { type: 'checkbox', id: id('use-portrait'), checked: true });
        portrait = createWorkbench({
            idPrefix: id('portrait'),
            describeOptions: () => portraitDescribe(nameInput.value.trim(), descArea.value.trim()),
            convertOptions: () => portraitConvert(values),
            styleOptions: () => portraitStyle(values),
            send: sendFor(api.state),
            drawArgs: () => imageArgs(prefixedImageValues(values, 'portrait')),
            labels: { prompt: 'Portrait prompt', generate: 'Write portrait prompt', draw: 'Draw portrait', placeholder: 'Press "Write portrait prompt" once the details look right, or write your own.' },
            drawnMessage: () => 'Portrait drawn. Draw again, or create the character to use it.',
            classes: { button: 'tb-btn', primary: 'tb-btn--primary', box: 'tb-prompt-area', root: 'tb-portrait-workbench' },
        });
        portraitSection = h('div', { class: 'tb-portrait' },
            h('div', { class: 'tb-subhead' }, 'Portrait'),
            portrait.element,
            h('label', { class: 'checkbox_label tb-check', for: useBox.id }, useBox, h('span', {}, 'Use the portrait as the avatar')));
    }

    const root = h('div', { class: 'tb-root tb-shell tb-mini tb-review' },
        h('h3', { class: 'tb-gen-title tb-drag-area', title: 'Drag to move' }, icon(persona ? 'fa-user-pen' : 'fa-user-plus'), persona ? 'New persona' : 'New character'),
        h('p', { class: 'tb-hint' }, portraitOn ? 'Check the details, then write the portrait prompt and draw the portrait. Each step can be edited and done again.' : 'Check and edit the details, then create it.'),
        thoughts?.el ?? null,
        h('div', { class: 'tb-field' }, h('label', { for: id('name') }, 'Name'), nameInput),
        h('div', { class: 'tb-field' }, h('label', { for: id('desc') }, persona ? 'Persona description' : 'Description'), descArea),
        persona ? null : h('div', { class: 'tb-field' }, h('label', { for: id('examples') }, 'Examples of dialogue'), exampleArea,
            h('small', { class: 'tb-hint' }, 'Each example starts with <START> on its own line.')),
        h('div', { class: 'tb-button-bar' }, regenerate),
        portraitSection,
        status,
        persona
            ? h('label', { class: 'checkbox_label tb-check', for: id('switch') }, switchBox, h('span', {}, 'Switch to this persona'))
            : h('label', { class: 'checkbox_label tb-check', for: id('group') }, groupBox, h('span', {}, groupLabel),
                started.groupId ? null : h('small', { class: 'tb-hint' }, soloHint())),
        error,
    );

    let result = null;
    const popup = createPopup(root, 'review', {
        okButton: persona ? 'Create persona' : 'Create character',
        cancelButton: 'Cancel',
        wide: true,
        allowVerticalScrolling: true,
        onClosing: async (p) => {
            if (p.result !== c.POPUP_RESULT.AFFIRMATIVE) {
                if (busy) stopRun();
                if (portrait?.isBusy()) portrait.stop();
                return true;
            }
            if (busy || portrait?.isBusy()) { error.textContent = 'Please wait until the current step is finished.'; return false; }
            const name = nameInput.value.trim();
            const description = descArea.value.trim();
            if (!name) { error.textContent = 'Please give them a name.'; return false; }
            if (!description) { error.textContent = 'The description is empty.'; return false; }
            const imageUrl = portrait?.getUrl() ?? null;
            const avatarImage = portraitOn && useBox?.checked ? imageUrl : null;
            if (portraitOn && useBox?.checked && !imageUrl) { error.textContent = 'Draw the portrait first, or untick "Use the portrait as the avatar".'; return false; }
            try {
                if (persona) {
                    const avatar = await createPersona({ name, description, switchTo: switchBox.checked, imageUrl: avatarImage });
                    result = { kind: 'persona', name, avatar, addToGroup: false, switched: switchBox.checked };
                } else {
                    const avatar = await createCharacter({ name, description, mesExample: formatSpeech(exampleArea.value, false), imageUrl: avatarImage, inGroup: !!started.groupId });
                    result = { kind: 'character', name, avatar, addToGroup: groupBox.checked, switched: false };
                }
                return true;
            } catch (err) {
                console.error('[Toolbox] Could not create', err);
                error.textContent = `Could not create: ${err?.message || err}`;
                return false;
            }
        },
    });
    try { await popup.show(); } finally { thoughts?.stopListening?.(); }
    return result;
}

export default {
    id: 'character',
    name: 'Character',
    icon: 'fa-user-plus',
    order: 60,
    defaults: { review: true, close: false },
    // Options shown in the quick pop-up.
    quick: ['detail', 'persona'],
    reviewLabel: 'Review before creating',
    reviewHint: 'Off: the card (and portrait, if chosen) is made without stopping.',
    summary: 'Create a character',
    description: 'Asks the AI for a new character card (or persona) that fits the story. You can edit it before it is created. A new character joins this group chat, or turns this chat into a group chat with them.',
    request: {
        label: 'Who to create',
        placeholder: 'a weary ferryman who knows every secret of the river',
        default: 'a new character who would fit naturally into the current story',
        hint: 'Describe them in a few words. Leave empty to let the AI invent someone who fits the story.',
    },
    options: [
        detailOption('moderate'),
        wordOption({ scope: 'for each section', multiplier: (v) => enabledSections(v).length || 1 }),
        {
            id: 'persona', type: 'checkbox', group: 'Create', noPlaceholder: true, default: false,
            label: 'Generate a persona instead',
            hint: 'A persona is the character you play.',
        },
        {
            id: 'switchPersona', type: 'checkbox', group: 'Create', noPlaceholder: true, default: true,
            label: 'Switch to this persona once it is created',
            showIf: (v) => !!v.persona,
        },
        {
            id: 'addToGroup', type: 'checkbox', group: 'Create', noPlaceholder: true, default: true,
            label: () => (inGroup() ? 'Add the new character to this group chat' : 'Start a group chat with {{char}} and the new character'),
            // (Shown for the chat open now; what happens is decided by the chat open when you press Generate.)
            hint: () => (inGroup() ? '' : soloHint()),
            showIf: (v) => !v.persona,
        },
        // Portrait options need the picture module.
        ...(kitReady() ? [{
            id: 'portrait', type: 'checkbox', group: 'Create', noPlaceholder: true, default: false,
            label: 'Make a portrait',
            hint: 'After the details, the AI writes a picture prompt from them and Image Generation draws the avatar.',
            showIf: () => imageGenerationAvailable(),
        },
        {
            id: 'portraitStyle', type: 'select', noPlaceholder: true, default: 'natural',
            label: 'Portrait prompt format',
            hint: 'Natural sentences suit Flux, DALL·E and similar; tags suit Stable Diffusion and Pony models.',
            choices: FORMAT_CHOICES.map(({ value, label }) => ({ value, label })),
            showIf: (v) => !!v.portrait && imageGenerationAvailable(),
        },
        {
            id: 'portraitArt', type: 'select', noPlaceholder: true, default: 'none',
            label: 'Portrait art style',
            hint: 'A fixed style line added to the prompt when the portrait is drawn. "None" leaves the style to your Image Generation settings.',
            choices: ART_STYLES.map(({ value, label }) => ({ value, label })),
            showIf: (v) => !!v.portrait && imageGenerationAvailable(),
        },
        {
            id: 'portraitFilter', type: 'select', noPlaceholder: true, default: 'none',
            label: 'Portrait filter',
            hint: 'How the portrait prompt is written for a look (colour words, features, light).',
            choices: FILTERS.map(({ value, label }) => ({ value, label })),
            showIf: (v) => !!v.portrait && imageGenerationAvailable(),
        },
        ...imageOptions({ prefix: 'portrait', aspect: '2:3', section: 'Portrait image settings', showIf: (v) => !!v.portrait && imageGenerationAvailable() })] : []),
        ...SECTIONS.map((s) => ({ id: s.id, type: 'checkbox', group: 'Generate', noPlaceholder: true, default: true, label: s.label })),
    ],
    placeholderDocs: [
        { id: 'kind', label: '"character card" or "persona"' },
        { id: 'sections', label: 'Instructions for the ticked sections' },
        { id: 'format', label: 'The answer format for the ticked sections' },
    ],
    placeholders(values) {
        const on = enabledSections(values);
        return {
            kind: values.persona ? 'persona (a character the player plays)' : 'character card',
            sections: on.map((s) => `- ${s.task ?? speechTask(values)}`).join('\n'),
            format: on.map((s) => `<${s.id}>\nThe ${s.heading.toLowerCase()} text, without a heading.\n</${s.id}>`).join('\n'),
        };
    },
    generateOptions: (values) => ({
        responseLength: atLeastTokens(enabledSections(values).length * (SECTION_TOKENS[values.detail] ?? 350) + 150),
    }),
    ui: { postAs: false, visibility: false, template: false },
    defaultRole: 'system',
    defaultPrompt: `${PAUSE}
Create a new {{kind}} based on this request: {{request}}.

They should fit the story so far, its setting and its tone, and be clearly different from the existing characters. Give them a name unless the request already names them.
Length of each section: {{detail}}
{{words}}

Write these sections:
{{sections}}

Respond in exactly this format and nothing else:
<name>Their full name</name>
{{format}}`,
    output: { kind: 'custom', template: '{{output}}', visibleToUser: true, visibleToAI: false },

    async handleResult(raw, api) {
        const values = api.values;
        const started = startingChat(); // decide add-or-convert from the chat open now, never later
        const card = assembleCard(raw, values);
        if (!card.description && !card.mesExample) throw new Error('The response did not contain any character details. Try again.');
        const title = 'Toolbox: Character';

        let made;
        if (api.state.review) {
            api.setStatus('Review the details in the pop-up.', 'info');
            made = await reviewCard(card, values, api, started);
        } else {
            made = await createWithoutReview(card, values, api, started);
        }
        if (!made) {
            api.setStatus('Nothing was created.', 'info');
            return;
        }
        if (made.kind === 'persona') {
            const msg = made.switched ? `Created the persona ${made.name} and switched to it.` : `Created the persona ${made.name}.`;
            toast.success(msg, title);
            api.close();
            return;
        }
        if (!made.addToGroup) {
            toast.success(`Created ${made.name}. You'll find them in the character list.`, title);
            api.close();
            return;
        }
        api.close(); // the chat may change
        try {
            if (started.groupId) {
                const added = await addToGroup(started.groupId, made.avatar);
                toast.success(`Created ${made.name} and added them to this group chat.`, title);
                if (!added?.shown) {
                    toast.info(`Reload SillyTavern (F5) to see ${made.name} in the group's member list. They are already in the group and can reply.`, title);
                }
            } else {
                const c = ctx();
                if (c.groupId || String(c.characterId) !== String(started.characterId)) {
                    toast.warning(`Created ${made.name}, but a different chat is open now, so the chat was not converted.`, title);
                    return;
                }
                const group = await convertToGroupChat(made.avatar);
                if (!group) {
                    toast.info(`Created ${made.name}. The chat was not converted, so they were not added to a group.`, title);
                    return;
                }
                toast.success(group.deleted
                    ? `Created ${made.name} and turned this chat into the group chat “${group.name}”. The old one-on-one chat was deleted; all its messages are in the group chat.`
                    : `Created ${made.name} and turned this chat into the group chat “${group.name}”.`, title);
                if (group.kept) toast.warning(group.kept, title);
            }
        } catch (err) {
            console.error('[Toolbox]', err);
            toast.error(`${made.name} was created, but could not be added to a group chat: ${err?.message || err}`, title);
        }
    },
};

/** Review off: details, then (if chosen) the portrait prompt and picture, then the card. */
async function createWithoutReview(card, values, api, started) {
    const title = 'Toolbox: Character';
    if (!card.name) throw new Error('The response did not include a name. Try again, or turn on "Review before creating".');
    let imageUrl = null;
    if (values.portrait && imageGenerationAvailable()) {
        const pending = toast.progress('Drawing the portrait…', title);
        api.setStatus('Drawing the portrait…', 'busy');
        try {
            imageUrl = await makePortrait(card.name, card.description, values, api.state);
        } catch (err) {
            if (err?.name === 'AbortError') return null;
            toast.warning(`The portrait could not be made (${err?.message || err}); creating them without it.`, title);
        } finally {
            toast.clear(pending);
        }
    }
    if (values.persona) {
        const avatar = await createPersona({ name: card.name, description: card.description, switchTo: !!values.switchPersona, imageUrl });
        return { kind: 'persona', name: card.name, avatar, addToGroup: false, switched: !!values.switchPersona };
    }
    const avatar = await createCharacter({ name: card.name, description: card.description, mesExample: card.mesExample, imageUrl, inGroup: !!started.groupId });
    return { kind: 'character', name: card.name, avatar, addToGroup: !!values.addToGroup, switched: false };
}
