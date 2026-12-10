import { definePlugin, Field } from 'millennium';
import { initLanguage, t } from './i18n';
import { startInjecting } from './inject';
import { canReadConsole, hasConsole } from './steam';

const Icon = () => (
	<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
		<path d="M13 3a9 9 0 0 0-9 9H1l3.9 3.9.1.1L9 12H6a7 7 0 1 1 2.05 4.95l-1.42 1.42A9 9 0 1 0 13 3zm-1 5v5l4.25 2.52.77-1.28-3.52-2.09V8H12z" />
	</svg>
);

const Settings = () => (
	<>
		<Field label={t('setHowLabel')} description={t('setHowDesc')} />
		<Field label={t('setConsoleLabel')} description={hasConsole() && canReadConsole() ? t('setConsoleOk') : t('setConsoleNo')} />
		<Field label={t('setWhereLabel')} description={t('setWhereDesc')} />
	</>
);

export default definePlugin(() => {
	// the button label needs the language, but don't wait on Steam for long
	Promise.race([initLanguage(), new Promise((r) => setTimeout(r, 2000))]).finally(() => {
		try {
			startInjecting();
		} catch (e) {
			console.error('[Old Versions] failed to start', e);
		}
	});

	return {
		title: 'Old Versions',
		icon: <Icon />,
		content: <Settings />,
	};
});
