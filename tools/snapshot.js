import { PAUSE, detailOption, wordOption } from './shared.js';

export default {
    id: 'snapshot',
    name: 'Snapshot',
    icon: 'fa-camera',
    order: 20,
    defaults: { review: false, close: true },
    // Options shown in the quick pop-up.
    quick: ['distance', 'detail'],
    summary: 'Picture a moment',
    description: 'Asks the AI for a purely visual description of a person, place or moment, framed like a camera shot. By default the result is posted to the chat for you to read but hidden from the AI, so it does not steer the story.',
    request: {
        label: 'What to picture',
        placeholder: 'the current scene',
        default: 'the current scene',
        hint: 'A character, object, place or moment. Leave empty for the current scene.',
    },
    options: [
        {
            id: 'distance',
            type: 'select',
            label: 'Distance',
            default: 'medium',
            choices: [
                { value: 'internal', label: 'Internal view', prompt: 'Internal view: look inside the subject, as a cutaway that reveals what is beneath the surface.' },
                { value: 'extreme-close', label: 'Extreme close-up', prompt: 'Extreme close-up: a single small detail fills the whole frame.' },
                { value: 'close', label: 'Close-up', prompt: 'Close-up: a face, hands or a small object, filling most of the frame.' },
                { value: 'medium', label: 'Medium shot', prompt: 'Medium shot: the subject from about the waist up, with their immediate surroundings.' },
                { value: 'full', label: 'Full shot', prompt: 'Full shot: the whole subject from head to toe, placed in their surroundings.' },
                { value: 'wide', label: 'Wide shot', prompt: 'Wide shot: the subject is small within the full environment around them.' },
                { value: 'extreme-wide', label: 'Extreme wide shot', prompt: 'Extreme wide shot: a distant view where the landscape or setting dominates.' },
                { value: 'birds-eye', label: 'Bird\'s-eye view', prompt: 'Bird\'s-eye view: looking straight down from high above.' },
            ],
        },
        detailOption('moderate'),
        wordOption(),
    ],
    defaultRole: 'system',
    defaultPrompt: `${PAUSE}
Write a purely visual description of {{request}} exactly as it looks at this moment in the story.

Framing: {{distance}}
Length: {{detail}}
{{words}}

Describe only what a camera would capture: shapes, colours, light, textures, clothing, expressions, posture and setting. Stay consistent with every established detail. Do not describe thoughts, sounds or smells, do not narrate events, and do not add commentary. Reply with the description only.`,
    output: {
        kind: 'post',
        template: '***\n\nSnapshot of {{request}}:\n{{output}}\n\n***',
        postAs: 'narrator',
        visibleToUser: true,
        visibleToAI: false,
    },
};
