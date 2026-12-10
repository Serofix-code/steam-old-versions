import { definePlugin, Field } from 'millennium';
import { startInjecting } from './inject';
import { canReadConsole, hasConsole } from './steam';

const Icon = () => (
	<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
		<path d="M13 3a9 9 0 0 0-9 9H1l3.9 3.9.1.1L9 12H6a7 7 0 1 1 2.05 4.95l-1.42 1.42A9 9 0 1 0 13 3zm-1 5v5l4.25 2.52.77-1.28-3.52-2.09V8H12z" />
	</svg>
);

const Settings = () => (
	<>
		<Field
			label="How to use"
			description="Open a game in your library and click Old versions next to the Play button. Pick a depot, then a manifest, and Steam downloads it with download_depot."
		/>
		<Field
			label="Steam console access"
			description={hasConsole() && canReadConsole() ? 'Works. The plugin can run commands directly.' : 'Not available. Use the Copy buttons and paste into the console.'}
		/>
		<Field
			label="Where downloads go"
			description="Steam\steamapps\content\app_<appid>\depot_<depotid>. Your installed game is not touched. Copy the files over yourself if you want to play that version."
		/>
	</>
);

export default definePlugin(() => {
	try {
		startInjecting();
	} catch (e) {
		console.error('[Old Versions] failed to start', e);
	}

	return {
		title: 'Old Versions',
		icon: <Icon />,
		content: <Settings />,
	};
});
