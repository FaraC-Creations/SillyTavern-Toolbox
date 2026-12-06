import { PAUSE, detailOption, wordOption } from './shared.js';

export default {
    id: 'mindview',
    name: 'Mindview',
    icon: 'fa-brain',
    order: 30,
    defaults: { review: false, close: true },
    // Options shown in the quick pop-up.
    quick: ['focus', 'detail'],
    summary: 'Step inside a mind',
    description: 'Asks the AI for a first-person account of what a character is thinking and experiencing right now. By default the result is posted to the chat for you to read but hidden from the AI, so private thoughts stay private.',
    request: {
        label: 'Whose mind?',
        placeholder: '{{user}}',
        default: '{{user}}',
        hint: 'Anyone in the scene. Leave empty for your persona, {{user}}.',
        picker: { label: 'Character or persona', syncPostAs: false },
    },
    options: [
        {
            id: 'focus',
            type: 'select',
            label: 'Focus',
            default: 'monologue',
            choices: [
                { value: 'monologue', label: 'Internal monologue', prompt: 'Write it as a flowing internal monologue: the voice in their head, in their own words and manner of speaking.' },
                { value: 'thoughts', label: 'Thoughts', prompt: 'Focus on their thoughts: what they notice, suspect, want and plan, and what they are keeping to themselves.' },
                { value: 'emotions', label: 'Emotions', prompt: 'Focus on their emotions: what they feel, how strongly, why, and what they are trying to hide or suppress.' },
                { value: 'sensations', label: 'Sensations', prompt: 'Focus on physical sensations: what their body feels, sees, hears, smells and tastes right now.' },
            ],
        },
        detailOption('moderate'),
        wordOption(),
    ],
    defaultRole: 'system',
    defaultPrompt: `${PAUSE}
Write a first-person account of what is going on inside {{request}} at this exact moment in the story.

{{focus}}
Length: {{detail}}
{{words}}

Write as {{request}}, in the first person and present tense. Stay true to their personality, history and what they actually know. Do not advance the plot or describe new actions. Reply with the account only.`,
    output: {
        kind: 'post',
        template: '***\n\nA look inside {{request}}:\n{{output}}\n\n***',
        postAs: 'narrator',
        visibleToUser: true,
        visibleToAI: false,
    },
};
