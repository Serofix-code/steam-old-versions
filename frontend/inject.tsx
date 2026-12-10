import { t } from './i18n';
// Puts the "Old versions" button next to the Play/Install button on a game's library page.

import { appActionButtonClasses, Millennium } from 'millennium';
import { Panel } from './Panel';
import { currentLibraryAppId } from './steam';
import { CSS, STYLE_ID } from './styles';

const w = window as any;
const BUTTON_CLASS = 'ov-button';

const ICON = `<svg viewBox="0 0 24 24"><path d="M13 3a9 9 0 0 0-9 9H1l3.9 3.9.1.1L9 12H6a7 7 0 1 1 2.05 4.95l-1.42 1.42A9 9 0 1 0 13 3zm-1 5v5l4.25 2.52.77-1.28-3.52-2.09V8H12z"/></svg>`;

interface OpenPanel {
	doc: Document;
	container: HTMLElement;
	root: any;
	button: HTMLElement;
	cleanup: () => void;
}

let openPanel: OpenPanel | null = null;

function ensureStyle(doc: Document) {
	if (doc.getElementById(STYLE_ID)) return;
	const style = doc.createElement('style');
	style.id = STYLE_ID;
	style.textContent = CSS;
	doc.head.appendChild(style);
}

/** Walks up React's fiber tree from an element to find the appid of the page it belongs to. */
function appIdFromFiber(el: Element): number | null {
	const key = Object.keys(el).find((k) => k.startsWith('__reactFiber'));
	let f = key ? (el as any)[key] : null;
	for (let i = 0; f && i < 80; i++, f = f.return) {
		const p = f.memoizedProps;
		const id = p?.overview?.appid ?? p?.appOverview?.appid ?? p?.details?.unAppID ?? p?.appid;
		if (typeof id === 'number' && id > 0) return id;
	}
	return null;
}

function closePanel() {
	if (!openPanel) return;
	const p = openPanel;
	openPanel = null;
	p.cleanup();
	try {
		p.root.unmount();
	} catch {
		/* already gone */
	}
	p.container.remove();
	p.button.classList.remove('ov-open');
}

function position(container: HTMLElement, button: HTMLElement, win: Window) {
	const r = button.getBoundingClientRect();
	const width = Math.min(640, win.innerWidth - 20);
	container.style.width = width + 'px';
	container.style.left = Math.max(10, Math.min(r.left, win.innerWidth - width - 10)) + 'px';
	const below = win.innerHeight - r.bottom - 16;
	if (below >= 260 || below >= r.top) {
		container.style.top = r.bottom + 6 + 'px';
		container.style.bottom = '';
		container.style.maxHeight = below + 'px';
	} else {
		container.style.top = '';
		container.style.bottom = win.innerHeight - r.top + 6 + 'px';
		container.style.maxHeight = r.top - 16 + 'px';
	}
}

function togglePanel(button: HTMLElement) {
	if (openPanel?.button === button) return closePanel();
	closePanel();

	const doc = button.ownerDocument;
	const win = doc.defaultView!;
	const appid = appIdFromFiber(button.parentElement ?? button) ?? currentLibraryAppId();
	if (!appid) {
		console.warn('[Old Versions] could not tell which game this page is for');
		return;
	}

	const container = doc.createElement('div');
	container.className = 'ov-panel';
	doc.body.appendChild(container);
	position(container, button, win);
	button.classList.add('ov-open');

	const root = w.SP_REACTDOM.createRoot(container);
	root.render(<Panel appid={appid} doc={doc} onClose={closePanel} />);

	const onDown = (e: MouseEvent) => {
		const t = e.target as Node;
		if (!container.contains(t) && !button.contains(t)) closePanel();
	};
	const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closePanel();
	const onResize = () => position(container, button, win);
	doc.addEventListener('mousedown', onDown, true);
	doc.addEventListener('keydown', onKey, true);
	win.addEventListener('resize', onResize);

	openPanel = {
		doc,
		container,
		root,
		button,
		cleanup: () => {
			doc.removeEventListener('mousedown', onDown, true);
			doc.removeEventListener('keydown', onKey, true);
			win.removeEventListener('resize', onResize);
		},
	};
}

function findAnchors(doc: Document): Element[] {
	const cls = appActionButtonClasses?.PlayButtonContainer;
	return cls ? Array.from(doc.querySelectorAll('.' + cls)) : [];
}

function addButton(doc: Document, anchor: Element) {
	// The Play button sits in a fixed-height wrapper. Climb to the first ancestor whose parent
	// lays its children out in a row, and put the button next to that ancestor.
	const win = doc.defaultView!;
	let slot: Element = anchor;
	for (let i = 0; i < 4 && slot.parentElement; i++) {
		const cs = win.getComputedStyle(slot.parentElement);
		if (cs.display.includes('flex') && !cs.flexDirection.startsWith('column')) break;
		slot = slot.parentElement;
	}
	const row = slot.parentElement;
	if (!row || row.querySelector(':scope > .' + BUTTON_CLASS)) return;

	ensureStyle(doc);
	const button = doc.createElement('button');
	button.className = BUTTON_CLASS;
	button.title = t('buttonTitle');
	button.innerHTML = ICON;
	const label = doc.createElement('span');
	label.textContent = t('buttonLabel');
	button.appendChild(label);
	button.addEventListener('click', (e) => {
		e.preventDefault();
		e.stopPropagation();
		togglePanel(button);
	});
	slot.insertAdjacentElement('afterend', button);
}

function inject(doc: Document) {
	// Steam renders more than one play bar on a game page (the normal one and a sticky
	// copy for scrolling), so every one of them gets a button.
	findAnchors(doc).forEach((a) => addButton(doc, a));
	// page changed or closed while the panel was open
	if (openPanel?.doc === doc && !doc.contains(openPanel.button)) closePanel();
}

const watched = new WeakSet<Document>();

function watch(doc: Document) {
	if (watched.has(doc)) return;
	watched.add(doc);
	let queued = false;
	const run = () => {
		queued = false;
		try {
			inject(doc);
		} catch (e) {
			console.error('[Old Versions] inject failed', e);
		}
	};
	new MutationObserver(() => {
		if (queued) return;
		queued = true;
		(doc.defaultView ?? window).requestAnimationFrame(run);
	}).observe(doc.body, { childList: true, subtree: true });
	run();
}

function onPopup(popup: any) {
	const name: string = popup?.m_strName ?? '';
	// Only the normal desktop library window, not Big Picture or other popups.
	if (!name.startsWith('SP Desktop_')) return;
	const doc: Document | undefined = popup?.m_popup?.document;
	if (!doc?.body) {
		setTimeout(() => onPopup(popup), 500);
		return;
	}
	watch(doc);
}

export function startInjecting() {
	const m = Millennium as any;
	if (typeof m.AddWindowCreateHook === 'function') {
		m.AddWindowCreateHook(onPopup);
	} else if (w.g_PopupManager) {
		Array.from(w.g_PopupManager.GetPopups()).forEach(onPopup);
		w.g_PopupManager.AddPopupCreatedCallback(onPopup);
	} else {
		console.error('[Old Versions] no way to find the Steam main window');
	}
}
