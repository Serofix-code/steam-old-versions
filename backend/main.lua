local logger     = require("logger")
local millennium = require("millennium")
local fs         = require("fs")
local cjson      = require("json")

-- Reads a whole text file, or nil if it can't be opened.
local function read_file(path)
    local f = io.open(path, "rb")
    if not f then return nil end
    local data = f:read("*a")
    f:close()
    return data
end

-- All Steam library folders, read from libraryfolders.vdf. The main Steam folder is always first.
local function library_folders()
    local steam = millennium.steam_path()
    local folders = { steam }
    local vdf = read_file(fs.join(steam, "steamapps", "libraryfolders.vdf"))
    if vdf then
        for path in vdf:gmatch('"path"%s*"([^"]+)"') do
            path = path:gsub("\\\\", "\\")
            local seen = false
            for _, p in ipairs(folders) do
                if p:lower() == path:lower() then seen = true end
            end
            if not seen then table.insert(folders, path) end
        end
    end
    return folders
end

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
    local info = { installed = {}, installdir = nil, library = nil, downloads = {} }

    for _, lib in ipairs(library_folders()) do
        local acf = read_file(fs.join(lib, "steamapps", "appmanifest_" .. appid .. ".acf"))
        if acf then
            info.installed = parse_installed_depots(acf)
            info.library = lib
            local dir = acf:match('"installdir"%s*"([^"]+)"')
            if dir then info.installdir = fs.join(lib, "steamapps", "common", dir) end
            break
        end
    end

    -- download_depot always writes into the main Steam folder
    local content = fs.join(millennium.steam_path(), "steamapps", "content", "app_" .. appid)
    if fs.is_directory(content) then
        local entries = fs.list(content) or {}
        for _, e in ipairs(entries) do
            local depot = e.is_directory and e.name:match("^depot_(%d+)$")
            if depot then
                table.insert(info.downloads, { depot = depot, path = e.path })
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
        if depot then add(depot, gid, nil, "depotcache") end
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
