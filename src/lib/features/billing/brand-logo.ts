import { isSafeBrandLogoDataUrl, loadGeneralPreferences } from '../settings';

/**
 * Official SVP Enterprise vector brand mark (inline SVG from static/company-logo.svg)
 * embedded directly so printed bills, offline HTML E-Bills, and reports always display
 * the active sanitized custom brand logo or fallback SVP logo even when opened completely offline.
 */
const SVP_NAVY_PATH =
	'M264.00,190.50 L295.50,190.75 L297.75,187.50 L303.75,164.25 L306.25,159.75 L357.50,159.75 L370.50,157.75 L381.50,152.75 L390.75,143.50 L395.75,131.50 L395.75,114.25 L391.75,105.25 L382.50,97.00 L368.50,93.00 L295.25,93.00 L293.00,96.25 L286.00,121.50 L276.00,148.25 L264.00,186.25Z M312.75,135.50 L312.75,130.25 L318.25,115.75 L361.50,115.75 L367.00,122.25 L367.00,129.50 L360.50,136.00 L314.25,137.00Z M74.00,106.25 L70.00,114.25 L69.00,130.50 L71.00,137.50 L76.25,144.75 L84.25,149.75 L97.25,152.75 L141.50,152.75 L147.00,156.25 L147.00,162.50 L140.50,167.00 L72.25,167.00 L62.00,189.25 L63.25,190.75 L143.50,190.75 L154.50,188.75 L163.50,183.75 L170.75,176.50 L174.75,166.50 L175.75,159.50 L172.75,145.25 L163.50,135.00 L148.50,130.00 L102.25,130.00 L95.75,125.50 L95.75,121.25 L98.25,117.75 L102.25,115.75 L159.50,115.75 L164.25,104.75 L167.50,104.75 L206.00,189.50 L210.75,190.50 L223.75,160.50 L224.75,154.25 L195.50,93.00 L101.25,93.00 L83.25,98.00Z M290.25,67.00 L290.00,78.50 L293.25,79.75 L301.50,78.75 L302.75,68.25 L301.50,67.00Z M273.25,67.00 L273.00,78.50 L284.50,79.75 L285.75,78.50 L285.75,67.25Z M290.25,52.00 L290.00,63.50 L301.50,63.75 L302.75,53.25 L300.50,51.00Z M273.00,52.25 L273.25,63.75 L285.75,63.50 L285.50,52.00 L276.25,51.00Z M385.75,81.25 L287.25,16.00 L179.00,81.50 L185.25,82.75 L191.50,81.75 L285.25,32.75 L291.50,33.75 L368.25,81.75 L382.50,82.75Z';

const SVP_YELLOW_PATH =
	'M276.50,84.00 L250.25,84.00 L236.00,106.25 L236.00,108.50 L233.00,111.25 L228.00,122.50 L222.00,130.25 L221.00,134.50 L222.25,135.75 L235.50,135.75 L236.00,139.50 L208.00,200.25 L204.25,212.75 L209.75,208.50 L227.75,184.25 L279.75,121.50 L280.75,118.25 L277.50,117.00 L263.25,118.00 L261.75,116.50 L263.75,110.25 L276.75,89.50 L277.75,85.25Z M217.75,40.25 L211.50,38.00 L195.50,36.00 L164.25,36.00 L136.25,40.00 L116.25,45.00 L82.25,58.00 L64.25,68.00 L47.25,80.00 L32.00,94.25 L22.00,107.25 L10.00,132.25 L7.00,150.25 L8.00,168.50 L11.00,177.50 L19.00,192.50 L32.25,206.75 L42.25,213.75 L68.25,224.75 L92.25,229.75 L131.50,229.75 L146.50,227.75 L162.50,223.75 L183.50,215.75 L180.25,215.00 L171.50,218.00 L164.25,218.00 L160.50,220.00 L141.50,222.00 L117.25,222.00 L93.25,218.00 L73.25,211.00 L54.25,199.00 L41.75,185.50 L33.75,168.50 L32.75,143.25 L36.75,129.25 L43.75,114.25 L52.75,102.25 L67.25,87.75 L89.25,71.75 L117.25,57.75 L156.25,45.75 L183.25,41.75Z';

export function getActiveBrandLogoSrc(): string {
	const prefs = loadGeneralPreferences();
	return isSafeBrandLogoDataUrl(prefs.brandLogoDataUrl)
		? prefs.brandLogoDataUrl
		: '/company-logo.svg';
}

export function renderSvpLogoSvg(heightPx = 38): string {
	const prefs = loadGeneralPreferences();
	if (isSafeBrandLogoDataUrl(prefs.brandLogoDataUrl)) {
		return `<img src="${prefs.brandLogoDataUrl}" alt="Brand Logo" style="height:${heightPx}px;width:auto;max-width:${Math.round(heightPx * 3.2)}px;object-fit:contain;display:block;flex-shrink:0" />`;
	}
	const widthPx = Math.round((heightPx * 420) / 240);
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}" viewBox="0 0 420 240" role="img" aria-label="SVP Logo" style="display:block;flex-shrink:0"><title>SVP Enterprise Symbol</title><g fill="#092B5D" fill-rule="evenodd"><path d="${SVP_NAVY_PATH}"/></g><g fill="#FBC20A" fill-rule="evenodd"><path d="${SVP_YELLOW_PATH}"/></g></svg>`;
}

/**
 * Pure PDF 1.4 vector operations drawing a crisp SVP navy-and-gold brand emblem
 * at `(x, bottomY)` with width 46pt and height 26pt.
 */
export function buildSvpPdfBadgeOps(x: number, bottomY: number): string[] {
	return [
		'q',
		// Navy badge background (#092B5D)
		'0.035 0.169 0.365 rg',
		`${x} ${bottomY} 46 26 re f`,
		// Gold lightning accent bar (#FBC20A)
		'0.984 0.761 0.039 rg',
		`${x} ${bottomY} 46 3.5 re f`,
		// White bold "SVP" brand lettering
		'1 1 1 rg',
		`BT /F2 13 Tf 1 0 0 1 ${x + 9} ${bottomY + 9} Tm (SVP) Tj ET`,
		'Q'
	];
}
