import { actions } from '../store.js';

/** Open the Settings tab on a given category (palette, toolbar pills, home status). */
export function openSettingsSection(section) {
  try { sessionStorage.setItem('grid.settings.section', section); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent('grid:settings-section', { detail: section }));
  actions.openInternal('settings');
}
