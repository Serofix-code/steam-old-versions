# Old Versions

A Millennium plugin for the Steam desktop client. It puts an "Old versions" button next to the Play button on a game's library page. Click it and you get a list of the game's depots, and for each depot the manifests (versions) Steam knows about. Pick one and Steam downloads it with its own `download_depot` console command.

I made it because I didn't want to open a separate tool every time I need an older build of a game. Steam is always open anyway.

## What it shows

The panel has three tabs.

- **Versions** lists every branch Steam still has for the game, like `public` or old ones such as `2_13_old` when the developer keeps them around. Download gets the whole version: the game files plus the languages and DLC you have installed, one depot after another. Below that is every known version of the game files, newest first.
- **Languages** has the voice and text depots, so they don't clutter the version list.
- **DLC** has the DLC depots.

Depots for other platforms are hidden unless you tick the box.

Where the versions come from:

- Steam's app info, for the branches.
- Your installed game.
- Steam's own content log and depotcache on your PC, so versions you had installed before show up with a date.
- SteamDB, but only when you do it. Open a depot, click "Import the full list from SteamDB", open the page in your browser, copy the manifests table and paste it in. That gives you the whole history, often back to the game's release. The plugin never fetches anything from SteamDB on its own.
- Any manifest ID you paste yourself.

Everything it finds is saved, so the list keeps growing.

## Install

1. Install [Millennium](https://steambrew.app).
2. Download `serofix.old-versions.star` from the releases page and put it in `Steam\millennium\plugins`.
3. Restart Steam and turn the plugin on in Millennium's settings.

## Use

Open a game in your library, click **Old versions** and hit **Download** on the version you want. You need to own the game. Steam can't download manifests from branches you have no access to, and very old manifests are sometimes gone from Steam's servers.

Downloads go to `Steam\steamapps\content\app_<appid>\depot_<depotid>`. Your installed game isn't touched. To play the old version, back up your game folder and copy the downloaded files over it, and set the game to "only update when I launch it" so Steam doesn't update it right back.

There is no progress bar, Steam's console doesn't give one. The panel tells you when a download is done and gives you a button to open the folder. The **Copy** button copies the `download_depot` command if you'd rather paste it into the console yourself (`steam://open/console`).

## How it works

The plugin runs `app_info_print <appid>` through Steam's console API and reads the depots and branches from the output. Installed manifests come from the game's `appmanifest_<appid>.acf`. Downloads are plain `download_depot <appid> <depot> <manifest>` commands, the same thing you'd type in the console.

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
