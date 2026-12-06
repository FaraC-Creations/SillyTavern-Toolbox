/**
 * Picture: the language model writes an image prompt from the context you choose,
 * then SillyTavern's Image Generation extension draws it (with your source, model,
 * size, style and negative prompt), and the picture is posted to the chat.
 */

import { h, icon, copyText } from '../dom.js';
import { createPopup } from '../windowing.js';
import { getSettings } from '../settings.js';
import { contextSection, contextPlaceholder, chatKey } from '../context.js';
import { wordOption } from './shared.js';
import {
    FORMAT_CHOICES, ART_STYLES, FILTERS, imageOptions, imageArgs, imageOptionsSupported,
    imageGenerationAvailable, drawImage, createWorkbench, convertDescription, descriptionLengthText, applyStyle,
} from './imagegen.js';
import { toolReasoning } from '../reasoning.js';
import { sendForKit, stopRun, stripReasoning, onActivity } from '../generate.js';
import { toast } from '../fw.js';

const ctx = () => SillyTavern.getContext();

export { SYSTEM, FORMAT_CHOICES, imageGenerationAvailable, cleanImagePrompt, drawImage } from './imagegen.js';

/** The saved file's path inside the user data folder, from its URL (e.g. "user/images/Mira/123.png"). */
export function filePath(url) {
    try {
        return decodeURIComponent(new URL(url, window.location.href).pathname).replace(/^\/+/, '');
    } catch {
        return String(url).replace(/^\/+/, '');
    }
}

function shell(...children) {
    const root = h('div', { class: 'tb-root tb-shell tb-mini tb-picture' },
        h('h3', { class: 'tb-gen-title tb-drag-area', title: 'Drag to move' }, icon('fa-image'), 'Picture'),
        ...children);
    root.style.setProperty('--tb-scale', String(getSettings().scale));
    return root;
}

/** Shown when Image Generation is not available: how to set it up, and the prompt to copy. */
async function setupPopup(prompt) {
    const area = h('textarea', { class: 'text_pole tb-prompt-area', rows: 5, readOnly: true, value: prompt, 'aria-label': 'Image prompt' });
    const popup = createPopup(shell(
        h('p', {}, 'SillyTavern\'s Image Generation extension isn\'t enabled, so the picture can\'t be drawn.'),
        h('p', { class: 'tb-hint' }, 'To set it up: Extensions → Image Generation → choose a source (for example a local ComfyUI, Forge or Automatic1111, or a hosted service such as Pollinations or AI Horde). Meanwhile, here is the prompt the AI wrote:'),
        area,
        h('div', { class: 'tb-button-bar' },
            h('button', { type: 'button', class: 'menu_button tb-btn', onclick: async () => { if (await copyText(area.value)) toast.success('Copied.', 'Toolbox: Picture'); } }, icon('fa-copy'), 'Copy prompt')),
    ), 'review', { okButton: 'Close', wide: true, allowVerticalScrolling: true });
    await popup.show();
}

/** Stage 2 settings from Picture's options. */
const convertOptions = (values) => ({ format: values.style, filter: values.filter, framing: values.framing, words: values.words });
/** The art style, added to the prompt when drawing. */
const styleOptions = (values) => ({ format: values.style, style: values.art });
/** Sends the kit's requests with this tool's reasoning choice. */
const sendFor = (state) => (messages, io) => sendForKit(messages, { ...io, reasoning: toolReasoning(state) });

/** Stage 1 through the Toolbox (Picture's editable prompt and context); Stop stops it. */
const describeWith = (a) => ({ onUpdate, onReasoning, signal }) => {
    signal?.addEventListener('abort', () => stopRun(), { once: true });
    // "Thinking… (N words of reasoning)" in the description's status while the model reasons.
    const stopListening = onReasoning ? onActivity(onReasoning) : null;
    return a.generate(onUpdate).then((text) => stripReasoning(text)).finally(() => stopListening?.());
};

const WORKBENCH_CLASSES = { button: 'tb-btn', primary: 'tb-btn--primary', box: 'tb-prompt-area tb-picture-box', description: 'tb-prompt-area', root: 'tb-picture-workspace' };

