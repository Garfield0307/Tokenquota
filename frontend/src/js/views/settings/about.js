import { clear, el } from '../../utils/dom.js';
import { APP_VERSION_FALLBACK } from './constants.js';

export function createAboutSection() {
  const section = el('section', { className: 'settings-section' });
  const heading = el('div', { className: 'settings-section__head' }, [
    el('h2', { className: 'settings-section__title', text: '关于' }),
    el('p', { className: 'settings-section__description', text: 'TokenQuota 桌面端版本与本地数据位置说明。' }),
  ]);

  const list = el('dl', { className: 'about-list' });
  const content = el('div', { className: 'settings-form' }, [list]);

  function render(state) {
    const info = state.systemInfo || {};
    clear(list);
    const rows = [
      ['应用名称', info.appName || 'TokenQuota'],
      ['应用版本', info.appVersion ? `v${String(info.appVersion).replace(/^v/i, '')}` : APP_VERSION_FALLBACK],
      ['数据库结构版本', info.dbSchemaVersion || '--'],
      ['操作系统', info.osVersion || '--'],
      ['系统架构', info.osArch || '--'],
      ['数据位置', info.dataDir || '--'],
    ];
    for (const [label, value] of rows) {
      list.append(
        el('dt', { className: 'about-list__label', text: label }),
        el('dd', { className: 'about-list__value', text: value, title: value }),
      );
    }
  }

  section.append(heading, content);

  return {
    element: section,
    update(state) {
      render(state);
    },
  };
}
