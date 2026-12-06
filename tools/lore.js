import { PAUSE, detailOption, wordOption } from './shared.js';
import { h, icon } from '../dom.js';
import { createPopup } from '../windowing.js';
import { atLeastTokens, extractTag, stopRun } from '../generate.js';
import {
    lorebookChoices, defaultLorebook, lorebookNames, entryTitles, parseKeywords, addLoreEntry,
} from '../lorebooks.js';
import { toast } from '../fw.js';

const TOKENS = { brief: 400, moderate: 800, detailed: 1500, exhaustive: 3000 };
const ctx = () => SillyTavern.getContext();

/**
 * Review pop-up: edit lorebook, title, keywords and text, then save.
 * Saving happens before the pop-up closes, so a failure keeps your edits.
 * @returns {Promise<{ book: string, title: string }|null>}
 */
/** Reads an answer into { title, keywords, content }. */
function parseEntry(raw) {
    const tags = ['title', 'keywords', 'content'];
    const title = extractTag(raw, 'title', tags) ?? '';
    let content = extractTag(raw, 'content', tags);
    if (content === null) {
        // No tags at all: treat the whole answer as the entry text.
        content = /<\s*\w+\s*>/.test(raw) ? '' : String(raw).trim();
    }
    const keywords = parseKeywords(extractTag(raw, 'keywords', tags) ?? '');
    return { title, keywords, content };
}

/** Checks an entry before saving; returns the problem, or '' when it can be saved. */
function entryProblem(target, entry) {
    return !target ? 'Choose a lorebook to add the entry to.'
        : !entry.title ? 'The entry needs a title.'
            : !entry.content ? 'The entry is empty.'
                : (!entry.constant && !entry.keywords.length) ? 'Add at least one keyword, or make the entry Constant.'
                    : '';
}

async function reviewEntry({ book, title, keywords, content, constant }, api) {
    const c = ctx();
    const id = (x) => `tb-lore-review-${x}`;
    const bookSelect = h('select', { id: id('book'), class: 'text_pole', value: book },
        lorebookChoices().map((o) => h('option', { value: o.value }, o.label)));
    const titleInput = h('input', { type: 'text', id: id('title'), class: 'text_pole', value: title });
    const constantBox = h('input', { type: 'checkbox', id: id('constant'), checked: constant });
    const keywordInput = h('input', { type: 'text', id: id('keywords'), class: 'text_pole', value: keywords.join(', '), placeholder: 'Comma-separated trigger words' });
    const keywordField = h('div', { class: 'tb-field' }, h('label', { for: id('keywords') }, 'Keywords'), keywordInput,
        h('small', { class: 'tb-hint' }, 'The entry is added to the prompt when one of these words comes up.'));
    keywordField.hidden = constant;
    constantBox.addEventListener('change', () => { keywordField.hidden = constantBox.checked; });
    const contentArea = h('textarea', { id: id('content'), class: 'text_pole tb-output', rows: 10, value: content });
    const error = h('p', { class: 'tb-status', 'data-type': 'error', role: 'alert' });
    const status = h('div', { class: 'tb-status', role: 'status', 'aria-live': 'polite' });
    let busy = false;
    // The model's reasoning for the entry: hidden until there is some, collapsed.
    const thoughts = api.reasoningBox?.({ active: () => busy }) ?? null;
    const regenerate = h('button', { type: 'button', class: 'menu_button tb-btn tb-regenerate' }, icon('fa-rotate'), h('span', {}, 'Regenerate'));
    regenerate.addEventListener('click', async () => {
        if (busy) return;
        busy = true;
        regenerate.disabled = true;
        contentArea.readOnly = true;
        status.dataset.type = 'busy';
        status.replaceChildren(icon('fa-spinner fa-spin'), 'Writing a new entry…');
        thoughts?.clear();
        try {
            const raw = await api.generate((t) => { contentArea.value = t; });
            const fresh = parseEntry(raw);
            if (!fresh.content) throw new Error('The response did not contain an entry.');
            titleInput.value = fresh.title || titleInput.value;
            contentArea.value = fresh.content;
            if (fresh.keywords.length) keywordInput.value = fresh.keywords.join(', ');
            status.dataset.type = 'ok';
            status.replaceChildren('New entry written.');
        } catch (err) {
            const stopped = err?.name === 'AbortError';
            status.dataset.type = stopped ? 'info' : 'error';
            status.replaceChildren(stopped ? 'Stopped.' : `Could not write a new entry: ${err?.message || err}`);
        } finally {
            busy = false;
            regenerate.disabled = false;
            contentArea.readOnly = false;
        }
    });

    const root = h('div', { class: 'tb-root tb-shell tb-mini tb-review' },
        h('h3', { class: 'tb-gen-title tb-drag-area', title: 'Drag to move' }, icon('fa-book'), 'New lorebook entry'),
        h('p', { class: 'tb-hint' }, 'Check and edit the entry, then save it.'),
        h('div', { class: 'tb-field' }, h('label', { for: id('book') }, 'Lorebook'), bookSelect),
        h('div', { class: 'tb-field' }, h('label', { for: id('title') }, 'Title'), titleInput),
        h('label', { class: 'checkbox_label tb-check', for: id('constant') }, constantBox, h('span', {}, 'Constant (always active)')),
        keywordField,
        thoughts?.el ?? null,
        h('div', { class: 'tb-field' }, h('label', { for: id('content') }, 'Entry'), contentArea),
        h('div', { class: 'tb-button-bar' }, regenerate),
        status,
        error,
    );

    let saved = null;
    const popup = createPopup(root, 'review', {
        okButton: 'Save to lorebook',
        cancelButton: 'Cancel',
        wide: true,
        allowVerticalScrolling: true,
        onClosing: async (p) => {
            if (p.result !== c.POPUP_RESULT.AFFIRMATIVE) {
                if (busy) stopRun();
                return true;
            }
            if (busy) { error.textContent = 'Please wait until the new entry is written.'; return false; }
            const entry = {
                title: titleInput.value.trim(),
                content: contentArea.value.trim(),
                constant: constantBox.checked,
                keywords: parseKeywords(keywordInput.value),
            };
            const target = bookSelect.value;
            const problem = entryProblem(target, entry);
            if (problem) {
                error.textContent = problem;
                return false;
            }
            try {
                await addLoreEntry(target, entry);
                saved = { book: target, title: entry.title };
                return true;
            } catch (err) {
                console.error('[Toolbox] Could not save the entry', err);
                error.textContent = `Could not save: ${err?.message || err}`;
                return false;
            }
        },
    });
    try { await popup.show(); } finally { thoughts?.stopListening?.(); }
    return saved;
}