/**
 * The review pop-up (slash commands, the quick bar, Close immediately): the same
 * workbench as the panel. It opens with the description written, and the image prompt
 * is converted from it right away.
 * @returns {Promise<boolean>} Whether the picture was posted.
 */
async function reviewPicture(api, description) {
    const c = ctx();
    let posted = false;
    let popup = null;
    const wb = createWorkbench({
        idPrefix: 'tb-pic',
        describe: describeWith(api),
        send: sendFor(api.state),
        convertOptions: () => convertOptions(api.values),
        styleOptions: () => styleOptions(api.values),
        showGenerate: false,
        drawArgs: () => imageArgs(api.values),
        canPost: () => !!api.state.visibleUser,
        drawnMessage: () => (api.state.visibleUser
            ? 'Done. Post it, or edit the prompt and draw again.'
            : 'Done. "Visible to you" is off for this tool, so it is only shown here.'),
        onPost: async ({ prompt, drawnPrompt, description: desc, url }) => {
            await api.post(api.format(prompt), { image: { url, title: drawnPrompt }, meta: { prompt: drawnPrompt, description: desc } });
            posted = true;
            popup?.complete(c.POPUP_RESULT.AFFIRMATIVE);
        },
        onUnavailable: (prompt) => setupPopup(prompt),
        initial: { description },
        classes: WORKBENCH_CLASSES,
    });
    const root = h('div', { class: 'tb-root tb-shell tb-mini tb-review' },
        h('h3', { class: 'tb-gen-title tb-drag-area', title: 'Drag to move' }, icon('fa-image'), 'Picture'),
        wb.element);
    root.style.setProperty('--tb-scale', String(getSettings().scale));
    popup = createPopup(root, 'picture', {
        okButton: 'Close',
        wide: true,
        allowVerticalScrolling: true,
        onClosing: () => {
            if (wb.isBusy()) wb.stop();
            return true;
        },
    });
    const shown = popup.show();
    wb.convertAgain();
    await shown;
    return posted;
}

/* ---------------------------------------------------------------- workspace -- */

/**
 * What the Picture panel holds until you post, close the chat or switch chats:
 * the prompt in the box and the last picture drawn.
 */
let session = { key: null, prompt: '', description: '', url: null };
function currentSession() {
    const key = chatKey();
    if (session.key !== key) session = { key, prompt: '', description: '', url: null };
    return session;
}

/**
 * Picture's work area in the full Toolbox (with Review on). It is the workbench from the Extension
 * Framework's picture module, the same one other extensions use: an editable prompt box under
 * Generate (with Regenerate beside Generate), then the picture, then Draw / Draw again and
 * Post to chat. You can also type or paste your own prompt and just draw it.
 */
function renderWorkspace({ state, actions, fid, generate, api }) {
    const s = currentSession();
    const wb = createWorkbench({
        idPrefix: fid('workspace'),
        showGenerate: false, // the Toolbox's own Generate button starts it (see execute)
        onRegenerate: () => generate(),
        send: sendFor(state),
        convertOptions: () => convertOptions(state.values),
        styleOptions: () => styleOptions(state.values),
        actions,
        drawArgs: () => imageArgs(state.values),
        canPost: () => !!state.visibleUser,
        drawnMessage: () => (state.visibleUser
            ? 'Done. Post it, or edit the prompt and draw again.'
            : 'Done. "Visible to you" is off for this tool, so it is only shown here.'),
        onPost: async ({ prompt, drawnPrompt, url }) => {
            const a = api();
            await a.post(a.format(prompt), { image: { url, title: drawnPrompt }, meta: { prompt: drawnPrompt, description: wb.getDescription() } });
            session = { key: s.key, prompt: '', description: '', url: null };
            toast.success('Posted the picture to the chat.', 'Toolbox: Picture');
            a.close();
        },
        initial: { prompt: s.prompt, description: s.description, url: s.url },
        onChange: (v) => { s.prompt = v.prompt; s.description = v.description; s.url = v.url; },
        onUnavailable: (prompt) => setupPopup(prompt),
        classes: WORKBENCH_CLASSES,
    });
    const refresh = () => wb.setVisible(!!state.review);
    refresh();

    /** Called by Generate (and Regenerate): the description, then the prompt, stream in. */
    async function write(a) {
        // The work area shows each stage's progress and the outcome itself, in one line.
        try {
            await wb.run(describeWith(a));
        } catch { /* the reason is shown in the work area */ }
        a.setStatus('', 'info');
    }

    return { element: wb.element, write, refresh, active: () => !!state.review };
}

