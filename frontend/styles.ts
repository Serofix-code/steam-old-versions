export const STYLE_ID = 'old-versions-style';

export const CSS = `
.ov-button {
	display: flex; align-items: center; justify-content: center; gap: 6px;
	height: 40px; min-width: 40px; padding: 0 12px; margin-left: 8px;
	border: none; border-radius: 2px; cursor: pointer;
	background: rgba(255,255,255,0.1); color: #dcdedf;
	font-family: inherit; font-size: 13px; font-weight: 500; letter-spacing: 0.02em;
	transition: background 0.15s, color 0.15s;
	flex-shrink: 0; align-self: center;
	position: relative; z-index: 1;
}
.ov-button:hover, .ov-button.ov-open { background: #dcdedf; color: #23262e; }
.ov-button svg { width: 16px; height: 16px; fill: currentColor; }

.ov-panel {
	position: fixed; z-index: 10000; width: 640px; max-height: 75vh;
	display: flex; flex-direction: column;
	background: #23262e; color: #dcdedf; border-radius: 4px;
	box-shadow: 0 10px 40px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.06);
	font-size: 13px; overflow: hidden;
}
.ov-head { display: flex; align-items: center; gap: 8px; padding: 12px 14px; background: #2d313b; }
.ov-title { font-size: 15px; font-weight: 600; color: #fff; flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ov-sub { color: #8b929a; font-size: 12px; }
.ov-body { overflow-y: auto; padding: 6px 0; }
.ov-status { padding: 10px 14px; color: #b8bcbf; }
.ov-status.ov-error { color: #ff8a80; }
.ov-depot { border-top: 1px solid rgba(255,255,255,0.05); }
.ov-depot-head { display: flex; align-items: center; gap: 8px; padding: 9px 14px; cursor: pointer; user-select: none; }
.ov-depot-head:hover { background: rgba(255,255,255,0.05); }
.ov-caret { width: 10px; color: #8b929a; }
.ov-depot-id { font-weight: 600; color: #fff; }
.ov-depot-meta { color: #8b929a; font-size: 12px; flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ov-count { color: #8b929a; font-size: 12px; }
.ov-list { padding: 0 14px 10px 32px; }
.ov-body > .ov-list { padding-left: 14px; }
.ov-row { display: flex; align-items: center; gap: 8px; padding: 5px 0; }
.ov-gid { font-family: Consolas, monospace; font-size: 12px; color: #fff; }
.ov-tags { flex: 1; min-width: 0; display: flex; gap: 4px; flex-wrap: wrap; }
.ov-tag { font-size: 11px; padding: 1px 6px; border-radius: 2px; background: rgba(255,255,255,0.08); color: #b8bcbf; white-space: nowrap; }
.ov-tag.ov-installed { background: rgba(91,163,43,0.25); color: #a4d007; }
.ov-tag.ov-manual { background: rgba(26,159,255,0.2); color: #66c0f4; }
.ov-btn {
	border: none; border-radius: 2px; padding: 4px 10px; cursor: pointer; font-family: inherit; font-size: 12px;
	background: rgba(255,255,255,0.1); color: #dcdedf; white-space: nowrap;
}
.ov-btn:hover { background: rgba(255,255,255,0.2); color: #fff; }
.ov-btn.ov-primary { background: linear-gradient(90deg, #06bfff, #2d73ff); color: #fff; }
.ov-btn.ov-primary:hover { filter: brightness(1.15); }
.ov-btn:disabled { opacity: 0.4; cursor: default; filter: none; }
.ov-btn.ov-link { background: none; color: #66c0f4; padding: 4px 4px; }
.ov-btn.ov-link:hover { text-decoration: underline; background: none; }
.ov-add { display: flex; gap: 6px; align-items: center; padding-top: 6px; }
.ov-input {
	flex: 1; min-width: 0; background: #1a1d23; color: #fff; border: 1px solid rgba(255,255,255,0.1); border-radius: 2px;
	padding: 5px 8px; font-family: Consolas, monospace; font-size: 12px; outline: none;
}
.ov-input:focus { border-color: #66c0f4; }
.ov-foot { padding: 10px 14px; background: #1f2229; color: #8b929a; font-size: 12px; display: flex; flex-direction: column; gap: 6px; }
.ov-foot-row { display: flex; align-items: center; gap: 8px; }
.ov-log { font-family: Consolas, monospace; font-size: 11px; color: #b8bcbf; white-space: pre-wrap; word-break: break-all; max-height: 80px; overflow-y: auto; }
.ov-tabs { display: flex; align-items: center; gap: 2px; padding: 0 14px; background: #2d313b; border-bottom: 1px solid rgba(255,255,255,0.06); }
.ov-tab { border: none; background: none; color: #8b929a; font-family: inherit; font-size: 13px; padding: 8px 12px; cursor: pointer; border-bottom: 2px solid transparent; }
.ov-tab:hover { color: #fff; }
.ov-tab.ov-tab-on { color: #fff; border-bottom-color: #1a9fff; }
.ov-check { display: flex; align-items: center; gap: 6px; color: #8b929a; font-size: 12px; cursor: pointer; }
.ov-section { padding: 10px 14px 2px; color: #fff; font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; }
.ov-hint { padding: 0 14px 6px; color: #8b929a; font-size: 12px; }
.ov-date { width: 82px; flex-shrink: 0; color: #8b929a; font-size: 12px; }
.ov-version .ov-version-name { color: #fff; font-weight: 600; min-width: 90px; max-width: 40%; }
.ov-tags { flex: 1 1 0; }
.ov-tag.ov-warn { background: rgba(255,138,128,0.15); color: #ff8a80; }
.ov-links { padding-top: 2px; }
.ov-btn.ov-inline { padding: 0; }
.ov-import { padding: 8px 0; color: #b8bcbf; font-size: 12px; line-height: 1.6; display: flex; flex-direction: column; gap: 6px; }
.ov-textarea { min-height: 90px; resize: vertical; font-family: Consolas, monospace; }
.ov-empty { color: #8b929a; padding: 4px 0; }
.ov-row:not(.ov-version) .ov-version-name { color: #dcdedf; min-width: 120px; }
.ov-tag.ov-patch { background: rgba(255,196,0,0.14); color: #ffc82c; cursor: pointer; }
.ov-tag.ov-patch:hover { background: rgba(255,196,0,0.25); }
.ov-btn.ov-asking { background: linear-gradient(90deg, #d9822b, #c4502a); }
.ov-status.ov-notice { margin: 8px 14px 0; padding: 8px 10px; background: rgba(91,163,43,0.15); color: #c6e5a0; border-radius: 2px; font-size: 12px; line-height: 1.5; }
.ov-foot .ov-error { color: #ff8a80; }
.ov-bar { height: 4px; background: rgba(255,255,255,0.08); border-radius: 2px; overflow: hidden; }
.ov-bar-fill { height: 100%; background: linear-gradient(90deg, #06bfff, #2d73ff); transition: width 0.5s; }
.ov-bar-busy { animation: ov-busy 1.2s ease-in-out infinite alternate; }
@keyframes ov-busy { from { margin-left: 0; } to { margin-left: 70%; } }
`;
