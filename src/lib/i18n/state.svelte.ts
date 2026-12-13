import { loadGeneralPreferences, type AppLanguage } from '../features/settings/preferences';
import { navLabel, t, type I18nKey } from './index';

let currentLang = $state<AppLanguage>('en');

export function getAppLanguage(): AppLanguage {
	return currentLang;
}

export function syncAppLanguage(next?: AppLanguage): AppLanguage {
	currentLang = next ?? loadGeneralPreferences().language;
	return currentLang;
}

export function tr(key: I18nKey): string {
	return t(currentLang, key);
}

export function trNav(id: string, fallback: string): string {
	return navLabel(currentLang, id, fallback);
}
