import type { MnemeSettings, SecondaryApiConfig } from '../core/types.ts';
import { getActiveSecondaryApi } from '../core/presets.ts';
import { getCtx } from './context.ts';

/** Hermes 把全部状态存在 extension_settings.hermes_brew。 */
export function getHermesStore(): Record<string, any> | null {
  const ctx = getCtx();
  const raw = ctx?.extensionSettings?.hermes_brew;
  return raw && typeof raw === 'object' ? (raw as Record<string, any>) : null;
}

/** Hermes 菜单项 id 来自她的 wand-menu.ts。 */
export function isHermesInstalled(): boolean {
  if (getHermesStore()) return true;
  if (typeof document === 'undefined') return false;
  return !!document.getElementById('hermes_brew_menu_item');
}

function readStringArrayRecord(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue;
    const list = value.filter(
      (item): item is string => typeof item === 'string' && item.trim() !== '',
    );
    if (list.length > 0) result[key] = list;
  }
  return result;
}

/** profileId → Hermes 拉取到的模型列表（hermes_api_models）。 */
export function readHermesModelCache(): Record<string, string[]> {
  const ctx = getCtx();
  return readStringArrayRecord(ctx?.extensionSettings?.hermes_api_models);
}

/** profileId → Hermes 收藏的模型（hermes_api_favorites）。 */
export function readHermesFavoriteModels(): Record<string, string[]> {
  const ctx = getCtx();
  return readStringArrayRecord(ctx?.extensionSettings?.hermes_api_favorites);
}

export function isSecondaryApiReady(api: SecondaryApiConfig | null): boolean {
  if (!api || !api.enabled) return false;
  if (api.source === 'profile') return api.profileId.trim().length > 0;
  return api.baseUrl.trim().length > 0 && api.model.trim().length > 0;
}

export function hasReadySecondaryApi(settings: MnemeSettings): boolean {
  return isSecondaryApiReady(getActiveSecondaryApi(settings));
}
