local logger     = require("logger")
local millennium = require("millennium")
local fs         = require("fs")
local cjson      = require("json")

local common     = require("common")
local read_file  = common.read_file
local install    = require("install")
local http       = require("http")

-- Finds the "InstalledDepots" block of an appmanifest and returns { [depotid] = manifestid }.
local function parse_installed_depots(acf)
    local result = {}
    local start = acf:find('"InstalledDepots"')
    if not start then return result end
    local open = acf:find("{", start, true)
    if not open then return result end

    -- walk to the matching closing brace
    local depth, i = 0, open
    while i <= #acf do
        local c = acf:sub(i, i)
        if c == "{" then depth = depth + 1
        elseif c == "}" then
            depth = depth - 1
            if depth == 0 then break end
        end
        i = i + 1
    end

    local block = acf:sub(open + 1, i - 1)
    for depot, body in block:gmatch('"(%d+)"%s*(%b{})') do
        local manifest = body:match('"manifest"%s*"(%d+)"')
        if manifest then result[depot] = manifest end
    end
    return result
end

---@ffi
---Returns JSON with the installed manifest of each depot, the install folder and finished download_depot folders.
---@param appid number
---@return string
function GetLocalInfo(appid)
    appid = tostring(math.floor(tonumber(appid) or 0))
    local info = { installed = {}, downloads = {}, backups = install.list_backups(appid) }

    local lib, acf, installdir = common.find_app(appid)
    if acf then
        info.installed = parse_installed_depots(acf)
        info.library = lib
        info.installdir = installdir
        info.lastupdated = tonumber(acf:match('"LastUpdated"%s*"(%d+)"'))
    end

    -- download_depot always writes into the main Steam folder
    local content = common.content_folder(appid)
    local marks = install.read_marks(appid)
    for _, e in ipairs(fs.list(content) or {}) do
        local depot = e.is_directory and e.name:match("^depot_(%d+)$")
        if depot then
            local files, bytes = install.folder_stats(e.path)
            if files > 0 then
                table.insert(info.downloads, { depot = depot, path = e.path, manifest = marks[depot], files = files, bytes = bytes })
            end
        end
    end

    return cjson.encode(info)
end

---@ffi
---Finds manifests of the given depots that this PC has used before. Steam's content log
---records every manifest it fetches (with a date) and depotcache keeps manifest files of
---versions that were installed. Returns JSON: [{ depot, gid, time?, source }].
---@param depots string comma separated depot ids
---@return string
function GetSeenManifests(depots)
    local wanted = {}
    for id in tostring(depots or ""):gmatch("%d+") do wanted[id] = true end

    local found, seen = {}, {}
    local function add(depot, gid, time, source)
        local key = depot .. "_" .. gid
        if not wanted[depot] or seen[key] then return end
        seen[key] = true
        table.insert(found, { depot = depot, gid = gid, time = time, source = source })
    end

    -- oldest log first, so the first time a manifest shows up is the date we keep
    local logs = fs.join(millennium.steam_path(), "logs")
    for _, name in ipairs({ "content_log.previous.txt", "content_log.txt" }) do
        local text = read_file(fs.join(logs, name))
        if text then
            for line in text:gmatch("[^\n]+") do
                local depot, gid = line:match("/depot/(%d+)/manifest/(%d+)/")
                if depot then
                    add(depot, gid, line:match("^%[(%d+%-%d+%-%d+ %d+:%d+:%d+)%]"), "pc")
                end
            end
        end
    end

    local cache = fs.join(millennium.steam_path(), "depotcache")
    for _, e in ipairs(fs.list(cache) or {}) do
        local depot, gid = (e.name or ""):match("^(%d+)_(%d+)%.manifest$")
        if depot then add(depot, gid, fs.last_write_time(e.path), "depotcache") end
    end

    if #found == 0 then return "[]" end
    return cjson.encode(found)
end

---@ffi
---Returns the folder download_depot writes to for this app.
---@param appid number
---@return string
function GetContentFolder(appid)
    appid = tostring(math.floor(tonumber(appid) or 0))
    return fs.join(millennium.steam_path(), "steamapps", "content", "app_" .. appid)
end

local function clean_appid(appid)
    return tostring(math.floor(tonumber(appid) or 0))
end

---@ffi
---Size of a download_depot folder so far, for the progress bar. JSON { files, bytes }.
---@param appid number
---@param depot string
---@return string
function GetDownloadSize(appid, depot)
    local d = tostring(depot):match("^%d+$")
    if not d then return '{"files":0,"bytes":0}' end
    local files, bytes = install.folder_stats(fs.join(common.content_folder(clean_appid(appid)), "depot_" .. d))
    return cjson.encode({ files = files, bytes = bytes })
end

---@ffi
---Remembers which manifest a finished download folder holds.
---@param appid number
---@param depot string
---@param manifest string
---@return boolean
function MarkDownload(appid, depot, manifest)
    if not tostring(depot):match("^%d+$") or not tostring(manifest):match("^%d+$") then return false end
    return install.write_mark(clean_appid(appid), depot, manifest)
end

---@ffi
---Starts moving downloaded depots into the game folder, backing up what they replace.
---@param appid number
---@param depots string comma separated depot ids
---@param label string
---@return string
function InstallStart(appid, depots, label)
    return install.start_install(clean_appid(appid), depots, tostring(label or ""))
end

---@ffi
---Starts putting a backup back into the game folder.
---@param appid number
---@param backup string
---@return string
function RestoreStart(appid, backup)
    return install.start_restore(clean_appid(appid), backup)
end

---@ffi
---Does about a second of an install or restore. Call until done is true.
---@param id number
---@return string
function JobStep(id)
    return install.step(id)
end

---@ffi
---Deletes a backup folder.
---@param appid number
---@param backup string
---@return boolean
function DeleteBackup(appid, backup)
    return install.delete_backup(clean_appid(appid), backup)
end

---@ffi
---Gets the game's announcements from Steam's public news API, to name versions after patches.
---@param appid number
---@return string
function GetNews(appid)
    local url = "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=" .. clean_appid(appid)
        .. "&count=500&maxlength=1&feeds=steam_community_announcements&format=json"
    local res, err = http.get(url, { timeout = 20, user_agent = "Old Versions Steam plugin" })
    if not res or res.status ~= 200 then
        return cjson.encode({ error = err or ("HTTP " .. tostring(res and res.status)) })
    end
    local ok, data = pcall(cjson.decode, res.body)
    if not ok or type(data) ~= "table" or not data.appnews then return '{"error":"bad response"}' end
    local items = {}
    for _, n in ipairs(data.appnews.newsitems or {}) do
        table.insert(items, { title = n.title, date = n.date, url = n.url, tags = n.tags })
    end
    if #items == 0 then return '{"items":[]}' end
    return cjson.encode({ items = items })
end

local function on_load()
    logger:info("Old Versions loaded, Millennium " .. millennium.version())
    millennium.ready()
end

local function on_unload()
    logger:info("Old Versions unloaded")
end

return {
    on_load = on_load,
    on_unload = on_unload,
}
