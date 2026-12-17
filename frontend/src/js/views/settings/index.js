import { clear, el } from '../../utils/dom.js';
import { api } from '../../api.js';
import { store } from '../../store.js';
import { createGeneralSection } from './general.js';
import { createNotificationsSection } from './notifications.js';
import { createAppearanceSection } from './appearance.js';
import { createFloatingSettingsSection } from './floating.js';
import { createDataSection } from './data.js';
import { createDiagnosticsSection } from './diagnostics.js';
import { createAboutSection } from './about.js';

const SECTION_DEFS = [
  { id: 'general', label: '常规', create: createGeneralSection },
  { id: 'notifications', label: '通知', create: createNotificationsSection },
  { id: 'appearance', label: '外观', create: createAppearanceSection },
  { id: 'floating', label: '悬浮窗', create: createFloatingSettingsSection },
  { id: 'data', label: '数据', create: createDataSection },
  { id: 'diagnostics', label: '诊断', create: createDiagnosticsSection },
  { id: 'about', label: '关于', create: createAboutSection },
];

export function mountSettings({ root, app, route }) {
  let destroyed = false;
  let currentSectionId = route.section || 'general';
  let instance = null;
  let sequence = 0;
  const pending = new Map();

  const navNode = el('nav', { className: 'settings-nav', 'aria-label': '设置分区' });
  const contentNode = el('div', { className: 'settings-content' });
  const view = el('section', { className: 'view view--settings' }, [
    el('div', { className: 'settings-layout' }, [
      el('aside', { className: 'settings-sidebar' }, [
        el('h1', { className: 'settings-sidebar__title', text: '设置' }),
        navNode,
      ]),
      contentNode,
    ]),
  ]);
  root.replaceChildren(view);

  const controller = {
    isPending(key) {
      return pending.has(key);
    },
    getSettingsValue(key) {
      const settings = store.getState().settings;
      return settings ? settings[key] : undefined;
    },
    patchSetting(key, value) {
      const seq = ++sequence;
      pending.set(key, seq);
      const previousSettings = store.getState().settings;
      const previousValue = previousSettings ? previousSettings[key] : undefined;
      if (previousSettings) {
        store.patch({ settings: { ...previousSettings, [key]: value } });
      }
      return api.patchSettings({ [key]: value })
        .then((result) => {
          if (pending.get(key) !== seq) {
            return { ok: true, stale: true };
          }
          pending.delete(key);
          const current = store.getState().settings;
          if (current && result && typeof result === 'object') {
            store.patch({ settings: { ...current, [key]: result[key] } });
          }
          if (instance) {
            instance.update(store.getState());
          }
          return { ok: true, settings: result };
        })
        .catch((error) => {
          if (pending.get(key) !== seq) {
            return { ok: false, stale: true, error };
          }
          pending.delete(key);
          const current = store.getState().settings;
          if (current) {
            store.patch({ settings: { ...current, [key]: previousValue } });
          }
          if (instance) {
            instance.update(store.getState());
          }
          return { ok: false, error };
        });
    },
  };

  function renderNav() {
    clear(navNode);
    for (const def of SECTION_DEFS) {
      const active = def.id === currentSectionId;
      navNode.appendChild(el('button', {
        type: 'button',
        className: `settings-nav__item${active ? ' is-active' : ''}`,
        'aria-current': active ? 'page' : undefined,
        text: def.label,
        on: {
          click: () => {
            if (currentSectionId === def.id) {
              return;
            }
            app.navigate({ name: 'settings', section: def.id });
          },
        },
      }));
    }
  }

  function mountSection() {
    const def = SECTION_DEFS.find((item) => item.id === currentSectionId) || SECTION_DEFS[0];
    if (instance && typeof instance.destroy === 'function') {
      instance.destroy();
    }
    contentNode.replaceChildren();
    instance = def.create({ app, controller });
    contentNode.appendChild(instance.element);
    instance.update(store.getState());
  }

  const unsubscribe = store.subscribe((state, changed) => {
    if (destroyed) {
      return;
    }
    if (!changed) {
      return;
    }
    if (changed.includes('settings') || changed.includes('accounts')
      || changed.includes('systemInfo') || changed.includes('ui')) {
      if (instance) {
        instance.update(state);
      }
    }
  });

  renderNav();
  mountSection();

  return {
    updateRoute(nextRoute) {
      const nextSection = nextRoute.section || 'general';
      if (nextSection === currentSectionId) {
        return;
      }
      currentSectionId = nextSection;
      renderNav();
      mountSection();
    },
    destroy() {
      destroyed = true;
      unsubscribe();
      if (instance && typeof instance.destroy === 'function') {
        instance.destroy();
      }
      instance = null;
    },
  };
}
