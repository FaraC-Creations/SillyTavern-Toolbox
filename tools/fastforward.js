import { PAUSE, detailOption, wordOption } from './shared.js';

export default {
    id: 'fastforward',
    name: 'Fast Forward',
    icon: 'fa-forward',
    order: 40,
    defaults: { review: false, close: true },
    // Options shown in the quick pop-up.
    quick: ['detail'],
    summary: 'Skip ahead in time',
    description: 'Moves the story forward to a point you choose and summarises what happened in between. The summary is posted to the chat and, by default, the AI can see it, so the story continues from the new point.',
    request: {
        label: 'Skip ahead to…',
        placeholder: 'the next scene',
        default: 'the next scene',
        hint: 'A time, place or event to jump to. Leave empty for the next scene.',
    },
    options: [
        detailOption('moderate'),
        wordOption(),
    ],
    defaultRole: 'system',
    defaultPrompt: `${PAUSE}
Move the story forward to this point: {{request}}.

Summarise the events between the current moment and that point as a narrative recap, in the past tense and third person.
Length: {{detail}}
{{words}}

Keep every character consistent with their personality, goals and established facts. Cover only what is needed to arrive believably at that point, and stop there without continuing past it. Do not write dialogue scenes. Reply with the summary only.`,
    output: {
        kind: 'post',
        template: '***\n\nEvents leading up to {{request}}:\n{{output}}\n\n***',
        postAs: 'narrator',
        visibleToUser: true,
        visibleToAI: true,
    },
};
