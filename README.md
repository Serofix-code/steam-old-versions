# Old Versions

A Millennium plugin for the Steam desktop client. It puts an "Old versions" button next to the Play button on a game's library page. Click it and you get a list of the game's depots, and for each depot the manifests (versions) Steam knows about. Pick one and Steam downloads it with its own `download_depot` console command.

I made it because I didn't want to open a separate tool every time I need an older build of a game. Steam is always open anyway.

![The Old versions button next to Play](docs/button.png)

![The Versions tab on Cyberpunk 2077](docs/versions.png)

## What it shows

The panel has three tabs.

- **Versions** lists every branch Steam still has for the game, like `public` or old ones such as `2_13_old` when the developer keeps them around. Download gets the whole version: the game files plus the languages and DLC you have installed, one depot after another. Below that is every known version of the game files, newest first.
- **Languages** has the voice and text depots, so they don't clutter the version list.
- **DLC** has the DLC depots.

Depots for other platforms are hidden unless you tick the box.

![The Languages tab with the SteamDB import open](docs/languages.png)

Where the versions come from:

- Steam's app info, for the branches.
- Your installed game.
- Steam's own content log and depotcache on your PC, so versions you had installed before show up with a date.
- SteamDB, but only when you do it. Open a depot, click "Import the full list from SteamDB", open the page in your browser, copy the manifests table and paste it in. That gives you the whole history, often back to the game's release. The plugin never fetches anything from SteamDB on its own.
- Any manifest ID you paste yourself.

Everything it finds is saved, so the list keeps growing.

Versions get a patch name like `Patch 2.31` next to them, taken from the game's announcements on Steam (the public news API). Click it to read the patch notes. That makes it a lot easier to find "the version before mods broke".

## Install

1. Install [Millennium](https://steambrew.app).
2. Download `serofix.old-versions.star` from the releases page and put it in `Steam\millennium\plugins`.
3. Restart Steam and turn the plugin on in Millennium's settings.

## Use

Open a game in your library, click **Old versions** and hit **Download** on the version you want. You need to own the game. Steam can't download manifests from branches you have no access to, and very old manifests are sometimes gone from Steam's servers.

Downloads go to `Steam\steamapps\content\app_<appid>\depot_<depotid>`. There is a progress bar while it downloads, and the queue runs one depot after another.

"Only changed files" is on by default. Steam then downloads just the files that differ from what you have installed, which is often a few hundred MB instead of the whole game. That is enough to install, but the folder isn't a full copy of the game. Turn it off if you want a complete copy to keep somewhere else.

When a version is downloaded, hit **Install** (or **Install into the game** under Downloaded). The files get moved into your game folder and every file they replace goes into `steamapps\old-versions-backup` first. **Restore** under Backups puts your game back the way it was. Close the game before you do either.

After installing, the plugin sets the game to "only update when I launch it". Steam still updates it when you press Play, so start the game from its folder or put Steam in offline mode. Verifying the game files undoes it too.

The **Copy** button copies the `download_depot` command if you'd rather paste it into the console yourself (`steam://open/console`).

The panel is in English, French, Japanese and Spanish and follows Steam's language. English and French are tested. Japanese and Spanish aren't yet, so if something reads wrong or doesn't fit, open an issue.

## How it works

The plugin runs `app_info_print <appid>` through Steam's console API and reads the depots and branches from the output. Installed manifests come from the game's `appmanifest_<appid>.acf`. Downloads are plain `download_depot <appid> <depot> <manifest> [<delta manifest>]` commands, the same thing you'd type in the console. Install and restore are file moves done by the plugin's Lua backend, a little at a time so Steam doesn't freeze.

## Build

You need Node.js.

```
npm install
npm run build
```

`npm run build` puts the plugin straight into your Millennium plugins folder. `npm run dev` rebuilds on every change.

## License

The source code is public. See LICENSE for what you can do with it.

Modding the Steam client isn't officially supported by Valve, so use it at your own risk like any other Millennium plugin.
