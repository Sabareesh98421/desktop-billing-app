import { trySync } from '../../errors';
import { isSafeBrandLogoDataUrl, type BrandLogoMeta } from './brand-image';

export type AppLanguage = 'en' | 'ta' | 'en-ta';
export type AppFontPreset = 'stitch' | 'system' | 'mono';
export type AppFontScale = 'compact' | 'normal' | 'large' | 'xlarge';
export type AppDensity = 'comfortable' | 'compact';
export type AiInstallChoice = 'unset' | 'enabled' | 'disabled';

export interface GeneralPreferences {
	businessName: string;
	brandLogoDataUrl: string;
	brandLogoMeta: BrandLogoMeta | null;
	language: AppLanguage;
	fontPreset: AppFontPreset;
	fontScale: AppFontScale;
	density: AppDensity;
	aiEnabled: boolean;
	aiInstallChoice: AiInstallChoice;
	aiModel: string;
}

const STORAGE_KEY = 'desktop-billing.general-preferences';

const SCALE_MAP: Record<AppFontScale, string> = {
	compact: '0.92',
	normal: '1',
	large: '1.12',
	xlarge: '1.2'
};

const FONT_MAP: Record<AppFontPreset, string> = {
	stitch: '"Manrope", system-ui, sans-serif',
	system: 'system-ui, -apple-system, "Segoe UI", sans-serif',
	mono: '"Red Hat Mono", ui-monospace, monospace'
};

export function defaultGeneralPreferences(): GeneralPreferences {
	return {
		businessName: 'SVP',
		brandLogoDataUrl: '',
		brandLogoMeta: null,
		language: 'en',
		fontPreset: 'stitch',
		fontScale: 'normal',
		density: 'comfortable',
		aiEnabled: false,
		aiInstallChoice: 'unset',
		aiModel: ''
	};
}

export function loadGeneralPreferences(): GeneralPreferences {
	if (typeof window === 'undefined') return defaultGeneralPreferences();
	const res = trySync(() => {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		if (!raw) return defaultGeneralPreferences();
		const parsed = JSON.parse(raw) as Partial<GeneralPreferences>;
		const defaults = defaultGeneralPreferences();
		const safeLogo = isSafeBrandLogoDataUrl(parsed.brandLogoDataUrl) ? parsed.brandLogoDataUrl : '';
		const safeMeta =
			safeLogo &&
			parsed.brandLogoMeta &&
			typeof parsed.brandLogoMeta.aspectLabel === 'string' &&
			typeof parsed.brandLogoMeta.width === 'number' &&
			typeof parsed.brandLogoMeta.height === 'number'
				? parsed.brandLogoMeta
				: null;
		return {
			businessName:
				typeof parsed.businessName === 'string' && parsed.businessName.trim()
					? parsed.businessName.trim().slice(0, 160)
					: defaults.businessName,
			brandLogoDataUrl: safeLogo,
			brandLogoMeta: safeMeta,
			language: parsed.language === 'ta' || parsed.language === 'en-ta' ? parsed.language : defaults.language,
			fontPreset: parsed.fontPreset === 'system' || parsed.fontPreset === 'mono' ? parsed.fontPreset : defaults.fontPreset,
			fontScale:
				parsed.fontScale === 'compact' ||
				parsed.fontScale === 'large' ||
				parsed.fontScale === 'xlarge'
					? parsed.fontScale
					: defaults.fontScale,
			density: parsed.density === 'compact' ? 'compact' : defaults.density,
			aiEnabled: typeof parsed.aiEnabled === 'boolean' ? parsed.aiEnabled : defaults.aiEnabled,
			aiInstallChoice:
				parsed.aiInstallChoice === 'enabled' || parsed.aiInstallChoice === 'disabled'
					? parsed.aiInstallChoice
					: defaults.aiInstallChoice,
			aiModel: typeof parsed.aiModel === 'string' ? parsed.aiModel : defaults.aiModel
		};
	});
	return res.ok ? res.data : defaultGeneralPreferences();
}

export function applyGeneralPreferences(prefs: GeneralPreferences): void {
	if (typeof document === 'undefined') return;
	const root = document.documentElement;
	root.style.fontSize = `calc(16px * ${SCALE_MAP[prefs.fontScale]})`;
	root.style.setProperty('--font-body', FONT_MAP[prefs.fontPreset]);
	root.dataset.density = prefs.density;
	root.lang = prefs.language === 'ta' ? 'ta' : 'en';
}

export function saveGeneralPreferences(prefs: GeneralPreferences): void {
	applyGeneralPreferences(prefs);
	if (typeof window === 'undefined') return;
	trySync(() => {
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
		window.dispatchEvent(new Event('desktop-billing:prefs-changed'));
	});
}
