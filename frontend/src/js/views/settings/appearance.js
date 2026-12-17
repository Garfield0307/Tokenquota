import { el } from '../../utils/dom.js';
import { errorMessage } from '../../errorCodes.js';
import { createRadioGroup } from '../../components/field.js';
import { showToast } from '../../components/toast.js';

const THEME_OPTIONS = [
  { value: 'system', label: '跟随系统', description: '跟随 Windows 深色/浅色主题自动切换。' },
  { value: 'dark', label: '深色', description: '使用深空科技风深色主题。' },
  { value: 'light', label: '浅色', description: '使用明亮浅色主题。' },
];

export function createAppearanceSection({ controller }) {
  const section = el('section', { className: 'settings-section' });
  const heading = el('div', { className: 'settings-section__head' }, [
    el('h2', { className: 'settings-section__title', text: '外观' }),
    el('p', { className: 'settings-section__description', text: '主题切换立即生效，并同步主界面、图表与悬浮窗。' }),
  ]);

  const radio = createRadioGroup({
    name: 'setting-theme',
    legend: '应用主题',
    options: THEME_OPTIONS,
    value: 'system',
    onChange: (value) => {
      void controller.patchSetting('theme', value).then((result) => {
        if (!result.ok && !result.stale) {
          const reverted = controller.getSettingsValue('theme');
          if (reverted) {
            radio.setValue(reverted);
          }
          showToast(errorMessage(result.error, '主题保存失败'), { type: 'error' });
        }
      });
    },
  });

  const languageRow = el('div', { className: 'settings-readonly' }, [
    el('span', { className: 'field__label', text: '语言' }),
    el('span', { className: 'settings-readonly__value', text: '简体中文' }),
    el('span', { className: 'field__hint', text: 'V1 仅支持简体中文。' }),
  ]);

  function update(state) {
    const settings = state.settings;
    if (!settings || controller.isPending('theme')) {
      return;
    }
    radio.setValue(settings.theme || 'system');
  }

  section.append(
    heading,
    el('div', { className: 'settings-form' }, [
      el('div', { className: 'field' }, [radio.element]),
      el('div', { className: 'settings-divider' }),
      languageRow,
    ]),
  );

  return {
    element: section,
    update,
  };
}
