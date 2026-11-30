// 二维码 SVG 渲染 —— 基于 npm qrcode（纯 JS，可打包进 Workers）
import QRCode from 'qrcode';

/**
 * @param {string} text
 * @returns {Promise<string>} SVG 字符串
 */
export function toSvg(text) {
	return QRCode.toString(text, {
		type: 'svg',
		margin: 1,
		width: 260,
		errorCorrectionLevel: 'M',
		color: { dark: '#111827', light: '#ffffff' },
	});
}
