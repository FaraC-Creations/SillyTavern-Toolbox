/**
 * Toolbox settings drawer (the Extension Framework's drawer, left column of the Extensions panel).
 * Interface size, reasoning and connection are the framework's shared settings: "Use framework
 * default", or the Toolbox's own value (reasoning: the mode, extra tokens, continues, the retry and the
 * cutoff). Their full explanations are in the Extension Framework's drawer.
 */

import { h, icon } from './dom.js';
import { getTools, onToolsChanged } from './registry.js';
import { getSettings, saveSettings, resetAllPrompts, INTERFACES } from './settings.js';
import { openToolbox } from './popup.js';
import { createPopup, resetAllGeometry } from './windowing.js';
import { ENTRY_POINTS, INTERFACE_LABELS } from './quick.js';
import { getCustomTools, openExportDialog, importCustomToolsFile } from './customtools.js';
import { EXT, fw, toast } from './fw.js';
import { toolResponseSection } from './toolresponse-ui.js';

/**
 * Builds and inserts the settings drawer.
 * @param {{ onInputButtonChange: () => void }} hooks
 */
export function mountSettingsPanel({ onInputButtonChange }) {
    const s = getSettings();

    const check = (key, label, hint, onChange) => {
        const id = `tb_set_${key}`;
        return h('label', { class: 'checkbox_label tb-check', for: id },
            h('input', {
                type: 'checkbox',
                id,
                checked: !!s[key],
                onchange: (e) => { s[key] = e.target.checked; saveSettings(); onChange?.(); },
            }),
            h('span', {}, label),
            hint ? h('small', { class: 'tb-hint' }, hint) : null,
        );
    };

    const toolList = h('div', { class: 'tb-tool-toggles' });
    const renderToolList = () => {
        toolList.replaceChildren(...getTools().map((tool) => {
            const id = `tb_set_tool_${tool.id}`;
            return h('label', { class: 'checkbox_label tb-check', for: id },
                h('input', {
                    type: 'checkbox',
                    id,
                    checked: !s.disabledTools.includes(tool.id),
                    onchange: (e) => {
                        s.disabledTools = s.disabledTools.filter((t) => t !== tool.id);
                        if (!e.target.checked) s.disabledTools.push(tool.id);
                        saveSettings();
                    },
                }),
                icon(tool.icon),
                h('span', {}, tool.name),
            );
        }));
    };
    renderToolList();

    // Custom tools: import / export (only here, in the Extensions panel).
    const customCount = h('small', { class: 'tb-hint' });
    const updateCustomCount = () => {
        const n = getCustomTools().length;
        customCount.textContent = n ? `${n} custom tool${n === 1 ? '' : 's'}. Create and edit them with "+ Custom tool" in the Toolbox.`
            : 'No custom tools yet. Create one with "+ Custom tool" in the Toolbox.';
    };
    updateCustomCount();
    onToolsChanged(() => { renderToolList(); updateCustomCount(); });
    const fileInput = h('input', {
        type: 'file',
        accept: '.json,application/json',
        hidden: true,
        onchange: async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) await importCustomToolsFile(file);
        },
    });

    const narratorInput = h('input', {
        type: 'text',
        id: 'tb_set_narrator',
        class: 'text_pole',
        placeholder: 'Narrator',
        value: s.narratorName,
        oninput: (e) => { s.narratorName = e.target.value; saveSettings(); },
    });

    const { drawer, content } = fw().settings.drawer('toolbox_settings', 'Toolbox');
    drawer.classList.add('tb-root', 'tb-settings');
    content.append(
        h('div', { class: 'tb-settings-buttons' },
            h('button', { type: 'button', class: 'menu_button tb-btn', onclick: () => openToolbox() }, icon('fa-toolbox'), 'Open Toolbox'),
        ),

        h('div', { class: 'tb-subhead' }, 'Access'),
        check('showInputButton', 'Show a Toolbox button next to the wand menu', 'The Toolbox is always available in the wand (Extensions) menu.', onInputButtonChange),

        h('div', { class: 'tb-subhead' }, 'Interfaces'),
        h('p', { class: 'tb-hint' }, 'What opens when you start a tool. Instant runs it right away with its saved settings; Quick pop-up asks for the request and a few essential options; Full Toolbox shows every setting.'),
        h('div', { class: 'tb-interface-grid' }, ENTRY_POINTS.map(({ key, label }) => h('div', { class: 'tb-field tb-field--inline' },
            h('label', { for: `tb_set_iface_${key}` }, label),
            h('select', {
                id: `tb_set_iface_${key}`,
                class: 'text_pole',
                value: s.interfaces[key],
                onchange: (e) => { s.interfaces[key] = e.target.value; saveSettings(); },
            }, INTERFACES.map((v) => h('option', { value: v }, INTERFACE_LABELS[v])))))),

        h('div', { class: 'tb-subhead' }, 'Size and connection'),
        h('p', { class: 'tb-hint' }, 'The connection is for tools that send their own focused request (Picture, custom tools with a context selector); tools that write in the story use your chat connection.'),
        fw().settings.overrideControls(EXT, ['scale', 'profileId']),
        // Reasoning: Toolbox requests only. Each tool can choose its own reasoning and continues in its panel.
        fw().settings.reasoningControls?.(EXT) ?? fw().settings.overrideControls(EXT, ['reasoningMode']),
        h('div', { class: 'tb-settings-buttons' },
            h('button', {
                type: 'button',
                class: 'menu_button tb-btn',
                title: 'Forget where Toolbox pop-ups were moved and how they were resized (on this device)',
                onclick: () => { resetAllGeometry(); toast.success('Pop-up positions and sizes reset.', 'Toolbox'); },
            }, icon('fa-up-down-left-right'), 'Reset pop-up positions'),
        ),

        h('div', { class: 'tb-subhead' }, 'Narrator'),
        h('div', { class: 'tb-field' },
            h('label', { for: 'tb_set_narrator' }, 'Narrator name'),
            narratorInput,
            h('small', { class: 'tb-hint' }, 'Name shown on messages posted as Narrator.'),
        ),

        h('div', { class: 'tb-subhead' }, 'Tool Responses'),
        toolResponseSection(),

        h('div', { class: 'tb-subhead' }, 'Character tool'),
        check('deleteSoloAfterConvert', 'Delete the old chat after converting',
            'When a new character turns a one-on-one chat into a group chat. Only if the group chat holds every message; otherwise the old chat is kept and you get a notice.'),
        h('div', { class: 'tb-subhead' }, 'Tools'),
        toolList,
        h('div', { class: 'tb-subhead' }, 'Custom tools'),
        customCount,
        h('div', { class: 'tb-settings-buttons' },
            h('button', { type: 'button', class: 'menu_button tb-btn', onclick: () => openExportDialog() }, icon('fa-file-export'), 'Export…'),
            h('button', { type: 'button', class: 'menu_button tb-btn', onclick: () => fileInput.click() }, icon('fa-file-import'), 'Import…'),
            fileInput,
        ),
        h('div', { class: 'tb-settings-buttons' },
            h('button', {
                type: 'button',
                class: 'menu_button tb-btn tb-btn--danger',
                onclick: async () => {
                    const { POPUP_RESULT } = SillyTavern.getContext();
                    const content = h('div', { class: 'tb-root tb-shell tb-mini' },
                        h('h3', { class: 'tb-drag-area' }, 'Reset all Toolbox prompts?'),
                        h('p', {}, 'Every edited prompt and chat message format goes back to its default. This cannot be undone.'));
                    const confirm = createPopup(content, 'confirm', { okButton: 'Reset', cancelButton: 'Cancel' }, 'CONFIRM');
                    if (await confirm.show() !== POPUP_RESULT.AFFIRMATIVE) return;
                    resetAllPrompts();
                    toast.success('All prompts reset to their defaults.', 'Toolbox');
                },
            }, icon('fa-rotate-left'), 'Reset all prompts'),
        ),
    );

    fw().settings.settingsColumn()?.append(drawer);
}