export default {
    id: 'lore',
    name: 'Lore',
    icon: 'fa-book',
    order: 50,
    defaults: { review: true, close: false },
    // Options shown in the quick pop-up.
    quick: ['lorebook', 'detail'],
    reviewLabel: 'Review before saving',
    reviewHint: 'Off: the entry is saved straight away when a lorebook is chosen.',
    summary: 'Write a lorebook entry',
    description: 'Asks the AI for a lorebook entry (a title and the entry text, plus keywords if it is not Constant). You can edit it before it is added to the lorebook you choose. Nothing is posted to the chat.',
    request: {
        label: 'Entry about…',
        placeholder: 'the city of Gullhaven',
        default: 'something important in the current story that does not have a lorebook entry yet',
        hint: 'A person, place, faction, item, event or idea. Leave empty to let the AI pick something from the story.',
    },
    options: [
        {
            id: 'lorebook',
            type: 'select',
            label: 'Add to lorebook',
            persist: false, // chosen per chat, never remembered
            noPlaceholder: true,
            choices: lorebookChoices,
            default: defaultLorebook,
            hint: 'Defaults to this chat\'s lorebook, then the first active global lorebook.',
        },
        detailOption('moderate'),
        wordOption(),
        {
            id: 'constant',
            type: 'checkbox',
            label: 'Constant (always active)',
            default: true,
            noPlaceholder: true,
            hint: 'When off, the AI also writes trigger keywords.',
        },
    ],
    placeholderDocs: [
        { id: 'keywords_format', label: 'The keyword line of the format, when Constant is off' },
        { id: 'existing', label: 'Titles already in the chosen lorebook, so they are not repeated' },
    ],
    async placeholders(values) {
        const titles = await entryTitles(values.lorebook);
        const list = titles.slice(0, 80).join('; ');
        return {
            keywords_format: values.constant
                ? ''
                : '<keywords>Comma-separated trigger words: the subject\'s name, its aliases and 2–6 distinctive terms that would come up in conversation about it</keywords>\n',
            existing: list
                ? `The lorebook already has entries titled: ${list}. Write about something new unless the request asks about one of those.`
                : '',
        };
    },
    generateOptions: (values) => ({ responseLength: atLeastTokens(TOKENS[values.detail] ?? 800) }),
    ui: { postAs: false, visibility: false, template: false },
    defaultRole: 'system',
    defaultPrompt: `${PAUSE}
Write a lorebook (World Info) entry about: {{request}}.

Base it on the story so far and stay consistent with everything established. Where nothing is established, invent details that fit the setting and tone.
Length of the entry: {{detail}}
{{words}}
Write it as clear reference material for a storyteller: present tense, third person, specific and concrete. Do not retell the chat as a story.
{{existing}}

Respond in exactly this format and nothing else:
<title>A short, specific name for the entry</title>
{{keywords_format}}<content>
The entry text. Do not start it with a heading or repeat the title.
</content>`,
    output: { kind: 'custom', template: '{{output}}', visibleToUser: true, visibleToAI: false },

    async handleResult(raw, api) {
        const parsed = parseEntry(raw);
        if (!parsed.content) throw new Error('The response did not contain an entry. Try again.');
        const book = lorebookNames().includes(api.values.lorebook) ? api.values.lorebook : '';
        const constant = !!api.values.constant;
        let saved = null;

        if (!api.state.review) {
            // Saved straight away when it can be; otherwise the review pop-up says what is missing.
            const entry = { ...parsed, constant };
            if (!entryProblem(book, entry)) {
                await addLoreEntry(book, entry);
                saved = { book, title: entry.title };
            }
        }
        if (!saved) {
            api.setStatus('Review the entry in the pop-up.', 'info');
            saved = await reviewEntry({ book, ...parsed, constant }, api);
        }
        if (!saved) {
            api.setStatus('Not saved.', 'info');
            return;
        }
        toast.success(`Added “${saved.title}” to ${saved.book}.`, 'Toolbox: Lore');
        api.setStatus(`Added “${saved.title}” to ${saved.book}.`, 'ok');
        api.close();
    },
};
