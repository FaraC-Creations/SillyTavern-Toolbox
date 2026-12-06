import { PAUSE, wordOption } from './shared.js';

export default {
    id: 'cyoa',
    name: 'CYOA',
    icon: 'fa-signs-post',
    order: 10,
    defaults: { review: true, close: true },
    // Options shown in the quick pop-up.
    quick: ['count', 'style'],
    summary: 'Choose what happens next',
    description: 'Asks the AI for possible next actions. The options appear here, not in the chat, and the AI never sees them. Edit any option if you like, then post one to the chat as a visible message in square brackets.',
    request: {
        label: 'Who is acting?',
        placeholder: '{{user}}',
        default: '{{user}}',
        hint: 'The character who takes the action. Leave empty for {{user}}.',
        // Drop-down of the persona and the chat's characters above the request line.
        // Picking someone fills in "Who is acting?" and "Post to chat as".
        picker: { label: 'Character or persona', syncPostAs: true },
    },
    options: [
        { id: 'count', type: 'number', label: 'Number of options', min: 2, max: 8, step: 1, default: 4 },
        {
            id: 'style',
            type: 'select',
            label: 'Flavour',
            default: 'mixed',
            choices: [
                { value: 'mixed', label: 'Mixed', prompt: 'Make the options clearly different from one another: mix cautious, bold, social and unexpected choices.' },
                { value: 'cautious', label: 'Cautious', prompt: 'Lean toward careful, measured, low-risk choices, while keeping them distinct.' },
                { value: 'bold', label: 'Bold', prompt: 'Lean toward daring, decisive, high-stakes choices.' },
                { value: 'social', label: 'Social', prompt: 'Focus on dialogue, persuasion and interaction with the other characters.' },
                { value: 'wild', label: 'Wild card', prompt: 'Include surprising, unconventional choices that could send the story in new directions.' },
            ],
        },
        wordOption({ scope: 'for each option', multiplier: (v) => Number(v.count) || 4 }),
    ],
    defaultRole: 'system',
    defaultPrompt: `${PAUSE}
Considering everything that has happened so far, list {{count}} actions that {{request}} could plausibly take next.
{{style}}

Rules:
- Each option is a single sentence in the third person, with {{request}} as the one acting (for example: "{{request}} pushes the door open and steps inside.").
- Every option must fit the current situation and what {{request}} knows and is able to do.
{{words}}
- Output exactly {{count}} lines, one option per line, with no numbering, bullets, quotation marks, headings or commentary.`,
    output: {
        kind: 'choices',
        template: '[{{output}}]',
        postAs: 'user',
        visibleToUser: true,
        visibleToAI: true,
    },
};