/** The description's length (stage 1): the word target, or 150–250 words. The prompt gets 70 % of it. */
const pictureLength = (values) => descriptionLengthText(values.words);

export default {
    id: 'picture',
    name: 'Picture',
    icon: 'fa-image',
    order: 70,
    defaults: { review: true, close: false },
    // Options shown in the quick pop-up.
    quick: ['framing', 'art', 'filter'],
    summary: 'Draw the moment',
    description: 'The AI writes an image prompt from the context you choose, then SillyTavern\'s Image Generation draws it. With "Review results before posting" on, you can edit the prompt, draw again, and then post.',
    request: {
        label: 'What to picture',
        placeholder: 'the current scene',
        default: 'the current scene',
        hint: 'A person, place or moment. Leave empty for the current scene.',
    },
    options: [
        {
            id: 'framing',
            type: 'select',
            label: 'Framing',
            default: 'scene',
            choices: [
                { value: 'portrait', label: 'Portrait', prompt: 'A head-and-shoulders portrait.' },
                { value: 'full', label: 'Full body', prompt: 'A full-body view of the subject.' },
                { value: 'scene', label: 'Scene', prompt: 'A scene showing the subjects in their surroundings.' },
                { value: 'wide', label: 'Wide / landscape', prompt: 'A wide establishing shot where the setting dominates.' },
                { value: 'close', label: 'Close-up detail', prompt: 'A close-up of one telling detail.' },
            ],
        },
        {
            id: 'style',
            type: 'select',
            label: 'Prompt format',
            default: 'natural',
            noPlaceholder: true, // used when the description is converted into the prompt
            hint: 'Natural sentences suit Flux, DALL·E and similar; tags suit Stable Diffusion and Pony models.',
            choices: FORMAT_CHOICES.map(({ value, label }) => ({ value, label })),
        },
        {
            id: 'art',
            type: 'select',
            label: 'Art style',
            default: 'none',
            noPlaceholder: true, // added to the prompt when drawing
            hint: 'A fixed style line added to the end of the prompt when the picture is drawn; change it and draw again to see the same prompt in another style. "None" leaves the style to your Image Generation settings.',
            choices: ART_STYLES.map(({ value, label }) => ({ value, label })),
        },
        {
            id: 'filter',
            type: 'select',
            label: 'Filter',
            default: 'none',
            noPlaceholder: true, // used when the description is converted into the prompt
            hint: 'How the image prompt is written for a look (colour words, features, light). Change it, then press Convert again to see the effect without a new description.',
            choices: FILTERS.map(({ value, label }) => ({ value, label })),
        },
        { ...wordOption({ scope: 'for the description' }), hint: 'Optional. The description aims for 85–115% of this many words, and the image prompt for 70% of that. Empty: a 150–250 word description.' },
        ...imageOptions({ aspect: 'auto' }),
    ],
    /** Swipe or Regenerate on a posted picture: the same prompt, drawn again with a new seed. */
    async regenerate({ meta, state, format }) {
        const prompt = String(meta.prompt ?? '').trim();
        if (!prompt) throw new Error('This picture has no stored prompt to draw again.');
        if (!imageGenerationAvailable()) throw new Error('Image Generation is not available.');
        const args = imageArgs(state.values);
        if (imageOptionsSupported()) args.seed = '-1';
        const url = await drawImage(prompt, args);
        return { text: format(prompt), image: { url, title: prompt } };
    },
    placeholderDocs: [
        { id: 'context', label: 'The context chosen under "Context for the prompt writer"' },
    ],
    placeholders: async (values, request) => ({
        // Filled in just before sending, with as much as fits in your Max context.
        context: contextPlaceholder('picture', request),
        words: pictureLength(values),
    }),
    /** Picture writes with a focused prompt, not the full roleplay prompt. */
    buildMessages: (prompt) => [{ role: 'system', content: 'You describe pictures in rich, precise prose. Output only the description.' }, { role: 'user', content: prompt }],
    generateOptions: { responseLength: 900 },
    renderExtra: ({ fid }) => contextSection('picture', fid('picture'), {
        title: 'Context for the prompt writer',
        hint: 'What the AI reads when it writes the image prompt. Only what is ticked here is sent.',
    }),
    ui: { speaker: false },
    defaultRole: 'system',
    // Stage 1: a rich prose description. The kit then converts it into the image prompt
    // (format, filter, what is visible in the frame, unambiguous poses, length).
    defaultPrompt: `Write a rich, concrete prose description of a single picture: exactly what it shows, as if describing a finished illustration to someone who will paint it.
The picture shows: {{request}}.
Framing: {{framing}}
{{words}}
Describe, for every person or creature in the picture: their full appearance (apparent age, gender, build, height; hair colour, length and style; eye colour; skin tone; distinctive features such as scars, tattoos, markings, ears, horns or wings; clothing and accessories with colours and materials), their expression, their pose and what their hands are doing, and where they are in the scene relative to each other. Then the setting, the important objects, the lighting, the colours and the mood.
Take every detail from the context below and never contradict it. If something isn't given, choose something plausible and consistent.
Describe one moment, as it looks. Don't tell a story, explain feelings at length, or describe sounds or smells.

Context:
{{context}}

Output only the description, as prose paragraphs.`,
    output: {
        kind: 'custom',
        template: '*Picture of {{request}}*',
        postAs: 'narrator',
        visibleToUser: true,
        visibleToAI: false,
    },
    /** Can be a character's Tool Response: the picture is posted as them. */
    toolResponse: true,
    /** Without review, the picture is drawn and posted straight away. */
    postsDirectly: (_values, state) => !state.review,

    renderWorkspace,
    /** In the full Toolbox with Review on, Generate writes the prompt into the work area. */
    async execute(api) {
        if (!api.workspace?.active()) return false;
        await api.workspace.write(api);
        return true;
    },
    /** The answer is the description (stage 1); it is converted into the image prompt here. */
    async handleResult(raw, api) {
        const description = String(stripReasoning(raw) ?? '').trim();
        if (!description) throw new Error('The AI returned an empty description. Try again.');
        const review = api.state.review || !api.state.visibleUser;
        if (review) {
            api.setStatus('Review the prompt and the picture in the pop-up.', 'info');
            const posted = await reviewPicture(api, description);
            api.setStatus(posted ? 'Posted to the chat.' : 'Not posted.', posted ? 'ok' : 'info');
            if (posted) api.close();
            return;
        }
        const pending = api.isOpen() ? null : toast.progress('Writing the image prompt…', 'Toolbox: Picture');
        try {
            api.setStatus('Writing the image prompt…', 'busy');
            const prompt = await convertDescription({ ...convertOptions(api.values), description, send: sendFor(api.state) });
            const drawn = applyStyle(prompt, api.values.style, api.values.art);
            if (!imageGenerationAvailable()) {
                api.setStatus('Image Generation is not available.', 'warn');
                await setupPopup(drawn);
                return;
            }
            api.setStatus('Drawing the picture…', 'busy');
            if (toast) toast.find?.('.toast-message')?.text?.('Drawing the picture…');
            const url = await drawImage(drawn, imageArgs(api.values));
            await api.post(api.format(prompt), { image: { url, title: drawn }, meta: { prompt: drawn, description } });
            api.setStatus('Posted to the chat.', 'ok');
            api.close();
        } finally {
            if (pending) toast.clear(pending);
        }
    },
};
